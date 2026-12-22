import test from "node:test";
import assert from "node:assert/strict";
import { decodeHtmlEntities, parseHtmlHead } from "../src/html.js";

test("parses Open Graph and Twitter tags regardless of attribute order", () => {
  const html = `
    <html><head>
      <title>Alpha &amp; Beta</title>
      <meta content="https://cdn.example.com/og.png" property="og:image" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta property="og:image:width" content="1200">
      <meta content="630" property="og:image:height">
      <meta property="og:title" content="Alpha">
      <meta property="og:description" content="Short description">
    </head></html>`;

  const meta = parseHtmlHead(html);
  assert.equal(meta.title, "Alpha & Beta");
  assert.equal(meta.ogImage, "https://cdn.example.com/og.png");
  assert.equal(meta.ogImageWidth, "1200");
  assert.equal(meta.ogImageHeight, "630");
  assert.equal(meta.twitterCard, "summary_large_image");
  assert.equal(meta.ogTitle, "Alpha");
});

test("keeps the first duplicate meta value and falls back to twitter:image", () => {
  const html = `
    <head>
      <meta property="og:image" content="https://cdn.example.com/first.png">
      <meta property="og:image" content="https://cdn.example.com/second.png">
      <meta name="twitter:image" content="https://cdn.example.com/twitter.png">
    </head>`;

  const meta = parseHtmlHead(html);
  assert.equal(meta.ogImage, "https://cdn.example.com/first.png");
  assert.equal(meta.twitterImage, "https://cdn.example.com/twitter.png");
});

test("decodes common HTML entities", () => {
  assert.equal(decodeHtmlEntities("A &amp; B &#39;quoted&#39; &#x2F;"), "A & B 'quoted' /");
  assert.equal(decodeHtmlEntities("bad &#999999999;"), "bad &#999999999;");
});

test("ignores meta tags outside the head", () => {
  const html = `
    <html>
      <head><meta property="og:title" content="Real title"></head>
      <body><script>const fake = '<meta property="og:image" content="https://evil.example/x.png">';</script></body>
    </html>`;

  const meta = parseHtmlHead(html);
  assert.equal(meta.ogTitle, "Real title");
  assert.equal(meta.ogImage, "");
});
