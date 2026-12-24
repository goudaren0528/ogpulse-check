const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export const META_HEAD_WINDOW_BYTES = 300_000;

export function decodeHtmlEntities(value) {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    try {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      if (entity.startsWith("#")) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
    } catch {
      return match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function parseAttributes(tag) {
  const attributes = new Map();
  const attrPattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = attrPattern.exec(tag)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[3] ?? match[4] ?? match[5] ?? "";
    if (!attributes.has(name)) attributes.set(name, decodeHtmlEntities(value).trim());
  }
  return attributes;
}

function maskWithSpaces(length) {
  return " ".repeat(length);
}

function createScanSafeHtml(html) {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, (match) => maskWithSpaces(match.length))
    .replace(
      /(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>|$)/gi,
      (_match, open, body, close) => `${open}${maskWithSpaces(body.length)}${close}`
    )
    .replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>|$)/gi,
      (_match, open, body, close) => `${open}${maskWithSpaces(body.length)}${close}`
    );
}

function byteOffsetAt(html, charEnd) {
  if (charEnd <= 0) return 0;
  return Buffer.byteLength(html.slice(0, charEnd), "utf8");
}

function collectHeadBloat(headRaw) {
  let styleBytes = 0;
  let styleCount = 0;
  let scriptBytes = 0;
  let scriptCount = 0;
  let commentBytes = 0;
  let commentCount = 0;

  const commentPattern = /<!--[\s\S]*?(?:-->|$)/g;
  let match;
  while ((match = commentPattern.exec(headRaw)) !== null) {
    commentBytes += Buffer.byteLength(match[0], "utf8");
    commentCount += 1;
  }

  const withoutComments = headRaw.replace(commentPattern, (m) => maskWithSpaces(m.length));

  const stylePattern = /<style\b[^>]*>([\s\S]*?)(?:<\/style\s*>|$)/gi;
  while ((match = stylePattern.exec(withoutComments)) !== null) {
    styleBytes += Buffer.byteLength(match[0], "utf8");
    styleCount += 1;
  }

  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi;
  while ((match = scriptPattern.exec(withoutComments)) !== null) {
    const attrs = match[1] || "";
    const hasSrc = /\bsrc\s*=/i.test(attrs);
    const bodyBytes = Buffer.byteLength(match[2] || "", "utf8");
    if (hasSrc && bodyBytes < 64) continue;
    scriptBytes += Buffer.byteLength(match[0], "utf8");
    scriptCount += 1;
  }

  const contributors = [];
  if (styleBytes > 0) contributors.push({ kind: "inline_style", bytes: styleBytes, count: styleCount });
  if (scriptBytes > 0) contributors.push({ kind: "inline_script", bytes: scriptBytes, count: scriptCount });
  if (commentBytes > 0) contributors.push({ kind: "html_comment", bytes: commentBytes, count: commentCount });
  return contributors.sort((a, b) => b.bytes - a.bytes);
}

export function analyzeHtmlHeadWindow(
  html,
  rawBytes = Buffer.byteLength(html, "utf8"),
  truncatedAtMaxBytes = false,
  budgetBytes = META_HEAD_WINDOW_BYTES
) {
  const safeHtml = createScanSafeHtml(html);

  const headCloseMatch = /<\/head\s*>/i.exec(safeHtml);
  const headCloseCharEnd = headCloseMatch
    ? headCloseMatch.index + headCloseMatch[0].length
    : null;
  const headCloseByteOffset =
    headCloseCharEnd !== null ? byteOffsetAt(html, headCloseCharEnd) : null;

  const headOpenMatch = /<head\b[^>]*>/i.exec(safeHtml);
  const headStartChar = headOpenMatch ? headOpenMatch.index : 0;
  const headSliceForBloat =
    headCloseCharEnd !== null
      ? html.slice(headStartChar, headCloseCharEnd)
      : html.slice(headStartChar, Math.min(html.length, 400_000));

  let ogImageCharEnd = null;
  let lastOgCharEnd = null;

  const metaPattern = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let metaMatch;
  while ((metaMatch = metaPattern.exec(safeHtml)) !== null) {
    const attributes = parseAttributes(metaMatch[0]);
    const key = (attributes.get("property") || attributes.get("name") || "").toLowerCase();
    if (!key) continue;

    const charEnd = metaMatch.index + metaMatch[0].length;
    if (key.startsWith("og:")) {
      lastOgCharEnd = charEnd;
      if (
        ogImageCharEnd === null &&
        (key === "og:image" || key === "og:image:secure_url" || key === "og:image:url")
      ) {
        ogImageCharEnd = charEnd;
      }
    }
  }

  const ogImageTagByteOffset =
    ogImageCharEnd !== null ? byteOffsetAt(html, ogImageCharEnd) : null;
  const lastOgTagByteOffset =
    lastOgCharEnd !== null ? byteOffsetAt(html, lastOgCharEnd) : null;

  const ogInBody =
    headCloseByteOffset !== null &&
    ((ogImageTagByteOffset !== null && ogImageTagByteOffset > headCloseByteOffset) ||
      (lastOgTagByteOffset !== null && lastOgTagByteOffset > headCloseByteOffset));

  return {
    htmlBytes: rawBytes,
    truncatedAtMaxBytes,
    headCloseByteOffset,
    ogImageTagByteOffset,
    lastOgTagByteOffset,
    ogInBody,
    budgetBytes,
    bloatContributors: collectHeadBloat(headSliceForBloat),
  };
}

export function formatBloatContributors(contributors) {
  const meaningful = (contributors || []).filter((c) => c.bytes >= 10_000).slice(0, 2);
  if (meaningful.length === 0) return "";
  const labels = {
    inline_style: "inline <style>",
    inline_script: "inline <script>",
    html_comment: "HTML comments",
  };
  return meaningful
    .map((c) => `${labels[c.kind]} (${Math.round(c.bytes / 1024)} KB across ${c.count})`)
    .join(" and ");
}

export function parseHtmlHead(html) {
  const meta = new Map();
  const metaTags = [];
  const safeHtml = createScanSafeHtml(html);
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(safeHtml);
  const head = headMatch
    ? html.slice(headMatch.index, headMatch.index + headMatch[0].length)
    : html;
  const safeHead = headMatch ? headMatch[1] : safeHtml;

  const metaPattern = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let metaMatch;
  while ((metaMatch = metaPattern.exec(safeHead)) !== null) {
    const attributes = parseAttributes(metaMatch[0]);
    const property = attributes.get("property") ?? "";
    const name = attributes.get("name") ?? "";
    const content = attributes.get("content") ?? "";
    const key = (property || name).toLowerCase();
    if (!key || !content) continue;

    metaTags.push({ key: property || name, value: content });
    if (!meta.has(key)) meta.set(key, content);
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : "";

  let canonical = "";
  const linkPattern = /<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let linkMatch;
  while ((linkMatch = linkPattern.exec(safeHead)) !== null) {
    const attributes = parseAttributes(linkMatch[0]);
    const rel = (attributes.get("rel") ?? "").toLowerCase();
    if (rel.split(/\s+/).includes("canonical")) {
      canonical = attributes.get("href") ?? "";
      break;
    }
  }

  const ogImage =
    meta.get("og:image") || meta.get("og:image:secure_url") || meta.get("og:image:url") || "";

  return {
    title,
    description: meta.get("description") ?? "",
    ogTitle: meta.get("og:title") ?? "",
    ogDescription: meta.get("og:description") ?? "",
    ogImage,
    ogImageWidth: meta.get("og:image:width") ?? null,
    ogImageHeight: meta.get("og:image:height") ?? null,
    twitterCard: meta.get("twitter:card") ?? "",
    twitterImage: meta.get("twitter:image") ?? meta.get("twitter:image:src") ?? "",
    ogUrl: meta.get("og:url") ?? "",
    canonical,
    metaTags,
  };
}

export function resolveMaybeUrl(href, baseUrl) {
  if (!href) return "";
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}
