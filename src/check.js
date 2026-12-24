import {
  META_HEAD_WINDOW_BYTES,
  analyzeHtmlHeadWindow,
  formatBloatContributors,
  parseHtmlHead,
} from "./html.js";
import { parseContentRangeTotal, sniffImageHeader } from "./image.js";
import { AI_BOTS, parseRobotsTxtAiBots } from "./robots.js";
import { safeFetch } from "./ssrf.js";

const USER_AGENT = "OGPulseCheck/0.2 (+https://ogpulse.xyz)";
const PAGE_MAX_BYTES = 2 * 1024 * 1024;
const RANGE_LIMIT_BYTES = 64 * 1024;
const IMAGE_FULL_MAX_BYTES = 6 * 1024 * 1024;
const DEFAULT_MAX_IMAGE_KB = 600;
const DEFAULT_MAX_HEAD_KB = 300;
const STATUS_PRIORITY = { error: 0, warning: 1, pass: 2 };
const VALID_TWITTER_CARDS = new Set(["summary", "summary_large_image", "app", "player"]);

export function normalizeInputUrl(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function formatKb(bytes) {
  return `${Math.round(bytes / 1024)} KB`;
}

function formatDecimalKb(bytes) {
  const kb = bytes / 1000;
  return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`;
}

function parsePositiveInt(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function decodeDimensions(buffer) {
  if (!buffer || buffer.byteLength === 0) return {};
  const header = sniffImageHeader(buffer);
  if (!header) return {};
  return header;
}

async function probeImage(imageUrl, options) {
  if (!imageUrl) return null;

  if (!/^https?:\/\//i.test(imageUrl.trim())) {
    return {
      url: imageUrl,
      ok: false,
      error: "Image URL is relative; external social crawlers require a full https:// URL.",
    };
  }

  const requestOptions = {
    allowPrivate: options.allowPrivate,
    fetchImpl: options.fetchImpl,
  };
  const baseHeaders = {
    "User-Agent": USER_AGENT,
    Accept: "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8",
  };

  try {
    const rangeRes = await safeFetch(imageUrl.trim(), {
      ...requestOptions,
      timeoutMs: 3500,
      maxBytes: RANGE_LIMIT_BYTES,
      headers: {
        ...baseHeaders,
        Range: `bytes=0-${RANGE_LIMIT_BYTES - 1}`,
      },
    });

    const rangeContentType = rangeRes.headers.get("content-type") || "";

    if (rangeRes.status === 206) {
      const totalBytes = parseContentRangeTotal(rangeRes.headers.get("content-range"));
      const dimensions = decodeDimensions(rangeRes.buffer);
      if (totalBytes !== null && dimensions.width && dimensions.height) {
        return {
          url: rangeRes.finalUrl,
          ok: true,
          status: rangeRes.status,
          contentType: rangeContentType,
          byteSize: totalBytes,
          width: dimensions.width,
          height: dimensions.height,
          format: dimensions.type,
          probeMethod: "range",
        };
      }
    } else if (
      rangeRes.status >= 200 &&
      rangeRes.status < 300 &&
      !rangeRes.exceededMaxBytes
    ) {
      const dimensions = decodeDimensions(rangeRes.buffer);
      return {
        url: rangeRes.finalUrl,
        ok: true,
        status: rangeRes.status,
        contentType: rangeContentType,
        byteSize: rangeRes.buffer.byteLength,
        width: dimensions.width,
        height: dimensions.height,
        format: dimensions.type,
        probeMethod: "full",
      };
    } else if (
      rangeRes.status !== 200 &&
      rangeRes.status !== 416 &&
      rangeRes.status !== 405 &&
      rangeRes.status !== 501
    ) {
      return {
        url: rangeRes.finalUrl,
        ok: false,
        status: rangeRes.status,
        contentType: rangeContentType,
        byteSize: rangeRes.buffer.byteLength,
        error: `Image server returned HTTP ${rangeRes.status}.`,
      };
    }

    const imgRes = await safeFetch(imageUrl.trim(), {
      ...requestOptions,
      timeoutMs: 5000,
      maxBytes: IMAGE_FULL_MAX_BYTES,
      headers: baseHeaders,
    });

    const contentType = imgRes.headers.get("content-type") || "";
    const declaredLength = Number(imgRes.headers.get("content-length") || "0");
    const byteSize = imgRes.exceededMaxBytes
      ? Math.max(imgRes.buffer.byteLength, declaredLength || IMAGE_FULL_MAX_BYTES)
      : imgRes.buffer.byteLength;

    if (imgRes.status < 200 || imgRes.status >= 300) {
      return {
        url: imgRes.finalUrl,
        ok: false,
        status: imgRes.status,
        contentType,
        byteSize,
        error: `Image server returned HTTP ${imgRes.status}.`,
      };
    }

    const dimensions = decodeDimensions(imgRes.buffer);
    return {
      url: imgRes.finalUrl,
      ok: true,
      status: imgRes.status,
      contentType,
      byteSize,
      width: dimensions.width,
      height: dimensions.height,
      format: dimensions.type,
      probeMethod: "full",
    };
  } catch (error) {
    const message =
      error instanceof Error && error.name === "AbortError"
        ? "Image probe timed out after 5000ms."
        : error instanceof Error
          ? error.message
          : "Failed to probe Open Graph image.";
    return { url: imageUrl, ok: false, error: message };
  }
}

async function probeRobots(origin, options) {
  try {
    const response = await safeFetch(`${origin}/robots.txt`, {
      allowPrivate: options.allowPrivate,
      fetchImpl: options.fetchImpl,
      timeoutMs: 2500,
      maxBytes: 128 * 1024,
      headers: { "User-Agent": USER_AGENT, Accept: "text/plain,*/*;q=0.8" },
    });
    if (response.status >= 200 && response.status < 300) {
      const text = new TextDecoder("utf-8", { fatal: false }).decode(response.buffer);
      return { found: true, crawlers: parseRobotsTxtAiBots(text) };
    }
  } catch {
    // A missing or slow robots.txt is treated as no explicit blocking rules.
  }
  return {
    found: false,
    crawlers: AI_BOTS.map((bot) => ({ bot, allowed: true })),
  };
}

async function probeLlmsTxt(origin, options) {
  try {
    const response = await safeFetch(`${origin}/llms.txt`, {
      allowPrivate: options.allowPrivate,
      fetchImpl: options.fetchImpl,
      timeoutMs: 2500,
      maxBytes: 32 * 1024,
      headers: { "User-Agent": USER_AGENT, Accept: "text/plain,*/*;q=0.8" },
    });
    const contentType = response.headers.get("content-type") || "";
    return (
      response.status >= 200 &&
      response.status < 300 &&
      !contentType.includes("text/html")
    );
  } catch {
    return false;
  }
}

function buildFindings({
  status,
  durationMs,
  redirectCount,
  meta,
  imageProbe,
  headWindow,
  ai,
  maxImageBytes,
}) {
  const findings = [];
  const primaryImage = meta.ogImage || meta.twitterImage;

  if (!primaryImage) {
    findings.push({
      id: "og-image-absolute",
      status: "error",
      title: "Missing og:image tag",
      message: "No og:image or twitter:image meta tag was found on this page.",
      fix: 'Add <meta property="og:image" content="https://yourdomain.com/og.png" /> with an absolute HTTPS URL.',
    });
  } else if (!/^https?:\/\//i.test(primaryImage.trim())) {
    findings.push({
      id: "og-image-absolute",
      status: "error",
      title: "Relative og:image path detected",
      message: `"${primaryImage}" is a relative path. Social crawlers require a full absolute URL starting with https://.`,
      fix: "Replace the relative path with an absolute URL including protocol and domain.",
    });
  } else {
    findings.push({
      id: "og-image-absolute",
      status: "pass",
      title: "Absolute og:image URL",
      message: "Your primary Open Graph image uses a valid absolute URL.",
    });
  }

  if (primaryImage) {
    if (!imageProbe || !imageProbe.ok) {
      findings.push({
        id: "og-image-size",
        status: "error",
        title: "Image could not be fetched",
        message: imageProbe?.error || "Unable to fetch the Open Graph image from the server.",
        fix: "Verify the image URL returns HTTP 200 without authentication, hotlink blocking, or exceeding 6 MB.",
      });
    } else if (typeof imageProbe.byteSize === "number") {
      const limitKbLabel = `${Math.round(maxImageBytes / 1000)} KB`;
      if (imageProbe.byteSize > maxImageBytes) {
        findings.push({
          id: "og-image-size",
          status: "error",
          title: `Image exceeds ${limitKbLabel} limit`,
          message: `Image size is ${formatKb(imageProbe.byteSize)}, above the configured ${limitKbLabel} threshold (Meta documents < 600 KB for WhatsApp link-preview images, separate from the 300 KB HTML <head> scan window).`,
          fix: `Compress the image below ${limitKbLabel} (ideally <= 300 KiB via JPEG 85-90% without EXIF or optimized PNG/WebP), append ?v=2 to og:image after replacing it, and re-test on real iOS and Android devices.`,
        });
      } else if (imageProbe.byteSize > 300 * 1024) {
        findings.push({
          id: "og-image-size",
          status: "warning",
          title: `Image exceeds OGPulse's 300 KiB target (under ${limitKbLabel})`,
          message: `Image size is ${formatKb(imageProbe.byteSize)}. This is within the ${limitKbLabel} limit, but exceeds OGPulse's conservative 300 KiB fast-load optimization target.`,
          fix: "Optimize toward 300 KiB when practical, append ?v=2 to og:image after swapping the file to bust WhatsApp/X caches, and verify in the target client.",
        });
      } else {
        findings.push({
          id: "og-image-size",
          status: "pass",
          title: "Image within OGPulse's conservative weight target",
          message: `Image size is ${formatKb(imageProbe.byteSize)}, within OGPulse's 300 KiB optimization target and under the ${limitKbLabel} limit.`,
        });
      }
    }
  }

  if (headWindow) {
    const budget = headWindow.budgetBytes;
    const budgetLabel = `${Math.round(budget / 1000)} KB`;
    const criticalOffset = headWindow.ogImageTagByteOffset ?? headWindow.lastOgTagByteOffset;
    const bloatSummary = formatBloatContributors(headWindow.bloatContributors);
    const bloatNote = bloatSummary ? ` Largest <head> bloat: ${bloatSummary}.` : "";

    if (headWindow.ogInBody) {
      findings.push({
        id: "html-head-300kb-window",
        status: "error",
        title: "Open Graph tags found outside <head>",
        message: `At least one og:* tag appears after </head> (</head> closes at ${formatDecimalKb(headWindow.headCloseByteOffset ?? 0)}). Social crawlers expect Open Graph tags inside <head> within the first ${budgetLabel} of decoded HTML.`,
        fix: "Move og:title, og:description, og:url, and og:image near the top of <head> before inline styles or scripts.",
      });
    } else if (criticalOffset !== null && criticalOffset > budget) {
      const tagName = headWindow.ogImageTagByteOffset !== null ? "og:image" : "og:*";
      findings.push({
        id: "html-head-300kb-window",
        status: "error",
        title: `OG tags appear past Meta's ${budgetLabel} HTML window`,
        message: `${tagName} ends at ${formatDecimalKb(criticalOffset)} of decoded HTML, past the ${budgetLabel} <head> scan window (separate from the 600 KB image file-size limit).${bloatNote}`,
        fix: "Render og:* meta tags at the top of <head> and defer or externalize large inline CSS, hydration JSON, or scripts.",
      });
    } else if (
      headWindow.headCloseByteOffset !== null &&
      headWindow.headCloseByteOffset > budget
    ) {
      findings.push({
        id: "html-head-300kb-window",
        status: "warning",
        title: `</head> closes past ${budgetLabel} (OG tags still inside)`,
        message: `OG tags sit within the first ${budgetLabel}${criticalOffset !== null ? ` (${formatDecimalKb(criticalOffset)})` : ""}, but </head> closes at ${formatDecimalKb(headWindow.headCloseByteOffset)}. Adding inline scripts or CSS above OG tags could silently break WhatsApp previews.${bloatNote}`,
        fix: "Keep OG tags pinned to the top of <head> and trim oversized inline styles or scripts so </head> stays under 300 KB.",
      });
    } else if (
      headWindow.headCloseByteOffset !== null &&
      headWindow.headCloseByteOffset > budget * 0.8
    ) {
      const pct = Math.round((headWindow.headCloseByteOffset / budget) * 100);
      findings.push({
        id: "html-head-300kb-window",
        status: "warning",
        title: `HTML <head> approaching ${budgetLabel} window (${pct}%)`,
        message: `</head> closes at ${formatDecimalKb(headWindow.headCloseByteOffset)} of ${budgetLabel} decoded HTML${criticalOffset !== null ? ` (OG tags end at ${formatDecimalKb(criticalOffset)})` : ""}.${bloatNote}`,
        fix: "Watch inline CSS/JS growth in <head> and keep Open Graph meta tags rendered first.",
      });
    } else if (headWindow.headCloseByteOffset !== null) {
      findings.push({
        id: "html-head-300kb-window",
        status: "pass",
        title: `HTML <head> within ${budgetLabel} scan window`,
        message: `${criticalOffset !== null ? `OG tags end at ${formatDecimalKb(criticalOffset)}; ` : ""}</head> closes at ${formatDecimalKb(headWindow.headCloseByteOffset)} of decoded HTML (independent of the 600 KB image limit).`,
      });
    }
  }

  if (imageProbe?.ok) {
    const { width, height } = imageProbe;
    if (!width || !height) {
      findings.push({
        id: "og-image-dimensions",
        status: "warning",
        title: "Could not read image dimensions",
        message: "The response was received, but image dimensions could not be decoded.",
        fix: "Use a standard PNG, JPEG, GIF, or WebP image sized at 1200x630 pixels, and append ?v=2 to og:image after replacing it.",
      });
    } else {
      const ratio = width / height;
      if (width < 300 || ratio > 4) {
        findings.push({
          id: "og-image-dimensions",
          status: "warning",
          title: "Image misses WhatsApp's documented dimension guidance",
          message: `Detected ${width}x${height}px (${ratio.toFixed(2)}:1). Meta documents at least 300px width and an aspect ratio no greater than 4:1 for WhatsApp link-preview images; other clients may behave differently.`,
          fix: "Use at least 300px width and an aspect ratio no greater than 4:1 for WhatsApp (1200x630 is a common starting point), and append ?v=2 to og:image after updating the asset.",
        });
      } else if (width < 1200 || height < 630 || ratio < 1.4 || ratio > 2.4) {
        findings.push({
          id: "og-image-dimensions",
          status: "warning",
          title: "Image differs from the common 1200x630 target",
          message: `Detected ${width}x${height}px (${ratio.toFixed(2)}:1). A 1200x630px (1.91:1) canvas is a common starting point, though platform crops and card layouts vary.`,
          fix: "Keep important text inside a generous safe area, append ?v=2 to og:image if you replace the asset, and check previews on your target platforms.",
        });
      } else {
        findings.push({
          id: "og-image-dimensions",
          status: "pass",
          title: "Image matches the common landscape target",
          message: `Detected ${width}x${height}px (${ratio.toFixed(2)}:1), matching the common 1200x630 starting canvas.`,
        });
      }

      const declaredWidth = parsePositiveInt(meta.ogImageWidth);
      const declaredHeight = parsePositiveInt(meta.ogImageHeight);
      const hasMismatch =
        (declaredWidth !== null && declaredWidth !== width) ||
        (declaredHeight !== null && declaredHeight !== height);

      if (hasMismatch) {
        const declaredLabel =
          declaredWidth !== null && declaredHeight !== null
            ? `${declaredWidth}x${declaredHeight}px`
            : declaredWidth !== null
              ? `width ${declaredWidth}px`
              : `height ${declaredHeight}px`;

        findings.push({
          id: "og-image-dimension-mismatch",
          status: "warning",
          title: "Declared og:image dimensions don't match actual file",
          message: `Meta tags declare ${declaredLabel}, but the actual image file measures ${width}x${height}px. Hardcoded template dimensions can cause unexpected cropping or broken previews.`,
          fix: `Update og:image:width and og:image:height to ${width} and ${height} (or re-export the image to match), then append ?v=2 to og:image so WhatsApp and X re-fetch the updated card.`,
        });
      }
    }
  }

  if (status < 200 || status >= 300) {
    findings.push({
      id: "http-status",
      status: "error",
      title: `Non-200 HTTP status (${status})`,
      message: `Target URL returned HTTP ${status} in ${durationMs}ms after ${redirectCount} redirect(s).`,
      fix: "Ensure the canonical URL responds directly with HTTP 200 OK to social bot User-Agents.",
    });
  } else if (redirectCount > 3) {
    findings.push({
      id: "http-status",
      status: "warning",
      title: `Too many redirects (${redirectCount})`,
      message: `URL resolved to HTTP ${status} in ${durationMs}ms, but followed ${redirectCount} redirects.`,
      fix: "Point your canonical and og:url tags directly to the final destination to prevent crawler timeouts.",
    });
  } else {
    findings.push({
      id: "http-status",
      status: "pass",
      title: `HTTP ${status} OK (${durationMs}ms)`,
      message: `Fetched successfully with ${redirectCount} redirect(s).`,
    });
  }

  const effectiveTitle = meta.ogTitle || meta.title;
  const effectiveDescription = meta.ogDescription || meta.description;

  if (!effectiveTitle) {
    findings.push({
      id: "title-description-length",
      status: "error",
      title: "Missing page title & og:title",
      message: "Neither <title> nor og:title was found. Social cards and search snippets require a title.",
      fix: 'Add a <title> tag and <meta property="og:title" content="..." /> under 60 characters.',
    });
  } else if (!effectiveDescription) {
    findings.push({
      id: "title-description-length",
      status: "warning",
      title: "Missing meta description & og:description",
      message: "No description tag was detected. Platforms will pull arbitrary body text or omit the summary.",
      fix: 'Add <meta name="description" content="..." /> and og:description between 110-155 characters.',
    });
  } else if (effectiveTitle.length > 60 || effectiveDescription.length > 160) {
    findings.push({
      id: "title-description-length",
      status: "warning",
      title: "Title or description may truncate",
      message: `Title is ${effectiveTitle.length} chars (target <= 60) and description is ${effectiveDescription.length} chars (target <= 160).`,
      fix: "Trim title to <= 60 characters and description to <= 160 characters to avoid ellipsis truncation.",
    });
  } else {
    findings.push({
      id: "title-description-length",
      status: "pass",
      title: "Title & description lengths look clean",
      message: `Title (${effectiveTitle.length} chars) and description (${effectiveDescription.length} chars) fit cleanly in SERP and social feeds.`,
    });
  }

  if (!meta.twitterCard) {
    findings.push({
      id: "twitter-card-fallback",
      status: "warning",
      title: "Missing twitter:card tag",
      message: "No twitter:card meta tag was found. X (Twitter) may fall back to a small card or omit the preview.",
      fix: 'Add <meta name="twitter:card" content="summary_large_image" />.',
    });
  } else if (!VALID_TWITTER_CARDS.has(meta.twitterCard.trim().toLowerCase())) {
    findings.push({
      id: "twitter-card-fallback",
      status: "warning",
      title: `Unrecognized twitter:card "${meta.twitterCard}"`,
      message: 'Valid values are "summary_large_image", "summary", "app", or "player".',
      fix: 'Set <meta name="twitter:card" content="summary_large_image" /> for standard links.',
    });
  } else {
    findings.push({
      id: "twitter-card-fallback",
      status: "pass",
      title: `Twitter Card configured (${meta.twitterCard})`,
      message: "X (Twitter) card type is explicitly declared.",
    });
  }

  if (ai) {
    const blockedBots = ai.crawlers.filter((bot) => !bot.allowed).map((bot) => bot.bot);
    if (blockedBots.length > 0) {
      findings.push({
        id: "ai-crawler-access",
        status: "warning",
        title: `AI search crawlers blocked (${blockedBots.length})`,
        message: `robots.txt disallows ${blockedBots.join(", ")}. AI answer engines may not cite or preview this page.`,
        fix: "Allow search bots like OAI-SearchBot, PerplexityBot, and ClaudeBot in /robots.txt if you want AI search traffic.",
      });
    } else {
      findings.push({
        id: "ai-crawler-access",
        status: "pass",
        title: "AI search crawlers allowed",
        message: ai.robotsTxtFound
          ? "robots.txt permits the 9 checked ChatGPT, Perplexity, Claude, and Google AI crawlers."
          : "No robots.txt blocking rules were found for the 9 checked AI crawlers.",
      });
    }

    findings.push({
      id: "ai-llms-txt",
      status: "pass",
      title: ai.llmsTxtFound ? "llms.txt detected" : "llms.txt not detected (optional)",
      message: ai.llmsTxtFound
        ? "/llms.txt is live and served as non-HTML content."
        : "/llms.txt was not found. It is optional, but publishing one can help AI systems understand your site.",
    });
  }

  return findings.sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]);
}

export function computeSummary(findings) {
  const errors = findings.filter((item) => item.status === "error").length;
  const warnings = findings.filter((item) => item.status === "warning").length;
  const passed = findings.filter((item) => item.status === "pass").length;
  const score = Math.max(0, Math.min(100, 100 - errors * 22 - warnings * 8));
  const grade = score >= 95 ? "A+" : score >= 85 ? "A" : score >= 70 ? "B" : score >= 50 ? "C" : "D";
  return { errors, warnings, passed, score, grade };
}

export async function checkPage(rawUrl, options = {}) {
  const normalizedUrl = normalizeInputUrl(rawUrl);
  if (!normalizedUrl) throw new Error("A URL is required.");

  const maxImageKb =
    Number.isFinite(options.maxImageKb) && options.maxImageKb > 0
      ? options.maxImageKb
      : DEFAULT_MAX_IMAGE_KB;
  const maxHeadKb =
    Number.isFinite(options.maxHeadKb) && options.maxHeadKb > 0
      ? options.maxHeadKb
      : DEFAULT_MAX_HEAD_KB;

  const settings = {
    allowPrivate: options.allowPrivate === true,
    fetchImpl: options.fetchImpl,
    timeoutMs: Number.isFinite(options.timeoutMs) ? options.timeoutMs : 8000,
    aiBots: options.aiBots !== false,
    maxImageKb,
    maxHeadKb,
  };

  let page;
  try {
    page = await safeFetch(normalizedUrl, {
      allowPrivate: settings.allowPrivate,
      fetchImpl: settings.fetchImpl,
      timeoutMs: settings.timeoutMs,
      maxBytes: PAGE_MAX_BYTES,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Page fetch timed out after ${settings.timeoutMs}ms.`);
    }
    throw error;
  }

  const html = new TextDecoder("utf-8", { fatal: false }).decode(page.buffer);
  const headWindow = analyzeHtmlHeadWindow(
    html,
    page.buffer.byteLength,
    Boolean(page.exceededMaxBytes),
    Math.round(settings.maxHeadKb * 1000) || META_HEAD_WINDOW_BYTES
  );
  const meta = parseHtmlHead(html);
  const origin = new URL(page.finalUrl).origin;

  const [imageProbe, robotsResult, llmsTxtFound] = await Promise.all([
    probeImage(meta.ogImage || meta.twitterImage, settings),
    settings.aiBots
      ? probeRobots(origin, settings)
      : Promise.resolve({ found: false, crawlers: [] }),
    settings.aiBots
      ? probeLlmsTxt(origin, settings)
      : Promise.resolve(false),
  ]);

  const ai = settings.aiBots
    ? {
        robotsTxtFound: robotsResult.found,
        llmsTxtFound,
        crawlers: robotsResult.crawlers,
      }
    : null;

  const findings = buildFindings({
    status: page.status,
    durationMs: page.durationMs,
    redirectCount: page.redirectCount,
    meta,
    imageProbe,
    headWindow,
    ai,
    maxImageBytes: Math.round(settings.maxImageKb * 1000),
  });
  const summary = computeSummary(findings);
  const ok = summary.errors === 0;

  return {
    url: normalizedUrl,
    finalUrl: page.finalUrl,
    status: page.status,
    redirects: page.redirectCount,
    durationMs: page.durationMs,
    ok,
    thresholds: {
      maxImageKb: settings.maxImageKb,
      maxHeadKb: settings.maxHeadKb,
    },
    meta: {
      title: meta.title,
      ogTitle: meta.ogTitle,
      ogDescription: meta.ogDescription,
      ogImage: meta.ogImage,
      declaredWidth: meta.ogImageWidth,
      declaredHeight: meta.ogImageHeight,
      twitterCard: meta.twitterCard,
      themeColor: meta.metaTags.find((tag) => tag.key.toLowerCase() === "theme-color")?.value || "",
      canonical: meta.canonical,
    },
    headWindow,
    image: imageProbe,
    ai,
    findings,
    summary,
  };
}
