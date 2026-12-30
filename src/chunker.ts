/**
 * Split a document into overlapping chunks along paragraph and sentence boundaries.
 * Overlap keeps an answer that spans two chunks findable from either side.
 */
export function chunkText(text: string, { maxChars = 900, overlap = 150 } = {}): string[] {
  const clean = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];

  const pieces = clean
    .split(/\n\n+/)
    .flatMap((p) => (p.length <= maxChars ? [p] : p.split(/(?<=[.!?])\s+/)))
    .flatMap((p) => (p.length <= maxChars ? [p] : hardSplit(p, maxChars)));

  const chunks: string[] = [];
  let current = '';
  for (const piece of pieces) {
    if (current && current.length + piece.length + 2 > maxChars) {
      chunks.push(current.trim());
      current = current.slice(-overlap) + '\n\n' + piece; // carry the tail forward
    } else {
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function hardSplit(s: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out;
}
