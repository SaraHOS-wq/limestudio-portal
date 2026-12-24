// Creatorens indtjening pr. samarbejde (Sara 24-12-2026).
// Beløbet læses fra honoraret ("EUR 9.840 · ca. 73.410 kr."); admin kan sætte et præcist kronebeløb.
// Kun udbetalinger, admin selv har registreret, tæller som udbetalt.

const NUM = '(\\d{1,3}(?:[. ]\\d{3})+(?:,\\d{1,2})?|\\d+(?:,\\d{1,2})?)(?![.,]?\\d)';
const toNum = (t) => Number(t.replace(/[. ]/g, '').replace(',', '.'));
const all = (text, re) => [...text.matchAll(new RegExp(re, 'gi'))];

// { amount, cur, approx } eller null, når beløbet ikke kan læses entydigt (fx "2 x 5.000 kr." eller "5.000–8.000 kr.")
export function parseAmount(raw) {
  const text = String(raw || '').replace(/\u00a0/g, ' ').trim();
  if (!text || /\d\s*[x×*+]\s*\d|\bpr\.?\s|\/|\bper\b|\d\s*(?:-|–|til)\s*\d/i.test(text)) return null;
  const pick = (hits) => (hits.length === 1 ? hits[0] : null);
  const kr = [...all(text, `(?<![\\d.,])${NUM}(?:,-)?\\s*(?:kr\\b|dkk\\b)`), ...all(text, `(?:\\bkr\\.?|\\bdkk)\\s*${NUM}(?!(?:,-)?\\s*(?:kr|dkk))`)];
  const eur = [...all(text, `(?:\\beur|€)\\s*${NUM}`), ...all(text, `(?<![\\d.,])${NUM}\\s*(?:eur\\b|euro\\b|€)`)];
  const approx = /\bca\b|\bcirka\b|~/i.test(text);
  if (kr.length) { const h = pick(kr); return h ? { amount: toNum(h[1]), cur: 'DKK', approx } : null; }
  if (eur.length) { const h = pick(eur); return h ? { amount: toNum(h[1]), cur: 'EUR', approx } : null; }
  const bare = text.match(new RegExp(`^(?:ca\\.?\\s*)?${NUM}(?:,-)?(?:\\s*(?:ekskl|inkl)\\.?\\s*moms)?$`, 'i'));
  return bare ? { amount: toNum(bare[1]), cur: 'DKK', approx } : null;
}

export const STAGES = ['aftalt', 'faktureret', 'klar'];
const round = (n) => Math.round(n * 100) / 100;

// rec = det, admin har registreret; answer = creatorens svar på samarbejder, der først skal siges ja til
export function moneyOf(c, rec, answer) {
  if (!c.pay && !rec) return null;
  const r = rec || {}, payouts = [...(r.payouts || [])].sort((a, b) => a.date.localeCompare(b.date));
  const base = r.amount != null ? { amount: r.amount, cur: 'DKK', approx: false } : parseAmount(c.pay && c.pay.amount);
  const paid = round(payouts.reduce((n, x) => n + x.amount, 0));
  const stage = STAGES.includes(r.stage) ? r.stage : 'aftalt';
  const out = { stage, paid, payouts, exact: r.amount ?? null };
  if (payouts.some((x) => x.last)) return { ...out, status: 'udbetalt', total: paid, left: 0, cur: 'DKK', approx: false };
  // Et eurobeløb kan ikke modregnes i kroner; så skal det præcise kronebeløb sættes først
  const known = base && !(base.cur !== 'DKK' && paid > 0);
  const left = known ? round(Math.max(0, base.amount - paid)) : null;
  const needsYes = c.gift && c.gift.kind === 'accept' && !paid && stage === 'aftalt';
  const status = paid > 0 && left === 0 ? 'udbetalt' : needsYes && !answer ? 'svar' : needsYes && answer.want !== 'ja' ? 'nej' : stage;
  return { ...out, status, total: known ? round(paid + left) : null, left, cur: known ? base.cur : 'DKK', approx: !!(known && base.approx && left > 0) };
}

// Ændrer det registrerede ud fra admins handling. Kaster en fejl med dansk tekst, hvis noget ikke passer.
export function applyPay(rec, b, newId) {
  const r = { ...(rec || {}), payouts: [...((rec && rec.payouts) || [])] };
  const bad = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
  const amountOf = (v) => { const n = typeof v === 'number' ? v : (parseAmount(v) || {}).amount; if (!(n > 0) || n > 1e8) bad('Skriv et beløb i kroner, fx 73.410'); return round(n); };
  if (b.action === 'stage') { if (!STAGES.includes(b.stage)) bad('Ukendt status'); r.stage = b.stage; }
  else if (b.action === 'amount') r.amount = b.amount === null || b.amount === '' ? null : amountOf(b.amount);
  else if (b.action === 'add') {
    const date = String(b.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date))) bad('Vælg datoen for udbetalingen');
    if (date > new Date(Date.now() + 864e5).toISOString().slice(0, 10)) bad('Datoen ligger i fremtiden. Registrér først udbetalingen, når pengene er sendt.');
    if (r.payouts.length >= 60) bad('Der er for mange udbetalinger på samarbejdet');
    r.payouts.push({ id: newId, amount: amountOf(b.amount), date, last: !!b.last });
  } else if (b.action === 'del') {
    if (!r.payouts.some((x) => x.id === b.pid)) bad('Udbetalingen findes ikke længere');
    r.payouts = r.payouts.filter((x) => x.id !== b.pid);
  } else bad('Ukendt handling');
  return r;
}
