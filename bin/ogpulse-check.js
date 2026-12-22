#!/usr/bin/env node

import { runCli } from "../src/cli.js";

runCli(process.argv.slice(2))
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error) => {
    process.stderr.write(`ogpulse-check: ${error?.message ?? "Unexpected failure."}\n`);
    process.exitCode = 2;
  });
