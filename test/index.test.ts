import { describe, expect, it } from 'vitest';

import * as api from '../lib/index.js';

describe('public API', () => {
  it('exports the client, solver, helpers and every typed error', () => {
    for (const name of [
      'ShopifyClient',
      'ByparrSolver',
      'HttpClient',
      'downloadImage',
      'parseImageUrl',
      'fetchProductsPage',
      'fetchProduct',
      'parseProduct',
      'isCloudflareChallenge',
      'isChallengePage',
      'DEFAULT_USER_AGENT',
      'MAX_PAGE_SIZE',
    ]) {
      expect(api, name).toHaveProperty(name);
    }
    for (const error of [
      api.ChallengeError,
      api.RateLimitError,
      api.ProductNotFoundError,
      api.HttpError,
      api.ParseError,
      api.ImageTooLargeError,
      api.ImageNotFoundError,
    ]) {
      expect(new error('x', 1, 2)).toBeInstanceOf(api.ShopifyError);
    }
  });
});
