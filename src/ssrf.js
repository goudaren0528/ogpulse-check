import dns from "node:dns/promises";
import net from "node:net";

const DEFAULT_MAX_REDIRECTS = 5;

function stripIpv6Brackets(hostname) {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function ipv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = (value << 8) | num;
  }
  return value >>> 0;
}

function isBlockedIpv4(ip) {
  const int = ipv4ToInt(ip);
  if (int === null) return true;

  const first = (int >>> 24) & 0xff;
  const second = (int >>> 16) & 0xff;

  if (first === 0) return true;
  if (first === 10) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  if (first === 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  if (first >= 224) return true;

  return false;
}

function isBlockedIp(rawIp) {
  const ip = stripIpv6Brackets(rawIp).split("%")[0] ?? "";
  const version = net.isIP(ip);

  if (version === 4) return isBlockedIpv4(ip);

  if (version === 6) {
    const lower = ip.toLowerCase();
    if (
      lower === "::1" ||
      lower === "::" ||
      lower === "0:0:0:0:0:0:0:1" ||
      lower === "0:0:0:0:0:0:0:0"
    ) {
      return true;
    }
    if (lower.startsWith("::ffff:")) {
      const mapped = lower.slice(7);
      if (net.isIP(mapped) === 4) return isBlockedIpv4(mapped);
      return true;
    }
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (/^fe[89ab]/i.test(lower)) return true;
    if (lower.startsWith("ff")) return true;
    return false;
  }

  return true;
}

export async function validateExternalUrl(rawUrl, options = {}) {
  const allowPrivate = options.allowPrivate === true;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Invalid URL format." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// URLs are supported." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "URLs with embedded credentials are not allowed." };
  }

  const hostname = stripIpv6Brackets(parsed.hostname.toLowerCase());
  if (
    !hostname ||
    (!allowPrivate &&
      (hostname === "localhost" ||
        hostname.endsWith(".localhost") ||
        hostname.endsWith(".local")))
  ) {
    return { ok: false, error: "Local or private hostnames cannot be inspected." };
  }

  if (net.isIP(hostname) !== 0) {
    if (!allowPrivate && isBlockedIp(hostname)) {
      return { ok: false, error: "Private, loopback, or reserved IP addresses are blocked." };
    }
    return { ok: true, url: parsed };
  }

  let records;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    return { ok: false, error: `DNS lookup failed for "${hostname}".` };
  }

  if (!records || records.length === 0) {
    return { ok: false, error: `Could not resolve hostname "${hostname}".` };
  }

  if (!allowPrivate) {
    for (const record of records) {
      if (isBlockedIp(record.address)) {
        return {
          ok: false,
          error: `Hostname "${hostname}" resolved to a private or blocked IP address.`,
        };
      }
    }
  }

  return { ok: true, url: parsed };
}

export async function safeFetch(initialUrl, options) {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const allowPrivate = options.allowPrivate === true;
  const fetchImpl = options.fetchImpl ?? fetch;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  let currentUrl = initialUrl;
  let redirectCount = 0;

  try {
    while (true) {
      const validation = await validateExternalUrl(currentUrl, { allowPrivate });
      if (!validation.ok) throw new Error(validation.error);

      const response = await fetchImpl(validation.url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: options.headers,
        cache: "no-store",
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        try {
          await response.body?.cancel();
        } catch {
          // ignore stream cancel errors
        }

        if (!location) {
          return {
            finalUrl: validation.url.toString(),
            status: response.status,
            durationMs: Date.now() - startedAt,
            redirectCount,
            headers: response.headers,
            buffer: new Uint8Array(0),
            exceededMaxBytes: false,
          };
        }

        if (redirectCount >= maxRedirects) {
          throw new Error(`Exceeded maximum redirect limit (${maxRedirects}).`);
        }

        redirectCount += 1;
        currentUrl = new URL(location, validation.url).toString();
        continue;
      }

      const contentLengthHeader = response.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredSize = Number(contentLengthHeader);
        if (Number.isFinite(declaredSize) && declaredSize > options.maxBytes) {
          try {
            await response.body?.cancel();
          } catch {
            // ignore
          }
          return {
            finalUrl: validation.url.toString(),
            status: response.status,
            durationMs: Date.now() - startedAt,
            redirectCount,
            headers: response.headers,
            buffer: new Uint8Array(0),
            exceededMaxBytes: true,
          };
        }
      }

      const chunks = [];
      let totalBytes = 0;
      let exceededMaxBytes = false;

      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;

          if (totalBytes + value.byteLength > options.maxBytes) {
            const remaining = options.maxBytes - totalBytes;
            if (remaining > 0) {
              chunks.push(value.subarray(0, remaining));
              totalBytes += remaining;
            }
            exceededMaxBytes = true;
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
            break;
          }

          chunks.push(value);
          totalBytes += value.byteLength;
        }
      }

      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }

      return {
        finalUrl: validation.url.toString(),
        status: response.status,
        durationMs: Date.now() - startedAt,
        redirectCount,
        headers: response.headers,
        buffer: merged,
        exceededMaxBytes,
      };
    }
  } finally {
    clearTimeout(timer);
  }
}
