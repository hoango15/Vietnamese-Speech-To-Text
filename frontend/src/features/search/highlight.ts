import { findTextMatches } from "../../shared/lib/textSearch";

export interface TextPart { text: string; match: boolean }

export function highlightText(text: string, query: string): TextPart[] {
  const needle = query.trim();
  if (!needle) return [{ text, match: false }];
  const parts: TextPart[] = [];
  let last = 0;
  for (const { start, end } of findTextMatches(text, needle)) {
    if (start > last) parts.push({ text: text.slice(last, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    last = end;
  }
  if (last < text.length || !parts.length) parts.push({ text: text.slice(last), match: false });
  return parts;
}
