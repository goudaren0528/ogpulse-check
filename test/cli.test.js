import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkPage } from "../src/check.js";
import { runCli } from "../src/cli.js";
import {
  createFetchMock,
  htmlResponse,
  imageResponse,
  makePageHtml,
  makePng,
  textResponse,
} from "./helpers.js";

const binPath = fileURLToPath(new URL("../bin/ogpulse-check.js", import.meta.url));
const ORIGIN = "https://93.184.216.34";
const pngLarge = makePng(1200, 630);
const pngSmall = makePng(800, 400);

function runBinary(args) {
  return spawnSync(process.execPath, [binPath, ...args], {
    encoding: "utf8",
    timeout: 30000,
  });
}

function capture() {
  let value = "";
  return {
    stream: {
      write(chunk) {
        value += chunk;
      },
    },
    read() {
      return value;
    },
  };
}

function buildRoutes() {
  return {
    "/robots.txt": () => textResponse("User-agent: *\nAllow: /\n"),
    "/llms.txt": () => textResponse("# Fixture\n"),
    "/good.png": ({ headers }) => imageResponse(headers, pngLarge),
    "/warn.png": ({ headers }) => imageResponse(headers, pngSmall),
    "/good": () =>
      htmlResponse(
        makePageHtml({ image: `${ORIGIN}/good.png`, width: 1200, height: 630 })
      ),
    "/warn": () =>
      htmlResponse(makePageHtml({ image: `${ORIGIN}/warn.png`, width: 800, height: 400 })),
    "/missing": () => htmlResponse(makePageHtml({ image: "", width: null, height: null })),
  };
}

function runInMemory(args) {
  const stdout = capture();
  const stderr = capture();
  return runCli(args, {
    stdout: stdout.stream,
    stderr: stderr.stream,
    checkPage,
    checkOptions: {
      allowPrivate: true,
      fetchImpl: createFetchMock(buildRoutes()),
    },
  }).then((code) => ({ code, stdout: stdout.read(), stderr: stderr.read() }));
}

test("prints help and exits 0", () => {
  const result = runBinary(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /https:\/\/ogpulse\.xyz/);
});

test("prints version and exits 0", () => {
  const result = runBinary(["--version"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test("exits 2 without a URL", () => {
  const result = runBinary([]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /URL is required/);
});

test("returns JSON and exit 0 for a clean page", async () => {
  const result = await runInMemory([`${ORIGIN}/good`, "--json"]);

  assert.equal(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.summary.errors, 0);
  assert.equal(report.image.width, 1200);
  assert.equal(result.stderr, "");
});

test("exits 1 for an error finding", async () => {
  const result = await runInMemory([`${ORIGIN}/missing`, "--json"]);

  assert.equal(result.code, 1);
  const report = JSON.parse(result.stdout);
  assert.ok(report.findings.some((item) => item.id === "og-image-absolute"));
});

test("can skip AI crawler checks", async () => {
  const result = await runInMemory([`${ORIGIN}/good`, "--json", "--no-ai-bots"]);

  assert.equal(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ai, null);
  assert.equal(report.findings.some((item) => item.id === "ai-crawler-access"), false);
});

test("strict mode fails on warnings that otherwise pass", async () => {
  const relaxed = await runInMemory([`${ORIGIN}/warn`]);
  assert.equal(relaxed.code, 0);

  const strict = await runInMemory([`${ORIGIN}/warn`, "--strict", "--json"]);
  assert.equal(strict.code, 1);
  const report = JSON.parse(strict.stdout);
  assert.equal(report.strict, true);
  assert.equal(report.summary.errors, 0);
  assert.equal(report.summary.warnings, 1);
});
