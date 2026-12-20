'use client';

import { useRef, useState } from 'react';
import { api, uploadLabel } from '@/lib/api';
import { parseLabel, parseManifest } from '@/lib/label-parse';

export const ORDER_FIELDS = ['orderNumber', 'platform', 'customer', 'phone', 'address', 'city', 'state', 'pincode', 'courier', 'awb', 'payment', 'codAmount', 'amount', 'product', 'sku'];

const PLATFORMS = ['Meesho', 'Shiprocket', 'Amazon', 'Flipkart', 'Shopify', 'Instagram', 'WhatsApp', 'Website', 'Offline / Shop'];

// parsed label keys -> order fields
function labelToFields(p) {
  return {
    orderNumber: p.orderNumber,
    platform: p.platform,
    customer: p.name,
    phone: p.phone,
    address: p.address,
    city: p.city,
    state: p.state,
    pincode: p.pincode,
    courier: p.courier,
    awb: p.awb,
    payment: p.payment,
    codAmount: p.codAmount,
    amount: p.amount,
  };
}

const FIELD_NAMES = { orderNumber: 'Order number', platform: 'Platform', customer: 'Customer', phone: 'Phone', address: 'Address', city: 'City', state: 'State', pincode: 'Pincode', courier: 'Courier', awb: 'AWB', payment: 'Payment', codAmount: 'COD amount', amount: 'Order amount', product: 'Product', sku: 'SKU' };

const nonEmpty = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));

// One uploaded document (label or manifest): thumbnail + actions, or a drop zone
function DocBox({ title, icon, hint, doc, busy, onPick, onReread, onRemove, inputRef, onFile }) {
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/*,application/pdf,.pdf"
        hidden
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {doc?.url ? (
        <div className="label-box">
          <a
            href={doc.publicId && doc.format === 'pdf' ? api.fileUrl(doc.publicId, 'pdf') : doc.preview || doc.url}
            target="_blank"
            rel="noreferrer"
            title={`Open the original ${title.toLowerCase()}`}
          >
            <img src={doc.preview || doc.url} alt={title} />
          </a>
          <div className="label-actions">
            <b>
              {icon} {title}
            </b>
            <small>{doc.manifestId || doc.name || doc.format?.toUpperCase()}</small>
            <button type="button" className="btn ghost sm" disabled={busy} onClick={onPick}>
              Replace
            </button>
            {onReread && (
              <button type="button" className="btn ghost sm" disabled={busy} onClick={onReread} title="Read the details again (OCR)">
                Re-read
              </button>
            )}
            <button type="button" className="btn ghost sm" disabled={busy} onClick={onRemove}>
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div
          className="dropzone label-drop"
          onClick={() => !busy && onPick()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onFile(e.dataTransfer.files?.[0]);
          }}
        >
          <strong>
            {icon} Upload {title.toLowerCase()}
          </strong>
          <span>{hint}</span>
        </div>
      )}
    </>
  );
}

/**
 * value: the order fields + label + manifest; onChange(patch) merges into it.
 * Files are read in the browser: PDF text directly, photos via OCR.
 */
export default function OrderDetails({ value, onChange, compact = false, orderId = null }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [filled, setFilled] = useState([]);
  const [rawText, setRawText] = useState('');
  const [showRaw, setShowRaw] = useState(false);
  const [manifestRows, setManifestRows] = useState(null); // rows to choose from when a manifest has several orders
  const labelInput = useRef(null);
  const manifestInput = useRef(null);
  const label = value.label;
  const manifest = value.manifest;

  // Put read values into the form. Empty fields are filled straight away; fields he already
  // typed are only replaced after asking. A new order number that another order already uses is flagged.
  const fill = async (fields) => {
    const found = nonEmpty(fields);
    const differs = Object.keys(found).filter((k) => value[k] && String(value[k]).trim() !== String(found[k]).trim());
    let use = found;
    if (differs.length) {
      const list = differs.map((k) => `• ${FIELD_NAMES[k] || k}: "${value[k]}" → "${found[k]}"`).join('\n');
      if (!confirm(`The file has different values for:\n${list}\n\nOK = replace them · Cancel = keep what is typed (only empty fields get filled)`)) {
        use = Object.fromEntries(Object.entries(found).filter(([k]) => !differs.includes(k)));
      }
    }
    if (use.orderNumber && use.orderNumber !== value.orderNumber) {
      try {
        const { projects } = await api.findOrder(use.orderNumber);
        const other = projects.find((p) => p._id !== orderId);
        if (other) {
          alert(`Note: order #${use.orderNumber} already exists (${other.customer || other.name}). Check you are not making the same order twice.`);
        }
      } catch {}
    }
    setFilled(Object.keys(use));
    onChange(use);
    return Object.keys(use).length;
  };

  // A replaced / removed label or manifest file is deleted from Cloudinary a few seconds later
  // (after autosave), unless some order still uses it.
  const dropFileLater = (doc) => {
    if (!doc?.publicId) return;
    setTimeout(() => api.deleteFile(doc.publicId).catch(() => {}), 5000);
  };

  // ----- label -----
  const applyLabelText = async (text, fileName = label?.name || '') => {
    setRawText(text);
    return fill(labelToFields(parseLabel(text, fileName)));
  };

  const handleLabel = async (file) => {
    if (!file) return;
    setBusy(true);
    setFilled([]);
    setManifestRows(null);
    setStatus('Uploading label…');
    try {
      const { readLabelFile } = await import('@/lib/label-reader');
      const [uploaded, read] = await Promise.all([
        uploadLabel(file, 'label'),
        readLabelFile(file, setStatus).catch((e) => {
          console.error(e);
          return { text: '', method: 'failed' };
        }),
      ]);
      dropFileLater(label);
      onChange({ label: uploaded });
      const n = read.text ? await applyLabelText(read.text, file.name) : 0;
      const pagesNote = read.pages > 1 ? ` This PDF has ${read.pages} pages — only page 1 was read.` : '';
      setStatus(
        n
          ? `✓ Filled ${n} field(s) from the label (${read.method === 'pdf-text' ? 'PDF text' : 'OCR'}). Please check them.${pagesNote}`
          : `Label saved, but no details could be read — type them below.${pagesNote}`
      );
    } catch (e) {
      setStatus(`⚠ ${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  const rereadLabel = async () => {
    if (!label?.preview) return;
    setBusy(true);
    try {
      const { readLabelUrl } = await import('@/lib/label-reader');
      const r = await readLabelUrl(label.preview, setStatus);
      const n = await applyLabelText(r.text);
      setStatus(n ? `✓ Filled ${n} field(s). Please check them.` : 'Could not read details from this label.');
    } catch (e) {
      setStatus(`⚠ ${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  // ----- manifest -----
  const applyManifestRow = async (row, meta) => {
    const n = await fill({ orderNumber: row.orderNumber, awb: row.awb, product: row.product, sku: row.sku, courier: meta.courier, platform: meta.platform });
    setManifestRows(null);
    setStatus(`✓ Filled ${n} field(s) from manifest ${meta.manifestId || ''}. Please check them.`);
  };

  const handleManifest = async (file) => {
    if (!file) return;
    setBusy(true);
    setFilled([]);
    setManifestRows(null);
    setStatus('Uploading manifest…');
    try {
      const { readLabelFile } = await import('@/lib/label-reader');
      const [uploaded, read] = await Promise.all([
        uploadLabel(file, 'manifest'),
        readLabelFile(file, setStatus, { allPages: true }).catch((e) => {
          console.error(e);
          return { text: '' };
        }),
      ]);
      setRawText(read.text || '');
      const meta = parseManifest(read.text || '');
      dropFileLater(manifest);
      onChange({ manifest: { ...uploaded, manifestId: meta.manifestId, date: meta.date } });
      const rows = meta.rows;
      if (!rows.length) {
        const n = await fill({ courier: meta.courier, platform: meta.platform });
        setStatus(n ? `Manifest saved. Courier/platform filled, but no order rows were found — type the order number and AWB.` : 'Manifest saved, but nothing could be read from it.');
      } else if (rows.length === 1) {
        await applyManifestRow(rows[0], meta);
      } else {
        const match = value.orderNumber && rows.find((r) => r.orderNumber === value.orderNumber);
        if (match) await applyManifestRow(match, meta);
        else {
          setManifestRows({ rows, meta });
          setStatus(`This manifest has ${rows.length} orders — pick the one for this order below.`);
        }
      }
    } catch (e) {
      setStatus(`⚠ ${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  const field = (key, labelText, props = {}) => (
    <label className={`field ${filled.includes(key) ? 'auto-filled' : ''}`}>
      <span className="field-label">{labelText}</span>
      <input className="input" value={value[key] || ''} onChange={(e) => onChange({ [key]: e.target.value })} {...props} />
    </label>
  );

  return (
    <div className={`order-details ${compact ? 'compact' : ''}`}>
      <div className={compact ? '' : 'doc-row'}>
        <div>
          <DocBox
            title="Label"
            icon="📄"
            hint="Photo or PDF — customer details fill in automatically"
            doc={label}
            busy={busy}
            inputRef={labelInput}
            onFile={handleLabel}
            onPick={() => labelInput.current?.click()}
            onReread={rereadLabel}
            onRemove={() => {
              if (!confirm('Remove the label from this order?')) return;
              dropFileLater(label);
              onChange({ label: null });
            }}
          />
        </div>
        <div>
          <DocBox
            title="Manifest"
            icon="📋"
            hint="Shiprocket / Meesho manifest — order no., AWB, courier"
            doc={manifest}
            busy={busy}
            inputRef={manifestInput}
            onFile={handleManifest}
            onPick={() => manifestInput.current?.click()}
            onRemove={() => {
              if (!confirm('Remove the manifest from this order?')) return;
              dropFileLater(manifest);
              onChange({ manifest: null });
            }}
          />
        </div>
      </div>

      {status && <div className={`label-status ${busy ? 'busy' : ''}`}>{status}</div>}

      {manifestRows && (
        <div className="manifest-rows">
          {manifestRows.rows.map((r, i) => (
            <button type="button" key={i} onClick={() => applyManifestRow(r, manifestRows.meta)}>
              <b>#{r.orderNumber}</b>
              <span>AWB {r.awb}</span>
              <small>{r.product}</small>
            </button>
          ))}
        </div>
      )}

      {rawText && (
        <button type="button" className="link" onClick={() => setShowRaw(!showRaw)}>
          {showRaw ? 'Hide' : 'Show'} text read from file
        </button>
      )}
      {showRaw && <pre className="raw-text">{rawText}</pre>}

      <div className="order-grid">
        {field('orderNumber', 'Order number', { placeholder: 'e.g. 1456789012' })}
        <label className={`field ${filled.includes('platform') ? 'auto-filled' : ''}`}>
          <span className="field-label">Platform</span>
          <input className="input" list="platforms" value={value.platform || ''} onChange={(e) => onChange({ platform: e.target.value })} />
          <datalist id="platforms">
            {PLATFORMS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </label>
        {field('customer', 'Customer name')}
        {field('phone', 'Phone', { inputMode: 'tel' })}
      </div>
      <label className={`field ${filled.includes('address') ? 'auto-filled' : ''}`}>
        <span className="field-label">Address</span>
        <textarea className="input" rows={2} value={value.address || ''} onChange={(e) => onChange({ address: e.target.value })} />
      </label>
      <div className="order-grid three">
        {field('city', 'City')}
        {field('state', 'State')}
        {field('pincode', 'Pincode', { inputMode: 'numeric' })}
      </div>
      <div className="order-grid">
        {field('courier', 'Courier')}
        {field('awb', 'AWB / tracking no.')}
        {field('product', 'Product')}
        {field('sku', 'SKU')}
        <label className={`field ${filled.includes('payment') ? 'auto-filled' : ''}`}>
          <span className="field-label">Payment</span>
          <select className="input" value={value.payment || ''} onChange={(e) => onChange({ payment: e.target.value })}>
            <option value="">—</option>
            <option>Prepaid</option>
            <option>COD</option>
          </select>
        </label>
        {value.payment === 'COD' && field('codAmount', 'COD amount (₹)', { inputMode: 'decimal' })}
        {field('amount', 'Order amount (₹)', { inputMode: 'decimal', placeholder: 'from the label invoice' })}
        <label className="field">
          <span className="field-label">Payment received?</span>
          <select
            className={`input pay-${value.paymentStatus || 'pending'}`}
            value={value.paymentStatus || 'pending'}
            onChange={(e) => onChange({ paymentStatus: e.target.value, paidAt: e.target.value === 'received' ? new Date().toISOString() : null })}
          >
            <option value="pending">Not yet</option>
            <option value="received">Yes — received</option>
          </select>
        </label>
      </div>
    </div>
  );
}
