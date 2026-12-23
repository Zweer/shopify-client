import { HttpError, ImageNotFoundError, ImageTooLargeError } from './errors.js';
import type { ParsedImageUrl } from './types.js';

/** Options for {@link downloadImage}. */
export interface DownloadOptions {
  /** Abort with {@link ImageTooLargeError} above this size. Defaults to 100 MiB. */
  maxBytes?: number;
  /** Injectable fetch, mainly for testing. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Request timeout in ms. Defaults to 120000. */
  timeoutMs?: number;
  /** Retries on 429, 5xx and network errors. Defaults to 2. */
  retries?: number;
  /** Base delay between retries in ms, doubled each time. Defaults to 1000. */
  retryDelayMs?: number;
  /** Injectable sleep, mainly for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_MAX_BYTES = 100 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Split a Shopify CDN image URL into the part that identifies the file and its
 * `v` version stamp.
 *
 * @param src - A `ProductImage.src`.
 */
export function parseImageUrl(src: string): ParsedImageUrl {
  const parsed = new URL(src);
  const filename = decodeURIComponent(parsed.pathname.split('/').pop() ?? '');
  return {
    url: `${parsed.origin}${parsed.pathname}`,
    filename,
    version: parsed.searchParams.get('v'),
  };
}

/**
 * Download an image from the Shopify CDN. No login, cookies or Cloudflare
 * session are needed. The URL of `ProductImage.src` is already the original
 * upload: size parameters such as `width=` can only shrink it.
 *
 * @param src - A `ProductImage.src`.
 * @throws {ImageNotFoundError} On `404` / `410`.
 * @throws {ImageTooLargeError} When the file exceeds `maxBytes`.
 * @throws {HttpError} On any other non-2xx status, once retries are used.
 */
export async function downloadImage(
  src: string,
  options: DownloadOptions = {},
): Promise<Uint8Array> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const retries = options.retries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 1_000;
  const sleep = options.sleep ?? defaultSleep;

  for (let attempt = 0; ; attempt += 1) {
    const last = attempt >= retries;
    let response: Response;
    try {
      response = await fetchImpl(src, {
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (error) {
      if (last) {
        throw error;
      }
      await sleep(retryDelayMs * 2 ** attempt);
      continue;
    }

    if (response.status === 404 || response.status === 410) {
      throw new ImageNotFoundError(src);
    }
    if (response.status === 429 || response.status >= 500) {
      if (last) {
        throw new HttpError(response.status, src);
      }
      await sleep(retryDelayMs * 2 ** attempt);
      continue;
    }
    if (!response.ok) {
      throw new HttpError(response.status, src);
    }

    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ImageTooLargeError(src, maxBytes, declared);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new ImageTooLargeError(src, maxBytes, bytes.byteLength);
    }
    return bytes;
  }
}
