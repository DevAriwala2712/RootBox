function searchPattern(query) {
  const terms = (query.match(/-?"[^"]*"|\S+/g) ?? [])
    .filter(term => !term.startsWith('-') && !/^or$/i.test(term))
    .map(term => term.replace(/^"|"$/g, ''))
    .filter(Boolean);
  if (!terms.length) return null;
  const escaped = terms.sort((a, b) => b.length - a.length)
    .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp('(' + escaped.join('|') + ')', 'iu');
}

export function splitSearchHighlights(text, query) {
  if (!text) return [text ?? ''];
  const pattern = searchPattern(query);
  return pattern ? text.split(pattern) : [text];
}

export function getSearchExcerpt(text, query) {
  const match = text && searchPattern(query)?.exec(text);
  if (!match) return '';
  const start = Math.max(0, match.index - 55);
  const end = Math.min(text.length, match.index + match[0].length + 75);
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}
