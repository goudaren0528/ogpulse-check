import test from "node:test";
import assert from "node:assert/strict";
import { parseContentRangeTotal, sniffImageHeader } from "../src/image.js";
import { makeGif, makeJpeg, makePng, makeWebp } from "./helpers.js";

test("reads PNG IHDR dimensions", () => {
  assert.deepEqual(sniffImageHeader(makePng(1200, 630)), {
    type: "png",
    width: 1200,
    height: 630,
  });
});

test("reads JPEG SOF dimensions", () => {
  assert.deepEqual(sniffImageHeader(makeJpeg(800, 400)), {
    type: "jpg",
    width: 800,
    height: 400,
  });
});

test("reads GIF and WebP dimensions", () => {
  assert.deepEqual(sniffImageHeader(makeGif(640, 480)), {
    type: "gif",
    width: 640,
    height: 480,
  });
  assert.deepEqual(sniffImageHeader(makeWebp(1200, 630)), {
    type: "webp",
    width: 1200,
    height: 630,
  });
});

test("returns null for truncated or unsupported headers", () => {
  assert.equal(sniffImageHeader(makePng(1200, 630).subarray(0, 20)), null);
  assert.equal(sniffImageHeader(Buffer.from("not an image")), null);
});

test("parses Content-Range totals", () => {
  assert.equal(parseContentRangeTotal("bytes 0-65535/240000"), 240000);
  assert.equal(parseContentRangeTotal("bytes 0-65535/*"), null);
  assert.equal(parseContentRangeTotal(null), null);
});
