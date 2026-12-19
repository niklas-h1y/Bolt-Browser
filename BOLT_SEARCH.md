# Bolt Search service

Bolt Search is an independent search service. It does not proxy Google or DuckDuckGo. Its result set comes from pages that Bolt's crawler has fetched and stored in Bolt's own index; ranking is computed by Bolt's BM25-style index.

## Run locally

Requires Node.js 22 or newer.

```sh
BOLT_SEARCH_ADMIN_TOKEN="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")" npm run search:server
```

The service listens on port 8787 by default. For a persistent container deployment, set `BOLT_SEARCH_ADMIN_TOKEN` and run `docker compose -f compose.search.yml up -d --build`. It binds to `127.0.0.1` by default; place it behind an HTTPS reverse proxy for public access. Set `BOLT_SEARCH_BIND=0.0.0.0` only when another container or host-facing proxy must reach it. Configure `BOLT_SEARCH_PORT` to change it and `BOLT_SEARCH_ADMIN_TOKEN` to set the crawler administration secret. The index is stored at `data/bolt-search-index.json` by default; set `BOLT_SEARCH_DATA` to use another path.

## Connect Bolt Browser

Set `BOLT_SEARCH_API_URL` to the public HTTPS base URL of this service when launching Bolt Browser, or enter the base URL in the connection panel shown by Bolt Search when no service is configured. The browser saves that endpoint locally and shares it with BoltAI. Both query this Bolt API directly and reject responses that do not identify themselves as `engine: "Bolt"`. The service must be deployed and reachable before searches return results; there is deliberately no Google or DuckDuckGo fallback.

## API

- `GET /health` — service status and indexed page count.
- `GET /search?q=...` — search Bolt's own index. Returns `engine: "Bolt"` and ranked results.
- `POST /crawl` — enqueue a bounded crawl run. Requires `Authorization: Bearer <BOLT_SEARCH_ADMIN_TOKEN>` and JSON such as `{"seeds":["https://example.com/"]}`.

The crawler is intentionally conservative: it honors robots.txt allow/disallow rules, skips pages marked noindex, follows same-origin links only, limits crawl depth and page count, applies per-origin delays, caps HTML response size, rejects non-HTTP(S) URLs and private-network DNS answers, and blocks cross-origin redirects.

## Current scope

This is the first independent Bolt Search backend milestone, not a Google-scale index. The current crawler follows same-origin links from supplied seed URLs; it does not yet ingest the full web, parse sitemaps, schedule continuous recrawls, or provide distributed indexing. A public Bolt Search deployment and a configured browser API endpoint are required before desktop searches can use a shared global index.
