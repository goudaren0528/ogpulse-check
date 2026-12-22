const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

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

export function parseHtmlHead(html) {
  const meta = new Map();
  const metaTags = [];
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  const head = headMatch ? headMatch[1] : html;

  const metaPattern = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let metaMatch;
  while ((metaMatch = metaPattern.exec(head)) !== null) {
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
  while ((linkMatch = linkPattern.exec(head)) !== null) {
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
