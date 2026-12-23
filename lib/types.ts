/** One image of a product, in full resolution (Shopify serves the uploaded original). */
export interface ProductImage {
  /** Shopify image id. A replaced image gets a new id. */
  id: number;
  productId: number;
  /** 1-based position in the product gallery. */
  position: number;
  /** CDN URL as the storefront returns it, query string included. */
  src: string;
  /** The `v` query parameter of {@link ProductImage.src}: it changes when the file is replaced in place. */
  version: string | null;
  /** Original pixel width. */
  width: number;
  /** Original pixel height. */
  height: number;
  /** Alt text, when the storefront exposes it. */
  alt: string | null;
  /** Variants that show this image. */
  variantIds: number[];
  createdAt: string;
  updatedAt: string;
}

/** One purchasable variant of a product. */
export interface ProductVariant {
  id: number;
  title: string;
  sku: string | null;
  /** Decimal price as a string, e.g. `9.95`. */
  price: string;
  compareAtPrice: string | null;
  /** In stock; `null` when the endpoint does not report it (`/products/<handle>.json`). */
  available: boolean | null;
  option1: string | null;
  option2: string | null;
  option3: string | null;
  position: number;
  /** Id of the image tied to this variant, if any. */
  imageId: number | null;
  barcode: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A product option such as `Taglia` with its values. */
export interface ProductOption {
  name: string;
  position: number;
  values: string[];
}

/** A product of a Shopify storefront. */
export interface Product {
  id: number;
  title: string;
  /** URL handle, unique per shop. */
  handle: string;
  /** Public page of the product. */
  url: string;
  /** Description as HTML. */
  bodyHtml: string;
  vendor: string;
  productType: string;
  tags: string[];
  /** ISO 8601 with offset. */
  createdAt: string;
  /** ISO 8601. Also moves on stock and price changes, not only on content edits. */
  updatedAt: string;
  publishedAt: string | null;
  options: ProductOption[];
  variants: ProductVariant[];
  images: ProductImage[];
}

/** One page of `/products.json`. */
export interface ProductsPage {
  /** 1-based page number. */
  page: number;
  items: Product[];
  /** `true` when the page was full, so a next page may exist. */
  hasNext: boolean;
}

/** The parts of a CDN image URL that matter for archiving. */
export interface ParsedImageUrl {
  /** URL without the query string. */
  url: string;
  /** File name, e.g. `181239-Abito-in-raso.jpg`. */
  filename: string;
  /** The `v` query parameter, or `null`. */
  version: string | null;
}
