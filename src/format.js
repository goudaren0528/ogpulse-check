const LABELS = {
  error: "ERROR",
  warning: "WARN ",
  pass: "PASS ",
};

export function formatText(report) {
  const lines = [];
  lines.push(`OGPulse Check - ${report.finalUrl}`);
  lines.push(
    `HTTP ${report.status} | ${report.redirects} redirect(s) | ${report.durationMs}ms | score ${report.summary.score}/100 (${report.summary.grade})`
  );
  lines.push("");

  for (const finding of report.findings) {
    lines.push(`[${LABELS[finding.status]}] ${finding.title}`);
    lines.push(`        ${finding.message}`);
    if (finding.fix) lines.push(`        Fix: ${finding.fix}`);
  }

  if (report.ai) {
    const blocked = report.ai.crawlers.filter((bot) => !bot.allowed).map((bot) => bot.bot);
    lines.push("");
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
