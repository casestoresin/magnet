// Returns & RTO.
//  - Customer return: the customer sends it back. The platform always charges a return fee (₹157 on Meesho).
//    Sometimes the parcel that comes back is wrong / damaged / used → file a claim.
//  - RTO (return to origin): never delivered, comes back to the seller. No return fee, but the parcel can get lost.
// Stored on the order as `ret`; the order's status becomes 'returned' or 'rto'.

export const RETURN_FEE = 157;

export const RETURN_TYPES = {
  return: { label: 'Customer return', short: 'Return', icon: '↩', charge: RETURN_FEE, status: 'returned' },
  rto: { label: 'RTO — not delivered', short: 'RTO', icon: '🚚', charge: 0, status: 'rto' },
};

export const RETURN_STATES = [
  { value: 'in_transit', label: 'On the way back', tone: 'info' },
  { value: 'received_ok', label: 'Received — product OK', tone: 'good' },
  { value: 'received_bad', label: 'Received — wrong / damaged / used', tone: 'bad' },
  { value: 'lost', label: 'Not received — lost / missing', tone: 'bad' },
];

export const CLAIM_STATES = [
  { value: 'none', label: 'No claim' },
  { value: 'filed', label: 'Claim filed' },
  { value: 'approved', label: 'Claim approved' },
  { value: 'rejected', label: 'Claim rejected' },
];

export const STATUS_OPTIONS = [
  { value: 'draft', label: 'Draft' },
  { value: 'ready', label: 'Ready' },
  { value: 'printed', label: 'Printed' },
  { value: 'delivered', label: 'Shipped' },
  { value: 'returned', label: 'Returned' },
  { value: 'rto', label: 'RTO' },
];
export const STATUS_LABEL = Object.fromEntries(STATUS_OPTIONS.map((s) => [s.value, s.label]));

export const isReturnStatus = (status) => status === 'returned' || status === 'rto';

export function newReturn(type) {
  const t = RETURN_TYPES[type] || RETURN_TYPES.return;
  return {
    type: type === 'rto' ? 'rto' : 'return',
    state: 'in_transit',
    charge: t.charge,
    reason: '',
    receivedAt: null,
    claim: 'none',
    claimAmount: '',
    notes: '',
    markedAt: new Date().toISOString(),
  };
}

// Patch for an order when its status is changed to returned / rto (or back)
export function statusPatch(order, status) {
  if (status === 'returned' || status === 'rto') {
    const type = status === 'rto' ? 'rto' : 'return';
    const ret = order.ret && order.ret.type === type ? order.ret : { ...newReturn(type), ...(order.ret ? { state: order.ret.state, notes: order.ret.notes } : {}) };
    return { status, ret };
  }
  return { status, ret: null };
}

export const stateLabel = (v) => (RETURN_STATES.find((s) => s.value === v) || {}).label || '';
export const stateTone = (v) => (RETURN_STATES.find((s) => s.value === v) || {}).tone || 'info';
export const needsClaim = (ret) => ret && (ret.state === 'received_bad' || ret.state === 'lost');
export const money = (v) => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
