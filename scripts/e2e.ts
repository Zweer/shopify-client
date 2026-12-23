/**
 * Live smoke test against a real shop. Read-only: walks a few product pages and
 * downloads a few images into memory.
 *
 *   SHOPIFY_URL=https://www.zuiki.it BYPARR_URL=http://localhost:8191 npm run test:e2e
 */
import { ShopifyClient } from '../lib/index.js';

const baseUrl = process.env.SHOPIFY_URL ?? 'https://www.zuiki.it';
const byparrUrl = process.env.BYPARR_URL;
const pages = Number(process.env.SHOPIFY_E2E_PAGES ?? 2);
const imageCount = Number(process.env.SHOPIFY_E2E_IMAGES ?? 3);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }
}

function pass(name: string, detail: string): void {
  console.log(`ok  ${name}: ${detail}`);
}

const client = new ShopifyClient({ baseUrl, byparrUrl });

const seen = new Map<number, number>();
let pageCount = 0;
for await (const page of client.pages({ maxPages: pages, limit: 50 })) {
  pageCount += 1;
  assert(page.items.length > 0, 'page has no items');
  for (const product of page.items) {
    seen.set(product.id, product.images.length);
  }
}
assert(pageCount > 0, 'no pages walked');
pass('pagination', `${pageCount} page(s), ${seen.size} unique product(s)`);

const first = await client.products({ maxPages: 1, limit: 5 }).next();
assert(!first.done, 'no product returned');
const product = first.value;
assert(product.images.length > 0, 'first product has no images');
const again = await client.getProduct(product.handle);
assert(again.id === product.id, 'getProduct returned another product');
pass('getProduct', `${again.handle}: ${again.images.length} image(s)`);

for (const image of product.images.slice(0, imageCount)) {
  const bytes = await client.downloadImage(image);
  assert(bytes.byteLength > 1000, `image ${image.id} is suspiciously small`);
  pass('download', `${image.id} (${image.width}x${image.height}): ${bytes.byteLength} bytes`);
}
