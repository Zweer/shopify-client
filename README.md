# @zweer/shopify-client

TypeScript client for public [Shopify](https://www.shopify.com) storefronts. It pages through `/products.json`, maps every product (title, handle, tags, variants, prices, dates, description) with its full-resolution images, and downloads the images from the Shopify CDN. A Cloudflare solver hook ([Byparr](https://github.com/ThePhaseless/Byparr)) is built in for shops that sit behind a challenge.

> **Unofficial.** Not affiliated with Shopify. It reads only the public storefront endpoints (no Admin API, no login). Use it on shops you are allowed to archive; all images belong to their owners.

## Install

```bash
npm install @zweer/shopify-client
```

Node.js 22 or later. No runtime dependencies.

## Usage

```ts
import { ShopifyClient } from '@zweer/shopify-client';

// byparrUrl is only needed when the shop is behind Cloudflare, see below.
const client = new ShopifyClient({
  baseUrl: 'https://www.zuiki.it',
  byparrUrl: 'http://localhost:8191',
});

// 1. Walk the whole catalog, 250 products per page, 3 s between pages.
for await (const product of client.products()) {
  // product: { id, title, handle, url, bodyHtml, vendor, productType, tags,
  //            createdAt, updatedAt, publishedAt, options, variants, images }

  for (const image of product.images) {
    // image: { id, position, src, version, width, height, alt, variantIds, ... }
    const bytes = await client.downloadImage(image); // straight from the CDN, no Byparr
  }
}
```

Page by page (to save progress, or to resume):

```ts
for await (const page of client.pages({ startPage: 3 })) {
  save(page.items);
  console.log(page.page, page.hasNext);
}
```

Other calls: `client.getProduct(handle)` (throws `ProductNotFoundError` on 404) and the helper `parseImageUrl(src)` (file name, URL without query, `v` version).

Iteration options: `limit` (1 to 250, default 250), `startPage`, `maxPages`, `pageDelayMs` (number or `[min, max]`), `signal` (AbortSignal).

### Client options

| Option             | Default     | Description                                              |
| ------------------ | ----------- | -------------------------------------------------------- |
| `baseUrl`          | required    | Shop root, e.g. `https://www.zuiki.it`.                  |
| `byparrUrl`        | none        | Builds a `ByparrSolver`. Or pass your own `solver`.      |
| `byparrBlockMedia` | `false`     | Byparr skips images, media, fonts (faster solves).       |
| `pageDelayMs`      | `3000`      | Pause between pages (a number or a random `[min, max]`). |
| `maxRetries`       | `3`         | Retries on `429`, challenge, 5xx, network errors.        |
| `retryBackoffMs`   | `5000`      | Backoff base, doubled each retry. `Retry-After` wins.    |
| `timeoutMs`        | `30000`     | Per-request timeout.                                     |
| `userAgent`        | Firefox 159 | Initial User-Agent (the solver's replaces it).           |
| `maxDownloadBytes` | 100 MiB     | Cap per image download.                                  |
| `fetch`, `sleep`   |             | Injection points for tests.                              |

`downloadImage(image, options)` also takes `retries` (default 2), `retryDelayMs` (1000) and `timeoutMs` (120000). Run downloads in parallel yourself: the CDN is not protected.

### Errors

All extend `ShopifyError`: `ChallengeError` (challenge not cleared, solver failed), `RateLimitError` (429 after the retries), `ProductNotFoundError`, `HttpError` (`status`, `url`), `ParseError` (not the expected JSON), `ImageNotFoundError` (CDN 404/410), `ImageTooLargeError`.

## How a shop behaves (verified 2026-12-23 on zuiki.it)

### Endpoints

- `GET /products.json?limit=250&page=N` returns `{ products: [...] }`. 250 is the cap (`limit=300` still returns 250). The last page is shorter, and a page past the end returns `{ "products": [] }`. zuiki.it has 1,677 products in 7 pages. Only published products are listed.
- `GET /products/<handle>.json` returns `{ product }`; an unknown handle is `404`.
- The product order is stable but the catalog can change during a long crawl, so a product may show up twice or be missed. Deduplicate by `id`.
- `tags` is an array on `/products.json` and a comma-separated string on `/products/<handle>.json`; the client always returns an array. `variants[].available` exists only on `/products.json`, `variants[].image_id` only on `/products/<handle>.json`.
- Not covered on purpose: `/collections.json` and `/collections/<handle>/products.json`. A product lists no collections itself, and one product sits in many collections.

### Images

- `images[].src` is the original upload: `https://cdn.shopify.com/s/files/1/<shop>/files/<name>.jpg?v=<stamp>`. On zuiki.it that is 992x1150 for most files and up to about 2600 px, 13 images per product on average (18 max). `width=` and `_<size>x` parameters can only shrink it; `&width=2400` returned the identical file.
- A replaced image gets a **new `id`**. The same file replaced in place keeps its `id` and changes `?v=`. To keep both versions, key a file on `id` + `version`.
- `updated_at` of a product also moves on stock and price changes, so it is only a hint that something changed.
- The CDN needs no cookies, no solver and no special header.

### Cloudflare

| Request                                    | Observed                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `/products.json` with curl or Node `fetch` | **403**, `cf-mitigated: challenge`, page "Verifying your connection..." (zuiki.it)                                   |
| the same, after one Byparr load            | Byparr returns Shopify cookies (`_shopify_essential`, ...). Replayed on a plain `fetch` with **any** User-Agent: 200 |
| Byparr loading the JSON URL                | 200, the JSON inside a `<pre>`; the client reads it directly, no second request                                      |
| `cdn.shopify.com` images                   | 200, nothing needed                                                                                                  |

So Byparr costs one browser load per session, not per page. Run it one request at a time (the solver call is serialized by the client). If the cookies are rejected later, the client solves again.

A shop with no Cloudflare in front needs no solver at all.

## Development

```bash
npm install
npm run lint
npm test
npm run build
SHOPIFY_URL=https://www.zuiki.it BYPARR_URL=http://localhost:8191 npm run test:e2e   # live, read-only
```

`docker compose -f docker-compose.byparr.yml up -d` starts Byparr on `:8191`.

## License

MIT
