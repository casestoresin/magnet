// Client-safe Cloudinary URL helpers (insert a transformation into a delivery URL)

export function cldTransform(url, transformation) {
  if (!url || !url.includes('/upload/')) return url;
  return url.replace('/upload/', `/upload/${transformation}/`);
}

// Small square thumbnail for the library (screen only, never printed)
export const thumbUrl = (url) => cldTransform(url, 'c_fill,w_300,h_300,g_auto,f_auto,q_auto');

// Formats every browser can show as-is
const BROWSER_FORMATS = /\.(jpe?g|png|webp|gif|avif|svg)(\?|$)/i;

// Photo used on the magnets (editing + printing) at ORIGINAL quality:
//  - JPG / PNG / WebP …: the untouched original file — no compression, no resize, no format change.
//    Chrome puts these bytes into the print / PDF unchanged (JPEG stays the exact original file).
//  - HEIC / HEIF / TIFF … (browsers can't show them): converted once to JPG at 100% quality,
//    full size (Cloudinary uses 4:4:4 colour at q_100 and keeps the Display P3 profile; measured
//    ~57 dB PSNR vs a lossless decode — invisible). Chrome then puts these exact JPG bytes into
//    the PDF. Do NOT switch to f_png: Chrome re-encodes PNGs into the PDF and, for Display P3
//    photos, shifted colours by up to 74/255 in our test.
export const printUrl = (url) => {
  if (!url) return url;
  if (BROWSER_FORMATS.test(url)) return url;
  return cldTransform(url, 'f_jpg,q_100');
};

// ---------- brightness / contrast / … adjustments at full resolution ----------
// A CSS/SVG `filter` on the photo makes Chrome rasterise it when printing / saving as PDF at a
// fixed ~300 DPI of the magnet area (measured: a 1884×4080 photo became 789×1089, colour profile
// dropped). So instead the adjustment is "baked" once into a copy of the photo at its ORIGINAL
// pixel size (same filter maths, via canvas) and saved as lossless PNG; that copy is printed
// without any filter, so Chrome embeds it at full resolution.

// CSS filter string for a slot's adjustments, or '' when every value is the default (no filter).
export function adjustmentFilter(slot) {
  if (!slot) return '';
  const b = slot.brightness ?? 100;
  const c = slot.contrast ?? 100;
  const s = slot.saturate ?? 100;
  const g = slot.grayscale ?? 0;
  const p = slot.sepia ?? 0;
  if (b === 100 && c === 100 && s === 100 && !g && !p) return '';
  return `brightness(${b}%) contrast(${c}%) saturate(${s}%) grayscale(${g}%) sepia(${p}%)`;
}

const baked = new Map(); // key -> { promise, url, refs, timer }
const pending = new Set();

function canvasFilterSupported() {
  if (typeof document === 'undefined') return false;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    return !!ctx && 'filter' in ctx;
  } catch {
    return false;
  }
}

function bake(src, filter) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // Cloudinary sends Access-Control-Allow-Origin: *
    img.onload = () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const canvas = document.createElement('canvas');
        canvas.width = w; // original pixel size — no resampling
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.filter = filter;
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(async (blob) => {
          if (!blob) return reject(new Error('Could not export adjusted photo'));
          const url = URL.createObjectURL(blob);
          // decode before swapping it in, so the magnet doesn't flash
          try {
            const check = new Image();
            check.src = url;
            await check.decode();
          } catch {}
          resolve(url);
        }, 'image/png'); // lossless
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error('Could not load photo for adjustments'));
    img.src = src;
  });
}

// Get (and hold) a full-resolution adjusted copy. Returns { key, promise } or null when not
// possible (no filter, no canvas filter support → caller keeps the CSS filter).
export function acquireAdjusted(src, filter) {
  if (!src || !filter || !canvasFilterSupported()) return null;
  const key = `${filter}|${src}`;
  let e = baked.get(key);
  if (!e) {
    e = { refs: 0, url: null, timer: null };
    e.promise = bake(src, filter).then((url) => (e.url = url));
    e.promise.catch(() => baked.delete(key));
    pending.add(e.promise);
    e.promise.finally(() => pending.delete(e.promise)).catch(() => {});
    baked.set(key, e);
  }
  clearTimeout(e.timer);
  e.refs += 1;
  return { key, promise: e.promise };
}

export function releaseAdjusted(key) {
  const e = baked.get(key);
  if (!e) return;
  e.refs -= 1;
  if (e.refs > 0) return;
  // keep it a minute (undo / re-select), then free the memory
  e.timer = setTimeout(() => {
    if (e.refs > 0) return;
    baked.delete(key);
    if (e.url) URL.revokeObjectURL(e.url);
  }, 60000);
}

// Resolves once every adjusted photo on the page is ready at full resolution.
// The print button should `await window.__magnetPrintReady?.()` before window.print().
export async function adjustedPhotosReady() {
  await new Promise((r) => setTimeout(r, 300)); // let just-changed sliders start their bake
  await Promise.allSettled([...pending]);
}
if (typeof window !== 'undefined') window.__magnetPrintReady = adjustedPhotosReady;
