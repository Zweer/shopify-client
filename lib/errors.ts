/** Base class for all errors thrown by the Shopify client. */
export class ShopifyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShopifyError';
  }
}

/**
 * Thrown when Cloudflare serves an anti-bot challenge that could not be
 * cleared, or when a configured {@link ChallengeSolver} (e.g. `ByparrSolver`)
 * fails.
 */
export class ChallengeError extends ShopifyError {
  constructor(
    message = 'Cloudflare challenge encountered: a ChallengeSolver (e.g. ByparrSolver) is required or failed',
    public readonly url?: string,
  ) {
    super(url ? `${message} (${url})` : message);
    this.name = 'ChallengeError';
  }
}

/** Thrown when the shop keeps answering `429 Too Many Requests` after all retries. Slow down (`pageDelayMs`). */
export class RateLimitError extends ShopifyError {
  constructor(public readonly url: string) {
    super(`Rate limited (HTTP 429): ${url}`);
    this.name = 'RateLimitError';
  }
}

/** Thrown when `/products/<handle>.json` answers 404: the product does not exist or is unpublished. */
export class ProductNotFoundError extends ShopifyError {
  constructor(public readonly handle: string) {
    super(`Product not found: ${handle}`);
    this.name = 'ProductNotFoundError';
  }
}

/** Thrown for unexpected, non-mapped HTTP failures. */
export class HttpError extends ShopifyError {
  constructor(
    public readonly status: number,
    public readonly url: string,
    message?: string,
  ) {
    super(message ?? `Unexpected HTTP ${status} (${url})`);
    this.name = 'HttpError';
  }
}

/** Thrown when a response is not the JSON the storefront should return. */
export class ParseError extends ShopifyError {
  constructor(
    public readonly url: string,
    public readonly bodySnippet: string,
  ) {
    super(`Could not parse response (${url}): ${bodySnippet}`);
    this.name = 'ParseError';
  }
}

/** Thrown when an image download exceeds the configured `maxBytes` cap. */
export class ImageTooLargeError extends ShopifyError {
  constructor(
    public readonly url: string,
    public readonly maxBytes: number,
    public readonly actualBytes: number,
  ) {
    super(`Image exceeds the ${maxBytes}-byte limit (got ${actualBytes}): ${url}`);
    this.name = 'ImageTooLargeError';
  }
}

/** Thrown when an image URL answers 404/410: the file was removed from the CDN. */
export class ImageNotFoundError extends ShopifyError {
  constructor(public readonly url: string) {
    super(`Image not found: ${url}`);
    this.name = 'ImageNotFoundError';
  }
}
