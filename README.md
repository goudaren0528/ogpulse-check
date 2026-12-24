# ogpulse-check

Lightweight, zero-dependency Open Graph, HTML `<head>` 300 KB window, image weight/dimension, redirect, and AI crawler checks for CI and GitHub Actions.

Online interactive debugger & card simulator: https://ogpulse.xyz

## What it checks

- **HTML `<head>` 300 KB scan window** (`html-head-300kb-window`): measures exact UTF-8 byte offsets for `og:image` and `</head>` in decoded HTML (independent of image weight), flags OG tags placed outside `<head>`, and identifies inline `<style>` / `<script>` bloat contributors.
- **`og:image` byte weight & real dimensions**: uses a 64 KiB HTTP `Range` fast path to read PNG/JPEG/WebP/GIF headers without downloading multi-MB assets, flags images above `--max-image-kb` (default `600` KB for Meta WhatsApp guidance) or OGPulse's `300 KiB` fast-load target, and catches declared `og:image:width`/`height` mismatches.
- **Redirects & HTTP status**, **title/description lengths**, **Twitter Card fallback**, and **9 AI search crawlers** in `/robots.txt` + `/llms.txt`.

> Note: `ogpulse-check` inspects live HTML and image bytes. It does not clear WhatsApp or X caches; verify final link previews on real iOS and Android devices.

## CLI Usage

```bash
node bin/ogpulse-check.js https://example.com
node bin/ogpulse-check.js https://example.com --warn-only
node bin/ogpulse-check.js https://example.com --max-image-kb 600 --max-head-kb 300 --json
node bin/ogpulse-check.js https://example.com --strict
```

### Options

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--warn-only` | `false` | Print findings without failing CI (exit `0` on check errors; usage/fetch failures still exit `2`) |
| `--strict` | `false` | Fail on warnings as well as errors (mutually exclusive with `--warn-only`) |
| `--max-image-kb <kb>` | `600` | Fail when `og:image` exceeds `<kb>` decimal KB (Meta WhatsApp guidance is `< 600 KB`) |
| `--max-head-kb <kb>` | `300` | Fail when OG tags appear past `<kb>` decimal KB of decoded HTML (Meta `<head>` window) |
| `--json` | `false` | Output machine-readable JSON report |
| `--no-ai-bots` | `false` | Skip `/robots.txt` and `/llms.txt` checks |
| `--timeout <ms>` | `8000` | Page fetch timeout in milliseconds |

## GitHub Actions Recipes

When running inside GitHub Actions (`GITHUB_STEP_SUMMARY` set), `ogpulse-check` automatically appends a compact Markdown table to the job summary.

### 1. Observation mode (non-blocking rollout)

```yaml
- name: Audit Open Graph (warn-only)
  uses: goudaren0528/ogpulse-check@main
  with:
    url: https://yourdomain.com
    warn_only: "true"
```

### 2. Default WhatsApp & social production gate (recommended)

Fails when `og:image` is missing/unreachable, exceeds `600 KB`, or when OG tags are pushed past the first `300 KB` of decoded HTML:

```yaml
- name: Verify Open Graph & WhatsApp budgets
  uses: goudaren0528/ogpulse-check@main
  with:
    url: https://yourdomain.com
    max_image_kb: "600"
    max_head_kb: "300"
```

### 3. Strict performance gate

Fails on any warning too (including images above OGPulse's `300 KiB` fast-load target, dimension mismatches, or missing `twitter:card`):

```yaml
- name: Strict Open Graph check
  uses: goudaren0528/ogpulse-check@main
  with:
    url: https://yourdomain.com
    strict: "true"
```
