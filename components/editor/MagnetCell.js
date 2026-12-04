'use client';

import { createElement, memo, useEffect, useState } from 'react';
import { imageArea, placeImage, shapeGeometry } from '@/lib/layout';
import { acquireAdjusted, adjustmentFilter, printUrl, releaseAdjusted } from '@/lib/image-url';
import { LayersView } from './Layers';

const Shape = ({ g, ...rest }) => createElement(g.tag, { ...g.attrs, ...rest });

// Photo source + filter for the magnet. Without adjustments: the original file, no filter.
// With adjustments: a full-resolution adjusted copy (see lib/image-url.js) once it is ready;
// until then the CSS filter shows the same look on screen.
function usePhotoSource(url, filter) {
  const src = printUrl(url);
  const key = url && filter ? `${filter}|${src}` : null;
  const [ready, setReady] = useState(null); // { key, url }
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    let held = null;
    // short delay so dragging a slider doesn't bake every intermediate value
    const t = setTimeout(() => {
      held = acquireAdjusted(src, filter);
      held?.promise.then((u) => alive && setReady({ key, url: u })).catch(() => {});
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
      if (held) releaseAdjusted(held.key);
    };
  }, [key, src, filter]);
  if (key && ready && ready.key === key) return { href: ready.url, filter: undefined };
  return { href: src, filter: filter || undefined };
}

// fontTick is only here so cells re-measure text once web fonts finish loading
// eslint-disable-next-line no-unused-vars
function MagnetCell({ slot, frame, marks, uid, x, y, selected, problem, index, activeLayerId, fontTick, dpi = 300, onPointerDown, onLayerPointerDown, onDropPhoto, onDoubleClick }) {
  const b = frame.bleed;
  const cw = frame.width + 2 * b;
  const ch = frame.height + 2 * b;
  const radius = frame.radius || 0;

  const outer = shapeGeometry(frame.shape, 0, 0, cw, ch, radius + b);
  const area = imageArea(frame);
  const inner = area.inset ? shapeGeometry(frame.shape, area.x, area.y, area.w, area.h, Math.max(0, radius - (frame.border || 0))) : outer;
  const cut = shapeGeometry(frame.shape, b, b, frame.width, frame.height, radius);
  const s = marks.safeMargin || 0;
  const safe = shapeGeometry(frame.shape, b + s, b + s, frame.width - 2 * s, frame.height - 2 * s, Math.max(0, radius - s));

  const hasPhoto = !!(slot && slot.url);
  const place = hasPhoto ? placeImage(slot, area, frame, dpi) : null;
  const lowDpi = place && place.dpi < 150;

  // No filter at all when the adjustments are at their defaults: any CSS filter (even 100%)
  // makes Chrome rasterise the photo at ~300 DPI when printing instead of embedding the original.
  const photo = usePhotoSource(hasPhoto ? slot.url : null, hasPhoto ? adjustmentFilter(slot) : '');

  return (
    <div
      className={`cell ${selected ? 'is-selected' : ''} ${hasPhoto ? 'has-photo' : 'is-empty'} ${problem ? 'is-problem' : ''}`}
      // position with a transform: left/top get rounded to whole pixels when printing (up to 0.13 mm off the cut marks)
      style={{ left: 0, top: 0, transform: `translate(${x}mm, ${y}mm)`, width: `${cw}mm`, height: `${ch}mm` }}
      onPointerDown={(e) => onPointerDown?.(e, index)}
      onDoubleClick={() => onDoubleClick?.(index)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-magnet-photo')) {
          e.preventDefault();
          e.currentTarget.classList.add('drop-over');
        }
      }}
      onDragLeave={(e) => e.currentTarget.classList.remove('drop-over')}
      onDrop={(e) => {
        e.preventDefault();
        e.currentTarget.classList.remove('drop-over');
        const raw = e.dataTransfer.getData('application/x-magnet-photo');
        if (raw) onDropPhoto?.(index, JSON.parse(raw));
      }}
    >
      <svg width="100%" height="100%" viewBox={`0 0 ${cw} ${ch}`} xmlns="http://www.w3.org/2000/svg" style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          <clipPath id={`o-${uid}`}>
            <Shape g={outer} />
          </clipPath>
          <clipPath id={`i-${uid}`}>
            <Shape g={inner} />
          </clipPath>
        </defs>

        {hasPhoto && (
          <g clipPath={`url(#o-${uid})`}>
            <rect x={0} y={0} width={cw} height={ch} fill={area.inset ? frame.borderColor || '#fff' : slot.bg || '#fff'} />
            {area.inset && <Shape g={inner} fill={slot.bg || '#fff'} />}
            <g clipPath={`url(#i-${uid})`}>
              <image
                href={photo.href}
                x={place.x}
                y={place.y}
                width={place.width}
                height={place.height}
                transform={place.transform}
                preserveAspectRatio="none"
                style={photo.filter ? { filter: photo.filter } : undefined}
              />
            </g>
            <LayersView
              layers={slot.layers}
              frame={frame}
              uid={uid}
              index={index}
              activeLayerId={activeLayerId}
              onLayerPointerDown={onLayerPointerDown}
            />
          </g>
        )}

        {marks.outline && hasPhoto && (
          <Shape g={cut} fill="none" stroke={marks.outlineColor || '#999'} strokeWidth={marks.outlineWidth || 0.2} />
        )}
        {/* empty magnet: show its real shape so shape / radius changes are visible before a photo is added */}
        {!hasPhoto && <Shape g={cut} className="screen-only empty-shape" strokeWidth={0.35} strokeDasharray="1.2 0.8" />}
        <Shape g={cut} className="screen-only cut-guide" fill="none" strokeWidth={0.3} />
        {marks.safeArea && (
          <Shape g={safe} className="screen-only safe-guide" fill="none" strokeWidth={0.3} strokeDasharray="1.5 1" />
        )}
      </svg>

      {!hasPhoto && (
        <div className="cell-empty screen-only">
          <span>+</span>
          <small>Drop photo</small>
        </div>
      )}
      {lowDpi && (
        <div className="cell-warn screen-only" title={`Only ${Math.round(place.dpi)} DPI — may print blurry`}>
          Low DPI
        </div>
      )}
    </div>
  );
}

export default memo(MagnetCell);
