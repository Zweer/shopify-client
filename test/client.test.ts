import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { ShopifyClient } from '../lib/client.js';
import type { Product } from '../lib/types.js';
import { BASE_URL, fixture, server } from './setup.js';

const PRODUCTS = `${BASE_URL}/products.json`;
const BYPARR_URL = 'http://localhost:8191';

function product(id: number): Record<string, unknown> {
  return {
    id,
    title: `Product ${id}`,
    handle: `product-${id}`,
    created_at: '2026-01-01T00:00:00+01:00',
    updated_at: '2026-01-02T00:00:00+01:00',
    images: [],
    variants: [],
  };
}

function serve(pages: Record<number, number>): number[] {
  const requested: number[] = [];
  server.use(
    http.get(PRODUCTS, ({ request }) => {
      const url = new URL(request.url);
      const page = Number(url.searchParams.get('page'));
      requested.push(page);
      const count = pages[page] ?? 0;
      return HttpResponse.json({
        products: Array.from({ length: count }, (_, i) => product(page * 100 + i)),
      });
    }),
  );
  return requested;
}

const newClient = (extra: Partial<ConstructorParameters<typeof ShopifyClient>[0]> = {}) => {
  const delays: number[] = [];
  const client = new ShopifyClient({
    baseUrl: BASE_URL,
    sleep: async (ms) => {
      delays.push(ms);
    },
    ...extra,
  });
  return { client, delays };
};

describe('ShopifyClient.pages', () => {
  it('walks pages until a short one, pausing 3 s between them by default', async () => {
    const requested = serve({ 1: 2, 2: 2, 3: 1 });
    const { client, delays } = newClient();

    const sizes: number[] = [];
    for await (const page of client.pages({ limit: 2 })) {
      sizes.push(page.items.length);
    }

    expect(requested).toEqual([1, 2, 3]);
    expect(sizes).toEqual([2, 2, 1]);
    expect(delays).toEqual([3000, 3000]);
  });

  it('stops on an empty page without yielding it', async () => {
    const requested = serve({ 1: 2, 2: 0 });
    const { client } = newClient();

    const pages = [];
    for await (const page of client.pages({ limit: 2 })) {
      pages.push(page);
    }

    expect(requested).toEqual([1, 2]);
    expect(pages).toHaveLength(1);
  });

  it('honors startPage, maxPages and a pageDelayMs range', async () => {
    const requested = serve({ 4: 2, 5: 2, 6: 2 });
    const { client, delays } = newClient({ random: () => 0.5, pageDelayMs: [1000, 2000] });

    for await (const _ of client.pages({ limit: 2, startPage: 4, maxPages: 2 })) {
    }

    expect(requested).toEqual([4, 5]);
    expect(delays).toEqual([1500]);
  });

  it('lets the call override the delay', async () => {
    serve({ 1: 1, 2: 1 });
    const { client, delays } = newClient();

    for await (const _ of client.pages({ limit: 1, maxPages: 2, pageDelayMs: 7 })) {
    }

    expect(delays).toEqual([7]);
  });

  it('rejects invalid limit and startPage', async () => {
    const { client } = newClient();

    await expect(client.pages({ limit: 0 }).next()).rejects.toThrow(RangeError);
    await expect(client.pages({ limit: 251 }).next()).rejects.toThrow(RangeError);
    await expect(client.pages({ startPage: 0 }).next()).rejects.toThrow(RangeError);
  });

  it('stops when the signal aborts', async () => {
    serve({ 1: 1, 2: 1 });
    const { client } = newClient();
    const controller = new AbortController();

    const pages = client.pages({ limit: 1, signal: controller.signal });
    await pages.next();
    controller.abort(new Error('stop'));

    await expect(pages.next()).rejects.toThrow('stop');
  });
});

describe('ShopifyClient.products', () => {
  it('flattens the pages and parses real products', async () => {
    server.use(
      http.get(PRODUCTS, () => HttpResponse.json(JSON.parse(fixture('products-page.json')))),
    );
    const { client } = newClient();

    const items: Product[] = [];
    for await (const item of client.products()) {
      items.push(item);
    }

    expect(items.map((p) => p.handle)).toEqual([
      'z6026ab-abito-in-raso',
      'b6e214ab-abito-midi-aderente',
      'z5a260ma-maglia-lurex',
    ]);
    expect(items[0]?.images[0]?.version).toBe('1778034954');
  });

  it('returns nothing for an empty catalog', async () => {
    server.use(
      http.get(PRODUCTS, () => HttpResponse.json(JSON.parse(fixture('products-empty.json')))),
    );
    const { client } = newClient();

    const items = [];
    for await (const item of client.products()) {
      items.push(item);
    }

    expect(items).toEqual([]);
  });
});

describe('ShopifyClient with Byparr', () => {
  it('builds a ByparrSolver from byparrUrl and clears the challenge once', async () => {
    let solves = 0;
    server.use(
      http.get(PRODUCTS, ({ request }) =>
        request.headers.get('cookie')
          ? HttpResponse.json({ products: [product(1)] })
          : new HttpResponse(fixture('challenge-403.html'), {
              status: 403,
              headers: { 'cf-mitigated': 'challenge' },
            }),
      ),
      http.post(`${BYPARR_URL}/v1`, () => {
        solves += 1;
        return HttpResponse.json({
          status: 'ok',
          solution: {
            status: 200,
            response: '<html></html>',
            userAgent: 'UA/1',
            cookies: [{ name: '_shopify_essential', value: 'x' }],
          },
        });
      }),
    );
    const { client } = newClient({ byparrUrl: BYPARR_URL });

    const first = await client.pages().next();
    const second = await client.pages().next();

    expect(first.value?.items).toHaveLength(1);
    expect(second.value?.items).toHaveLength(1);
    expect(solves).toBe(1);
  });
});

describe('ShopifyClient.getProduct / downloadImage', () => {
  it('fetches a product by handle', async () => {
    server.use(
      http.get(`${BASE_URL}/products/z6026ab-abito-in-raso.json`, () =>
        HttpResponse.json(JSON.parse(fixture('product-single.json'))),
      ),
    );
    const { client } = newClient();

    const item = await client.getProduct('z6026ab-abito-in-raso');

    expect(item.id).toBe(10466659402075);
  });

  it('downloads an image given as object or URL, applying maxDownloadBytes', async () => {
    const src = 'https://cdn.shopify.com/s/files/1/0/files/a.jpg?v=1';
    server.use(
      http.get(src.split('?')[0] as string, () => new HttpResponse(new Uint8Array([1, 2, 3, 4]))),
    );
    const { client } = newClient({ maxDownloadBytes: 3 });
    const { client: roomy } = newClient();

    await expect(client.downloadImage(src)).rejects.toThrow(/exceeds the 3-byte/);
    await expect(roomy.downloadImage(src).then((b) => b.byteLength)).resolves.toBe(4);
    const image = { src } as Parameters<typeof roomy.downloadImage>[0];
    await expect(roomy.downloadImage(image)).resolves.toHaveLength(4);
  });
});
