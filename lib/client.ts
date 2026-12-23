import { ByparrSolver } from './byparr.js';
import { HttpClient, type HttpClientOptions } from './http.js';
import { type DownloadOptions, downloadImage } from './images.js';
import { fetchProduct, fetchProductsPage, MAX_PAGE_SIZE } from './products.js';
import type { Product, ProductImage, ProductsPage } from './types.js';

/** Options accepted by {@link ShopifyClient}. */
export interface ShopifyClientOptions extends HttpClientOptions {
  /**
   * Convenience: build a `ByparrSolver` for this URL. Used only when `solver`
   * is not given. Without any solver a Cloudflare-protected shop fails with a
   * `ChallengeError`; a shop without protection works as is.
   */
  byparrUrl?: string;
  /** With `byparrUrl`: pass `blockMedia` to the built `ByparrSolver`. Defaults to `false`. */
  byparrBlockMedia?: boolean;
  /**
   * Pause between pages while iterating, in ms: a fixed number, or a
   * `[min, max]` range picked at random. Defaults to `3000`.
   */
  pageDelayMs?: number | readonly [number, number];
  /** Per-download size cap in bytes. Defaults to 100 MiB. */
  maxDownloadBytes?: number;
  /** Injectable random source in `[0, 1)`, mainly for tests. */
  random?: () => number;
}

/** Options for {@link ShopifyClient.pages} and {@link ShopifyClient.products}. */
export interface IterateOptions {
  /** Products per page, 1 to 250. Defaults to 250. */
  limit?: number;
  /** First page to fetch, 1-based. Defaults to 1. */
  startPage?: number;
  /** Stop after this many pages. */
  maxPages?: number;
  /** Override the client's default pause between pages. */
  pageDelayMs?: number | readonly [number, number];
  /** Abort the iteration (checked between pages). */
  signal?: AbortSignal;
}

const DEFAULT_PAGE_DELAY_MS = 3_000;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * High-level facade for one Shopify storefront.
 *
 * @example
 * ```ts
 * const client = new ShopifyClient({
 *   baseUrl: 'https://www.zuiki.it',
 *   byparrUrl: 'http://localhost:8191',
 * });
 * for await (const product of client.products()) {
 *   for (const image of product.images) {
 *     const bytes = await client.downloadImage(image);
 *   }
 * }
 * ```
 */
export class ShopifyClient {
  readonly http: HttpClient;
  private readonly pageDelayMs: number | readonly [number, number];
  private readonly maxDownloadBytes?: number;
  private readonly fetchImpl?: typeof fetch;
  private readonly random: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: ShopifyClientOptions) {
    const solver =
      options.solver ??
      (options.byparrUrl
        ? new ByparrSolver({
            baseUrl: options.byparrUrl,
            blockMedia: options.byparrBlockMedia,
            fetch: options.fetch,
          })
        : undefined);
    this.http = new HttpClient({ ...options, solver });
    this.pageDelayMs = options.pageDelayMs ?? DEFAULT_PAGE_DELAY_MS;
    this.maxDownloadBytes = options.maxDownloadBytes;
    this.fetchImpl = options.fetch;
    this.random = options.random ?? Math.random;
    this.sleep = options.sleep ?? defaultSleep;
  }

  /**
   * Iterate the pages of `/products.json`, pausing between them. Stops after
   * the first page shorter than `limit`.
   *
   * Products are listed in a stable order, but the catalog can change while a
   * long crawl runs: a product may then appear on two pages, or be missed.
   * Deduplicate by `Product.id` and rerun later when exactness matters.
   */
  async *pages(options: IterateOptions = {}): AsyncGenerator<ProductsPage> {
    const limit = options.limit ?? MAX_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
      throw new RangeError(`limit must be an integer from 1 to ${MAX_PAGE_SIZE}`);
    }
    let page = options.startPage ?? 1;
    if (!Number.isInteger(page) || page < 1) {
      throw new RangeError('startPage must be an integer >= 1');
    }
    const delay = options.pageDelayMs ?? this.pageDelayMs;
    let fetched = 0;
    while (options.maxPages === undefined || fetched < options.maxPages) {
      options.signal?.throwIfAborted();
      if (fetched > 0) {
        await this.sleep(this.pickDelay(delay));
        options.signal?.throwIfAborted();
      }
      const result = await fetchProductsPage(this.http, page, limit);
      fetched += 1;
      page += 1;
      if (result.items.length > 0) {
        yield result;
      }
      if (!result.hasNext) {
        return;
      }
    }
  }

  /** Iterate every product, page after page. See {@link ShopifyClient.pages}. */
  async *products(options: IterateOptions = {}): AsyncGenerator<Product> {
    for await (const page of this.pages(options)) {
      yield* page.items;
    }
  }

  /**
   * Fetch one product by handle.
   *
   * @throws {ProductNotFoundError} When the handle does not exist.
   */
  getProduct(handle: string): Promise<Product> {
    return fetchProduct(this.http, handle);
  }

  /**
   * Download an image from the CDN (no solver involved).
   *
   * @param image - A product image, or its `src` URL.
   */
  downloadImage(image: ProductImage | string, options: DownloadOptions = {}): Promise<Uint8Array> {
    return downloadImage(typeof image === 'string' ? image : image.src, {
      maxBytes: this.maxDownloadBytes,
      fetch: this.fetchImpl,
      ...options,
    });
  }

  private pickDelay(delay: number | readonly [number, number]): number {
    if (typeof delay === 'number') {
      return delay;
    }
    const [min, max] = delay;
    return Math.round(min + this.random() * (max - min));
  }
}
