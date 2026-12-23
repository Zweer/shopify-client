/** Titles of the Cloudflare interstitial: "Just a moment..." and "Verifying your connection...". */
const CHALLENGE_TITLE = /<title>\s*(?:Just a moment|Verifying your connection)/i;

/**
 * Detect a Cloudflare anti-bot interstitial from a response status and body.
 * Cloudflare answers `403` (managed challenge) or `429` (rate limit) with an
 * interstitial page ("Just a moment..." or "Verifying your connection..."), or sets the `cf-mitigated: challenge` header.
 *
 * @param status - HTTP status of the response.
 * @param headers - Lower-cased response headers.
 * @param body - The response body, if available.
 * @returns `true` when the response is a Cloudflare challenge.
 */
export function isCloudflareChallenge(
  status: number,
  headers: Record<string, string>,
  body?: string,
): boolean {
  if (status !== 403 && status !== 429 && status !== 503) {
    return false;
  }
  if (headers['cf-mitigated']) {
    return true;
  }
  return Boolean(body && CHALLENGE_TITLE.test(body));
}

/**
 * Is this HTML the Cloudflare "Just a moment..." interstitial (as opposed to a
 * real page)? Used on pages a solver returned with a `200`.
 */
export function isChallengePage(body: string): boolean {
  return CHALLENGE_TITLE.test(body);
}
