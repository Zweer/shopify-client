import { isChallengePage, isCloudflareChallenge } from './challenge.js';
import { ChallengeError, HttpError, ParseError, RateLimitError } from './errors.js';
import type { ChallengeSolver, SolvedSession } from './solver.js';

/**
 * Default User-Agent. Any browser-like value works once the session cookies
 * are in place; the solver's own User-Agent replaces it after a solve.
 */
export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0';

/** Options for the low-level {@link HttpClient}. */
export interface HttpClientOptions {
  /** Shop root, e.g. `https://www.zuiki.it`. Required. */
  baseUrl: string;
  /** Solver used to clear Cloudflare and obtain the session cookies. */
  solver?: ChallengeSolver;
  /** Initial User-Agent. The solver's User-Agent replaces it after a solve. */
  userAgent?: string;
  /** Retries on 429, challenge, 5xx and network errors. Defaults to 3. */
  maxRetries?: number;
  /** Base backoff in ms, doubled each retry. Defaults to 5000. */
  retryBackoffMs?: number;
  /** Per-request timeout in ms. Defaults to 30000. */
  timeoutMs?: number;
  /** Injectable fetch, mainly for testing. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Injectable sleep, mainly for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Low-level HTTP client for one Shopify storefront.
 *
 * - JSON endpoints are fetched with plain GETs that replay the session cookies
 *   of the last solve (and its User-Agent).
 * - On a Cloudflare challenge the client asks the solver to load the very URL,
 *   adopts the cookies it returns and, when the solver's page is the JSON
 *   itself, uses it without a second request. The cookies are then reused for
 *   every later request, so the browser (slow, one at a time) is only needed
 *   when the session is missing or has been rejected.
 * - On `429` the solver (if any) is tried once per request before backing off,
 *   since a browser can pass where the plain client is rate-limited.
 * - `429` and `5xx` back off exponentially (`Retry-After` is honored).
 */
export class HttpClient {
  readonly baseUrl: string;
  private readonly solver?: ChallengeSolver;
  private readonly maxRetries: number;
  private readonly retryBackoffMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private cookies: Record<string, string> = {};
  private userAgent: string;
  private pendingSolve?: Promise<SolvedSession>;

  constructor(options: HttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.solver = options.solver;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.maxRetries = options.maxRetries ?? 3;
    this.retryBackoffMs = options.retryBackoffMs ?? 5_000;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.sleep = options.sleep ?? defaultSleep;
  }

  /** Current User-Agent (the solver's, once a solve happened). */
  getUserAgent(): string {
    return this.userAgent;
  }

  /** Cookie header for the current session; empty before any solve. */
  getCookieHeader(): string {
    return Object.entries(this.cookies)
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }

  /**
   * GET a JSON endpoint of the shop.
   *
   * @param path - Path and query, starting with `/`, e.g. `/products.json?limit=250`.
   * @throws {HttpError} On a non-retryable status (including `404`).
   * @throws {ChallengeError} When a challenge cannot be cleared.
   * @throws {RateLimitError} When the shop keeps answering `429`.
   * @throws {ParseError} When a `200` body is not JSON.
   */
  async getJson<T>(path: string): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let triedSolverOn429 = false;
    for (let attempt = 0; ; attempt += 1) {
      const last = attempt >= this.maxRetries;
      let response: Response | undefined;
      let body = '';
      let networkError: unknown;
      try {
        response = await this.fetchImpl(url, {
          headers: this.headers(),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        body = await response.text();
      } catch (error) {
        response = undefined;
        networkError = error;
      }

      if (!response) {
        if (last) {
          throw networkError instanceof Error ? networkError : new Error('Request failed');
        }
        await this.sleep(this.retryBackoffMs * 2 ** attempt);
        continue;
      }

      if (response.status === 200 && !isChallengePage(body)) {
        return parseJson<T>(url, body);
      }

      const headers = Object.fromEntries(response.headers.entries());
      const challenge =
        response.status === 200 || isCloudflareChallenge(response.status, headers, body);
      if (challenge) {
        if (!this.solver || last) {
          throw new ChallengeError(undefined, url);
        }
        const solved = await this.solve(url);
        const json = solved.status === 200 ? tryExtractJson(solved.body) : undefined;
        if (json !== undefined) {
          return json as T;
        }
        continue;
      }

      if (response.status === 429) {
        // The shop may rate-limit the plain client while a real browser still gets
        // through, with no Cloudflare signal. Try the solver once before backing off.
        if (this.solver && !triedSolverOn429) {
          triedSolverOn429 = true;
          const json = await this.trySolveJson(url);
          if (json !== undefined) {
            return json as T;
          }
        }
        if (last) {
          throw new RateLimitError(url);
        }
        await this.sleep(retryDelay(response, this.retryBackoffMs * 2 ** attempt));
        continue;
      }
      if (response.status >= 500 && !last) {
        await this.sleep(this.retryBackoffMs * 2 ** attempt);
        continue;
      }
      throw new HttpError(response.status, url);
    }
  }

  /** Load `url` through the solver; `undefined` when it fails or does not return JSON. */
  private async trySolveJson(url: string): Promise<unknown> {
    try {
      const solved = await this.solve(url);
      return solved.status === 200 ? tryExtractJson(solved.body) : undefined;
    } catch {
      return undefined;
    }
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': this.userAgent,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'it-IT,it;q=0.8,en-US;q=0.5,en;q=0.3',
    };
    const cookie = this.getCookieHeader();
    if (cookie) {
      headers.Cookie = cookie;
    }
    return headers;
  }

  /** Solve once even when several requests fail at the same time. */
  private solve(url: string): Promise<SolvedSession> {
    this.pendingSolve ??= (async () => {
      try {
        const solver = this.solver;
        if (!solver) {
          throw new ChallengeError(undefined, url);
        }
        const solved = await solver.solve(url);
        this.cookies = { ...solved.cookies };
        this.userAgent = solved.userAgent;
        return solved;
      } finally {
        this.pendingSolve = undefined;
      }
    })();
    return this.pendingSolve;
  }
}

function retryDelay(response: Response, fallbackMs: number): number {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0
    ? Math.max(seconds * 1000, fallbackMs)
    : fallbackMs;
}

function parseJson<T>(url: string, body: string): T {
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new ParseError(url, snippet(body));
  }
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

/**
 * Read the JSON of a page a browser rendered: either the raw body, or the text
 * inside the `<pre>` that Firefox wraps around a JSON document.
 */
function tryExtractJson(body: string): unknown {
  const candidates = [body];
  const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(body);
  if (pre?.[1] !== undefined) {
    candidates.push(
      pre[1].replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity),
    );
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {}
  }
  return undefined;
}

function snippet(body: string): string {
  return body.slice(0, 120).replace(/\s+/g, ' ').trim();
}
