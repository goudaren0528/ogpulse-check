import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeHtmlHeadWindow } from "../src/html.js";
import { checkPage } from "../src/check.js";
import { runCli } from "../src/cli.js";
import {
  createFetchMock,
  htmlResponse,
  imageResponse,
  makePageHtml,
  makePng,
} from "./helpers.js";

const ORIGIN = ["http:", "", "127.0.0.1:4321"].join("/");

function makeHeavyPng(width, height, totalBytes) {
  const base = makePng(width, height);
  const padded = Buffer.alloc(totalBytes);
  base.copy(padded, 0);
  return padded;
}

test("detects og:image pushed past 300 KB by inline style and reports bloat contributor", () => {
  const bigCss = "body{color:#000;}\n".repeat(18_000); // ~324 KB
  const html = `<!doctype html><html><head><style>${bigCss}</style><meta property="og:image" content="${ORIGIN}/og.png"></head><body>Hi</body></html>`;
  const metrics = analyzeHtmlHeadWindow(html);

  assert.ok(metrics.ogImageTagByteOffset > 300_000);
  assert.ok(metrics.headCloseByteOffset > metrics.ogImageTagByteOffset);
  assert.equal(metrics.ogInBody, false);
  assert.equal(metrics.bloatContributors[0].kind, "inline_style");
  assert.ok(metrics.bloatContributors[0].bytes > 300_000);
});

test("uses UTF-8 byte offsets rather than UTF-16 character indices", () => {
  // 110,000 CJK chars = 110,000 UTF-16 code units (< 300k), but 330,000 UTF-8 bytes (> 300k)
  const multibytePad = "中".repeat(110_000);
  const html = `<!doctype html><html><head><script>const s="${multibytePad}";</script><meta property="og:image" content="${ORIGIN}/og.png"></head><body></body></html>`;
  const metrics = analyzeHtmlHeadWindow(html);

  assert.ok(html.length < 300_000);
  assert.ok(metrics.ogImageTagByteOffset > 300_000);
  assert.equal(metrics.bloatContributors[0].kind, "inline_script");
});

test("ignores commented-out og:image tags when computing byte offset", () => {
  const pad = "a".repeat(305_000);
  const html = `<!doctype html><html><head><!-- <meta property="og:image" content="${ORIGIN}/fake.png"> --><style>${pad}</style><meta property="og:image" content="${ORIGIN}/real.png"></head><body></body></html>`;
  const metrics = analyzeHtmlHeadWindow(html);

  assert.ok(metrics.ogImageTagByteOffset > 300_000);
});

test("flags og:image mistakenly placed inside <body>", () => {
  const html = `<!doctype html><html><head><title>Hi</title></head><body><meta property="og:image" content="${ORIGIN}/og.png"></body></html>`;
  const metrics = analyzeHtmlHeadWindow(html);

  assert.equal(metrics.ogInBody, true);
});

test("checkPage fails when og:image exceeds --max-image-kb and passes when threshold raised", async () => {
  const heavyPng = makeHeavyPng(1200, 630, 650_000);
  const fetchMock = createFetchMock({
    "/": () => htmlResponse(makePageHtml({ image: `${ORIGIN}/og.png`, width: 1200, height: 630 })),
    "/og.png": ({ headers }) => imageResponse(headers, heavyPng),
  });

  const strictDefault = await checkPage(ORIGIN, {
    allowPrivate: true,
    fetchImpl: fetchMock,
    aiBots: false,
  });
  const sizeFinding = strictDefault.findings.find((f) => f.id === "og-image-size");
  assert.equal(sizeFinding.status, "error");
  assert.equal(strictDefault.ok, false);

  const relaxed = await checkPage(ORIGIN, {
    allowPrivate: true,
    fetchImpl: fetchMock,
    aiBots: false,
    maxImageKb: 700,
  });
  const relaxedFinding = relaxed.findings.find((f) => f.id === "og-image-size");
  assert.equal(relaxedFinding.status, "warning");
  assert.equal(relaxed.ok, true);
});

test("CLI --warn-only exits 0 even on check errors and writes GitHub Step Summary", async () => {
  const heavyPng = makeHeavyPng(1200, 630, 650_000);
  const fetchMock = createFetchMock({
    "/": () => htmlResponse(makePageHtml({ image: `${ORIGIN}/og.png`, width: 1200, height: 630 })),
    "/og.png": ({ headers }) => imageResponse(headers, heavyPng),
  });
  const dir = mkdtempSync(join(tmpdir(), "ogpulse-summary-"));
  const summaryFile = join(dir, "summary.md");

  let stdoutText = "";
  let stderrText = "";
  const exitCode = await runCli([ORIGIN, "--warn-only", "--no-ai-bots"], {
    stdout: { write: (chunk) => { stdoutText += chunk; } },
    stderr: { write: (chunk) => { stderrText += chunk; } },
    checkOptions: { allowPrivate: true, fetchImpl: fetchMock },
    stepSummaryPath: summaryFile,
  });

  assert.equal(exitCode, 0);
  assert.equal(stderrText, "");
  assert.match(stdoutText, /\[WARN-ONLY\]/);
  assert.match(stdoutText, /Head window:/);

  const summary = readFileSync(summaryFile, "utf8");
  assert.match(summary, /OGPulse Check — ⚠️ Passed \(warn-only\)/);
  assert.match(summary, /HTML `<head>` Window/);
  rmSync(dir, { recursive: true, force: true });
});

test("CLI rejects conflicting --strict and --warn-only with exit code 2", async () => {
  let stderrText = "";
  const exitCode = await runCli([ORIGIN, "--strict", "--warn-only"], {
    stdout: { write: () => {} },
    stderr: { write: (chunk) => { stderrText += chunk; } },
  });
  assert.equal(exitCode, 2);
  assert.match(stderrText, /cannot be used together/);
});
