function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d");
}

export function findTextMatches(text: string, query: string) {
  const needle = fold(query);
  if (!needle) return [];

  let searchable = "";
  const positions: { start: number; end: number }[] = [];
  for (const match of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const folded = fold(match[0]);
    const range = { start: match.index, end: match.index + match[0].length };
    searchable += folded;
    for (let i = 0; i < folded.length; i++) positions.push(range);
  }

  const matches: { start: number; end: number }[] = [];
  for (let index = searchable.indexOf(needle); index !== -1;
    index = searchable.indexOf(needle, index + needle.length)) {
    matches.push({ start: positions[index].start, end: positions[index + needle.length - 1].end });
  }
  return matches;
}
