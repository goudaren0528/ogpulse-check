import test from "node:test";
import assert from "node:assert/strict";
import { checkPage } from "../src/check.js";
import {
  createFetchMock,
  htmlResponse,
  imageResponse,
  makePageHtml,
  makePng,
  textResponse,
} from "./helpers.js";

const ORIGIN = "https://93.184.216.34";
const pngLarge = makePng(1200, 630);
const pngSmall = makePng(800, 400);

function buildRoutes(options = {}) {
  const robots = options.robots ?? "User-agent: *\nAllow: /\n";
  const llms = options.llms ?? true;

  return {
    "/robots.txt": () => textResponse(robots),
    "/llms.txt": () =>
      llms ? textResponse("# OGPulse fixture\n") : htmlResponse("Not found", 404),
    "/good.png": ({ headers }) => imageResponse(headers, pngLarge),
    "/warn.png": ({ headers }) => imageResponse(headers, pngSmall),
    "/ignored.png": () =>
      new Response(pngLarge, {
        status: 200,
        headers: { "Content-Type": "image/png", "Content-Length": String(pngLarge.length) },
      }),
    "/good": () =>
      htmlResponse(
        makePageHtml({ image: `${ORIGIN}/good.png`, width: 1200, height: 630 })
      ),
    "/warn": () =>
      htmlResponse(makePageHtml({ image: `${ORIGIN}/warn.png`, width: 800, height: 400 })),
    "/ignoring-range": () =>
      htmlResponse(
        makePageHtml({ image: `${ORIGIN}/ignored.png`, width: 1200, height: 630 })
      ),
    "/mismatch": () =>
      htmlResponse(
        makePageHtml({ image: `${ORIGIN}/warn.png`, width: 1200, height: 630 })
      ),
    "/missing": () => htmlResponse(makePageHtml({ image: "", width: null, height: null })),
    "/redirect": () => new Response(null, { status: 302, headers: { Location: "/good" } }),
    "/status404": () =>
      htmlResponse(
        makePageHtml({ image: `${ORIGIN}/good.png`, width: 1200, height: 630 }),
        404
      ),
  };
}

test("passes a clean fixture and uses a ranged image probe", async () => {
  const report = await checkPage(`${ORIGIN}/good`, {
    allowPrivate: true,
    fetchImpl: createFetchMock(buildRoutes()),
  });

  assert.equal(report.ok, true);
  assert.equal(report.summary.errors, 0);
  assert.equal(report.summary.warnings, 0);
  assert.equal(report.image.probeMethod, "range");
  assert.equal(report.image.width, 1200);
  assert.equal(report.image.height, 630);
  assert.equal(report.ai.crawlers.length, 9);
  assert.equal(report.ai.crawlers.every((bot) => bot.allowed), true);
  assert.equal(report.ai.llmsTxtFound, true);
});

test("follows redirects and reports the final URL", async () => {
  const report = await checkPage(`${ORIGIN}/redirect`, {
    allowPrivate: true,
    fetchImpl: createFetchMock(buildRoutes()),
  });

  assert.equal(report.redirects, 1);
  assert.equal(report.finalUrl, `${ORIGIN}/good`);
  assert.equal(report.status, 200);
});

test("falls back when the server ignores Range", async () => {
  const report = await checkPage(`${ORIGIN}/ignoring-range`, {
    allowPrivate: true,
    fetchImpl: createFetchMock(buildRoutes()),
  });

  assert.equal(report.image.probeMethod, "full");
  assert.equal(report.image.width, 1200);
});

test("detects declared sizes that disagree with the real image", async () => {
  const report = await checkPage(`${ORIGIN}/mismatch`, {
    allowPrivate: true,
    fetchImpl: createFetchMock(buildRoutes()),
  });
  const mismatch = report.findings.find((item) => item.id === "og-image-dimension-mismatch");

  assert.ok(mismatch);
  assert.equal(mismatch.status, "warning");
  assert.match(mismatch.message, /1200x630/);
  assert.match(mismatch.message, /800x400/);
});

test("reports AI crawler blocks from robots.txt", async () => {
  const report = await checkPage(ORIGIN, {
    allowPrivate: true,
    fetchImpl: createFetchMock(
      buildRoutes({
        robots: "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n",
        llms: false,
      })
    ),
  });
  const gptBot = report.ai.crawlers.find((bot) => bot.bot === "GPTBot");
  const finding = report.findings.find((item) => item.id === "ai-crawler-access");

  assert.equal(gptBot.allowed, false);
  assert.equal(finding.status, "warning");
  assert.match(finding.message, /GPTBot/);
});

test("turns non-2xx pages into an error finding", async () => {
  const report = await checkPage(`${ORIGIN}/status404`, {
    allowPrivate: true,
    fetchImpl: createFetchMock(buildRoutes()),
  });
  const finding = report.findings.find((item) => item.id === "http-status");

  assert.equal(report.ok, false);
  assert.equal(finding.status, "error");
  assert.match(finding.title, /404/);
});

test("blocks private hosts by default", async () => {
  await assert.rejects(
    checkPage("http://127.0.0.1/good", { fetchImpl: createFetchMock(buildRoutes()) }),
    /private|blocked|Local/i
  );
});
