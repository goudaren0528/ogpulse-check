import test from "node:test";
import assert from "node:assert/strict";
import { AI_BOTS, parseRobotsTxtAiBots } from "../src/robots.js";

test("checks exactly 9 AI crawlers", () => {
  assert.equal(AI_BOTS.length, 9);
  assert.deepEqual(AI_BOTS, [
    "GPTBot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "PerplexityBot",
    "Perplexity-User",
    "ClaudeBot",
    "Claude-SearchBot",
    "Claude-User",
    "Google-Extended",
  ]);
});

test("marks a specifically disallowed bot as blocked", () => {
  const crawlers = parseRobotsTxtAiBots(`
User-agent: GPTBot
Disallow: /

User-agent: *
Allow: /
`);

  const gptBot = crawlers.find((bot) => bot.bot === "GPTBot");
  assert.equal(gptBot.allowed, false);
  assert.equal(crawlers.filter((bot) => bot.allowed).length, 8);
});

test("honors wildcard rules and explicit allow overrides", () => {
  const crawlers = parseRobotsTxtAiBots(`
User-agent: *
Disallow: /

User-agent: ClaudeBot
Disallow: /
Allow: /
`);

  assert.equal(crawlers.find((bot) => bot.bot === "ClaudeBot").allowed, true);
  assert.equal(crawlers.find((bot) => bot.bot === "GPTBot").allowed, false);
});

test("ignores comments and blank lines between groups", () => {
  const crawlers = parseRobotsTxtAiBots(`
# comment
User-agent: PerplexityBot
Disallow: /private # only a subpath
`);

  assert.equal(crawlers.every((bot) => bot.allowed), true);
});
