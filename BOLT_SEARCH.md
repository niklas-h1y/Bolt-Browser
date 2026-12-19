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
- `POST /crawl` — crawl supplied live-web seed URLs. Requires `Authorization: Bearer <BOLT_SEARCH_ADMIN_TOKEN>` and JSON such as `{"seeds":["https://example.com/"]}`.
- `POST /import/commoncrawl` — import archived HTML captures from the latest Common Crawl collection into Bolt's own index. Requires the same admin bearer token. Example: `{"patterns":["*.wikipedia.org/*","developer.mozilla.org/*"],"limit":25}`. Each pattern is capped at 100 captures; up to 10 patterns are accepted per import. The importer retrieves CDX records and uses byte-range requests to fetch only the corresponding WARC records.

The crawler is intentionally conservative: it honors robots.txt allow/disallow rules, skips pages marked noindex, follows same-origin links only, limits crawl depth and page count, applies per-origin delays, caps HTML response size, rejects non-HTTP(S) URLs and private-network DNS answers, and blocks cross-origin redirects.

## Current scope

This is an independent Bolt Search backend, not a Google-scale index. The Common Crawl importer bootstraps Bolt's index from archived HTML captures; it does not mirror the entire Common Crawl corpus. Imports are bounded and manually started through the authenticated endpoint. The live crawler can then follow same-origin links from supplied seed URLs. Continuous recrawls, distributed indexing and large-scale bulk ingestion remain future work. A public Bolt Search deployment and a configured browser API endpoint are required before desktop searches can use a shared global index.
