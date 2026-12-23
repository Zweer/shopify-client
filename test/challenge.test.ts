import { describe, expect, it } from 'vitest';

import { isChallengePage, isCloudflareChallenge } from '../lib/challenge.js';
import { fixture } from './setup.js';

describe('isCloudflareChallenge', () => {
  it('detects the interstitial body on 403, 429 and 503', () => {
    const body = fixture('challenge-403.html');

    expect(isCloudflareChallenge(403, {}, body)).toBe(true);
    expect(isCloudflareChallenge(429, {}, body)).toBe(true);
    expect(isCloudflareChallenge(503, {}, body)).toBe(true);
  });

  it('detects the older "Just a moment..." title', () => {
    expect(isCloudflareChallenge(403, {}, '<html><title>Just a moment...</title>')).toBe(true);
  });

  it('detects the cf-mitigated header without a body', () => {
    expect(isCloudflareChallenge(403, { 'cf-mitigated': 'challenge' })).toBe(true);
  });

  it('ignores normal statuses and unrelated errors', () => {
    expect(isCloudflareChallenge(200, {}, '<title>Just a moment')).toBe(false);
    expect(isCloudflareChallenge(403, {}, 'Forbidden')).toBe(false);
    expect(isCloudflareChallenge(429, {})).toBe(false);
  });
});

describe('isChallengePage', () => {
  it('tells the interstitial from a real page', () => {
    expect(isChallengePage(fixture('challenge-403.html'))).toBe(true);
    expect(isChallengePage('<html><title>Just a moment...</title>')).toBe(true);
    expect(isChallengePage('<html><title>Zuiki</title><body>ciao</body>')).toBe(false);
    expect(isChallengePage('{"products":[]}')).toBe(false);
  });
});
