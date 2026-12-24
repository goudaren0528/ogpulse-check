const LABELS = {
  error: "ERROR",
  warning: "WARN ",
  pass: "PASS ",
};

function formatDecimalKb(bytes) {
  if (typeof bytes !== "number") return "n/a";
  const kb = bytes / 1000;
  return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`;
}

export function formatText(report) {
  const lines = [];
  const modeTag = report.warnOnly ? " [WARN-ONLY]" : report.strict ? " [STRICT]" : "";
  lines.push(`OGPulse Check - ${report.finalUrl}${modeTag}`);
  lines.push(
    `HTTP ${report.status} | ${report.redirects} redirect(s) | ${report.durationMs}ms | score ${report.summary.score}/100 (${report.summary.grade})`
  );
  lines.push("");

  for (const finding of report.findings) {
    lines.push(`[${LABELS[finding.status]}] ${finding.title}`);
    lines.push(`        ${finding.message}`);
    if (finding.fix) lines.push(`        Fix: ${finding.fix}`);
  }

  if (report.headWindow) {
    lines.push("");
    lines.push(
      `Head window: og:image @ ${formatDecimalKb(report.headWindow.ogImageTagByteOffset)} | </head> @ ${formatDecimalKb(report.headWindow.headCloseByteOffset)} (limit ${Math.round(report.headWindow.budgetBytes / 1000)} KB)`
    );
  }

  if (report.ai) {
    const blocked = report.ai.crawlers.filter((bot) => !bot.allowed).map((bot) => bot.bot);
    if (!report.headWindow) lines.push("");
    lines.push(
      `AI crawlers: ${report.ai.crawlers.length - blocked.length}/${report.ai.crawlers.length} allowed${
        blocked.length > 0 ? ` (blocked: ${blocked.join(", ")})` : ""
      }`
    );
    lines.push(`llms.txt: ${report.ai.llmsTxtFound ? "found" : "not found"}`);
  }

  if (report.image?.ok) {
    const dimensions =
      report.image.width && report.image.height
        ? `${report.image.width}x${report.image.height}`
        : "dimensions unknown";
    lines.push(
      `Image: ${dimensions}, ${report.image.byteSize ?? "unknown"} bytes, probe=${report.image.probeMethod ?? "unknown"}`
    );
  }

  lines.push("");
  lines.push(
    `${report.summary.passed} passed | ${report.summary.warnings} warning(s) | ${report.summary.errors} error(s)`
  );

  return `${lines.join("\n")}\n`;
}

export function formatMarkdownSummary(report) {
  const statusBadge = report.ok
    ? report.warnOnly && report.summary.errors > 0
      ? "⚠️ Passed (warn-only)"
      : "✅ Passed"
    : "❌ Failed";
  const headOffset = report.headWindow
    ? `og:image @ ${formatDecimalKb(report.headWindow.ogImageTagByteOffset)} / </head> @ ${formatDecimalKb(report.headWindow.headCloseByteOffset)} (limit ${Math.round(report.headWindow.budgetBytes / 1000)} KB)`
    : "n/a";
  const imageSummary = report.image?.ok
    ? `${report.image.width ?? "?"}x${report.image.height ?? "?"}px, ${Math.round((report.image.byteSize ?? 0) / 1024)} KB (${report.image.probeMethod ?? "unknown"})`
    : report.image?.error || "No image";
  const policy = report.warnOnly
    ? "warn-only (exit 0)"
    : report.strict
      ? "strict (fail on warnings)"
      : `default (image <= ${report.thresholds?.maxImageKb ?? 600} KB, head <= ${report.thresholds?.maxHeadKb ?? 300} KB)`;

  const rows = [
    `### OGPulse Check — ${statusBadge}`,
    "",
    "| Metric | Value |",
    "| :--- | :--- |",
    `| **URL** | \`${report.finalUrl}\` |`,
    `| **Score** | **${report.summary.score}/100 (${report.summary.grade})** — ${report.summary.errors} error(s), ${report.summary.warnings} warning(s), ${report.summary.passed} passed |`,
    `| **HTML \`<head>\` Window** | ${headOffset} |`,
    `| **Image Probe** | ${imageSummary} |`,
    `| **CI Policy** | ${policy} |`,
    "",
  ];

  const issues = report.findings.filter((f) => f.status !== "pass");
  if (issues.length > 0) {
    rows.push("#### Findings");
    for (const issue of issues) {
      const icon = issue.status === "error" ? "❌" : "⚠️";
      rows.push(`- ${icon} **${issue.title}**: ${issue.message}`);
    }
    rows.push("");
  }

  return `${rows.join("\n")}\n`;
}
