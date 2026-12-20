'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import TopNav from '@/components/TopNav';
import OrderDetails, { ORDER_FIELDS } from '@/components/OrderDetails';
import { api } from '@/lib/api';
import { STATUS_LABEL, RETURN_TYPES, stateLabel } from '@/lib/returns';
import { PAGE_PRESETS, FRAME_PRESETS } from '@/lib/presets';
import { thumbUrl } from '@/lib/image-url';
import { formatSize, UNITS } from '@/lib/units';
import { UnitInput } from '@/components/ui/Inputs';

// statuses incl. Returned / RTO live in lib/returns.js
// one-tap next step on each order card
const NEXT_STATUS = {
  draft: { to: 'printed', label: 'Mark printed ✓' },
  ready: { to: 'printed', label: 'Mark printed ✓' },
  printed: { to: 'delivered', label: 'Mark shipped ✓' },
};
const EMPTY_ORDER = Object.fromEntries(ORDER_FIELDS.map((k) => [k, ''])) ;

export default function Dashboard() {
  const router = useRouter();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [order, setOrder] = useState({ ...EMPTY_ORDER, label: null });
  const [form, setForm] = useState({ unit: 'mm', pagePreset: 'a4', pageW: 210, pageH: 297, framePreset: '2.5x3.5', frameW: 63.5, frameH: 88.9 });
  const [quickOrder, setQuickOrder] = useState('');
  const [matches, setMatches] = useState(null); // several orders matched the typed number
  const [showNew, setShowNew] = useState(false); // new-order form is folded away once there are orders

  const load = () =>
    api
      .listProjects()
      .then((d) => setProjects(d.projects))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
  }, []);

  const create = async (e) => {
    e.preventDefault();
    setError('');
    const num = order.orderNumber.trim();
    if (num) {
      const { projects: dup } = await api.findOrder(num);
      if (dup.length) {
        if (confirm(`Order #${num} already exists (${dup[0].customer || dup[0].name}). Open it instead?`)) return router.push(`/editor/${dup[0]._id}`);
        if (!confirm('Create another project with the same order number?')) return;
      }
    }
    setCreating(true);
    try {
      const fp = FRAME_PRESETS.find((f) => f.id === form.framePreset);
      const frame = fp
        ? { preset: fp.id, width: fp.width, height: fp.height, shape: fp.shape, radius: fp.radius ?? 3, bleed: fp.bleed ?? 1.5, border: fp.border ?? 0, borderBottom: fp.borderBottom ?? 0 }
        : { preset: 'custom', width: form.frameW, height: form.frameH };
      const name = [num && `#${num}`, order.customer].filter(Boolean).join(' — ') || 'Untitled order';
      const { project } = await api.createProject({
        ...order,
        orderNumber: num,
        name,
        unit: form.unit,
        page: { preset: form.pagePreset, width: form.pageW, height: form.pageH },
        frame,
      });
      router.push(`/editor/${project._id}`);
    } catch (err) {
      setError(err.message);
      setCreating(false);
    }
  };

  // Open an order straight from its number
  const openByNumber = async (e) => {
    e.preventDefault();
    const num = quickOrder.trim();
    if (!num) return;
    setMatches(null);
    const { projects: found, partial } = await api.findOrder(num, true);
    if (found.length === 1) return router.push(`/editor/${found[0]._id}`);
    if (found.length > 1) return setMatches({ list: found, partial }); // let him pick
    if (confirm(`No order #${num} yet. Start a new order with this number?`)) {
      setOrder((o) => ({ ...o, orderNumber: num }));
      setShowNew(true);
      setTimeout(() => document.getElementById('new-order')?.scrollIntoView({ behavior: 'smooth' }), 50);
    }
  };

  const setStatusQuick = async (p, to) => {
    setProjects((list) => list.map((x) => (x._id === p._id ? { ...x, status: to } : x)));
    try {
      await api.saveProject(p._id, { status: to });
    } catch (e) {
      setError(e.message);
      load();
    }
  };

  const duplicate = async (p) => {
    await api.createProject({ duplicateOf: p._id });
    load();
  };
  const remove = async (p) => {
    if (!confirm(`Delete order "${p.name}"?`)) return;
    const files = [p.photoCount > 0 && `${p.photoCount} photo(s)`, p.hasLabel && 'the label', p.hasManifest && 'the manifest'].filter(Boolean);
    const withPhotos =
      files.length > 0 &&
      confirm(
        `Also permanently delete ${files.join(', ')} from Cloudinary?\n(Photos still used by another order are kept.)\n\nOK = delete them too · Cancel = keep them`
      );
    await api.deleteProject(p._id, withPhotos);
    setProjects((list) => list.filter((x) => x._id !== p._id));
  };

  const ql = q.toLowerCase();
  const visible = projects
    .filter(
      (p) =>
        (!status || p.status === status) &&
        (!q || [p.name, p.customer, p.orderNumber, p.phone, p.awb, p.city, p.pincode].join(' ').toLowerCase().includes(ql))
    )
    // orders still to do first, shipped ones last (each group keeps "latest first")
    .sort((a, b) => ['delivered', 'returned', 'rto'].includes(a.status) - ['delivered', 'returned', 'rto'].includes(b.status));

  return (
    <>
      <TopNav />
      <div className="page">
        <form className="card quick-open" onSubmit={openByNumber}>
          <b>🔎 Open order by number</b>
          <input
            className="input"
            placeholder="Full number or just the last 4–6 digits…"
            value={quickOrder}
            onChange={(e) => {
              setQuickOrder(e.target.value);
              setMatches(null);
            }}
          />
          <button className="btn primary">Open</button>
          {matches && (
            <div className="quick-matches">
              <span className="muted sm">{matches.list.length} orders match — pick one:</span>
              {matches.list.map((p) => (
                <button type="button" key={p._id} className="btn ghost sm" onClick={() => router.push(`/editor/${p._id}`)}>
                  #{p.orderNumber} {p.customer ? `· ${p.customer}` : ''}
                </button>
              ))}
            </div>
          )}
        </form>

        {!loading && projects.length > 0 && !showNew && (
          <button className="btn primary new-order-btn" onClick={() => setShowNew(true)}>
            + New order
          </button>
        )}

        {(showNew || (!loading && projects.length === 0)) && (
        <section className="card new-project" id="new-order">
          <div className="row between">
            <h2>New order</h2>
            {projects.length > 0 && (
              <button type="button" className="btn ghost sm" onClick={() => setShowNew(false)}>
                Close
              </button>
            )}
          </div>
          <p className="section-sub">Fill in the customer details, choose the magnet sheet, then open the editor.</p>
          <form onSubmit={create} className="new-order">
            <div className="new-order-left">
              <h4>
                <span className="step-num">1</span> Customer & order
              </h4>
              <p className="hint">
                Upload the shipping label and/or manifest to fill this in automatically — or just type the order number, or only the
                customer&apos;s name. Nothing here is required; you can add the label or manifest later inside the order.
              </p>
              <OrderDetails value={order} onChange={(patch) => setOrder((o) => ({ ...o, ...patch }))} />
            </div>
            <div className="new-order-right">
              <h4>
                <span className="step-num">2</span> Magnet sheet
              </h4>
              <label className="field">
                <span className="field-label">Unit</span>
                <select className="input" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                  {UNITS.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Sheet / paper</span>
                <select
                  className="input"
                  value={form.pagePreset}
                  onChange={(e) => {
                    const p = PAGE_PRESETS.find((x) => x.id === e.target.value);
                    setForm({ ...form, pagePreset: p.id, pageW: p.width || form.pageW, pageH: p.height || form.pageH });
                  }}
                >
                  {PAGE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {form.pagePreset === 'custom' && (
                <div className="grid-2">
                  <UnitInput label="Sheet width" unit={form.unit} valueMM={form.pageW} min={10} onChange={(v) => setForm((f) => ({ ...f, pageW: v }))} />
                  <UnitInput label="Sheet height" unit={form.unit} valueMM={form.pageH} min={10} onChange={(v) => setForm((f) => ({ ...f, pageH: v }))} />
                </div>
              )}
              <label className="field">
                <span className="field-label">Magnet size</span>
                <select className="input" value={form.framePreset} onChange={(e) => setForm({ ...form, framePreset: e.target.value })}>
                  {FRAME_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  <option value="custom">Custom size</option>
                </select>
              </label>
              {form.framePreset === 'custom' && (
                <div className="grid-2">
                  <UnitInput label="Magnet width" unit={form.unit} valueMM={form.frameW} min={5} onChange={(v) => setForm((f) => ({ ...f, frameW: v }))} />
                  <UnitInput label="Magnet height" unit={form.unit} valueMM={form.frameH} min={5} onChange={(v) => setForm((f) => ({ ...f, frameH: v }))} />
                </div>
              )}
              <button className="btn primary block" disabled={creating}>
                {creating ? 'Creating…' : '+ Create order & open editor'}
              </button>
              {error && <div className="alert error">{error}</div>}
            </div>
          </form>
        </section>
        )}

        <div className="row between list-head">
          <h2>
            Orders
            {!loading && <span className="count-pill">{visible.length === projects.length ? projects.length : `${visible.length} of ${projects.length}`}</span>}
          </h2>
          <div className="row">
            <input className="input" placeholder="Search order no. / name / phone / AWB" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading && <p className="loading-line">Loading…</p>}
        {!loading && !visible.length && (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true">
              📦
            </span>
            {projects.length ? (
              <>
                <b>No orders match your search</b>
                Try a different order number, name or status.
              </>
            ) : (
              <>
                <b>No orders yet</b>
                Create your first one above.
              </>
            )}
          </div>
        )}

        <div className="project-grid">
          {visible.map((p) => (
            <div key={p._id} className="card project-card">
              <Link href={`/editor/${p._id}`} className="project-preview">
                {p.preview.length ? p.preview.map((u, i) => <img key={i} src={thumbUrl(u)} alt="" />) : <span>No magnets yet</span>}
              </Link>
              <div className="project-info">
                <div className="card-title-row">
                  <Link href={`/editor/${p._id}`} className="card-title">
                    <b>{p.customer || p.name}</b>
                    {p.orderNumber && <span className="card-order">#{p.orderNumber}</span>}
                  </Link>
                  <span className={`badge ${p.status}`}>{STATUS_LABEL[p.status] || p.status}</span>
                </div>
                {p.phone && <small>📞 {p.phone}</small>}
                {p.ret && (
                  <small className={`ret-line tone-${p.ret.state === 'received_ok' ? 'good' : p.ret.state === 'in_transit' ? 'info' : 'bad'}`}>
                    {RETURN_TYPES[p.ret.type]?.icon} {RETURN_TYPES[p.ret.type]?.short} · {stateLabel(p.ret.state)}
                    {Number(p.ret.charge) > 0 ? ` · ₹${p.ret.charge} charge` : ''}
                  </small>
                )}
                {(p.city || p.pincode) && (
                  <small>
                    📍 {p.city} {p.pincode}
                  </small>
                )}
                <small>
                  {p.magnetCount} magnets · {p.photoCount} photos {p.hasLabel ? '· 📄 label' : ''} {p.hasManifest ? '· 📋 manifest' : ''}{' '}
                  {p.platform ? `· ${p.platform}` : ''}
                </small>
                <small className="muted">
                  {p.frame?.width ? formatSize(p.frame.width, p.frame.height, p.unit || 'mm') : ''} · Updated {new Date(p.updatedAt).toLocaleDateString()}
                </small>
                <div className="row card-actions">
                  <Link className="btn primary sm" href={`/editor/${p._id}`}>
                    Open
                  </Link>
                  {NEXT_STATUS[p.status || 'draft'] && (
                    <button className="btn ghost sm" onClick={() => setStatusQuick(p, NEXT_STATUS[p.status || 'draft'].to)} title="Change the order status">
                      {NEXT_STATUS[p.status || 'draft'].label}
                    </button>
                  )}
                  <button className="btn ghost sm" onClick={() => duplicate(p)}>
                    Duplicate
                  </button>
                  <button className="btn danger sm" onClick={() => remove(p)}>
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
