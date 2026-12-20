'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import TopNav from '@/components/TopNav';
import { api } from '@/lib/api';

const STATUS = [
  { value: 'draft', label: 'Draft' },
  { value: 'ready', label: 'Ready' },
  { value: 'printed', label: 'Printed' },
  { value: 'delivered', label: 'Shipped' },
];
const money = (n) => `₹${(Math.round(n * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const num = (v) => {
  const n = parseFloat(String(v || '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const isDone = (p) => p.status === 'delivered';
const isPaid = (p) => p.paymentStatus === 'received';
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
    const s = { total: projects.length, done: 0, open: 0, printed: 0, sum: 0, paid: 0, paidN: 0, due: 0, dueN: 0, dueDone: 0, customers: new Set() };
    projects.forEach((p) => {
      const a = num(p.amount);
      s.customers.add(customerKey(p));
      if (isDone(p)) s.done++;
      else s.open++;
      if (p.status === 'printed') s.printed++;
      s.sum += a;
      if (isPaid(p)) {
        s.paid += a;
        s.paidN++;
      } else {
        s.due += a;
        s.dueN++;
        if (isDone(p)) s.dueDone++;
      }
    });
    return { ...s, customers: s.customers.size };
  }, [projects]);

  const platforms = [...new Set(projects.map((p) => p.platform).filter(Boolean))];
  const ql = q.trim().toLowerCase();
  const visible = projects
    .filter(
      (p) =>
        (!fStatus || (fStatus === 'open' ? !isDone(p) : p.status === fStatus)) &&
        (!fPay || (fPay === 'received' ? isPaid(p) : !isPaid(p))) &&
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
    const head = ['Order date', 'Order number', 'Platform', 'Customer', 'Phone', 'Address', 'City', 'State', 'Pincode', 'Courier', 'AWB', 'Payment type', 'Amount', 'Payment received', 'Paid on', 'Status'];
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
        </div>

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
                      <button className={`pay-btn ${isPaid(p) ? 'paid' : ''}`} onClick={() => togglePaid(p)} title="Click to change">
                        {isPaid(p) ? '✓ Received' : 'Pending'}
                      </button>
                      {isPaid(p) && p.paidAt && <small className="muted block">{fmtDate(p.paidAt)}</small>}
                    </td>
                    <td>
                      <select className={`input status-select st-${p.status}`} value={p.status || 'draft'} onChange={(e) => save(p, { status: e.target.value })}>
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
                    {money(visible.filter((p) => !isPaid(p)).reduce((t, p) => t + num(p.amount), 0))}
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
      </div>
    </>
  );
}
