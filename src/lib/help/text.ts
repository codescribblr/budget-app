export type TextPart = { text: string; bold?: true; href?: string };

/** Reads `**labels**` and `[links](/new/...)`. Articles don't use any other formatting. */
export function textParts(source: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of source.matchAll(/\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    if (match.index > at) parts.push({ text: source.slice(at, match.index) });
    parts.push(match[1] ? { text: match[1], bold: true } : { text: match[2], href: match[3] });
    at = match.index + match[0].length;
  }
  if (at < source.length) parts.push({ text: source.slice(at) });
  return parts;
}

export const plainText = (source: string) => textParts(source).map(({ text }) => text).join("");
