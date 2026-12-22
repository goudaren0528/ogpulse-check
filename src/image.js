const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readUInt16BE(buffer, offset) {
  return (buffer[offset] << 8) | buffer[offset + 1];
}

function readUInt16LE(buffer, offset) {
  return buffer[offset] | (buffer[offset + 1] << 8);
}

function readUInt24LE(buffer, offset) {
  return buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16);
}

function matchesAscii(buffer, offset, text) {
  if (buffer.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (buffer[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function sniffPng(buffer) {
  if (buffer.length < 24) return null;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (buffer[i] !== PNG_SIGNATURE[i]) return null;
  }
  if (!matchesAscii(buffer, 12, "IHDR")) return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) return null;
  return { type: "png", width, height };
}

function sniffJpeg(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;

  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }

    let marker = buffer[offset + 1];
    while (marker === 0xff) {
      offset += 1;
      if (offset + 1 >= buffer.length) return null;
      marker = buffer[offset + 1];
    }

    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    if (offset + 4 > buffer.length) return null;
    const segmentLength = readUInt16BE(buffer, offset + 2);
    if (segmentLength < 2) return null;

    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

    if (isStartOfFrame) {
      if (offset + 9 > buffer.length) return null;
      const height = readUInt16BE(buffer, offset + 5);
      const width = readUInt16BE(buffer, offset + 7);
      if (!width || !height) return null;
      return { type: "jpg", width, height };
    }

    offset += 2 + segmentLength;
  }

  return null;
}

function sniffGif(buffer) {
  if (buffer.length < 10) return null;
  const isGif = matchesAscii(buffer, 0, "GIF87a") || matchesAscii(buffer, 0, "GIF89a");
  if (!isGif) return null;
  const width = readUInt16LE(buffer, 6);
  const height = readUInt16LE(buffer, 8);
  if (!width || !height) return null;
  return { type: "gif", width, height };
}

function sniffWebp(buffer) {
  if (buffer.length < 30) return null;
  if (!matchesAscii(buffer, 0, "RIFF") || !matchesAscii(buffer, 8, "WEBP")) return null;

  if (matchesAscii(buffer, 12, "VP8 ")) {
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) return null;
    const width = readUInt16LE(buffer, 26) & 0x3fff;
    const height = readUInt16LE(buffer, 28) & 0x3fff;
    if (!width || !height) return null;
    return { type: "webp", width, height };
  }

  if (matchesAscii(buffer, 12, "VP8L")) {
    if (buffer[20] !== 0x2f) return null;
    const width = 1 + (((buffer[22] & 0x3f) << 8) | buffer[21]);
    const height =
      1 + (((buffer[24] & 0x0f) << 10) | (buffer[23] << 2) | ((buffer[22] & 0xc0) >> 6));
    return { type: "webp", width, height };
  }

  if (matchesAscii(buffer, 12, "VP8X")) {
    const width = 1 + readUInt24LE(buffer, 24);
    const height = 1 + readUInt24LE(buffer, 27);
    if (!width || !height) return null;
    return { type: "webp", width, height };
  }

  return null;
}

export function sniffImageHeader(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input ?? []);
  return sniffPng(buffer) ?? sniffJpeg(buffer) ?? sniffGif(buffer) ?? sniffWebp(buffer);
}

export function parseContentRangeTotal(header) {
  if (!header) return null;
  const match = /^bytes\s+\d+-\d+\/(\d+)$/i.exec(header.trim());
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}
