import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { HttpClient } from '../lib/http.js';
import { fetchProduct, fetchProductsPage, parseProduct } from '../lib/products.js';
import { BASE_URL, fixture, server } from './setup.js';

const page = () => JSON.parse(fixture('products-page.json'));

describe('parseProduct', () => {
  it('maps a /products.json product to camelCase fields', () => {
    const [raw] = page().products;

    const product = parseProduct(raw, `${BASE_URL}/`);

    expect(product).toMatchObject({
      id: 10466659402075,
      title: 'Abito in raso',
      handle: 'z6026ab-abito-in-raso',
      url: `${BASE_URL}/products/z6026ab-abito-in-raso`,
      vendor: 'Zuiki',
      productType: 'Abito',
      createdAt: '2026-05-05T16:59:22+02:00',
      publishedAt: '2026-12-23T14:09:56+01:00',
    });
    expect(product.tags).toContain('Colore_Nero');
    expect(product.bodyHtml).toContain('Abito lungo in raso');
    expect(product.images).toHaveLength(4);
    expect(product.images[0]).toMatchObject({
      id: 72263457669467,
      productId: 10466659402075,
      position: 1,
      version: '1778034954',
      width: 992,
      height: 1150,
      alt: null,
      variantIds: [52919181836635, 52919181869403, 52919181902171],
    });
    expect(product.images[0]?.src).toMatch(/^https:\/\/cdn\.shopify\.com\/.*\?v=1778034954$/);
    expect(product.variants[0]).toMatchObject({
      id: 52919181836635,
      sku: 'Z6026AB',
      price: '9.95',
      compareAtPrice: '19.95',
      available: false,
      option1: 'Nero',
      option2: 'S',
      option3: null,
      imageId: 72263457669467,
    });
    expect(product.options.map((option) => option.name)).toEqual(['Colore', 'Taglia']);
  });

  it('splits the comma-separated tags of /products/<handle>.json and reads image_id', () => {
    const { product: raw } = JSON.parse(fixture('product-single.json'));

    const product = parseProduct(raw, BASE_URL);

    expect(Array.isArray(raw.tags)).toBe(false);
    expect(product.tags.length).toBeGreaterThan(3);
    expect(product.tags.every((tag) => tag === tag.trim() && tag !== '')).toBe(true);
    expect(product.variants[0]?.available).toBeNull();
    expect(product.variants[0]?.imageId).toBe(raw.variants[0].image_id);
  });

  it('tolerates missing optional fields', () => {
    const product = parseProduct(
      {
        id: 1,
        title: 'T',
        handle: 'h',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      BASE_URL,
    );

    expect(product).toMatchObject({
      bodyHtml: '',
      vendor: '',
      productType: '',
      tags: [],
      publishedAt: null,
      options: [],
      variants: [],
      images: [],
    });
  });
});

describe('fetchProductsPage', () => {
  it('requests limit and page, and flags a full page as having a next one', async () => {
    let url: URL | undefined;
    server.use(
      http.get(`${BASE_URL}/products.json`, ({ request }) => {
        url = new URL(request.url);
        return HttpResponse.json(page());
      }),
    );

    const result = await fetchProductsPage(new HttpClient({ baseUrl: BASE_URL }), 2, 3);

    expect(url?.searchParams.get('limit')).toBe('3');
    expect(url?.searchParams.get('page')).toBe('2');
    expect(result.page).toBe(2);
    expect(result.items).toHaveLength(3);
    expect(result.hasNext).toBe(true);
  });

  it('marks a short page as the last one', async () => {
    server.use(http.get(`${BASE_URL}/products.json`, () => HttpResponse.json(page())));

    const result = await fetchProductsPage(new HttpClient({ baseUrl: BASE_URL }), 1, 250);

    expect(result.hasNext).toBe(false);
  });

  it('throws ParseError when the body has no products array', async () => {
    server.use(http.get(`${BASE_URL}/products.json`, () => HttpResponse.json({ nope: 1 })));

    await expect(fetchProductsPage(new HttpClient({ baseUrl: BASE_URL }), 1, 250)).rejects.toThrow(
      /products/,
    );
  });
});

describe('fetchProduct', () => {
  it('reads /products/<handle>.json', async () => {
    server.use(
      http.get(`${BASE_URL}/products/z6026ab-abito-in-raso.json`, () =>
        HttpResponse.json(JSON.parse(fixture('product-single.json'))),
      ),
    );

    const product = await fetchProduct(
      new HttpClient({ baseUrl: BASE_URL }),
      'z6026ab-abito-in-raso',
    );

    expect(product.handle).toBe('z6026ab-abito-in-raso');
    expect(product.images.length).toBeGreaterThan(0);
  });

  it('maps a 404 to ProductNotFoundError', async () => {
    server.use(
      http.get(`${BASE_URL}/products/missing.json`, () => new HttpResponse(null, { status: 404 })),
    );

    await expect(fetchProduct(new HttpClient({ baseUrl: BASE_URL }), 'missing')).rejects.toThrow(
      /Product not found: missing/,
    );
  });

  it('throws ParseError when the body has no product', async () => {
    server.use(http.get(`${BASE_URL}/products/x.json`, () => HttpResponse.json({})));

    await expect(fetchProduct(new HttpClient({ baseUrl: BASE_URL }), 'x')).rejects.toThrow(
      /product/,
    );
  });

  it('passes other HTTP failures through', async () => {
    server.use(
      http.get(`${BASE_URL}/products/y.json`, () => new HttpResponse(null, { status: 403 })),
    );

    await expect(fetchProduct(new HttpClient({ baseUrl: BASE_URL }), 'y')).rejects.toThrow(
      /HTTP 403/,
    );
  });
});
