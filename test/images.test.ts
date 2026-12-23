import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { downloadImage, parseImageUrl } from '../lib/images.js';
import { server } from './setup.js';

const SRC =
  'https://cdn.shopify.com/s/files/1/0624/0642/6862/files/181239-Abito-in-raso--Abito-in-raso.jpg?v=1778034954';
const SRC_PATH = SRC.split('?')[0] as string;
const noSleep = async (): Promise<void> => {};

describe('parseImageUrl', () => {
  it('splits file name, version and the URL without the query', () => {
    expect(parseImageUrl(SRC)).toEqual({
      url: 'https://cdn.shopify.com/s/files/1/0624/0642/6862/files/181239-Abito-in-raso--Abito-in-raso.jpg',
      filename: '181239-Abito-in-raso--Abito-in-raso.jpg',
      version: '1778034954',
    });
  });

  it('returns a null version when there is none, and decodes the file name', () => {
    expect(parseImageUrl('https://cdn.shopify.com/s/files/1/a/files/Abito%20blu.jpg')).toEqual({
      url: 'https://cdn.shopify.com/s/files/1/a/files/Abito%20blu.jpg',
      filename: 'Abito blu.jpg',
      version: null,
    });
  });
});

describe('downloadImage', () => {
  it('returns the bytes', async () => {
    server.use(http.get(SRC_PATH, () => new HttpResponse(new Uint8Array([1, 2, 3]))));

    expect([...(await downloadImage(SRC))]).toEqual([1, 2, 3]);
  });

  it('throws ImageNotFoundError on 404 and 410 without retrying', async () => {
    let calls = 0;
    server.use(
      http.get(SRC_PATH, () => {
        calls += 1;
        return new HttpResponse(null, { status: calls === 1 ? 404 : 410 });
      }),
    );

    await expect(downloadImage(SRC, { sleep: noSleep })).rejects.toThrow(/Image not found/);
    await expect(downloadImage(SRC, { sleep: noSleep })).rejects.toThrow(/Image not found/);
    expect(calls).toBe(2);
  });

  it('retries 5xx and 429, then succeeds', async () => {
    const statuses = [503, 429];
    server.use(
      http.get(SRC_PATH, () => {
        const status = statuses.shift();
        return status ? new HttpResponse(null, { status }) : new HttpResponse(new Uint8Array([9]));
      }),
    );
    const delays: number[] = [];

    const bytes = await downloadImage(SRC, {
      retryDelayMs: 10,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    expect([...bytes]).toEqual([9]);
    expect(delays).toEqual([10, 20]);
  });

  it('gives up with HttpError after the retries', async () => {
    server.use(http.get(SRC_PATH, () => new HttpResponse(null, { status: 500 })));

    await expect(downloadImage(SRC, { retries: 1, sleep: noSleep })).rejects.toThrow(/HTTP 500/);
  });

  it('does not retry other client errors', async () => {
    server.use(http.get(SRC_PATH, () => new HttpResponse(null, { status: 403 })));

    await expect(downloadImage(SRC, { sleep: noSleep })).rejects.toThrow(/HTTP 403/);
  });

  it('retries network errors and rethrows the last one', async () => {
    server.use(http.get(SRC_PATH, () => HttpResponse.error()));

    await expect(downloadImage(SRC, { retries: 1, sleep: noSleep })).rejects.toThrow();
  });

  it('enforces maxBytes from content-length and from the body', async () => {
    server.use(
      http.get(
        SRC_PATH,
        () => new HttpResponse(new Uint8Array(10), { headers: { 'content-length': '10' } }),
      ),
    );
    await expect(downloadImage(SRC, { maxBytes: 5 })).rejects.toThrow(/exceeds the 5-byte/);

    await expect(
      downloadImage(SRC, { maxBytes: 5, fetch: async () => new Response(new Uint8Array(10)) }),
    ).rejects.toThrow(/exceeds/);
  });
});
