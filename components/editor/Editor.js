'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Sheet from './Sheet';
import LeftPanel from './LeftPanel';
import PropertiesPanel from './PropertiesPanel';
import { usePhotos } from '@/components/PhotoLibrary';
import { api, logout } from '@/lib/api';
import { computeLayout, imageArea, pagesNeeded, placeImage } from '@/lib/layout';
import { autoArrange, fillPageItems, frameTemplate, itemsFromGrid, placeNewItem, problemItems, rotatedFrame, snapPosition } from '@/lib/free';
import { DEFAULT_SLOT, defaultProject } from '@/lib/presets';
import { UNITS, UNIT_LABELS, MM_PER_PX, PX_PER_MM } from '@/lib/units';
import { layerId, legacyCaptionToLayer } from '@/lib/text';

const STYLE_KEYS = ['fit', 'brightness', 'contrast', 'saturate', 'grayscale', 'sepia', 'bg', 'layers'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && k in o).map((k) => [k, o[k]]));

function slotFromPhoto(photo, old) {
  return {
    ...DEFAULT_SLOT,
    ...(old ? pick(old, STYLE_KEYS) : {}),
    photoId: photo._id,
    url: photo.url,
    w: photo.width,
    h: photo.height,
    name: photo.name,
  };
}

function normalize(p) {
  const base = defaultProject();
  const frame = { ...base.frame, ...(p.frame || {}) };
  const items = p.items || [];
  // Old single captions become text layers
  const slots = (p.slots || []).map((s, i) => {
    if (!s || !s.text || (s.layers && s.layers.length)) return s;
    const f = p.layoutMode === 'free' && items[i] ? items[i].frame : frame;
    const { text, ...rest } = s;
    return { ...rest, text: '', layers: [legacyCaptionToLayer(s, f)] };
  });
  return {
    ...base,
    ...p,
    page: { ...base.page, ...(p.page || {}) },
    frame,
    grid: { ...base.grid, ...(p.grid || {}) },
    marks: { ...base.marks, ...(p.marks || {}) },
    slots,
    items,
    layoutMode: p.layoutMode || 'grid',
  };
}

const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);

// Put photos into empty frames (or overwrite), starting at `start`.
// In free layout, new frames of the current Frame-tab size are added when frames run out.
function fillPhotos(p, photos, start, overwrite) {
  const free = p.layoutMode === 'free';
  const slots = [...p.slots];
  const items = [...(p.items || [])];
  const placed = [];
  let i = start;
  for (const photo of photos) {
    if (!overwrite) while ((!free || i < items.length) && slots[i] && slots[i].url) i++;
    if (free && i >= items.length) {
      const tmp = { ...p, items };
      items.push(placeNewItem(tmp, frameTemplate(p.frame), 0, false, pagesNeeded(tmp, 0)));
      i = items.length - 1;
    }
    slots[i] = slotFromPhoto(photo, slots[i]);
    placed.push(i);
    i++;
  }
  const next = { ...p, slots, items };
  return { next: { ...next, pageCount: pagesNeeded(next, computeLayout(next).perPage) }, placed };
}

export default function Editor({ id }) {
  const [project, setProject] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [selection, setSelection] = useState([]);
  const [zoom, setZoom] = useState(0.6);
  const [saveState, setSaveState] = useState('saved');
  const [printOpen, setPrintOpen] = useState(false);
  const [printOpts, setPrintOpts] = useState({ skipEmpty: true, from: 1, to: 999 });
  const [calibration, setCalibration] = useState(false);
  const [toast, setToast] = useState('');
  const [dragTool, setDragTool] = useState('move'); // free layout: 'move' frames or 'pan' photo
  const [activePage, setActivePage] = useState(0);
  const [activeLayer, setActiveLayer] = useState(null); // { index, id } — text/sticker being edited
  const [fontTick, setFontTick] = useState(0);
  const activeLayerRef = useRef(null);
  activeLayerRef.current = activeLayer;

  const lib = usePhotos({ project: id }); // only this order's photos
  const [stickers, setStickers] = useState([]); // PNG / "sticker" images from the whole library
  useEffect(() => {
    api
      .listPhotos({ stickers: 1 })
      .then((d) => setStickers(d.photos || []))
      .catch(() => {});
  }, []);
  const stickerPool = useMemo(() => {
    const seen = new Set();
    return [...lib.photos, ...stickers].filter((p) => (seen.has(p._id) ? false : seen.add(p._id)));
  }, [lib.photos, stickers]);
  const projectRef = useRef(null);
  const zoomRef = useRef(zoom);
  const past = useRef([]);
  const future = useRef([]);
  const lastMerge = useRef({ key: null, t: 0 });
  const clipboard = useRef(null);
  const wrapRef = useRef(null);
  const loaded = useRef(false);
  const saveTimer = useRef(null);
  const [, forceRender] = useState(0);

  zoomRef.current = zoom;

  // ---------- load ----------
  useEffect(() => {
    api
      .getProject(id)
      .then(({ project }) => {
        const p = normalize(project);
        projectRef.current = p;
        setProject(p);
        requestAnimationFrame(() => fitToScreen(p));
      })
      .catch((e) => setLoadError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ---------- state + history ----------
  const update = useCallback((fn, { record = true, mergeKey = null } = {}) => {
    const prev = projectRef.current;
    if (!prev) return;
    const next = typeof fn === 'function' ? fn(prev) : { ...prev, ...fn };
    if (next === prev) return;
    const now = Date.now();
    const merging = mergeKey && lastMerge.current.key === mergeKey && now - lastMerge.current.t < 1000;
    if (record && !merging) {
      past.current.push(prev);
      if (past.current.length > 100) past.current.shift();
      future.current = [];
    }
    lastMerge.current = { key: mergeKey, t: now };
    projectRef.current = next;
    setProject(next);
  }, []);

  const patch = useCallback(
    (section, obj) => update((p) => ({ ...p, [section]: { ...p[section], ...obj } }), { mergeKey: `${section}:${Object.keys(obj).join(',')}` }),
    [update]
  );
  const patchRoot = useCallback((obj) => update((p) => ({ ...p, ...obj }), { mergeKey: `root:${Object.keys(obj).join(',')}` }), [update]);

  const undo = useCallback(() => {
    if (!past.current.length) return;
    future.current.push(projectRef.current);
    const prev = past.current.pop();
    projectRef.current = prev;
    lastMerge.current = { key: null, t: 0 };
    setProject(prev);
  }, []);
  const redo = useCallback(() => {
    if (!future.current.length) return;
    past.current.push(projectRef.current);
    const next = future.current.pop();
    projectRef.current = next;
    lastMerge.current = { key: null, t: 0 };
    setProject(next);
  }, []);

  // ---------- autosave ----------
  const save = useCallback(async () => {
    const p = projectRef.current;
    if (!p) return;
    setSaveState('saving');
    try {
      const slots = [...p.slots];
      while (slots.length && !(slots[slots.length - 1] && slots[slots.length - 1].url)) slots.pop();
      const { _id, createdAt, updatedAt, __v, ...body } = p;
      await api.saveProject(id, { ...body, slots });
      if (projectRef.current === p) setSaveState('saved');
    } catch (e) {
      setSaveState('error');
      setToast(`Save failed: ${e.message}`);
    }
  }, [id]);

  useEffect(() => {
    if (!project) return;
    if (!loaded.current) {
      loaded.current = true;
      return;
    }
    setSaveState('unsaved');
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(save, 800);
  }, [project, save]);

  useEffect(() => {
    const h = (e) => {
      if (saveState !== 'saved') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [saveState]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // ---------- derived ----------
  const layout = useMemo(() => (project ? computeLayout(project) : null), [project]);
  const totalPages = project && layout ? pagesNeeded(project, layout.perPage) : 1;
  const filledCount = project ? project.slots.filter((s) => s && s.url).length : 0;
  const isFree = project?.layoutMode === 'free';
  const problems = useMemo(() => (project?.layoutMode === 'free' ? problemItems(project) : null), [project]);
  const dragToolRef = useRef(dragTool);
  dragToolRef.current = dragTool;

  // ---------- web fonts: load the ones in use, then re-measure text ----------
  const fontsKey = useMemo(() => {
    const set = new Set();
    project?.slots.forEach((s) => s?.layers?.forEach((l) => l.type === 'text' && set.add(`${l.italic ? 'italic ' : ''}${l.weight || 400}|${l.font}`)));
    return [...set].sort().join('§');
  }, [project]);
  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts || !fontsKey) return;
    let alive = true;
    Promise.all(
      fontsKey.split('§').map((k) => {
        const [w, f] = k.split('|');
        return document.fonts.load(`${w} 40px ${f}`).catch(() => {});
      })
    ).then(() => alive && setFontTick((t) => t + 1));
    return () => {
      alive = false;
    };
  }, [fontsKey]);

  // Drop the layer selection when its magnet is no longer selected
  useEffect(() => {
    if (activeLayer && !selection.includes(activeLayer.index)) setActiveLayer(null);
  }, [selection, activeLayer]);
  const usage = useMemo(() => {
    const u = {};
    project?.slots.forEach((s) => {
      if (s && s.photoId) u[s.photoId] = (u[s.photoId] || 0) + 1;
    });
    return u;
  }, [project]);

  // ---------- zoom ----------
  const fitToScreen = useCallback((p = projectRef.current) => {
    const el = wrapRef.current;
    if (!el || !p) return;
    const w = el.clientWidth - 80;
    const h = el.clientHeight - 90;
    const z = Math.min(w / (p.page.width * PX_PER_MM), h / (p.page.height * PX_PER_MM));
    setZoom(Math.max(0.1, Math.min(3, Math.round(z * 100) / 100)));
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.max(0.1, Math.min(4, Math.round(z * (e.deltaY < 0 ? 1.1 : 0.9) * 100) / 100)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [project === null]); // attach once canvas exists

  // ---------- slot helpers ----------
  const setSlots = useCallback(
    (fn, opts) =>
      update((p) => {
        const slots = [...p.slots];
        fn(slots, p);
        const lay = computeLayout(p);
        const next = { ...p, slots };
        return { ...next, pageCount: pagesNeeded(next, lay.perPage) };
      }, opts),
    [update]
  );

  const patchSlots = useCallback(
    (indices, obj) =>
      setSlots(
        (slots) => {
          indices.forEach((i) => {
            if (slots[i] && slots[i].url) slots[i] = { ...slots[i], ...obj };
          });
        },
        { mergeKey: `slots:${indices.join(',')}:${Object.keys(obj).join(',')}` }
      ),
    [setSlots]
  );

  const clearSlots = useCallback(
    (indices) =>
      setSlots((slots) => {
        indices.forEach((i) => (slots[i] = null));
      }),
    [setSlots]
  );

  const placePhoto = useCallback(
    (index, photo) =>
      setSlots((slots) => {
        slots[index] = slotFromPhoto(photo, slots[index]);
      }),
    [setSlots]
  );

  const onPhotoClick = useCallback(
    (photo) => {
      const sel = selection;
      if (sel.length) {
        setSlots((slots) => sel.forEach((i) => (slots[i] = slotFromPhoto(photo, slots[i]))));
      } else {
        // nothing selected → put the photo in the next empty magnet. Don't select it, so the
        // next click fills the NEXT magnet instead of replacing this one.
        let placed = [];
        update((p) => {
          const r = fillPhotos(p, [photo], 0, false);
          placed = r.placed;
          return r.next;
        });
        if (placed.length) setToast(`Placed in magnet ${placed[0] + 1} — click more photos to fill the next ones`);
      }
    },
    [selection, setSlots, update]
  );

  const onAutoFill = useCallback(
    (photos, { copies = 1, overwrite = false, fromSelected = false }) => {
      const queue = photos.flatMap((p) => Array.from({ length: copies }, () => p));
      const start = fromSelected && selection.length ? Math.min(...selection) : 0;
      update((p) => fillPhotos(p, queue, start, overwrite).next);
      setToast(`Placed ${queue.length} magnet(s)`);
    },
    [selection, update]
  );

  // ---------- free layout ----------
  const indicesOnPage = useCallback(
    (pi) => {
      const p = projectRef.current;
      const perPg = computeLayout(p).perPage;
      if (p.layoutMode === 'free') return (p.items || []).map((it, i) => (it.page === pi ? i : -1)).filter((i) => i >= 0);
      return range(pi * perPg, (pi + 1) * perPg);
    },
    []
  );

  const removeItems = useCallback(
    (indices) => {
      const drop = new Set(indices);
      update((p) => {
        const items = [];
        const slots = [];
        (p.items || []).forEach((it, i) => {
          if (!drop.has(i)) {
            items.push(it);
            slots.push(p.slots[i] || null);
          }
        });
        return { ...p, items, slots };
      });
      setSelection([]);
    },
    [update]
  );

  const free = useMemo(
    () => ({
      setMode: (mode) => {
        const p = projectRef.current;
        if (mode === p.layoutMode) return;
        if (mode === 'free') {
          const lay = computeLayout(p);
          const pages = pagesNeeded(p, lay.perPage);
          update({ layoutMode: 'free', items: itemsFromGrid(p, lay, pages), pageCount: pages });
          setToast('Free layout on — your current grid was kept. Now add frames of any size.');
        } else {
          const mixed = new Set((p.items || []).map((it) => `${it.frame.width}x${it.frame.height}`)).size > 1;
          if (mixed && !confirm('Grid mode uses ONE frame size for everything. Mixed sizes will be lost (photos are kept in order). Continue?')) return;
          update({ layoutMode: 'grid', items: [] });
        }
        setSelection([]);
      },
      addFrame: (rotate = false) => {
        let idx = -1;
        update((p) => {
          const f = rotate ? rotatedFrame(frameTemplate(p.frame)) : frameTemplate(p.frame);
          const tot = pagesNeeded(p, 0);
          const item = placeNewItem(p, f, Math.min(activePage, tot - 1), false, tot);
          const items = [...(p.items || []), item];
          idx = items.length - 1;
          const next = { ...p, items };
          return { ...next, pageCount: pagesNeeded(next, 0) };
        });
        setSelection([idx]);
      },
      fillSheet: (allowRotate) => {
        let n = 0;
        update((p) => {
          const tot = pagesNeeded(p, 0);
          const pg = Math.min(activePage, tot - 1);
          const added = fillPageItems(p, frameTemplate(p.frame), pg, allowRotate);
          n = added.length;
          return n ? { ...p, items: [...(p.items || []), ...added] } : p;
        });
        setToast(n ? `Added ${n} frame(s) to sheet ${activePage + 1}` : 'No empty space left on this sheet for that size');
      },
      arrange: (allowRotate) => {
        update((p) => {
          if (!(p.items || []).length) return p;
          const r = autoArrange(p, allowRotate);
          return { ...p, items: r.items, slots: r.order.map((i) => p.slots[i] || null), pageCount: r.pageCount };
        });
        setSelection([]);
        setToast('Frames re-arranged to use the fewest sheets');
      },
      clearFrames: (pi) => {
        if (!confirm(`Remove all frames (and their photos) from sheet ${pi + 1}?`)) return;
        removeItems(indicesOnPage(pi));
      },
    }),
    [update, activePage, removeItems, indicesOnPage]
  );

  const perPage = layout?.perPage || 0;

  const actions = useMemo(
    () => ({
      patchRoot,
      patchSlots,
      clearSlots,
      deselect: () => setSelection([]),
      fillEmptyWith: (index) =>
        setSlots((slots, p) => {
          const src = slots[index];
          const total = p.layoutMode === 'free' ? (p.items || []).length : pagesNeeded(p, perPage) * perPage;
          for (let i = 0; i < total; i++) if (!(slots[i] && slots[i].url)) slots[i] = { ...src };
        }),
      fillPageWith: (index) =>
        setSlots((slots, p) => {
          const src = slots[index];
          const pi = p.layoutMode === 'free' ? p.items[index].page : Math.floor(index / perPage);
          indicesOnPage(pi).forEach((i) => (slots[i] = { ...src }));
        }),
      // free layout: change the frame of selected items
      patchFrames: (indices, obj) =>
        update(
          (p) => {
            const items = [...(p.items || [])];
            indices.forEach((i) => items[i] && (items[i] = { ...items[i], frame: { ...items[i].frame, ...obj } }));
            return { ...p, items };
          },
          { mergeKey: `frames:${indices.join(',')}:${Object.keys(obj).join(',')}` }
        ),
      rotateFrames: (indices) =>
        update((p) => {
          const items = [...(p.items || [])];
          const slots = [...p.slots];
          indices.forEach((i) => {
            if (!items[i]) return;
            items[i] = { ...items[i], frame: rotatedFrame(items[i].frame) };
            // keep custom photo size sensible after the frame turns
            if (slots[i] && slots[i].fit === 'custom') slots[i] = { ...slots[i], fit: 'cover', imgW: 0, imgH: 0 };
          });
          return { ...p, items, slots };
        }),
      deleteFrames: (indices) => removeItems(indices),

      // ----- text & sticker layers -----
      addLayer: (index, layer) => {
        update((p) => {
          const slots = [...p.slots];
          if (!slots[index] || !slots[index].url) return p;
          slots[index] = { ...slots[index], layers: [...(slots[index].layers || []), layer] };
          return { ...p, slots };
        });
        setActiveLayer({ index, id: layer.id });
      },
      patchLayer: (index, id, obj) =>
        update(
          (p) => {
            const slots = [...p.slots];
            const s = slots[index];
            if (!s) return p;
            slots[index] = { ...s, layers: (s.layers || []).map((l) => (l.id === id ? { ...l, ...obj } : l)) };
            return { ...p, slots };
          },
          { mergeKey: `layer:${index}:${id}:${Object.keys(obj).join(',')}` }
        ),
      removeLayer: (index, id) => {
        update((p) => {
          const slots = [...p.slots];
          const s = slots[index];
          if (!s) return p;
          slots[index] = { ...s, layers: (s.layers || []).filter((l) => l.id !== id) };
          return { ...p, slots };
        });
        setActiveLayer(null);
      },
      moveLayer: (index, id, dir) =>
        update((p) => {
          const slots = [...p.slots];
          const layers = [...(slots[index]?.layers || [])];
          const i = layers.findIndex((l) => l.id === id);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= layers.length) return p;
          [layers[i], layers[j]] = [layers[j], layers[i]];
          slots[index] = { ...slots[index], layers };
          return { ...p, slots };
        }),
      duplicateLayer: (index, id) => {
        const nid = layerId();
        update((p) => {
          const slots = [...p.slots];
          const layers = slots[index]?.layers || [];
          const src = layers.find((l) => l.id === id);
          if (!src) return p;
          slots[index] = { ...slots[index], layers: [...layers, { ...src, id: nid, x: Math.min(0.95, src.x + 0.05), y: Math.min(0.95, src.y + 0.05) }] };
          return { ...p, slots };
        });
        setActiveLayer({ index, id: nid });
      },
      // copy one layer onto every other magnet that has a photo (replaces an earlier copy of it)
      copyLayerToAll: (index, id) => {
        let n = 0;
        update((p) => {
          const src = (p.slots[index]?.layers || []).find((l) => l.id === id);
          if (!src) return p;
          const key = src.copyKey || id;
          const slots = p.slots.map((s, i) => {
            if (i === index || !s || !s.url) return s;
            n++;
            const kept = (s.layers || []).filter((l) => l.copyKey !== key);
            return { ...s, layers: [...kept, { ...src, id: layerId(), copyKey: key }] };
          });
          slots[index] = { ...slots[index], layers: slots[index].layers.map((l) => (l.id === id ? { ...l, copyKey: key } : l)) };
          return { ...p, slots };
        });
        setToast(`Copied to ${n} other magnet(s)`);
      },
      arrange: (allowRotate) => free.arrange(allowRotate),
      // Rotate photos; a custom-sized photo keeps its shape (its on-sheet width/height swap on 90° turns)
      rotatePhotos: (indices, angleFor) =>
        setSlots(
          (slots) => {
            indices.forEach((i) => {
              const s = slots[i];
              if (!s || !s.url) return;
              const next = angleFor(s.rotate || 0);
              const odd = (a) => Math.abs(Math.round(a / 90)) % 2;
              const swap = s.fit === 'custom' && s.imgW > 0 && s.imgH > 0 && odd(next) !== odd(s.rotate || 0);
              slots[i] = { ...s, rotate: next, ...(swap ? { imgW: s.imgH, imgH: s.imgW } : {}) };
            });
          },
          { mergeKey: `rotate:${indices.join(',')}` }
        ),
      applyStyleToAll: (index) =>
        setSlots((slots) => {
          const style = pick(slots[index], [...STYLE_KEYS, 'zoom']);
          for (let i = 0; i < slots.length; i++) if (slots[i] && slots[i].url) slots[i] = { ...slots[i], ...style };
        }),
    }),
    [patchRoot, patchSlots, clearSlots, setSlots, perPage, update, indicesOnPage, removeItems, free]
  );
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  // ---------- pages ----------
  const addPage = () => update((p) => ({ ...p, pageCount: totalPages + 1 }));
  const deletePage = (pi) => {
    if (totalPages <= 1) return clearPage(pi);
    if (!confirm(`Delete sheet ${pi + 1}?`)) return;
    update((p) => {
      if (p.layoutMode === 'free') {
        const items = [];
        const slots = [];
        (p.items || []).forEach((it, i) => {
          if (it.page === pi) return;
          items.push(it.page > pi ? { ...it, page: it.page - 1 } : it);
          slots.push(p.slots[i] || null);
        });
        return { ...p, items, slots, pageCount: totalPages - 1 };
      }
      const slots = [...p.slots];
      slots.splice(pi * perPage, perPage);
      return { ...p, slots, pageCount: totalPages - 1 };
    });
    setSelection([]);
    setActivePage(0);
  };
  const duplicatePage = (pi) =>
    update((p) => {
      if (p.layoutMode === 'free') {
        const items = (p.items || []).map((it) => (it.page > pi ? { ...it, page: it.page + 1 } : it));
        const slots = [...p.slots];
        (p.items || []).forEach((it, i) => {
          if (it.page !== pi) return;
          items.push({ ...it, page: pi + 1, frame: { ...it.frame } });
          slots[items.length - 1] = p.slots[i] ? { ...p.slots[i] } : null;
        });
        return { ...p, items, slots, pageCount: totalPages + 1 };
      }
      const slots = [...p.slots];
      while (slots.length < (pi + 1) * perPage) slots.push(null);
      const copy = slots.slice(pi * perPage, (pi + 1) * perPage).map((s) => (s ? { ...s } : null));
      slots.splice((pi + 1) * perPage, 0, ...copy);
      return { ...p, slots, pageCount: totalPages + 1 };
    });
  const clearPage = (pi) =>
    setSlots((slots) => {
      indicesOnPage(pi).forEach((i) => (slots[i] = null));
    });
  const selectPage = (pi) => setSelection(indicesOnPage(pi));

  // ---------- pointer: select + drag to pan ----------
  const drag = useRef(null);
  const onCellPointerDown = useCallback(
    (e, index) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const multi = e.shiftKey || e.metaKey || e.ctrlKey;
      setSelection((sel) => (multi ? (sel.includes(index) ? sel.filter((i) => i !== index) : [...sel, index]) : [index]));
      const cur = projectRef.current;
      const freeMode = cur.layoutMode === 'free';
      if (freeMode && cur.items[index]) setActivePage(cur.items[index].page);
      else if (!freeMode) {
        const pp = computeLayout(cur).perPage;
        if (pp) setActivePage(Math.floor(index / pp));
      }
      const slot = cur.slots[index];
      const moveFrame = freeMode && dragToolRef.current === 'move' && !e.altKey;
      if (multi || (!moveFrame && (!slot || !slot.url))) return;

      const it = freeMode ? cur.items[index] : null;
      drag.current = { index, sx: e.clientX, sy: e.clientY, ox: slot?.ox || 0, oy: slot?.oy || 0, fx: it?.x, fy: it?.y, moved: false };
      const move = (ev) => {
        const d = drag.current;
        if (!d) return;
        const pxX = ev.clientX - d.sx;
        const pxY = ev.clientY - d.sy;
        if (!d.moved && Math.hypot(pxX, pxY) < 3) return;
        const k = MM_PER_PX / zoomRef.current;
        if (moveFrame) {
          const { x, y } = ev.shiftKey
            ? { x: d.fx + pxX * k, y: d.fy + pxY * k } // Shift = no snapping
            : snapPosition(projectRef.current, d.index, d.fx + pxX * k, d.fy + pxY * k);
          update(
            (p) => {
              const items = [...p.items];
              items[d.index] = { ...items[d.index], x, y };
              return { ...p, items };
            },
            { record: !d.moved }
          );
          d.moved = true;
          document.body.classList.add('panning');
          return;
        }
        const ox = d.ox + pxX * k;
        const oy = d.oy + pxY * k;
        update(
          (p) => {
            const slots = [...p.slots];
            slots[d.index] = { ...slots[d.index], ox, oy };
            return { ...p, slots };
          },
          { record: !d.moved }
        );
        d.moved = true;
        document.body.classList.add('panning');
      };
      const up = () => {
        drag.current = null;
        document.body.classList.remove('panning');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [update]
  );

  // Drag a text / sticker layer around inside its magnet
  const onLayerPointerDown = useCallback(
    (e, index, id) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      setSelection([index]);
      setActiveLayer({ index, id });
      const p0 = projectRef.current;
      const frame = p0.layoutMode === 'free' && p0.items[index] ? p0.items[index].frame : p0.frame;
      const layer = (p0.slots[index]?.layers || []).find((l) => l.id === id);
      if (!layer) return;
      const d = { sx: e.clientX, sy: e.clientY, x: layer.x, y: layer.y, moved: false };
      const move = (ev) => {
        const pxX = ev.clientX - d.sx;
        const pxY = ev.clientY - d.sy;
        if (!d.moved && Math.hypot(pxX, pxY) < 3) return;
        const k = MM_PER_PX / zoomRef.current;
        let nx = d.x + (pxX * k) / frame.width;
        let ny = d.y + (pxY * k) / frame.height;
        // snap to the centre lines
        if (Math.abs(nx - 0.5) < 0.02) nx = 0.5;
        if (Math.abs(ny - 0.5) < 0.02) ny = 0.5;
        nx = Math.max(-0.2, Math.min(1.2, nx));
        ny = Math.max(-0.2, Math.min(1.2, ny));
        update(
          (p) => {
            const slots = [...p.slots];
            const s = slots[index];
            slots[index] = { ...s, layers: s.layers.map((l) => (l.id === id ? { ...l, x: nx, y: ny } : l)) };
            return { ...p, slots };
          },
          { record: !d.moved }
        );
        d.moved = true;
        document.body.classList.add('panning');
      };
      const up = () => {
        document.body.classList.remove('panning');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [update]
  );

  const onDropPhoto = useCallback((index, photo) => {
    placePhoto(index, photo);
    setSelection([index]);
  }, [placePhoto]);

  const onCellDoubleClick = useCallback(
    (index) => {
      const s = projectRef.current.slots[index];
      if (s && s.url) patchSlots([index], { ox: 0, oy: 0, zoom: 1 });
    },
    [patchSlots]
  );

  // ---------- print ----------
  const doPrint = (calib = false) => {
    setCalibration(calib);
    setPrintOpen(false);
    setSelection([]);
    setActiveLayer(null);
    setTimeout(async () => {
      // make sure every web font used in text layers is ready before printing
      try {
        await document.fonts?.ready;
      } catch {}
      // wait until photos with brightness/contrast/etc. have their full-resolution copy ready,
      // otherwise Chrome would print them rasterised at ~300 DPI of the magnet
      try {
        await window.__magnetPrintReady?.();
      } catch {}
      window.print();
      setCalibration(false);
      const st = projectRef.current?.status;
      if (!calib && st !== 'printed' && st !== 'delivered' && confirm('Done printing? Mark this order as "Printed"?')) {
        patchRoot({ status: 'printed' });
      }
    }, 300);
  };

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (mod && k === 'p') {
        e.preventDefault();
        setPrintOpen(true);
        return;
      }
      if (mod && k === 's') {
        e.preventDefault();
        save();
        return;
      }
      if (typing) return;

      // A text / sticker layer is selected: keys act on it
      const al = activeLayerRef.current;
      if (al && !mod) {
        if (k === 'delete' || k === 'backspace') {
          e.preventDefault();
          actionsRef.current.removeLayer(al.index, al.id);
          return;
        }
        if (k === 'escape') {
          setActiveLayer(null);
          return;
        }
        if (k.startsWith('arrow')) {
          e.preventDefault();
          const p = projectRef.current;
          const fr = p.layoutMode === 'free' && p.items[al.index] ? p.items[al.index].frame : p.frame;
          const step = e.shiftKey ? 5 : 0.5;
          const l = (p.slots[al.index]?.layers || []).find((x) => x.id === al.id);
          if (!l) return;
          const dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
          const dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
          actionsRef.current.patchLayer(al.index, al.id, { x: l.x + dx / fr.width, y: l.y + dy / fr.height });
          return;
        }
      }

      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (mod && k === 'a') {
        e.preventDefault();
        const p = projectRef.current;
        setSelection(range(0, p.layoutMode === 'free' ? (p.items || []).length : totalPages * perPage));
      } else if (mod && k === 'c' && selection.length) {
        const s = projectRef.current.slots[selection[0]];
        if (s && s.url) {
          clipboard.current = { ...s };
          setToast('Magnet copied');
        }
      } else if (mod && k === 'v' && clipboard.current && selection.length) {
        e.preventDefault();
        const src = clipboard.current;
        setSlots((slots) => selection.forEach((i) => (slots[i] = { ...src })));
      } else if ((k === 'delete' || k === 'backspace') && selection.length) {
        e.preventDefault();
        const p = projectRef.current;
        const anyPhoto = selection.some((i) => p.slots[i] && p.slots[i].url);
        // Free layout: Delete on empty frames removes the frames themselves
        if (p.layoutMode === 'free' && !anyPhoto) removeItems(selection);
        else clearSlots(selection);
      } else if (k === 'escape') {
        setSelection([]);
        setPrintOpen(false);
      } else if (k.startsWith('arrow') && selection.length) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 0.5;
        const dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
        const dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
        if (projectRef.current.layoutMode === 'free' && dragTool === 'move') {
          update(
            (p) => {
              const items = [...p.items];
              selection.forEach((i) => items[i] && (items[i] = { ...items[i], x: items[i].x + dx, y: items[i].y + dy }));
              return { ...p, items };
            },
            { mergeKey: `move:${selection.join(',')}` }
          );
          return;
        }
        setSlots(
          (slots) =>
            selection.forEach((i) => {
              if (slots[i] && slots[i].url) slots[i] = { ...slots[i], ox: (slots[i].ox || 0) + dx, oy: (slots[i].oy || 0) + dy };
            }),
          { mergeKey: `nudge:${selection.join(',')}` }
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, undo, redo, save, clearSlots, setSlots, totalPages, perPage, removeItems, update, dragTool]);

  // ---------- render ----------
  if (loadError)
    return (
      <div className="center-msg">
        <h2>Could not open project</h2>
        <p>{loadError}</p>
        <Link className="btn primary" href="/">
          Back to dashboard
        </Link>
      </div>
    );
  if (!project || !layout) return <div className="center-msg">Loading editor…</div>;

  // Smallest distance (mm) from any magnet's printed area (incl. bleed) to a paper edge
  const edgeClearance = (() => {
    const pg = project.page;
    if (isFree) {
      const its = project.items || [];
      if (!its.length) return null;
      return Math.min(
        ...its.map((it) => {
          const w = it.frame.width + 2 * it.frame.bleed;
          const h = it.frame.height + 2 * it.frame.bleed;
          return Math.min(it.x, it.y, pg.width - it.x - w, pg.height - it.y - h);
        })
      );
    }
    if (!layout.perPage) return null;
    return Math.min(layout.startX, layout.startY, pg.width - layout.startX - layout.gridW, pg.height - layout.startY - layout.gridH);
  })();
  const markSpace = (project.marks.markOffset ?? 1) + (project.marks.markLength || 4);
  const marksCutOff = project.marks.cutMarks && edgeClearance != null && edgeClearance < markSpace - 0.01;
  const nearEdge = edgeClearance != null && edgeClearance < 3;

  const pageHasPhotos = (pi) => indicesOnPage(pi).some((i) => project.slots[i] && project.slots[i].url);
  const printable = (pi) => pi + 1 >= printOpts.from && pi + 1 <= printOpts.to && (!printOpts.skipEmpty || pageHasPhotos(pi));
  const printCount = Array.from({ length: totalPages }, (_, i) => i).filter(printable).length;

  // Quality check of everything that will be printed (only worked out while the print window is open)
  const printCheck = printOpen
    ? (() => {
        const res = { blurry: [], soft: [], gaps: [], empty: [], filled: 0, pages: printCount };
        const dpiSetting = project.photoDpi || 300;
        Array.from({ length: totalPages }, (_, i) => i)
          .filter(printable)
          .forEach((pi) => {
            indicesOnPage(pi).forEach((i) => {
              const s = project.slots[i];
              if (!s || !s.url) return res.empty.push(i);
              res.filled++;
              const frame = isFree && project.items[i] ? project.items[i].frame : project.frame;
              const area = imageArea(frame);
              const pl = placeImage(s, area, frame, dpiSetting);
              if (!pl) return;
              if (pl.dpi < 150) res.blurry.push(i);
              else if (pl.dpi < 200) res.soft.push(i);
              // does the photo cover the whole card (cut size, or the window inside a border)?
              if ((s.rotate || 0) % 90 === 0) {
                const cx = area.x + area.w / 2 + (s.ox || 0);
                const cy = area.y + area.h / 2 + (s.oy || 0);
                const tx = area.inset ? area.x : frame.bleed;
                const ty = area.inset ? area.y : frame.bleed;
                const tw = area.inset ? area.w : frame.width;
                const th = area.inset ? area.h : frame.height;
                const e = 0.1;
                const covers = cx - pl.visW / 2 <= tx + e && cx + pl.visW / 2 >= tx + tw - e && cy - pl.visH / 2 <= ty + e && cy + pl.visH / 2 >= ty + th - e;
                if (!covers) res.gaps.push(i);
              }
            });
          });
        return res;
      })()
    : null;

  return (
    <div className={`editor ${calibration ? 'print-calibration' : ''}`}>
      <style>{`@page { size: ${project.page.width}mm ${project.page.height}mm; margin: 0; }`}</style>

      <header className="toolbar no-print">
        <Link href="/" className="brand-sm" title="Back to dashboard">
          ← 🧲
        </Link>
        {project.orderNumber && <span className="order-chip" title="Order number">#{project.orderNumber}</span>}
        <input className="title-input" value={project.name} onChange={(e) => patchRoot({ name: e.target.value })} />
        <span className={`save-state ${saveState}`}>
          {saveState === 'saved' ? '✓ Saved' : saveState === 'saving' ? 'Saving…' : saveState === 'error' ? '⚠ Not saved' : '● Unsaved'}
        </span>
        <div className="toolbar-group">
          <button className="icon-btn" onClick={undo} disabled={!past.current.length} title="Undo (Ctrl+Z)">
            ↶
          </button>
          <button className="icon-btn" onClick={redo} disabled={!future.current.length} title="Redo (Ctrl+Y)">
            ↷
          </button>
        </div>
        <div className="toolbar-group">
          <label className="unit-select" title="Measurement unit used everywhere">
            Unit
            <select value={project.unit} onChange={(e) => patchRoot({ unit: e.target.value })}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {UNIT_LABELS[u]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="toolbar-group">
          <button className="icon-btn" onClick={() => setZoom((z) => Math.max(0.1, Math.round((z - 0.1) * 100) / 100))}>
            −
          </button>
          <button className="zoom-label" onClick={() => fitToScreen()} title="Fit to screen">
            {Math.round(zoom * 100)}%
          </button>
          <button className="icon-btn" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.1) * 100) / 100))}>
            +
          </button>
          <button className="btn ghost sm" onClick={() => setZoom(1)} title="Real size on a 96 DPI screen">
            100%
          </button>
        </div>
        {isFree && (
          <div className="toolbar-group">
            <div className="seg tool-seg">
              <button className={dragTool === 'move' ? 'active' : ''} onClick={() => setDragTool('move')} title="Drag moves the frame (hold Alt to move the photo instead)">
                ✥ Move frame
              </button>
              <button className={dragTool === 'pan' ? 'active' : ''} onClick={() => setDragTool('pan')} title="Drag moves the photo inside its frame">
                🖐 Move photo
              </button>
            </div>
          </div>
        )}
        <div className="spacer" />
        <span className="muted sm">
          {filledCount} magnets · {totalPages} sheet{totalPages > 1 ? 's' : ''}
        </span>
        <button className="btn primary" onClick={() => setPrintOpen(true)}>
          🖨 Print
        </button>
        <button className="btn ghost sm" onClick={logout} title="Logout">
          Logout
        </button>
      </header>

      <div className="editor-body">
        <LeftPanel
          project={project}
          patch={patch}
          update={update}
          layout={layout}
          lib={lib}
          usage={usage}
          onPhotoClick={onPhotoClick}
          onAutoFill={onAutoFill}
          hasSelection={selection.length > 0}
          free={free}
          activePage={activePage}
          projectId={id}
          orderNumber={project.orderNumber}
        />

        <main className="canvas-wrap" ref={wrapRef} onPointerDown={(e) => e.target === e.currentTarget && setSelection([])}>
          {!isFree && layout.perPage === 0 && (
            <div className="alert error no-print">The magnet size (with bleed) is bigger than the printable area. Make the magnet smaller or the margins smaller.</div>
          )}
          {!isFree && layout.overflow && <div className="alert warn no-print">The grid is bigger than the printable area — some magnets fall outside the margins.</div>}
          {marksCutOff && (
            <div className="alert warn no-print">
              Cut marks need {Math.round(markSpace * 10) / 10} mm of free paper outside the magnets, but only{' '}
              {Math.max(0, Math.round(edgeClearance * 10) / 10)} mm is free at the closest edge — some cut marks will be missing in the
              print. Turn cut marks off (Cut lines tab) or give that side a margin.
            </div>
          )}
          {isFree && problems?.size > 0 && (
            <div className="alert warn no-print">
              {problems.size} frame(s) overlap or go outside the margins (shown in red).{' '}
              <button className="link" onClick={() => free.arrange(false)}>
                Auto-arrange
              </button>
            </div>
          )}

          {Array.from({ length: totalPages }, (_, pi) => (
            <div
              key={pi}
              className={`sheet-block ${printable(pi) ? '' : 'skip-print'} ${isFree && activePage === pi ? 'is-active' : ''}`}
              onPointerDownCapture={() => setActivePage(pi)}
              onPointerDown={(e) => e.target === e.currentTarget && setSelection([])}
            >
              <div className="sheet-head no-print" style={{ width: `${project.page.width * PX_PER_MM * zoom}px` }}>
                <span>
                  Sheet {pi + 1} / {totalPages}
                  {isFree && activePage === pi && <em className="active-tag"> · new frames go here</em>}
                </span>
                <div className="sheet-actions">
                  <button onClick={() => selectPage(pi)} title="Select all magnets on this sheet">Select all</button>
                  <button onClick={() => duplicatePage(pi)} title="Duplicate sheet">Duplicate</button>
                  <button onClick={() => clearPage(pi)} title="Remove all photos from this sheet">Clear</button>
                  {isFree && (
                    <button onClick={() => free.clearFrames(pi)} title="Remove all frames from this sheet">Remove frames</button>
                  )}
                  <button onClick={() => deletePage(pi)} title="Delete sheet">Delete</button>
                </div>
              </div>
              <Sheet
                project={project}
                layout={layout}
                pageIndex={pi}
                zoom={zoom}
                problems={problems}
                activeLayer={activeLayer}
                fontTick={fontTick}
                onLayerPointerDown={onLayerPointerDown}
                selection={selection}
                onCellPointerDown={onCellPointerDown}
                onDropPhoto={onDropPhoto}
                onCellDoubleClick={onCellDoubleClick}
              />
            </div>
          ))}

          <button className="add-page no-print" onClick={addPage}>
            + Add sheet
          </button>

          <CalibrationPage page={project.page} />
        </main>

        <PropertiesPanel
          project={project}
          selection={selection}
          layout={layout}
          totalPages={totalPages}
          filledCount={filledCount}
          actions={actions}
          activeLayer={activeLayer}
          setActiveLayer={setActiveLayer}
          photos={stickerPool}
        />
      </div>

      {printOpen && (
        <div className="modal-backdrop no-print" onPointerDown={(e) => e.target === e.currentTarget && setPrintOpen(false)}>
          <div className="modal">
            <h3>Print magnet sheets</h3>
            <div className="grid-2">
              <label className="field">
                <span className="field-label">From sheet</span>
                <input className="input" type="number" min={1} max={totalPages} value={printOpts.from} onChange={(e) => setPrintOpts((o) => ({ ...o, from: Math.max(1, +e.target.value || 1) }))} />
              </label>
              <label className="field">
                <span className="field-label">To sheet</span>
                <input className="input" type="number" min={1} value={Math.min(printOpts.to, totalPages)} onChange={(e) => setPrintOpts((o) => ({ ...o, to: Math.max(1, +e.target.value || 1) }))} />
              </label>
            </div>
            <label className="toggle">
              <input type="checkbox" checked={printOpts.skipEmpty} onChange={(e) => setPrintOpts((o) => ({ ...o, skipEmpty: e.target.checked }))} />
              <span className="toggle-track" />
              <span>Skip sheets with no photos</span>
            </label>
            <label className="toggle">
              <input type="checkbox" checked={!!project.marks.outline} onChange={(e) => patch('marks', { outline: e.target.checked })} />
              <span className="toggle-track" />
              <span>Print border line around each photo (cut outline)</span>
            </label>
            <label className="toggle">
              <input type="checkbox" checked={!!project.marks.cutMarks} onChange={(e) => patch('marks', { cutMarks: e.target.checked })} />
              <span className="toggle-track" />
              <span>Print crop marks (small black cutting lines)</span>
            </label>
            <PrintCheck
              check={printCheck}
              onShow={(indices) => {
                setPrintOpen(false);
                setSelection(indices);
                if (indices.length) {
                  const pi = isFree ? project.items[indices[0]]?.page ?? 0 : Math.floor(indices[0] / Math.max(1, perPage));
                  document.querySelectorAll('.sheet-block')[pi]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
              }}
            />
            {nearEdge && (
              <div className="alert warn sm">
                Magnets come within {Math.max(0, Math.round(edgeClearance * 10) / 10)} mm of the paper edge. Many printers can&apos;t print the
                outer 3–4 mm — run the <b>calibration test</b> once to see how close yours can print.
              </div>
            )}
            <div className="print-tips">
              <b>For exact sizes, in the print dialog choose:</b>
              <ul>
                <li>
                  Paper size: <b>{project.page.width} × {project.page.height} mm</b> (matching sheet)
                </li>
                <li>
                  Scale: <b>100% / Actual size</b> — never "Fit to page"
                </li>
                <li>
                  Margins: <b>None</b> · enable <b>Background graphics</b>
                </li>
                <li>Use "Save as PDF" to send to a print shop.</li>
              </ul>
              <b>For the best photo quality, in your printer&apos;s settings (Printer properties / More settings):</b>
              <ul>
                <li>
                  Print quality: <b>Best / High</b> (not Standard or Draft)
                </li>
                <li>
                  Paper type: the paper you load — e.g. <b>Photo paper glossy / Magnetic photo paper</b>. A wrong paper type gives dull, blotchy
                  colours.
                </li>
                <li>Photos go into the print at their full original resolution — no compression.</li>
              </ul>
            </div>
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => doPrint(true)} title="Prints a page with a 100 mm and 4 inch square to check your printer scale">
                Print calibration test
              </button>
              <div className="spacer" />
              <button className="btn ghost" onClick={() => setPrintOpen(false)}>
                Cancel
              </button>
              <button className="btn primary" disabled={!printCount} onClick={() => doPrint(false)}>
                Print {printCount} sheet{printCount === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast no-print">{toast}</div>}
    </div>
  );
}

// Quality check shown in the print window
function PrintCheck({ check, onShow }) {
  if (!check) return null;
  const rows = [
    { key: 'blurry', icon: '⛔', text: (n) => `${n} photo(s) will print blurry (photo too small for the magnet)`, level: 'bad' },
    { key: 'soft', icon: '⚠', text: (n) => `${n} photo(s) may look a little soft`, level: 'warn' },
    { key: 'gaps', icon: '⚠', text: (n) => `${n} magnet(s) have white space around the photo`, level: 'warn' },
    { key: 'empty', icon: '◻', text: (n) => `${n} magnet(s) on the printed sheets are empty`, level: 'info' },
  ].filter((r) => check[r.key].length);
  return (
    <div className={`print-check ${rows.length ? '' : 'ok'}`}>
      <b>Quality check — {check.filled} photo(s) on {check.pages} sheet(s)</b>
      {rows.length === 0 ? (
        <div>✓ Every photo prints sharp and fills its magnet.</div>
      ) : (
        rows.map((r) => (
          <div key={r.key} className={`pc-row pc-${r.level}`}>
            <span>
              {r.icon} {r.text(check[r.key].length)}
            </span>
            <button type="button" className="link" onClick={() => onShow(check[r.key])}>
              Show
            </button>
          </div>
        ))
      )}
    </div>
  );
}

// Drawn as one SVG in mm so every line lands exactly (HTML boxes get rounded to whole pixels when printing)
function CalibrationPage({ page }) {
  const W = page.width;
  const H = page.height;
  const line = { stroke: '#000', strokeWidth: 0.25, fill: 'none' };
  const text = { fontFamily: 'Arial', fill: '#000' };
  return (
    <div className="calibration-page" style={{ width: `${W}mm`, height: `${H}mm` }}>
      <svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
        <text x={15} y={20} fontSize={4.2} fontWeight={700} {...text}>
          Printer calibration test
        </text>
        <text x={15} y={26} fontSize={3.2} {...text}>
          Measure the boxes with a ruler. If they are not exact, set print scale to 100% / Actual size.
        </text>
        {/* 100 mm square: outer edge of the line = exact size */}
        <rect x={15} y={35} width={100} height={100} {...line} />
        <text x={65} y={86} fontSize={4} textAnchor="middle" {...text}>
          100 × 100 mm
        </text>
        {/* 4 inch square */}
        <rect x={15} y={145} width={101.6} height={101.6} {...line} />
        <text x={65.8} y={197} fontSize={4} textAnchor="middle" {...text}>
          4 × 4 in (101.6 mm)
        </text>
        {/* 100 mm ruler with 1 mm ticks */}
        <line x1={125} y1={35} x2={125} y2={135} stroke="#000" strokeWidth={0.25} />
        {Array.from({ length: 101 }, (_, i) => (
          <line key={i} x1={125} y1={35 + i} x2={125 + (i % 10 === 0 ? 6 : i % 5 === 0 ? 4 : 2)} y2={35 + i} stroke="#000" strokeWidth={0.15} />
        ))}
        {[0, 50, 100].map((v) => (
          <text key={v} x={133} y={36.2 + v} fontSize={3} {...text}>
            {v} mm
          </text>
        ))}
        {/* Edge test: lines 1–5 mm from the left and top paper edges */}
        {[1, 2, 3, 4, 5].map((d) => (
          <g key={d}>
            <line x1={d} y1={H - 60} x2={d} y2={H - 15} stroke="#000" strokeWidth={0.2} />
            <line x1={W - 60 + d * 8} y1={d} x2={W - 55 + d * 8} y2={d} stroke="#000" strokeWidth={0.2} />
          </g>
        ))}
        <text x={8} y={H - 40} fontSize={3} {...text}>
          ← edge lines at 1, 2, 3, 4, 5 mm. The first line you can see is how close your printer can print.
        </text>
        <text x={8} y={H - 35} fontSize={3} {...text}>
          Keep photos (and cut marks) at least that far from the paper edge, or use a margin of that size.
        </text>
      </svg>
    </div>
  );
}
