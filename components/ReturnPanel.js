'use client';

import { CLAIM_STATES, RETURN_STATES, RETURN_TYPES, needsClaim, newReturn, stateTone } from '@/lib/returns';

/**
 * Return / RTO details of one order.
 * value: the order; onChange(patch) merges into it.
 */
export default function ReturnPanel({ value, onChange }) {
  const ret = value.ret;

  const start = (type) => {
    const t = RETURN_TYPES[type];
    const msg =
      type === 'return'
        ? `Mark this order as a CUSTOMER RETURN?\nA return charge of ₹${t.charge} is added (you can change it).`
        : 'Mark this order as RTO (not delivered, coming back)?\nNo return charge.';
    if (!confirm(msg)) return;
    onChange({ ret: newReturn(type), status: t.status });
  };

  if (!ret) {
    return (
      <div className="return-panel">
        <p className="hint">Did this parcel come back?</p>
        <div className="btn-row">
          <button type="button" className="btn ghost" onClick={() => start('return')} title="Customer sent it back — ₹157 return charge">
            ↩ Customer return
          </button>
          <button type="button" className="btn ghost" onClick={() => start('rto')} title="Never delivered — no charge, but it can get lost">
            🚚 RTO
          </button>
        </div>
      </div>
    );
  }

  const t = RETURN_TYPES[ret.type] || RETURN_TYPES.return;
  const set = (obj) => onChange({ ret: { ...ret, ...obj } });

  return (
    <div className={`return-panel active tone-${stateTone(ret.state)}`}>
      <div className="row between">
        <b>
          {t.icon} {t.label}
        </b>
        <button
          type="button"
          className="link"
          onClick={() => confirm('Remove the return / RTO from this order? (status goes back to Shipped)') && onChange({ ret: null, status: 'delivered' })}
        >
          Undo
        </button>
      </div>

      <label className="field">
        <span className="field-label">What happened to the parcel?</span>
        <select
          className="input"
          value={ret.state}
          onChange={(e) => {
            const state = e.target.value;
            const arrived = state === 'received_ok' || state === 'received_bad';
            set({ state, receivedAt: arrived ? ret.receivedAt || new Date().toISOString() : state === 'lost' ? null : ret.receivedAt });
          }}
        >
          {RETURN_STATES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>

      <div className="grid-2">
        <label className="field">
          <span className="field-label">{ret.type === 'return' ? 'Return charge (₹)' : 'Charge (₹)'}</span>
          <input className="input" inputMode="decimal" value={ret.charge ?? ''} onChange={(e) => set({ charge: e.target.value.replace(/[^\d.]/g, '') })} />
        </label>
        <label className="field">
          <span className="field-label">Received on</span>
          <input
            className="input"
            type="date"
            value={ret.receivedAt ? String(ret.receivedAt).slice(0, 10) : ''}
            onChange={(e) => set({ receivedAt: e.target.value ? new Date(e.target.value).toISOString() : null })}
          />
        </label>
      </div>

      {ret.type === 'return' && (
        <label className="field">
          <span className="field-label">Return reason (from the platform)</span>
          <input className="input" placeholder="e.g. Wrong size, Didn't like it…" value={ret.reason || ''} onChange={(e) => set({ reason: e.target.value })} />
        </label>
      )}

      {needsClaim(ret) && (
        <div className="claim-box">
          <span className="field-label">
            {ret.state === 'lost' ? 'Parcel lost — claim it from the courier / platform' : 'Wrong or damaged product came back — raise a claim'}
          </span>
          <div className="grid-2">
            <select className="input" value={ret.claim || 'none'} onChange={(e) => set({ claim: e.target.value })}>
              {CLAIM_STATES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              className="input"
              inputMode="decimal"
              placeholder="Claim ₹"
              value={ret.claimAmount || ''}
              onChange={(e) => set({ claimAmount: e.target.value.replace(/[^\d.]/g, '') })}
            />
          </div>
        </div>
      )}

      <label className="field">
        <span className="field-label">Notes</span>
        <textarea className="input" rows={2} placeholder="Ticket no., what came back, photos taken…" value={ret.notes || ''} onChange={(e) => set({ notes: e.target.value })} />
      </label>
    </div>
  );
}
