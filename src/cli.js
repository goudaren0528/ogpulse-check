import { appendFileSync, readFileSync } from "node:fs";
import { checkPage } from "./check.js";
import { formatMarkdownSummary, formatText } from "./format.js";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
);

const HELP = `ogpulse-check ${packageJson.version}

Lightweight Open Graph, HTML <head> 300 KB window, image, redirect, and AI crawler checks for CI.
Online interactive debugger: https://ogpulse.xyz

Usage:
  ogpulse-check <url> [options]

Options:
  --strict                Fail on warnings as well as errors
  --warn-only             Always exit 0 on check findings (observation mode; usage/fetch errors still exit 2)
  --max-image-kb <kb>     Fail when og:image exceeds <kb> decimal KB (default: 600 for Meta WhatsApp)
  --max-head-kb <kb>      Fail when OG tags appear past <kb> decimal KB of decoded HTML (default: 300)
  --json                  Print a machine-readable JSON report
  --check-ai-bots         Check robots.txt and llms.txt for 9 AI crawlers (default)
  --no-ai-bots            Skip robots.txt and llms.txt checks
  --timeout <ms>          Page fetch timeout in milliseconds (default: 8000)
  -h, --help              Show this help
  -v, --version           Show the version

Exit codes:
  0  Pass (no errors; with --strict, no warnings either; with --warn-only, findings never fail CI)
  1  One or more findings failed the selected threshold
  2  Usage error, invalid URL, DNS failure, timeout, or page fetch failure

Examples:
  ogpulse-check https://example.com
  ogpulse-check https://example.com --warn-only
  ogpulse-check https://example.com --max-image-kb 600 --max-head-kb 300 --json
  ogpulse-check https://example.com --strict
`;

function usageError(message) {
  const error = new Error(message);
  error.exitCode = 2;
  return error;
}

function parsePositiveNumberFlag(flagName, raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw usageError(`${flagName} requires a positive number.`);
  }
  return value;
}

export function parseArguments(argv) {
  const options = {
    url: "",
    strict: false,
    warnOnly: false,
    maxImageKb: 600,
    maxHeadKb: 300,
    json: false,
    aiBots: true,
    timeoutMs: 8000,
    help: false,
    version: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "-v" || arg === "--version") {
      options.version = true;
    } else if (arg === "--strict") {
      options.strict = true;
    } else if (arg === "--warn-only") {
      options.warnOnly = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--check-ai-bots") {
      options.aiBots = true;
    } else if (arg === "--no-ai-bots") {
      options.aiBots = false;
    } else if (arg === "--timeout") {
      const raw = argv[index + 1];
      index += 1;
      options.timeoutMs = parsePositiveNumberFlag("--timeout", raw);
    } else if (arg.startsWith("--timeout=")) {
      options.timeoutMs = parsePositiveNumberFlag("--timeout", arg.slice("--timeout=".length));
    } else if (arg === "--max-image-kb") {
      const raw = argv[index + 1];
      index += 1;
      options.maxImageKb = parsePositiveNumberFlag("--max-image-kb", raw);
    } else if (arg.startsWith("--max-image-kb=")) {
      options.maxImageKb = parsePositiveNumberFlag(
        "--max-image-kb",
        arg.slice("--max-image-kb=".length)
      );
    } else if (arg === "--max-head-kb") {
      const raw = argv[index + 1];
      index += 1;
      options.maxHeadKb = parsePositiveNumberFlag("--max-head-kb", raw);
    } else if (arg.startsWith("--max-head-kb=")) {
      options.maxHeadKb = parsePositiveNumberFlag(
        "--max-head-kb",
        arg.slice("--max-head-kb=".length)
      );
    } else if (arg.startsWith("-") && arg !== "-") {
      throw usageError(`Unknown option: ${arg}`);
    } else if (!options.url) {
      options.url = arg;
    } else {
      throw usageError(`Unexpected extra argument: ${arg}`);
    }
  }

  if (options.strict && options.warnOnly) {
    throw usageError("--strict and --warn-only cannot be used together.");
  }

  return options;
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const check = io.checkPage ?? checkPage;

  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    stderr.write(`ogpulse-check: ${error.message}\n\n${HELP}`);
    return 2;
  }

  if (options.help) {
    stdout.write(HELP);
    return 0;
  }

  if (options.version) {
    stdout.write(`${packageJson.version}\n`);
    return 0;
  }

  if (!options.url) {
    stderr.write(`ogpulse-check: a URL is required.\n\n${HELP}`);
    return 2;
  }

  let report;
  try {
    report = await check(options.url, {
      ...(io.checkOptions ?? {}),
      allowPrivate:
        io.checkOptions?.allowPrivate ?? process.env.OGPULSE_CHECK_ALLOW_PRIVATE === "1",
      timeoutMs: options.timeoutMs,
      aiBots: options.aiBots,
      maxImageKb: options.maxImageKb,
      maxHeadKb: options.maxHeadKb,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to check the URL.";
    stderr.write(`ogpulse-check: ${message}\n`);
    return 2;
  }

  const failed = options.warnOnly
    ? false
    : report.summary.errors > 0 || (options.strict && report.summary.warnings > 0);
  const exitCode = failed ? 1 : 0;
  const output = {
    ...report,
    ok: exitCode === 0,
    strict: options.strict,
    warnOnly: options.warnOnly,
  };

  if (options.json) {
    stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  } else {
    stdout.write(formatText(output));
  }

  const summaryPath = io.stepSummaryPath ?? process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    try {
      appendFileSync(summaryPath, formatMarkdownSummary(output), "utf8");
    } catch {
      // Never fail a CLI run if the optional GitHub summary file is not writable.
    }
  }

  return exitCode;
}
