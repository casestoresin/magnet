'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import TopNav from '@/components/TopNav';
import { api } from '@/lib/api';
import { CLAIM_STATES, RETURN_STATES, RETURN_TYPES, STATUS_OPTIONS, isReturnStatus, needsClaim, stateLabel, stateTone, statusPatch } from '@/lib/returns';

const STATUS = STATUS_OPTIONS;
const money = (n) => `${n < 0 ? '−' : ''}₹${(Math.round(Math.abs(n) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const num = (v) => {
  const n = parseFloat(String(v || '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const isDone = (p) => p.status === 'delivered';
const isRet = (p) => isReturnStatus(p.status);
const isPaid = (p) => p.paymentStatus === 'received';
// money still to come = not received and not returned / RTO (those won't be paid)
const isDue = (p) => !isPaid(p) && !isRet(p);
// one person = same phone, or same name + pincode when there is no phone (Meesho hides phones)
const customerKey = (p) => (p.phone ? `ph:${p.phone}` : `nm:${(p.customer || p.name || '').trim().toLowerCase()}|${p.pincode || ''}`);
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

export default function CustomersPage() {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [view, setView] = useState('orders'); // orders | customers
  const [q, setQ] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fPay, setFPay] = useState('');
  const [fPlatform, setFPlatform] = useState('');
  const [filling, setFilling] = useState(false);

  const load = () =>
    api
      .listProjects()
      .then((d) => setProjects(d.projects))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  useEffect(() => {
    load();
  }, []);

  const save = async (p, patch) => {
    setProjects((list) => list.map((x) => (x._id === p._id ? { ...x, ...patch } : x)));
    try {
      await api.saveProject(p._id, patch);
    } catch (e) {
      setError(`Could not save: ${e.message}`);
      load();
    }
  };
  const togglePaid = (p) => save(p, isPaid(p) ? { paymentStatus: 'pending', paidAt: null } : { paymentStatus: 'received', paidAt: new Date().toISOString() });
  const editAmount = (p) => {
    const v = prompt(`Order amount (₹) for ${p.orderNumber ? `#${p.orderNumber}` : p.name}:`, p.amount || '');
    if (v === null) return;
    const clean = v.replace(/[^\d.]/g, '');
    save(p, { amount: clean });
  };

  const missingAmount = projects.filter((p) => !num(p.amount) && p.hasLabel).length;
  const fillAmounts = async () => {
    setFilling(true);
    setMsg('Reading amounts from saved labels…');
    try {
      const r = await fetch('/api/projects/fill-amounts', { method: 'POST' }).then((x) => x.json());
      if (r.error) throw new Error(r.error);
      setMsg(`✓ Filled the amount for ${r.filled} of ${r.checked} order(s) from their labels.`);
      await load();
    } catch (e) {
      setMsg(`⚠ ${e.message}`);
    } finally {
      setFilling(false);
    }
  };

  // ---------- numbers ----------
  const stats = useMemo(() => {
    const s = { total: projects.length, done: 0, open: 0, printed: 0, sum: 0, paid: 0, paidN: 0, due: 0, dueN: 0, dueDone: 0, customers: new Set(),
      returns: 0, rto: 0, charges: 0, problems: 0, claimsOpen: 0, claimed: 0 };
    projects.forEach((p) => {
      const a = num(p.amount);
      s.customers.add(customerKey(p));
      if (isDone(p)) s.done++;
      else if (!isRet(p)) s.open++;
      if (p.status === 'printed') s.printed++;
      s.sum += a;
      if (isPaid(p)) {
        s.paid += a;
        s.paidN++;
      } else if (isDue(p)) {
        s.due += a;
        s.dueN++;
        if (isDone(p)) s.dueDone++;
      }
      if (isRet(p) && p.ret) {
        if (p.ret.type === 'rto') s.rto++;
        else s.returns++;
        s.charges += num(p.ret.charge);
        if (needsClaim(p.ret)) {
          s.problems++;
          if (p.ret.claim === 'filed') s.claimsOpen++;
          if (p.ret.claim === 'approved') s.claimed += num(p.ret.claimAmount);
        }
      }
    });
    return { ...s, customers: s.customers.size };
  }, [projects]);

  const platforms = [...new Set(projects.map((p) => p.platform).filter(Boolean))];
  const ql = q.trim().toLowerCase();
  const visible = projects
    .filter(
      (p) =>
        (!fStatus || (fStatus === 'open' ? !isDone(p) && !isRet(p) : fStatus === 'returns' ? isRet(p) : p.status === fStatus)) &&
        (!fPay || (fPay === 'received' ? isPaid(p) : isDue(p))) &&
        (!fPlatform || p.platform === fPlatform) &&
        (!ql || [p.customer, p.name, p.phone, p.orderNumber, p.awb, p.city, p.state, p.pincode, p.address].join(' ').toLowerCase().includes(ql))
    )
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)); // newest order first

  const customers = useMemo(() => {
    const m = new Map();
    visible.forEach((p) => {
      const k = customerKey(p);
      const c = m.get(k) || { key: k, name: p.customer || p.name, phone: p.phone, city: p.city, state: p.state, pincode: p.pincode, orders: 0, done: 0, sum: 0, paid: 0, due: 0, last: null };
      const a = num(p.amount);
      c.orders++;
      if (isDone(p)) c.done++;
      c.sum += a;
      if (isPaid(p)) c.paid += a;
      else c.due += a;
      if (!c.last || new Date(p.createdAt) > new Date(c.last)) c.last = p.createdAt;
      m.set(k, c);
    });
    return [...m.values()].sort((a, b) => b.orders - a.orders || new Date(b.last) - new Date(a.last));
  }, [visible]);

  const exportCsv = () => {
    const head = ['Order date', 'Order number', 'Platform', 'Customer', 'Phone', 'Address', 'City', 'State', 'Pincode', 'Courier', 'AWB', 'Payment type', 'Amount', 'Payment received', 'Paid on', 'Status', 'Return / RTO', 'Return status', 'Return charge', 'Claim', 'Claim amount', 'Return notes'];
    const rows = visible.map((p) => [
      fmtDate(p.createdAt),
      p.orderNumber,
      p.platform,
      p.customer || p.name,
      p.phone,
      p.address,
      p.city,
      p.state,
      p.pincode,
      p.courier,
      p.awb,
      p.payment,
      p.amount,
      isPaid(p) ? 'Yes' : 'No',
      fmtDate(p.paidAt),
      (STATUS.find((s) => s.value === p.status) || {}).label || p.status,
      p.ret ? RETURN_TYPES[p.ret.type]?.short : '',
      p.ret ? stateLabel(p.ret.state) : '',
      p.ret ? p.ret.charge : '',
      p.ret ? (CLAIM_STATES.find((c) => c.value === p.ret.claim) || {}).label : '',
      p.ret ? p.ret.claimAmount : '',
      p.ret ? p.ret.notes : '',
    ]);
    const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  return (
    <>
      <TopNav />
      <div className="page wide">
        <div className="page-head">
          <div>
            <h2>Customers &amp; payments</h2>
            <p className="hint">Everyone whose order or label you added, whether their payment has reached you, and how many orders are done.</p>
          </div>
          <button className="btn ghost" onClick={exportCsv} disabled={!visible.length}>
            ⬇ Download Excel (CSV)
          </button>
        </div>

        {error && <div className="alert error">{error}</div>}

        <div className="stat-cards">
          <button className="stat-card" onClick={() => (setFStatus(''), setFPay(''))}>
            <span>Total orders</span>
            <b>{stats.total}</b>
            <small>{stats.customers} customer(s)</small>
          </button>
          <button className="stat-card good" onClick={() => (setFStatus('delivered'), setFPay(''))}>
            <span>Completed (shipped)</span>
            <b>{stats.done}</b>
            <small>{stats.total ? Math.round((stats.done / stats.total) * 100) : 0}% of all orders</small>
          </button>
          <button className="stat-card warn" onClick={() => (setFStatus('open'), setFPay(''))}>
            <span>Still to do</span>
            <b>{stats.open}</b>
            <small>{stats.printed} printed, not shipped yet</small>
          </button>
          <button className="stat-card good" onClick={() => (setFPay('received'), setFStatus(''))}>
            <span>Payment received</span>
            <b>{money(stats.paid)}</b>
            <small>{stats.paidN} order(s)</small>
          </button>
          <button className="stat-card bad" onClick={() => (setFPay('pending'), setFStatus(''))}>
            <span>Payment pending</span>
            <b>{money(stats.due)}</b>
            <small>
              {stats.dueN} order(s) · {stats.dueDone} already shipped
            </small>
          </button>
          <button className="stat-card ret" onClick={() => (setFStatus('returns'), setFPay(''), setView('returns'))}>
            <span>Returns &amp; RTO</span>
            <b>
              {stats.returns + stats.rto}
              <em>
                {' '}
                ↩{stats.returns} · 🚚{stats.rto}
              </em>
            </b>
            <small>
              {money(stats.charges)} return charges{stats.problems ? ` · ${stats.problems} lost / wrong` : ''}
            </small>
          </button>
        </div>
        {(stats.charges > 0 || stats.claimed > 0) && (
          <p className="hint net-line">
            Net after return charges: <b>{money(stats.paid - stats.charges + stats.claimed)}</b> (received {money(stats.paid)} − charges {money(stats.charges)}
            {stats.claimed ? ` + claims approved ${money(stats.claimed)}` : ''}){stats.claimsOpen ? ` · ${stats.claimsOpen} claim(s) waiting` : ''}
          </p>
        )}

        {missingAmount > 0 && (
          <div className="alert warn row between">
            <span>
              {missingAmount} order(s) have a label but no amount yet. The amount can be read from the label&apos;s invoice (“Total Rs…”).
            </span>
            <button className="btn primary sm" onClick={fillAmounts} disabled={filling}>
              {filling ? 'Reading…' : 'Read amounts from labels'}
            </button>
          </div>
        )}
        {msg && <div className="label-status">{msg}</div>}

        <div className="row between list-head">
          <div className="seg view-seg">
            <button className={view === 'orders' ? 'active' : ''} onClick={() => setView('orders')}>
              Orders ({visible.length})
            </button>
            <button className={view === 'customers' ? 'active' : ''} onClick={() => setView('customers')}>
              Customers ({customers.length})
            </button>
            <button className={view === 'returns' ? 'active' : ''} onClick={() => setView('returns')}>
              Returns &amp; RTO ({visible.filter(isRet).length})
            </button>
          </div>
          <div className="row">
            <input className="input" placeholder="Search name, phone, order no., AWB, city…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="input" value={fPay} onChange={(e) => setFPay(e.target.value)}>
              <option value="">All payments</option>
              <option value="pending">Payment pending</option>
              <option value="received">Payment received</option>
            </select>
            <select className="input" value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="open">Not shipped yet</option>
              <option value="returns">Returns &amp; RTO</option>
              {STATUS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            {platforms.length > 1 && (
              <select className="input" value={fPlatform} onChange={(e) => setFPlatform(e.target.value)}>
                <option value="">All platforms</option>
                {platforms.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        {loading && <p className="loading-line">Loading…</p>}
        {!loading && !visible.length && <div className="empty-state">No orders match.</div>}

        {view === 'orders' && visible.length > 0 && (
          <div className="table-wrap card">
            <table className="cust-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Address</th>
                  <th>Shipping</th>
                  <th className="num">Amount</th>
                  <th>Payment</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr key={p._id} className={isDone(p) ? 'row-done' : ''}>
                    <td className="nowrap">{fmtDate(p.createdAt)}</td>
                    <td>
                      <Link href={`/editor/${p._id}`} className="order-link">
                        {p.orderNumber ? `#${p.orderNumber}` : p.name}
                      </Link>
                      {p.platform && <small className="muted block">{p.platform}</small>}
                    </td>
                    <td>
                      <b>{p.customer || '—'}</b>
                      {p.phone && (
                        <a className="block muted" href={`tel:${p.phone}`}>
                          {p.phone}
                        </a>
                      )}
                    </td>
                    <td title={p.address}>
                      {[p.city, p.state].filter(Boolean).join(', ') || '—'}
                      {p.pincode && <small className="muted block">{p.pincode}</small>}
                    </td>
                    <td>
                      {p.courier || '—'}
                      {p.awb && <small className="muted block">{p.awb}</small>}
                    </td>
                    <td className="num">
                      <button className="link amount-btn" onClick={() => editAmount(p)} title="Change the amount">
                        {num(p.amount) ? money(num(p.amount)) : '+ add'}
                      </button>
                      {p.payment && <small className={`block pay-type ${p.payment === 'COD' ? 'cod' : ''}`}>{p.payment}</small>}
                    </td>
                    <td>
                      {isRet(p) && p.ret ? (
                        <button className={`ret-chip tone-${stateTone(p.ret.state)}`} onClick={() => setView('returns')} title="See in Returns & RTO">
                          {RETURN_TYPES[p.ret.type]?.icon} {RETURN_TYPES[p.ret.type]?.short}
                          {num(p.ret.charge) ? ` −₹${num(p.ret.charge)}` : ''}
                        </button>
                      ) : (
                        <button className={`pay-btn ${isPaid(p) ? 'paid' : ''}`} onClick={() => togglePaid(p)} title="Click to change">
                          {isPaid(p) ? '✓ Received' : 'Pending'}
                        </button>
                      )}
                      {isPaid(p) && p.paidAt && <small className="muted block">{fmtDate(p.paidAt)}</small>}
                    </td>
                    <td>
                      <select className={`input status-select st-${p.status}`} value={p.status || 'draft'} onChange={(e) => save(p, statusPatch(p, e.target.value))}>
                        {STATUS.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5}>
                    <b>{visible.length} order(s)</b>
                  </td>
                  <td className="num">
                    <b>{money(visible.reduce((t, p) => t + num(p.amount), 0))}</b>
                  </td>
                  <td colSpan={2} className="muted">
                    received {money(visible.filter(isPaid).reduce((t, p) => t + num(p.amount), 0))} · pending{' '}
                    {money(visible.filter(isDue).reduce((t, p) => t + num(p.amount), 0))}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {view === 'customers' && customers.length > 0 && (
          <div className="table-wrap card">
            <table className="cust-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Place</th>
                  <th className="num">Orders</th>
                  <th className="num">Completed</th>
                  <th className="num">Total</th>
                  <th className="num">Received</th>
                  <th className="num">Pending</th>
                  <th>Last order</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.key}>
                    <td>
                      <button className="link" onClick={() => (setQ(c.phone || c.name), setView('orders'))} title="Show this customer's orders">
                        <b>{c.name || '—'}</b>
                      </button>
                      {c.phone && <small className="muted block">{c.phone}</small>}
                    </td>
                    <td>
                      {[c.city, c.state].filter(Boolean).join(', ') || '—'}
                      {c.pincode && <small className="muted block">{c.pincode}</small>}
                    </td>
                    <td className="num">{c.orders}</td>
                    <td className="num">{c.done}</td>
                    <td className="num">{money(c.sum)}</td>
                    <td className="num good-text">{money(c.paid)}</td>
                    <td className={`num ${c.due ? 'bad-text' : ''}`}>{money(c.due)}</td>
                    <td className="nowrap">{fmtDate(c.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {view === 'returns' && (
          <ReturnsTable
            rows={visible.filter(isRet)}
            onSave={save}
            onNote={(p) => {
              const v = prompt('Return notes (ticket no., what came back…):', p.ret?.notes || '');
              if (v !== null) save(p, { ret: { ...p.ret, notes: v } });
            }}
          />
        )}
      </div>
    </>
  );
}

// Returns & RTO list with inline editing
function ReturnsTable({ rows, onSave, onNote }) {
  if (!rows.length)
    return (
      <div className="empty-state">
        <b>No returns or RTO</b>
        Mark an order as Returned / RTO with its Status, or inside the order (Return / RTO section).
      </div>
    );
  const setRet = (p, obj) => onSave(p, { ret: { ...p.ret, ...obj } });
  return (
    <div className="table-wrap card">
      <table className="cust-table">
        <thead>
          <tr>
            <th>Marked</th>
            <th>Order</th>
            <th>Customer</th>
            <th>Type</th>
            <th>What happened</th>
            <th className="num">Charge</th>
            <th>Claim</th>
            <th>Received on</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const r = p.ret || {};
            return (
              <tr key={p._id} className={`ret-row tone-${stateTone(r.state)}`}>
                <td className="nowrap">{fmtDate(r.markedAt || p.updatedAt)}</td>
                <td>
                  <Link href={`/editor/${p._id}`} className="order-link">
                    {p.orderNumber ? `#${p.orderNumber}` : p.name}
                  </Link>
                  {num(p.amount) > 0 && <small className="muted block">order {money(num(p.amount))}</small>}
                </td>
                <td>
                  <b>{p.customer || '—'}</b>
                  {p.city && <small className="muted block">{p.city}</small>}
                </td>
                <td className="nowrap">
                  {RETURN_TYPES[r.type]?.icon} {RETURN_TYPES[r.type]?.short}
                  {r.reason && <small className="muted block">{r.reason}</small>}
                </td>
                <td>
                  <select
                    className={`input status-select ret-state tone-${stateTone(r.state)}`}
                    value={r.state || 'in_transit'}
                    onChange={(e) => {
                      const state = e.target.value;
                      const arrived = state === 'received_ok' || state === 'received_bad';
                      setRet(p, { state, receivedAt: arrived ? r.receivedAt || new Date().toISOString() : state === 'lost' ? null : r.receivedAt });
                    }}
                  >
                    {RETURN_STATES.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="num">
                  <button
                    className="link amount-btn"
                    onClick={() => {
                      const v = prompt('Return charge (₹):', r.charge ?? '');
                      if (v !== null) setRet(p, { charge: v.replace(/[^\d.]/g, '') });
                    }}
                  >
                    {num(r.charge) ? `−${money(num(r.charge))}` : '₹0'}
                  </button>
                </td>
                <td>
                  {needsClaim(r) ? (
                    <>
                      <select className="input status-select" value={r.claim || 'none'} onChange={(e) => setRet(p, { claim: e.target.value })}>
                        {CLAIM_STATES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      {r.claim && r.claim !== 'none' && (
                        <button
                          className="link block claim-amt"
                          onClick={() => {
                            const v = prompt('Claim amount (₹):', r.claimAmount || '');
                            if (v !== null) setRet(p, { claimAmount: v.replace(/[^\d.]/g, '') });
                          }}
                        >
                          {num(r.claimAmount) ? money(num(r.claimAmount)) : '+ amount'}
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className="nowrap">{r.receivedAt ? fmtDate(r.receivedAt) : r.state === 'lost' ? <span className="bad-text">Not received</span> : '—'}</td>
                <td>
                  <button className="link" onClick={() => onNote(p)} title="Edit notes">
                    {r.notes ? r.notes.slice(0, 40) + (r.notes.length > 40 ? '…' : '') : '+ note'}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
