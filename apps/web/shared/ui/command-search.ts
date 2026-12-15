export interface Command {
  id: string;
  label: string;
  /** Shown dimmed after the label, also searched (e.g. "Page", "Endpoint", "Project"). */
  group: string;
  /** Extra words that should find it ("errors 5xx"). */
  keywords?: string;
}

/**
 * Scores how well `query` matches a command: every word of the query must appear (in label,
 * group or keywords); whole-label prefixes rank first, then word starts, then substrings.
 * Returns the matches best first; an empty query keeps the given order.
 */
export function rankCommands<T extends Command>(query: string, commands: T[], limit = 50): T[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return commands.slice(0, limit);
  const scored: { c: T; score: number; i: number }[] = [];
  commands.forEach((c, i) => {
    const label = c.label.toLowerCase();
    const hay = `${label} ${c.group.toLowerCase()} ${(c.keywords ?? '').toLowerCase()}`;
    let score = 0;
    for (const w of words) {
      const at = hay.indexOf(w);
      if (at === -1) return;
      if (label.startsWith(w)) score += 30;
      else if (new RegExp(`(^|[\\s/._-])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(label)) score += 15;
      else if (label.includes(w)) score += 8;
      else score += 2;
    }
    scored.push({ c, score: score - label.length / 100, i });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((s) => s.c);
}
