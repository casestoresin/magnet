'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TopNav from '@/components/TopNav';
import { UnitInput, Toggle, Slider } from '@/components/ui/Inputs';
import { PX_PER_MM, MM_PER_PX } from '@/lib/units';
import {
  PER_PAGE,
  SHEETS,
  autoArrange,
  boxSize,
  buildPdf,
  cropFor,
  detectTrim,
  lastInkAbove,
  sizeWarning,
} from '@/lib/label-sheet';

let uid = 0;
const nextId = () => `i${Date.now().toString(36)}${(uid++).toString(36)}`;

// ---------- reading uploaded files ----------

async function pdfjsLib() {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
  return pdfjs;
}

async function readPdf(file, bytes, srcId, onStatus) {
  const pdfjs = await pdfjsLib();
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const out = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    onStatus(`Reading ${file.name} — page ${p} of ${pdf.numPages}…`);
    const page = await pdf.getPage(p);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    // Meesho-style pages: the invoice starts at "BILL OF SUPPLY" / "TAX INVOICE"
    let cut = null;
    let trimAboveCut = null;
    try {
      const tc = await page.getTextContent();
      const inv = tc.items.find((t) => /bill\s*of\s*supply|tax\s*invoice/i.test(t.str || ''));
      if (inv) {
        const [, top] = vp1.convertToViewportPoint(inv.transform[4], inv.transform[5] + (inv.height || 8) * 1.6);
        cut = Math.max(0.05, Math.min(0.98, top / vp1.height));
        trimAboveCut = lastInkAbove(canvas, cut);
      }
    } catch {}

    out.push({
      id: nextId(),
      srcId,
      pageIndex: p - 1,
      kind: 'pdf',
      name: pdf.numPages > 1 ? `${file.name} · p${p}` : file.name,
      srcW: vp1.width,
      srcH: vp1.height,
      preview: canvas.toDataURL('image/jpeg', 0.88),
      auto: { trim: detectTrim(canvas), cut, trimAboveCut },
      crop: { l: 0, t: 0, r: 0, b: 0 },
      rotate: 0,
      scale: 1,
      x: 0,
      y: 0,
      sheet: 0,
    });
  }
  return out;
}

async function readImage(file, bytes, srcId) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: file.type }));
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return [
    {
      id: nextId(),
      srcId,
      pageIndex: 0,
      kind: 'image',
      name: file.name,
      srcW: bmp.width * 0.75, // treat as 96 dpi for its starting size
      srcH: bmp.height * 0.75,
      pxW: bmp.width,
      pxH: bmp.height,
      preview: canvas.toDataURL('image/jpeg', 0.9),
      auto: { trim: detectTrim(canvas), cut: null },
      crop: { l: 0, t: 0, r: 0, b: 0 },
      rotate: 0,
      scale: 1,
      x: 0,
      y: 0,
      sheet: 0,
    },
  ];
}

// ---------- page ----------

export default function LabelSheetPage() {
  const sources = useRef({});
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [extraSheets, setExtraSheets] = useState(0);
  const [zoom, setZoom] = useState(0.5);
  const [over, setOver] = useState(false);
  const [s, setS] = useState({
    sheet: 'a4',
    w: 210,
    h: 297,
    perPage: '4',
    rows: 2,
    cols: 2,
    margin: 5,
    gap: 4,
    autoRotate: true,
    trim: true,
    cutInvoice: false,
    allowEnlarge: false,
    cutLines: false,
  });
  const fileInput = useRef(null);
  const wrapRef = useRef(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Remember the page settings for next time (this browser only)
  const settingsLoaded = useRef(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('labelSheetSettings') || 'null');
      if (saved && typeof saved === 'object') setS((o) => ({ ...o, ...saved }));
    } catch {}
    settingsLoaded.current = true;
  }, []);
  useEffect(() => {
    if (!settingsLoaded.current) return;
    try {
      localStorage.setItem('labelSheetSettings', JSON.stringify(s));
    } catch {}
  }, [s]);

  const cfg = useMemo(() => {
    const pp = PER_PAGE.find((p) => p.id === s.perPage);
    return {
      sheetW: s.w,
      sheetH: s.h,
      margin: s.margin,
      gap: s.gap,
      rows: pp?.rows || Math.max(1, s.rows),
      cols: pp?.cols || Math.max(1, s.cols),
      autoRotate: s.autoRotate,
      allowEnlarge: s.allowEnlarge,
    };
  }, [s]);

  const arrange = useCallback((list, settings = s, c = cfg) => autoArrange(list.map((it) => ({ ...it, crop: cropFor(it, settings) })), c), [s, cfg]);

  // Layout settings changed → re-arrange everything
  useEffect(() => {
    setItems((list) => (list.length ? arrange(list) : list));
  }, [arrange]);

  const sheetCount = Math.max(1, items.reduce((m, it) => Math.max(m, it.sheet + 1), 0) + extraSheets);

  // zoom to fit the sheet width
  useEffect(() => {
    const fit = () => {
      const el = wrapRef.current;
      if (!el) return;
      const z = (el.clientWidth - 60) / (s.w * PX_PER_MM);
      setZoom(Math.max(0.2, Math.min(1.2, Math.round(z * 100) / 100)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [s.w]);

  useEffect(() => {
    const warn = (e) => {
      if (itemsRef.current.length) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || f.type.startsWith('image/'));
    if (!files.length) return;
    setBusy(true);
    const added = [];
    const errors = [];
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const srcId = nextId();
        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
        sources.current[srcId] = { bytes, type: file.type, kind: isPdf ? 'pdf' : 'image' };
        added.push(...(isPdf ? await readPdf(file, bytes, srcId, setStatus) : await readImage(file, bytes, srcId)));
      } catch (e) {
        console.error(e);
        errors.push(`${file.name}: ${e.message}`);
      }
    }
    // keep labels already on the sheet where he put them; new ones go into the next free grid spots
    setItems((list) => {
      if (!list.length) return arrange(added);
      return [...list, ...autoArrange(added.map((it) => ({ ...it, crop: cropFor(it, s) })), cfg, list.length)];
    });
    setStatus(errors.length ? `⚠ ${errors.join(' · ')}` : `Added ${added.length} label(s)`);
    setBusy(false);
  };

  const patchItem = (id, patch) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  const removeItem = (id) => {
    setItems((list) => list.filter((it) => it.id !== id));
    if (selected === id) setSelected(null);
  };
  const moveInList = (id, dir) =>
    setItems((list) => {
      const i = list.findIndex((it) => it.id === id);
      const j = i + dir;
      if (j < 0 || j >= list.length) return list;
      const copy = [...list];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return arrange(copy);
    });

  // ---------- drag & resize on the sheet ----------
  const startDrag = (e, it, mode) => {
    e.preventDefault();
    e.stopPropagation();
    setSelected(it.id);
    const start = { x: e.clientX, y: e.clientY, ix: it.x, iy: it.y, scale: it.scale, bw: boxSize(it).w };
    const k = MM_PER_PX / zoom;
    const move = (ev) => {
      const dx = (ev.clientX - start.x) * k;
      const dy = (ev.clientY - start.y) * k;
      if (mode === 'move') patchItem(it.id, { x: start.ix + dx, y: start.iy + dy });
      else patchItem(it.id, { scale: Math.max(0.1, start.scale * ((start.bw + dx) / start.bw)) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (!selected || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') removeItem(selected);
      if (e.key === 'Escape') setSelected(null);
      if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const st = e.shiftKey ? 5 : 0.5;
        const it = itemsRef.current.find((x) => x.id === selected);
        if (!it) return;
        patchItem(selected, {
          x: it.x + (e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0),
          y: it.y + (e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0),
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------- output ----------
  const makePdf = async () => {
    setBusy(true);
    setStatus('Building PDF…');
    try {
      const bytes = await buildPdf(items, sources.current, { sheetW: s.w, sheetH: s.h, sheetCount });
      setStatus(`PDF ready — ${sheetCount} page(s), ${items.length} label(s)`);
      return new Blob([bytes], { type: 'application/pdf' });
    } catch (e) {
      console.error(e);
      setStatus(`⚠ Could not build PDF: ${e.message}`);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    const blob = await makePdf();
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `labels-${new Date().toISOString().slice(0, 10)}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  };

  const print = async () => {
    const blob = await makePdf();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    frame.src = url;
    frame.onload = () => {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch {
        window.open(url, '_blank'); // some browsers block printing from a frame
      }
    };
    document.body.appendChild(frame);
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 120000);
  };

  const sel = items.find((it) => it.id === selected);
  const setCrop = (side, v) => sel && patchItem(sel.id, { crop: { ...sel.crop, [side]: v / 100 }, manualCrop: true });

  return (
    <>
      <TopNav />
      <div className="ls">
        <aside className="ls-side">
          <div
            className={`dropzone ${over ? 'over' : ''}`}
            onClick={() => !busy && fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              addFiles(e.dataTransfer.files);
            }}
          >
            <input ref={fileInput} type="file" multiple accept="application/pdf,.pdf,image/*" hidden onChange={(e) => (addFiles(e.target.files), (e.target.value = ''))} />
            <strong>⬆ Add labels / manifests</strong>
            <span>PDFs (every page = one label) or images · nothing is uploaded to the internet</span>
          </div>
          {status && <div className={`label-status ${busy ? 'busy' : ''}`}>{status}</div>}

          <section className="panel-section">
            <div className="panel-section-head">
              <h4>Page</h4>
            </div>
            <label className="field">
              <span className="field-label">Paper</span>
              <select
                className="input"
                value={s.sheet}
                onChange={(e) => {
                  const p = SHEETS.find((x) => x.id === e.target.value);
                  setS((o) => ({ ...o, sheet: p.id, ...(p.w ? (o.w > o.h ? { w: p.h, h: p.w } : { w: p.w, h: p.h }) : {}) }));
                }}
              >
                {SHEETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {s.sheet === 'custom' && (
              <div className="grid-2">
                <UnitInput label="Width" unit="mm" min={30} valueMM={s.w} onChange={(v) => setS((o) => ({ ...o, w: v }))} />
                <UnitInput label="Height" unit="mm" min={30} valueMM={s.h} onChange={(v) => setS((o) => ({ ...o, h: v }))} />
              </div>
            )}
            <div className="seg">
              <button className={s.h >= s.w ? 'active' : ''} onClick={() => s.w > s.h && setS((o) => ({ ...o, w: o.h, h: o.w }))}>
                ▯ Portrait
              </button>
              <button className={s.w > s.h ? 'active' : ''} onClick={() => s.h >= s.w && setS((o) => ({ ...o, w: o.h, h: o.w }))}>
                ▭ Landscape
              </button>
            </div>
            <label className="field">
              <span className="field-label">Labels per page</span>
              <select className="input" value={s.perPage} onChange={(e) => setS((o) => ({ ...o, perPage: e.target.value }))}>
                {PER_PAGE.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            {s.perPage === 'custom' && (
              <div className="grid-2">
                <label className="field">
                  <span className="field-label">Rows</span>
                  <input className="input" type="number" min={1} max={10} value={s.rows} onChange={(e) => setS((o) => ({ ...o, rows: Math.max(1, +e.target.value || 1) }))} />
                </label>
                <label className="field">
                  <span className="field-label">Columns</span>
                  <input className="input" type="number" min={1} max={10} value={s.cols} onChange={(e) => setS((o) => ({ ...o, cols: Math.max(1, +e.target.value || 1) }))} />
                </label>
              </div>
            )}
            <div className="grid-2">
              <UnitInput label="Page margin" unit="mm" valueMM={s.margin} onChange={(v) => setS((o) => ({ ...o, margin: v }))} />
              <UnitInput label="Gap" unit="mm" valueMM={s.gap} onChange={(v) => setS((o) => ({ ...o, gap: v }))} />
            </div>
            <Toggle label="Turn labels 90° when they fit bigger" checked={s.autoRotate} onChange={(v) => setS((o) => ({ ...o, autoRotate: v }))} />
            <Toggle label="Cut away white space around labels" checked={s.trim} onChange={(v) => setS((o) => ({ ...o, trim: v }))} />
            <Toggle label="Meesho: hide the invoice part (label only)" checked={s.cutInvoice} onChange={(v) => setS((o) => ({ ...o, cutInvoice: v }))} />
            <Toggle label="Allow enlarging small labels" checked={s.allowEnlarge} onChange={(v) => setS((o) => ({ ...o, allowEnlarge: v }))} />
            <Toggle label="Show cutting guides (screen only)" checked={s.cutLines} onChange={(v) => setS((o) => ({ ...o, cutLines: v }))} />
            <p className="hint">Changing these re-arranges all labels. Afterwards you can drag labels anywhere and resize them from the corner.</p>
            <button className="btn ghost block" disabled={!items.length} onClick={() => setItems((l) => arrange(l))}>
              ⟳ Auto-arrange again
            </button>
          </section>

          {sel && (
            <section className="panel-section">
              <div className="panel-section-head">
                <h4>Selected label</h4>
                <button className="link" onClick={() => setSelected(null)}>
                  Close
                </button>
              </div>
              <p className="hint ls-name">{sel.name}</p>
              <Slider label="Size" min={10} max={200} value={Math.round(sel.scale * 100)} onChange={(v) => patchItem(sel.id, { scale: v / 100 })} format={(v) => `${v}%`} />
              <div className="btn-row">
                <button className="btn ghost" onClick={() => patchItem(sel.id, { rotate: (sel.rotate + 270) % 360 })}>
                  ⟲ 90°
                </button>
                <button className="btn ghost" onClick={() => patchItem(sel.id, { rotate: (sel.rotate + 90) % 360 })}>
                  ⟳ 90°
                </button>
              </div>
              <span className="field-label">Crop (cut from each side)</span>
              <div className="grid-2">
                <Slider label="Top" min={0} max={90} value={Math.round(sel.crop.t * 100)} onChange={(v) => setCrop('t', v)} format={(v) => `${v}%`} />
                <Slider label="Bottom" min={0} max={90} value={Math.round(sel.crop.b * 100)} onChange={(v) => setCrop('b', v)} format={(v) => `${v}%`} />
                <Slider label="Left" min={0} max={90} value={Math.round(sel.crop.l * 100)} onChange={(v) => setCrop('l', v)} format={(v) => `${v}%`} />
                <Slider label="Right" min={0} max={90} value={Math.round(sel.crop.r * 100)} onChange={(v) => setCrop('r', v)} format={(v) => `${v}%`} />
              </div>
              <button className="btn ghost block" onClick={() => patchItem(sel.id, { manualCrop: false, crop: cropFor({ ...sel, manualCrop: false }, s) })}>
                Reset crop to automatic
              </button>
              <label className="field">
                <span className="field-label">Page</span>
                <select className="input" value={sel.sheet} onChange={(e) => patchItem(sel.id, { sheet: +e.target.value })}>
                  {Array.from({ length: sheetCount + 1 }, (_, i) => (
                    <option key={i} value={i}>
                      Page {i + 1}
                      {i === sheetCount ? ' (new)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div className="btn-row">
                <button
                  className="btn ghost"
                  onClick={() => {
                    const copy = { ...sel, id: nextId(), x: sel.x + 5, y: sel.y + 5 };
                    setItems((l) => [...l, copy]);
                    setSelected(copy.id);
                  }}
                >
                  ⧉ Duplicate
                </button>
                <button className="btn danger" onClick={() => removeItem(sel.id)}>
                  Delete
                </button>
              </div>
            </section>
          )}

          {items.length > 0 && (
            <section className="panel-section">
              <div className="panel-section-head">
                <h4>Labels ({items.length})</h4>
                <button
                  className="link"
                  onClick={() => {
                    if (!confirm('Remove all labels?')) return;
                    setItems([]);
                    setSelected(null);
                    setExtraSheets(0);
                    sources.current = {};
                  }}
                >
                  Clear all
                </button>
              </div>
              <ul className="ls-list">
                {items.map((it, i) => {
                  const w = sizeWarning(it);
                  return (
                    <li key={it.id} className={it.id === selected ? 'active' : ''} onClick={() => setSelected(it.id)}>
                      <img src={it.preview} alt="" />
                      <div>
                        <span>{it.name}</span>
                        <small>
                          Page {it.sheet + 1} · {Math.round(it.scale * 100)}%{it.rotate ? ` · ${it.rotate}°` : ''}
                        </small>
                        {w && <small className={`q-${w.level}`}>{w.text}</small>}
                      </div>
                      <button title="Earlier" disabled={i === 0} onClick={(e) => (e.stopPropagation(), moveInList(it.id, -1))}>
                        ↑
                      </button>
                      <button title="Later" disabled={i === items.length - 1} onClick={(e) => (e.stopPropagation(), moveInList(it.id, 1))}>
                        ↓
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </aside>

        <main className="ls-canvas" ref={wrapRef} onPointerDown={(e) => e.target === e.currentTarget && setSelected(null)}>
          <div className="ls-toolbar">
            <span className="muted sm ls-stats">
              {items.length} label(s) · {sheetCount} page(s) · zoom {Math.round(zoom * 100)}%
            </span>
            <div className="spacer" />
            <button className="btn ghost" onClick={() => setExtraSheets((n) => n + 1)}>
              + Empty page
            </button>
            <button className="btn ghost" disabled={!items.length || busy} onClick={download}>
              ⬇ Download PDF
            </button>
            <button className="btn primary" disabled={!items.length || busy} onClick={print}>
              🖨 Print
            </button>
          </div>
          <p className="hint ls-tip">
            Print at <b>100% / Actual size</b> (not “Fit to page”). Labels from PDFs stay vector — barcodes and QR codes print as sharp as
            the original.
          </p>

          {!items.length && (
            <div className="ls-empty">
              <span className="empty-icon" aria-hidden="true">
                🏷
              </span>
              Add label or manifest PDFs on the left to start.
            </div>
          )}

          {items.length > 0 &&
            Array.from({ length: sheetCount }, (_, si) => (
              <div key={si} className="ls-sheet-wrap">
                <div className="ls-sheet-head">Page {si + 1}</div>
                <div className="ls-sheet" style={{ width: `${s.w}mm`, height: `${s.h}mm`, zoom }} onPointerDown={(e) => e.target === e.currentTarget && setSelected(null)}>
                  {s.cutLines && <div className="ls-margin" style={{ inset: `${s.margin}mm` }} />}
                  {items
                    .filter((it) => it.sheet === si)
                    .map((it) => {
                      const b = boxSize(it);
                      const rotated = it.rotate % 180 !== 0;
                      const innerW = rotated ? b.h : b.w;
                      const innerH = rotated ? b.w : b.h;
                      const c = it.crop;
                      const imgW = innerW / Math.max(0.02, 1 - c.l - c.r);
                      const imgH = innerH / Math.max(0.02, 1 - c.t - c.b);
                      const warn = sizeWarning(it);
                      return (
                        <div
                          key={it.id}
                          className={`ls-item ${it.id === selected ? 'sel' : ''} ${warn ? `w-${warn.level}` : ''}`}
                          style={{ left: `${it.x}mm`, top: `${it.y}mm`, width: `${b.w}mm`, height: `${b.h}mm` }}
                          onPointerDown={(e) => startDrag(e, it, 'move')}
                        >
                          <div
                            className="ls-inner"
                            style={{
                              width: `${innerW}mm`,
                              height: `${innerH}mm`,
                              left: `${(b.w - innerW) / 2}mm`,
                              top: `${(b.h - innerH) / 2}mm`,
                              transform: `rotate(${it.rotate}deg)`,
                            }}
                          >
                            <img
                              src={it.preview}
                              alt=""
                              draggable={false}
                              style={{ width: `${imgW}mm`, height: `${imgH}mm`, left: `${-c.l * imgW}mm`, top: `${-c.t * imgH}mm` }}
                            />
                          </div>
                          {s.cutLines && <div className="ls-cut" />}
                          <span className="ls-badge">{Math.round(it.scale * 100)}%</span>
                          <span className="ls-handle" onPointerDown={(e) => startDrag(e, it, 'resize')} title="Drag to resize (keeps proportions)" />
                        </div>
                      );
                    })}
                </div>
              </div>
            ))}
        </main>
      </div>
    </>
  );
}
