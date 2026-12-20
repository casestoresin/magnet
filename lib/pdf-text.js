// Shared (browser + server): turn pdf.js text items into lines, in the PDF's own reading order.
// (Grouping by height would merge side-by-side boxes, e.g. the customer address with the courier
// box on Meesho labels.)
export function pdfItemsToText(items) {
  let out = '';
  let lastY = null;
  let lastEnd = null;
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    const x = it.transform[4];
    const y = it.transform[5];
    if (lastY !== null && Math.abs(y - lastY) > 2 && !out.endsWith('\n')) out += '\n';
    else if (lastEnd !== null && x - lastEnd > 1 && it.str && !/[\s\n]$/.test(out) && !it.str.startsWith(' ')) out += ' ';
    out += it.str;
    if (it.hasEOL) out += '\n';
    lastY = y;
    lastEnd = x + (it.width || 0);
  }
  return out;
}
