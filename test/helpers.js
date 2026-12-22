export function makePng(width, height) {
  const buffer = Buffer.alloc(45);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write("IHDR", 12, "ascii");
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  buffer[24] = 8;
  buffer[25] = 6;
  buffer.write("IEND", 37, "ascii");
  return buffer;
}

export function makeJpeg(width, height) {
  const buffer = Buffer.alloc(23);
  buffer[0] = 0xff;
  buffer[1] = 0xd8;
  buffer[2] = 0xff;
  buffer[3] = 0xc0;
  buffer.writeUInt16BE(17, 4);
  buffer[6] = 8;
  buffer.writeUInt16BE(height, 7);
  buffer.writeUInt16BE(width, 9);
  buffer[11] = 3;
  buffer[buffer.length - 2] = 0xff;
  buffer[buffer.length - 1] = 0xd9;
  return buffer;
}

export function makeGif(width, height) {
  const buffer = Buffer.alloc(13);
  buffer.write("GIF89a", 0, "ascii");
  buffer.writeUInt16LE(width, 6);
  buffer.writeUInt16LE(height, 8);
  return buffer;
}

export function makeWebp(width, height) {
  const buffer = Buffer.alloc(40);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(32, 4);
  buffer.write("WEBP", 8, "ascii");
  buffer.write("VP8 ", 12, "ascii");
  buffer.writeUInt32LE(20, 16);
  buffer[23] = 0x9d;
  buffer[24] = 0x01;
  buffer[25] = 0x2a;
  buffer.writeUInt16LE(width, 26);
  buffer.writeUInt16LE(height, 28);
  return buffer;
}

export function makePageHtml({ image, width, height, extraMeta = "" }) {
  const dimensions =
    width && height
      ? `    <meta property="og:image:width" content="${width}" />\n` +
        `    <meta property="og:image:height" content="${height}" />\n`
      : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Fixture page for OGPulse Check</title>
    <meta name="description" content="A small offline fixture used to verify Open Graph diagnostics." />
    <meta property="og:title" content="Fixture page for OGPulse Check" />
    <meta property="og:description" content="A small offline fixture used to verify Open Graph diagnostics." />
    ${image ? `<meta property="og:image" content="${image}" />` : ""}
${dimensions}    <meta name="twitter:card" content="summary_large_image" />
${extraMeta}
  </head>
  <body><h1>Fixture</h1></body>
</html>`;
}

export function imageResponse(headers, body, contentType = "image/png") {
  const range = headers.Range ?? headers.range;
  if (range) {
    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (match) {
      const start = Number(match[1]);
      const end = Math.min(Number(match[2]), body.length - 1);
      if (start <= end) {
        return new Response(body.subarray(start, end + 1), {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Range": `bytes ${start}-${end}/${body.length}`,
            "Content-Length": String(end - start + 1),
          },
        });
      }
    }
  }

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(body.length),
    },
  });
}

export function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export function textResponse(text, contentType = "text/plain; charset=utf-8", status = 200) {
  return new Response(text, {
    status,
    headers: { "Content-Type": contentType },
  });
}

export function createFetchMock(routes) {
  return async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    const path = new URL(url).pathname;
    const handler = routes[path];
    if (!handler) {
      return new Response("Not found", { status: 404 });
    }
    return handler({ url, headers: init.headers ?? {} });
  };
}
