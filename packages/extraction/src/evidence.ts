export type EvidenceMatch = {
  evidence: string;
  start: number;
  end: number;
  line: string;
};

function collapseWs(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Find the model's quote in the source text.
 * Prefer an exact substring; fall back to whitespace-collapsed match,
 * then store the original source slice (never the model's string).
 */
export function validateEvidence(
  parsedText: string,
  quote: string | null | undefined,
): EvidenceMatch | null {
  if (!quote || !quote.trim() || !parsedText) return null;

  const exact = parsedText.indexOf(quote);
  if (exact >= 0) {
    return {
      evidence: parsedText.slice(exact, exact + quote.length),
      start: exact,
      end: exact + quote.length,
      line: snapToLine(parsedText, exact, exact + quote.length),
    };
  }

  // Whitespace-collapsed fallback
  const collapsedQuote = collapseWs(quote);
  if (!collapsedQuote) return null;

  const { collapsed, map } = collapseWithMap(parsedText);
  const idx = collapsed.indexOf(collapsedQuote);
  if (idx < 0) return null;

  const start = map[idx];
  const endExclusive = map[idx + collapsedQuote.length - 1];
  if (start === undefined || endExclusive === undefined) return null;
  const end = endExclusive + 1;

  return {
    evidence: parsedText.slice(start, end),
    start,
    end,
    line: snapToLine(parsedText, start, end),
  };
}

function collapseWithMap(text: string): {
  collapsed: string;
  map: number[];
} {
  const map: number[] = [];
  let collapsed = "";
  let i = 0;
  // Skip leading whitespace
  while (i < text.length && /\s/.test(text[i]!)) i++;

  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      while (i < text.length && /\s/.test(text[i]!)) i++;
      if (i < text.length) {
        collapsed += " ";
        map.push(i - 1); // map space to last whitespace index
      }
    } else {
      collapsed += ch;
      map.push(i);
      i++;
    }
  }
  return { collapsed, map };
}

export function snapToLine(text: string, start: number, end: number): string {
  let lineStart = start;
  while (lineStart > 0 && text[lineStart - 1] !== "\n") lineStart--;
  let lineEnd = end;
  while (lineEnd < text.length && text[lineEnd] !== "\n") lineEnd++;
  return text.slice(lineStart, lineEnd).trim();
}
