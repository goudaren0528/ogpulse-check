export const AI_BOTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "PerplexityBot",
  "Perplexity-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "Google-Extended",
];

export function parseRobotsTxtAiBots(robotsText) {
  const groups = new Map();
  let currentAgents = [];

  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = rawLine.split("#")[0]?.trim() || "";
    if (!line) {
      currentAgents = [];
      continue;
    }

    const colonIndex = line.indexOf(":");
    if (colonIndex === -1) continue;

    const directive = line.slice(0, colonIndex).trim().toLowerCase();
    const value = line.slice(colonIndex + 1).trim();

    if (directive === "user-agent") {
      const agent = value.toLowerCase();
      currentAgents.push(agent);
      if (!groups.has(agent)) {
        groups.set(agent, { disallowAll: false, allowRoot: false });
      }
    } else if (directive === "disallow" && currentAgents.length > 0) {
      for (const agent of currentAgents) {
        const state = groups.get(agent);
        if (state && value === "/") state.disallowAll = true;
      }
    } else if (directive === "allow" && currentAgents.length > 0) {
      for (const agent of currentAgents) {
        const state = groups.get(agent);
        if (state && value === "/") state.allowRoot = true;
      }
    }
  }

  const wildcard = groups.get("*");
  return AI_BOTS.map((bot) => {
    const specific = groups.get(bot.toLowerCase());
    const rule = specific ?? wildcard;
    const blocked = Boolean(rule && rule.disallowAll && !rule.allowRoot);
    return { bot, allowed: !blocked };
  });
}
