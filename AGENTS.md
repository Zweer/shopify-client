# AGENTS.md — shopify-client

Universal steering file for AI agents working on this project.

## Project Identity

**shopify-client** is a TypeScript library for public Shopify storefronts. It pages through `/products.json`, maps products (title, handle, tags, variants, prices, dates) and their full-resolution images, and downloads the images from the Shopify CDN. It uses only the public storefront endpoints; there is no Admin API and no login.

> **Unofficial.** Not affiliated with Shopify. Use it on shops you are allowed to archive. All images belong to their owners.

## Stack

- **Language:** TypeScript (strict, ES modules)
- **Runtime:** Node.js 22+
- **HTTP:** native `fetch` for the JSON endpoints and the CDN
- **Testing:** Vitest + MSW, real fixtures in `test/fixtures`
- **Build:** tsdown
- **Lint/Format:** Biome
- **Package:** `@zweer/shopify-client` (npm)
- **Anti-bot:** some shops sit behind Cloudflare. An injectable `ChallengeSolver` (bundled `ByparrSolver`) obtains the session cookies once; they are replayed on plain requests.

## Library Structure

```
lib/
├── index.ts      # Public barrel
├── client.ts     # ShopifyClient facade
├── http.ts       # HttpClient: GETs with session cookies, backoff, solve + reuse
├── solver.ts     # ChallengeSolver / SolvedSession
├── byparr.ts     # ByparrSolver
├── challenge.ts  # Cloudflare interstitial detection
├── products.ts   # /products.json pages, /products/<handle>.json, raw -> Product
├── images.ts     # CDN URL parsing and download
├── errors.ts     # typed errors
└── types.ts
```

`docker-compose.byparr.yml` starts Byparr on `:8191`; `scripts/e2e.ts` is the live smoke test (`npm run test:e2e`).

## Domain Quirks (must-know)

Full details in `README.md`.

- **Cloudflare in front of the shop:** on zuiki.it a plain GET of `/products.json` is `403` (`cf-mitigated: challenge`). One Byparr load returns Shopify session cookies (`_shopify_essential`, ...); replaying them on a plain request, with any User-Agent, gets `200`. Byparr returns the JSON inside a `<pre>`.
- **Pagination:** `?limit=250&page=N`, 250 is the maximum. A page shorter than `limit` is the last one; an empty page also ends the list.
- **`tags`:** an array on `/products.json`, a comma-separated string on `/products/<handle>.json`.
- **Images:** `images[].src` is the original upload with a `?v=` stamp. `width=` and `_<size>x` can only shrink it. A replaced image has a new `id`; the same file replaced in place changes `?v=`.
- **`updated_at`** moves on stock and price changes too, so it is a hint, not proof, that images changed.
- **Variants:** `available` exists on `/products.json` only; `image_id` exists on `/products/<handle>.json` only.

## Conventions (Summary)

Full details in `.kiro/steering/`.

- TypeScript strict, no `any`, explicit return types on exports
- ES modules with `.js` extensions in imports, no default exports
- Biome for lint and format (not ESLint/Prettier)
- Vitest for tests (AAA pattern), no secrets in fixtures
- Conventional commits + gitmoji (text codes, not emoji)

## Interaction Rules

### Language

- **Conversation:** Italian
- **Code, comments, commits, docs:** English

### Git

- **NEVER commit, push, or create tags** unless the maintainer asks: prepare changes and suggest a commit message.

### Workflow Triggers

| Trigger        | Mode              | When                                                |
| -------------- | ----------------- | --------------------------------------------------- |
| `plan product` | Product Owner     | Starting a feature, vague requirements              |
| `plan eng`     | Tech Lead         | After product direction is set, before implementing |
| `code review`  | Paranoid Reviewer | After implementation, before committing             |
| `ship prep`    | Release Engineer  | Final checklist before commit                       |

Details for each mode in `.kiro/steering/`.
