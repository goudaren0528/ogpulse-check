# ogpulse-check

Lightweight, dependency-free Open Graph checks for CI. Catch broken previews before a deploy instead of after a link is shared.

Online interactive debugger: **https://ogpulse.xyz**

## What it checks

- `og:image` presence and absolute URL requirements.
- Real image bytes with a `Range: bytes=0-65535` header sniff, falling back to a bounded full fetch when a server ignores Range or sends a header block beyond 64 KiB.
- Actual PNG, JPEG, GIF, and WebP dimensions plus byte size, with the same 300 KiB OGPulse target and 5 MB hard error used on ogpulse.xyz.
- `og:image:width` / `og:image:height` declarations that disagree with the real file.
- HTTP status and redirect count.
- Title, description, and `twitter:card` basics.
- `robots.txt` rules for 9 AI crawlers: GPTBot, OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, ClaudeBot, Claude-SearchBot, Claude-User, and Google-Extended.
- `llms.txt` availability.

## CLI quickstart

From this repository (no install or publish required):

```bash
node packages/ogpulse-check/bin/ogpulse-check.js https://example.com
node packages/ogpulse-check/bin/ogpulse-check.js https://example.com --strict --json
```

After the package is published to npm:

```bash
npx ogpulse-check https://example.com
```

Example output:

```text
OGPulse Check - https://example.com/
HTTP 200 | 0 redirect(s) | 412ms | score 92/100 (A)

[WARN ] Image differs from the common 1200x630 target
        Detected 800x400px (2.00:1). ...
...
12 passed | 1 warning(s) | 0 error(s)
```

### Options

| Flag | Meaning |
| --- | --- |
| `--strict` | Exit non-zero on warnings too. |
| `--json` | Print one JSON report. |
| `--check-ai-bots` | Enable the 9 AI crawler and `llms.txt` checks (default). |
| `--no-ai-bots` | Skip network calls for `robots.txt` and `llms.txt`. |
| `--timeout <ms>` | Page fetch timeout, default `8000`. |

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Pass. With `--strict`, no errors and no warnings. |
| `1` | Findings failed the selected threshold. |
| `2` | Usage error, invalid URL, DNS failure, timeout, or page fetch failure. |

## GitHub Action quickstart

```yaml
name: Open Graph checks
on: [pull_request]

jobs:
  ogpulse:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: goudaren0528/OGpulse/packages/ogpulse-check@main
        with:
          url: https://ogpulse.xyz
          strict: true
          ai_bots: true
```

The composite action requires Node.js 18 or newer, which GitHub-hosted runners already provide. It reads a deployed or preview URL, so run it after the preview deployment step.

## JSON output

`--json` returns the normalized URL, final URL, HTTP status, redirect count, duration, parsed meta fields, image probe details, AI crawler status, findings, and summary score. Findings use `error`, `warning`, or `pass` and include a stable `id` for CI assertions.

## Safety and limits

- Only `http://` and `https://` URLs are accepted.
- Hostnames are resolved before each request; loopback, private, link-local, and reserved IP ranges are blocked.
- Redirects are followed manually with a 5-hop limit and revalidated at every hop.
- Page HTML is capped at 2 MiB, image ranged probes at 64 KiB, and image full fallbacks at 6 MiB.
- The checker does not execute target-page JavaScript; it inspects the initial HTML only.
- Social clients and AI crawlers can change behavior without notice. A pass is a regression guard, not a guarantee of how every platform renders a card.

## Development

```bash
cd packages/ogpulse-check
npm test
node bin/ogpulse-check.js --help
```

Tests run against local fixtures and a local HTTP server. They do not call live third-party sites. The internal `OGPULSE_CHECK_ALLOW_PRIVATE=1` environment variable exists only so tests can reach `127.0.0.1`; leave it unset in CI.

For visual previews, metadata editing, and image generation, use **https://ogpulse.xyz**.
