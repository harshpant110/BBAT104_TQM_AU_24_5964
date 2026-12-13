'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { openStatus } from '../hours';

/* Online ordering for the Menu page. OrderProvider wraps the existing menu markup; Qty adds a stepper to a menu line and
   CartPanel is the order form. Items come from OrderRestro (id + live price); the server prices the order again on submit. */
const Ctx = createContext(null);
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const newKey = () => (globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(36).slice(2, 12));

export function OrderProvider({ items, children }) {
  const [cart, setCart] = useState({});
  const [contact, setContact] = useState({ name: '', phone: '' });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [placed, setPlaced] = useState(null);
  const [status, setStatus] = useState(null);
  const [hydrated, setHydrated] = useState(false);
  const [hours, setHours] = useState(null);
  const key = useRef(newKey());
  const pending = useRef(false);
  const byId = useMemo(() => Object.fromEntries(Object.entries(items).map(([name, v]) => [v.id, { name, ...v }])), [items]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('cafe-order') || '{}');
      if (saved.cart) setCart(Object.fromEntries(Object.entries(saved.cart).filter(([id, q]) => byId[id] && !byId[id].paused && q > 0)));
      if (saved.contact) setContact({ name: String(saved.contact.name || ''), phone: String(saved.contact.phone || '') });
      if (saved.key) key.current = saved.key;
      if (saved.placed && Date.now() - saved.placed.at < 6 * 3600_000) setPlaced(saved.placed);
    } catch {}
    setHydrated(true);
    const tick = () => setHours(openStatus());
    tick();
    const t = setInterval(tick, 60000);
    return () => clearInterval(t);
  }, [byId]);

  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem('cafe-order', JSON.stringify({ cart, contact, key: key.current, placed })); } catch {}
  }, [hydrated, cart, contact, placed]);

  useEffect(() => {
    if (!placed) return undefined;
    let stop = false;
    const poll = async () => {
      try {
        const r = await fetch(`/api/order/${placed.id}`);
        if (stop) return;
        if (r.ok) setStatus(await r.json()); else if (r.status === 404) setPlaced(null);
      } catch {}
    };
    poll();
    const t = setInterval(poll, 8000);
    return () => { stop = true; clearInterval(t); };
  }, [placed]);

  const lines = Object.entries(cart).filter(([id]) => byId[id]).map(([id, quantity]) => ({ ...byId[id], id, quantity }));
  const total = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const set = (id, q) => setCart((c) => { const n = { ...c }; if (q <= 0) delete n[id]; else n[id] = Math.min(q, 20); return n; });

  async function submit(event) {
    event.preventDefault();
    if (pending.current || !lines.length) return;
    const notes = new FormData(event.currentTarget).get('notes');
    pending.current = true; setSending(true); setError('');
    try {
      const r = await fetch('/api/order', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: key.current, customerName: contact.name, customerPhone: contact.phone, notes, items: lines.map((l) => ({ menuItemId: l.id, quantity: l.quantity })) }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message || 'We could not place your order.');
      setPlaced({ ...d, at: Date.now() }); setStatus(null); setCart({}); key.current = newKey();
    } catch (e) {
      setError(e.message || 'We could not place your order. Please try again.');
    } finally { pending.current = false; setSending(false); }
  }

  const value = { byId, items, cart, set, lines, total, count, contact, setContact, sending, error, submit, placed, setPlaced, status, setStatus, hours };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function Qty({ name }) {
  const o = useContext(Ctx);
  const it = o?.items[name];
  if (!it) return null;
  if (it.paused) return <small className="order-paused">Unavailable now</small>;
  const q = o.cart[it.id] || 0;
  return <span className="stepper">
    <button type="button" aria-label={`Remove one ${name}`} onClick={() => o.set(it.id, q - 1)} disabled={!q}>−</button>
    <output aria-label={`${name} quantity`}>{q}</output>
    <button type="button" aria-label={`Add one ${name}`} onClick={() => o.set(it.id, q + 1)}>+</button>
  </span>;
}

export function CartPanel() {
  const o = useContext(Ctx);
  if (!o) return null;
  const { placed, status, hours } = o;
  if (placed) {
    const rejected = status?.acceptance === 'REJECTED' || status?.status === 'CANCELLED';
    const accepted = status?.acceptance === 'ACCEPTED';
    return <section className="order-done" id="order" role="status"><h2>{rejected ? 'Sorry, we couldn’t take this order' : 'Thank you, your order is in!'}</h2>
      <p>Order number <b>{placed.orderNumber}</b>{placed.total != null && <> · total <b>{inr(placed.total)}</b></>}</p>
      <p>{rejected ? 'Please call the cafe and we’ll sort it out.' : accepted ? 'The kitchen has accepted your order. Pay at the counter when you collect.' : 'Waiting for the cafe to confirm. Keep this page open; it updates by itself.'}</p>
      <button type="button" className="button ghost dark" onClick={() => { o.setPlaced(null); o.setStatus(null); }}>Start a new order</button></section>;
  }
  return <form className="order-cart order-panel" id="order" aria-label="Your order" onSubmit={o.submit}><h2 className="h3">Order online for pickup</h2>
    {o.lines.length ? <ul>{o.lines.map((l) => <li key={l.id}><span>{l.quantity} × {l.name}</span><b>{inr(l.price * l.quantity)}</b></li>)}</ul> : <p className="order-note">Tap + on any item above to start your order.</p>}
    <p className="order-total"><span>Total ({o.count} {o.count === 1 ? 'item' : 'items'})</span><b>{inr(o.total)}</b></p>
    <label>Your name<input name="name" value={o.contact.name} onChange={(e) => o.setContact((c) => ({ ...c, name: e.target.value }))} required maxLength={80} autoComplete="name" /></label>
    <label>Mobile number<input name="phone" value={o.contact.phone} onChange={(e) => o.setContact((c) => ({ ...c, phone: e.target.value }))} required type="tel" inputMode="tel" maxLength={20} pattern="\+?[0-9 ()\-]{6,20}" autoComplete="tel" /></label>
    <label>Note for the kitchen (optional)<textarea name="notes" maxLength={300} rows={2} /></label>
    {hours && !hours.open && <p className="order-note" role="status">{hours.text}. You can order now; the cafe will see it when it opens.</p>}
    <p className="order-note">Pickup only. Pay at the counter when you collect.</p>
    {o.error && <p className="order-error" role="alert">{o.error}</p>}
    <button className="button primary" type="submit" disabled={o.sending || !o.lines.length}>{o.sending ? 'Placing order…' : `Place order · ${inr(o.total)}`}</button>
  </form>;
}

/* Small bar that follows the visitor down the menu once something is in the order. */
export function OrderBar() {
  const o = useContext(Ctx);
  if (!o || !o.count || o.placed) return null;
  return <a className="order-bar" href="#order"><span>{o.count} {o.count === 1 ? 'item' : 'items'} · {inr(o.total)}</span><b>View order</b></a>;
}
