// Label Print Sheet — put many shipping labels / manifests on one printable page.
// All positions are in mm from the sheet's top-left. Source sizes are in PDF points.
//
// item = {
//   id, srcId, pageIndex, kind: 'pdf' | 'image', name,
//   srcW, srcH,              // source page size (pt) — for images: px * 0.75 (treated as 96 dpi)
//   pxW, pxH,                // images only: real pixel size (for the DPI warning)
//   crop: { l, t, r, b },    // fraction cut from each edge
//   auto: { trim, cut },     // detected white-space box and "invoice starts here" (fraction from top) or null
//   manualCrop,              // true once the admin moved the crop sliders
//   rotate: 0|90|180|270,    // clockwise
//   scale,                   // 1 = original size
//   x, y, sheet
// }

export const MM_PER_PT = 25.4 / 72;
const PT_PER_MM = 72 / 25.4;

export const SHEETS = [
  { id: 'a4', name: 'A4', w: 210, h: 297 },
  { id: 'letter', name: 'US Letter', w: 215.9, h: 279.4 },
  { id: 'legal', name: 'US Legal', w: 215.9, h: 355.6 },
  { id: 'a5', name: 'A5', w: 148, h: 210 },
  { id: '4x6', name: '4 × 6 in (thermal)', w: 101.6, h: 152.4 },
  { id: 'custom', name: 'Custom size' },
];

export const PER_PAGE = [
  { id: '1', label: '1 per page', rows: 1, cols: 1 },
  { id: '2', label: '2 (one above the other)', rows: 2, cols: 1 },
  { id: '2s', label: '2 (side by side)', rows: 1, cols: 2 },
  { id: '3', label: '3 (stacked)', rows: 3, cols: 1 },
  { id: '4', label: '4 (2 × 2)', rows: 2, cols: 2 },
  { id: '6', label: '6 (2 × 3)', rows: 3, cols: 2 },
  { id: '8', label: '8 (2 × 4)', rows: 4, cols: 2 },
  { id: '9', label: '9 (3 × 3)', rows: 3, cols: 3 },
  { id: 'custom', label: 'Custom rows × columns' },
];

const NO_CROP = { l: 0, t: 0, r: 0, b: 0 };

export function cropFor(item, { trim, cutInvoice }) {
  if (item.manualCrop) return item.crop;
  const base = trim && item.auto?.trim ? { ...item.auto.trim } : { ...NO_CROP };
  if (cutInvoice && item.auto?.cut != null) {
    base.b = Math.max(base.b, 1 - item.auto.cut);
    // re-trim the white space just above the invoice line
    if (trim && item.auto.trimAboveCut != null) base.b = Math.max(base.b, 1 - item.auto.trimAboveCut);
  }
  return base;
}

// Size of the visible part at scale 1, before rotation (mm)
export function contentSize(item) {
  const c = item.crop || NO_CROP;
  return {
    w: item.srcW * Math.max(0.02, 1 - c.l - c.r) * MM_PER_PT,
    h: item.srcH * Math.max(0.02, 1 - c.t - c.b) * MM_PER_PT,
  };
}

// Box the item takes on the sheet (mm), after rotation and scaling
export function boxSize(item) {
  const { w, h } = contentSize(item);
  const s = item.scale || 1;
  return item.rotate % 180 ? { w: h * s, h: w * s } : { w: w * s, h: h * s };
}

// Lay items out in a rows × cols grid, flowing onto as many sheets as needed
// `start`: grid slot of the first item (to add new labels after existing ones without moving those)
export function autoArrange(items, cfg, start = 0) {
  const { sheetW, sheetH, margin, gap, rows, cols, autoRotate, allowEnlarge } = cfg;
  const cellW = (sheetW - 2 * margin - (cols - 1) * gap) / cols;
  const cellH = (sheetH - 2 * margin - (rows - 1) * gap) / rows;
  const per = rows * cols;
  return items.map((it, idx) => {
    const i = idx + start;
    const sheet = Math.floor(i / per);
    const k = i % per;
    const r = Math.floor(k / cols);
    const c = k % cols;
    const { w, h } = contentSize(it);
    const fit = (rot) => {
      const [bw, bh] = rot % 180 ? [h, w] : [w, h];
      let s = Math.min(cellW / bw, cellH / bh);
      if (!allowEnlarge) s = Math.min(1, s);
      return { s, rot };
    };
    let best = fit(it.rotate % 180 ? 90 : 0);
    if (autoRotate) {
      const a = fit(0);
      const b = fit(90);
      best = b.s > a.s * 1.03 ? b : a;
    } else best = { s: fit(it.rotate).s, rot: it.rotate };
    const next = { ...it, rotate: best.rot, scale: best.s, sheet };
    const bx = boxSize(next);
    next.x = margin + c * (cellW + gap) + (cellW - bx.w) / 2;
    next.y = margin + r * (cellH + gap) + (cellH - bx.h) / 2;
    return next;
  });
}

// Quality hint for barcodes / QR codes
export function sizeWarning(item) {
  if (item.kind === 'image' && item.pxW) {
    const { w } = boxSize(item);
    const dpi = (item.rotate % 180 ? item.pxH * (1 - item.crop.t - item.crop.b) : item.pxW * (1 - item.crop.l - item.crop.r)) / (w / 25.4);
    if (dpi < 150) return { level: 'bad', text: `Only ${Math.round(dpi)} DPI — barcode may not scan` };
    if (dpi < 220) return { level: 'warn', text: `${Math.round(dpi)} DPI — test-scan the barcode` };
  }
  if (item.scale < 0.35) return { level: 'bad', text: 'Very small — barcode may not scan' };
  if (item.scale < 0.5) return { level: 'warn', text: 'Small — test-scan the barcode' };
  return null;
}

// ---------- browser helpers ----------

// Bounding box of non-white pixels as crop fractions (with a little padding)
export function detectTrim(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (d[i + 3] > 20 && (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { ...NO_CROP };
  const pad = 0.006;
  return {
    l: Math.max(0, minX / w - pad),
    t: Math.max(0, minY / h - pad),
    r: Math.max(0, 1 - (maxX + 1) / w - pad),
    b: Math.max(0, 1 - (maxY + 1) / h - pad),
  };
}

// Lowest non-white row above `cutFrac` (fraction from top) — to trim space above the invoice
export function lastInkAbove(canvas, cutFrac) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width: w, height: h } = canvas;
  const limit = Math.floor(cutFrac * h);
  const d = ctx.getImageData(0, 0, w, limit).data;
  for (let y = limit - 1; y >= 0; y -= 1) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) return Math.min(cutFrac, (y + 1) / h + 0.006);
    }
  }
  return null;
}

// Crop an image file at full resolution and return PNG bytes (no quality loss)
async function croppedPng(src, crop) {
  const bmp = await createImageBitmap(new Blob([src.bytes], { type: src.type }));
  const sx = Math.round(bmp.width * crop.l);
  const sy = Math.round(bmp.height * crop.t);
  const sw = Math.max(1, Math.round(bmp.width * (1 - crop.l - crop.r)));
  const sh = Math.max(1, Math.round(bmp.height * (1 - crop.t - crop.b)));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  canvas.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

// Crop measured on a page shown rotated by R° clockwise → the same crop on the unrotated page
export function unrotateCrop(c, R) {
  switch (R) {
    case 90:
      return { l: c.t, t: c.r, r: c.b, b: c.l };
    case 180:
      return { l: c.r, t: c.b, r: c.l, b: c.t };
    case 270:
      return { l: c.b, t: c.l, r: c.t, b: c.r };
    default:
      return c;
  }
}

// Build the printable PDF. PDF labels are embedded as vectors, so barcodes/QR stay razor sharp.
export async function buildPdf(items, sources, { sheetW, sheetH, sheetCount }) {
  const { PDFDocument, degrees } = await import('pdf-lib');
  const out = await PDFDocument.create();
  const pages = Array.from({ length: sheetCount }, () => out.addPage([sheetW * PT_PER_MM, sheetH * PT_PER_MM]));
  const docs = {};

  for (const it of items) {
    const page = pages[it.sheet];
    if (!page) continue;
    const src = sources[it.srcId];
    const { w, h } = contentSize(it);
    const s = it.scale || 1;
    const dw = w * s * PT_PER_MM; // drawn content size before rotation (pt)
    const dh = h * s * PT_PER_MM;
    const b = boxSize(it);
    const bx = it.x * PT_PER_MM;
    const by = (sheetH - it.y - b.h) * PT_PER_MM; // PDF origin is bottom-left
    const BW = b.w * PT_PER_MM;
    const BH = b.h * PT_PER_MM;
    // pdf-lib rotates counter-clockwise around (x, y); our rotation is clockwise
    const placeFor = (r) =>
      ({
        0: { x: bx, y: by, rot: 0 },
        90: { x: bx, y: by + BH, rot: -90 },
        180: { x: bx + BW, y: by + BH, rot: 180 },
        270: { x: bx + BW, y: by, rot: 90 },
      })[r];
    const place = placeFor(it.rotate || 0);

    if (it.kind === 'pdf') {
      if (!docs[it.srcId]) docs[it.srcId] = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
      const sp = docs[it.srcId].getPage(it.pageIndex);
      const mb = sp.getCropBox ? sp.getCropBox() : sp.getMediaBox();
      // The page may carry its own /Rotate (clockwise). Sizes and crop were measured on the page as it is
      // DISPLAYED (rotated); embedPage works on the unrotated page, so map the crop back and add the
      // page's rotation to ours.
      const R = ((((sp.getRotation && sp.getRotation().angle) || 0) % 360) + 360) % 360;
      const c = unrotateCrop(it.crop, R);
      const box = {
        left: mb.x + c.l * mb.width,
        right: mb.x + mb.width * (1 - c.r),
        bottom: mb.y + c.b * mb.height,
        top: mb.y + mb.height * (1 - c.t),
      };
      const total = (R + (it.rotate || 0)) % 360;
      const p = placeFor(total);
      const [w0, h0] = R % 180 ? [dh, dw] : [dw, dh]; // unrotated content size
      const emb = await out.embedPage(sp, box);
      page.drawPage(emb, { x: p.x, y: p.y, width: w0, height: h0, rotate: degrees(p.rot) });
    } else {
      const img = await out.embedPng(await croppedPng(src, it.crop));
      page.drawImage(img, { x: place.x, y: place.y, width: dw, height: dh, rotate: degrees(place.rot) });
    }
  }
  return out.save();
}
