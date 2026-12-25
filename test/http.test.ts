import { HttpResponse, http } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { ChallengeError, HttpError, ParseError, RateLimitError } from '../lib/errors.js';
import { DEFAULT_USER_AGENT, HttpClient } from '../lib/http.js';
import type { ChallengeSolver, SolvedSession } from '../lib/solver.js';
import { BASE_URL, fixture, server } from './setup.js';

const URL_ = `${BASE_URL}/products.json`;
const PATH = '/products.json?limit=250&page=1';
const noSleep = async (): Promise<void> => {};
const challenge = () =>
  new HttpResponse(fixture('challenge-403.html'), {
    status: 403,
    headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
  });

function solverReturning(session: Partial<SolvedSession>): ChallengeSolver & {
  solve: ReturnType<typeof vi.fn>;
} {
  return {
    solve: vi.fn(async () => ({
      cookies: { _shopify_essential: 'abc' },
      userAgent: 'Solver/1.0',
      status: 200,
      body: '<html></html>',
      ...session,
    })),
  };
}

describe('HttpClient.getJson', () => {
  it('returns the JSON and sends a browser User-Agent', async () => {
    let userAgent: string | null = null;
    server.use(
      http.get(URL_, ({ request }) => {
        userAgent = request.headers.get('user-agent');
        return HttpResponse.json({ products: [] });
      }),
    );

    const body = await new HttpClient({ baseUrl: `${BASE_URL}/` }).getJson(PATH);

    expect(body).toEqual({ products: [] });
    expect(userAgent).toBe(DEFAULT_USER_AGENT);
  });

  it('asks the solver on a challenge, then replays the cookies and the solver User-Agent', async () => {
    const seen: Array<{ cookie: string | null; ua: string | null }> = [];
    server.use(
      http.get(URL_, ({ request }) => {
        const cookie = request.headers.get('cookie');
        seen.push({ cookie, ua: request.headers.get('user-agent') });
        return cookie ? HttpResponse.json({ products: [1] }) : challenge();
      }),
    );
    const solver = solverReturning({});
    const client = new HttpClient({ baseUrl: BASE_URL, solver, sleep: noSleep });

    const first = await client.getJson(PATH);
    const second = await client.getJson(PATH);

    expect(first).toEqual({ products: [1] });
    expect(second).toEqual({ products: [1] });
    expect(solver.solve).toHaveBeenCalledTimes(1);
    expect(solver.solve).toHaveBeenCalledWith(`${BASE_URL}${PATH}`);
    expect(seen.map((s) => s.cookie)).toEqual([
      null,
      '_shopify_essential=abc',
      '_shopify_essential=abc',
    ]);
    expect(seen[1]?.ua).toBe('Solver/1.0');
    expect(client.getCookieHeader()).toBe('_shopify_essential=abc');
  });

  it('uses the JSON the solver already loaded, without a second request', async () => {
    let calls = 0;
    server.use(
      http.get(URL_, () => {
        calls += 1;
        return challenge();
      }),
    );
    const solution = JSON.parse(fixture('byparr-products.json')).solution;
    const solver = solverReturning({ body: solution.response, userAgent: solution.userAgent });

    const body = await new HttpClient({ baseUrl: BASE_URL, solver, sleep: noSleep }).getJson<{
      products: Array<{ handle: string }>;
    }>(PATH);

    expect(calls).toBe(1);
    expect(body.products[0]?.handle).toBe('z6026ab-abito-in-raso');
  });

  it('reads plain JSON returned by the solver too', async () => {
    server.use(http.get(URL_, challenge));
    const solver = solverReturning({ body: '{"products":[]}' });

    const body = await new HttpClient({ baseUrl: BASE_URL, solver }).getJson(PATH);

    expect(body).toEqual({ products: [] });
  });

  it('retries through the endpoint when the solver page is not JSON', async () => {
    let calls = 0;
    server.use(
      http.get(URL_, ({ request }) => {
        calls += 1;
        return request.headers.get('cookie') ? HttpResponse.json({ ok: true }) : challenge();
      }),
    );

    const body = await new HttpClient({
      baseUrl: BASE_URL,
      solver: solverReturning({ body: '<html>not json</html>' }),
      sleep: noSleep,
    }).getJson(PATH);

    expect(body).toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it('treats a 200 interstitial like a challenge', async () => {
    server.use(http.get(URL_, () => new HttpResponse(fixture('challenge-403.html'))));

    await expect(new HttpClient({ baseUrl: BASE_URL }).getJson(PATH)).rejects.toThrow(
      ChallengeError,
    );
  });

  it('throws ChallengeError without a solver', async () => {
    server.use(http.get(URL_, challenge));

    await expect(new HttpClient({ baseUrl: BASE_URL }).getJson(PATH)).rejects.toThrow(
      ChallengeError,
    );
  });

  it('gives up when the challenge persists after the retries', async () => {
    server.use(http.get(URL_, challenge));
    const solver = solverReturning({ body: 'no json' });

    await expect(
      new HttpClient({ baseUrl: BASE_URL, solver, maxRetries: 2, sleep: noSleep }).getJson(PATH),
    ).rejects.toThrow(ChallengeError);
    expect(solver.solve).toHaveBeenCalledTimes(2);
  });

  it('shares one solve between concurrent requests', async () => {
    server.use(
      http.get(URL_, ({ request }) =>
        request.headers.get('cookie') ? HttpResponse.json({ ok: 1 }) : challenge(),
      ),
    );
    const solver = solverReturning({ body: 'x' });
    const client = new HttpClient({ baseUrl: BASE_URL, solver, sleep: noSleep });

    await Promise.all([client.getJson(PATH), client.getJson(PATH)]);

    expect(solver.solve).toHaveBeenCalledTimes(1);
  });

  it('propagates solver failures', async () => {
    server.use(http.get(URL_, challenge));
    const solver: ChallengeSolver = {
      solve: async () => {
        throw new ChallengeError('Byparr solver is unreachable');
      },
    };

    await expect(new HttpClient({ baseUrl: BASE_URL, solver }).getJson(PATH)).rejects.toThrow(
      /unreachable/,
    );
  });

  it('backs off exponentially on 429 and honors Retry-After', async () => {
    const answers = [
      new HttpResponse(null, { status: 429 }),
      new HttpResponse(null, { status: 429, headers: { 'retry-after': '30' } }),
    ];
    server.use(http.get(URL_, () => answers.shift() ?? HttpResponse.json({ ok: true })));
    const delays: number[] = [];

    const body = await new HttpClient({
      baseUrl: BASE_URL,
      retryBackoffMs: 100,
      sleep: async (ms) => {
        delays.push(ms);
      },
    }).getJson(PATH);

    expect(body).toEqual({ ok: true });
    expect(delays).toEqual([100, 30_000]);
  });

  it('uses the solver response on 429 without sleeping', async () => {
    server.use(http.get(URL_, () => new HttpResponse('local_rate_limited', { status: 429 })));
    const solver = solverReturning({ body: '<pre>{&quot;products&quot;:[1]}</pre>' });
    const sleep = vi.fn(noSleep);

    const body = await new HttpClient({ baseUrl: BASE_URL, solver, sleep }).getJson(PATH);

    expect(body).toEqual({ products: [1] });
    expect(solver.solve).toHaveBeenCalledWith(`${BASE_URL}${PATH}`);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('falls back to backoff on 429 when the solver fails, asking it once', async () => {
    server.use(http.get(URL_, () => new HttpResponse(null, { status: 429 })));
    const solver: ChallengeSolver & { solve: ReturnType<typeof vi.fn> } = {
      solve: vi.fn(async () => {
        throw new ChallengeError('down');
      }),
    };
    const delays: number[] = [];

    await expect(
      new HttpClient({
        baseUrl: BASE_URL,
        solver,
        maxRetries: 2,
        retryBackoffMs: 10,
        sleep: async (ms) => {
          delays.push(ms);
        },
      }).getJson(PATH),
    ).rejects.toThrow(RateLimitError);
    expect(solver.solve).toHaveBeenCalledTimes(1);
    expect(delays).toEqual([10, 20]);
  });

  it('falls back to backoff on 429 when the solver page is not JSON', async () => {
    const answers = [new HttpResponse(null, { status: 429 })];
    server.use(http.get(URL_, () => answers.shift() ?? HttpResponse.json({ ok: true })));
    const solver = solverReturning({ body: '<html>nope</html>' });

    const body = await new HttpClient({ baseUrl: BASE_URL, solver, sleep: noSleep }).getJson(PATH);

    expect(body).toEqual({ ok: true });
    expect(solver.solve).toHaveBeenCalledTimes(1);
  });

  it('throws RateLimitError when 429 persists', async () => {
    server.use(http.get(URL_, () => new HttpResponse(null, { status: 429 })));

    await expect(
      new HttpClient({ baseUrl: BASE_URL, maxRetries: 1, sleep: noSleep }).getJson(PATH),
    ).rejects.toThrow(RateLimitError);
  });

  it('retries 5xx and network errors, then gives up', async () => {
    const answers = [new HttpResponse(null, { status: 502 }), HttpResponse.error()];
    server.use(http.get(URL_, () => answers.shift() ?? HttpResponse.json({ ok: true })));
    const client = new HttpClient({ baseUrl: BASE_URL, sleep: noSleep });

    await expect(client.getJson(PATH)).resolves.toEqual({ ok: true });

    server.use(http.get(URL_, () => new HttpResponse(null, { status: 500 })));
    await expect(
      new HttpClient({ baseUrl: BASE_URL, maxRetries: 1, sleep: noSleep }).getJson(PATH),
    ).rejects.toThrow(/HTTP 500/);

    server.use(http.get(URL_, () => HttpResponse.error()));
    await expect(
      new HttpClient({ baseUrl: BASE_URL, maxRetries: 1, sleep: noSleep }).getJson(PATH),
    ).rejects.toThrow();
  });

  it('throws HttpError on non-retryable statuses and ParseError on a non-JSON 200', async () => {
    server.use(http.get(URL_, () => new HttpResponse(null, { status: 404 })));
    const client = new HttpClient({ baseUrl: BASE_URL });
    await expect(client.getJson(PATH)).rejects.toBeInstanceOf(HttpError);

    server.use(http.get(URL_, () => new HttpResponse('<html>oops</html>')));
    await expect(client.getJson(PATH)).rejects.toBeInstanceOf(ParseError);
  });
});
