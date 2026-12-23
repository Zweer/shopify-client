import { HttpError, ParseError, ProductNotFoundError } from './errors.js';
import type { HttpClient } from './http.js';
import { parseImageUrl } from './images.js';
import type {
  Product,
  ProductImage,
  ProductOption,
  ProductsPage,
  ProductVariant,
} from './types.js';

/** Highest `limit` Shopify accepts on `/products.json`. */
export const MAX_PAGE_SIZE = 250;

export interface RawImage {
  id: number;
  product_id: number;
  position: number;
  src: string;
  width: number;
  height: number;
  alt?: string | null;
  variant_ids?: number[];
  created_at: string;
  updated_at: string;
}

export interface RawVariant {
  id: number;
  title: string;
  sku?: string | null;
  price: string;
  compare_at_price?: string | null;
  available?: boolean;
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
  position: number;
  image_id?: number | null;
  featured_image?: { id: number } | null;
  barcode?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RawProduct {
  id: number;
  title: string;
  handle: string;
  body_html?: string | null;
  vendor?: string;
  product_type?: string;
  /** An array on `/products.json`, a comma-separated string on `/products/<handle>.json`. */
  tags?: string[] | string;
  created_at: string;
  updated_at: string;
  published_at?: string | null;
  options?: ProductOption[];
  variants?: RawVariant[];
  images?: RawImage[];
}

function mapImage(raw: RawImage): ProductImage {
  return {
    id: raw.id,
    productId: raw.product_id,
    position: raw.position,
    src: raw.src,
    version: parseImageUrl(raw.src).version,
    width: raw.width,
    height: raw.height,
    alt: raw.alt || null,
    variantIds: raw.variant_ids ?? [],
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

function mapVariant(raw: RawVariant): ProductVariant {
  return {
    id: raw.id,
    title: raw.title,
    sku: raw.sku || null,
    price: raw.price,
    compareAtPrice: raw.compare_at_price ?? null,
    available: raw.available ?? null,
    option1: raw.option1 ?? null,
    option2: raw.option2 ?? null,
    option3: raw.option3 ?? null,
    position: raw.position,
    imageId: raw.image_id ?? raw.featured_image?.id ?? null,
    barcode: raw.barcode || null,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

/**
 * Convert a raw storefront product to a {@link Product}.
 *
 * @param raw - A product object from `/products.json` or `/products/<handle>.json`.
 * @param baseUrl - Shop root, used to build {@link Product.url}.
 */
export function parseProduct(raw: RawProduct, baseUrl: string): Product {
  const tags =
    typeof raw.tags === 'string'
      ? raw.tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean)
      : (raw.tags ?? []);
  return {
    id: raw.id,
    title: raw.title,
    handle: raw.handle,
    url: `${baseUrl.replace(/\/+$/, '')}/products/${raw.handle}`,
    bodyHtml: raw.body_html ?? '',
    vendor: raw.vendor ?? '',
    productType: raw.product_type ?? '',
    tags,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    publishedAt: raw.published_at ?? null,
    options: raw.options ?? [],
    variants: (raw.variants ?? []).map(mapVariant),
    images: (raw.images ?? []).map(mapImage),
  };
}

/**
 * Fetch one page of `/products.json`.
 *
 * @param http - The shop's HTTP client.
 * @param page - 1-based page number.
 * @param limit - Products per page, 1 to 250.
 * @throws {ParseError} When the body has no `products` array.
 */
export async function fetchProductsPage(
  http: HttpClient,
  page: number,
  limit: number,
): Promise<ProductsPage> {
  const path = `/products.json?limit=${limit}&page=${page}`;
  const body = await http.getJson<{ products?: RawProduct[] }>(path);
  if (!Array.isArray(body?.products)) {
    throw new ParseError(`${http.baseUrl}${path}`, 'missing "products" array');
  }
  const items = body.products.map((raw) => parseProduct(raw, http.baseUrl));
  return { page, items, hasNext: items.length >= limit };
}

/**
 * Fetch one product by handle from `/products/<handle>.json`.
 *
 * @throws {ProductNotFoundError} On `404`.
 * @throws {ParseError} When the body has no `product` object.
 */
export async function fetchProduct(http: HttpClient, handle: string): Promise<Product> {
  const path = `/products/${encodeURIComponent(handle)}.json`;
  let body: { product?: RawProduct };
  try {
    body = await http.getJson<{ product?: RawProduct }>(path);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new ProductNotFoundError(handle);
    }
    throw error;
  }
  if (typeof body?.product !== 'object' || body.product === null) {
    throw new ParseError(`${http.baseUrl}${path}`, 'missing "product" object');
  }
  return parseProduct(body.product, http.baseUrl);
}
