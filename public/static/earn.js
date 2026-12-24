// Limestudio Portal – creatorens indtjening: overblik, status pr. samarbejde og admins registrering af udbetalinger.
// Tallene regnes ud på serveren (src/money.js) og følger med hvert samarbejde som c.money.
window.LSEarn = (() => {
  const num = (n, cur) => { const t = n.toLocaleString('da-DK', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); return cur === 'EUR' ? 'EUR ' + t : t + ' kr.'; };
  const amt = (n, cur, approx) => (n == null ? 'Beløb ikke fastlagt' : (approx ? 'ca. ' : '') + num(n, cur));
  const dLong = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d}. ${MDA[m - 1]} ${y}`; };
  const ORDER = ['klar', 'faktureret', 'aftalt'];
  const LABEL = { aftalt: 'Ikke faktureret endnu', faktureret: 'Faktureret', klar: 'Klar til udbetaling', udbetalt: 'Udbetalt', svar: 'Venter på dit svar', nej: 'Takket nej' };
  const explain = (c) => ({ aftalt: 'Limestudio har ikke sendt fakturaen til brandet endnu', faktureret: `Fakturaen er sendt. Vi venter på, at ${c.brand} betaler`, klar: `${c.brand} har betalt`, udbetalt: 'Hele honoraret er udbetalt', svar: 'Tæller først med, når du har sagt ja', nej: '' })[c.money.status];

  // Kun samarbejder, creatoren kan se og har sagt ja til, tæller med
  function sum(plan) {
    const cs = ((plan && plan.collabs) || []).map((c, i) => ({ c, i, m: c.money })).filter((x) => x.m && x.c.visible && x.m.status !== 'nej');
    const counted = cs.filter((x) => x.m.status !== 'svar'), open = counted.filter((x) => x.m.status !== 'udbetalt');
    const add = (list, f) => list.reduce((n, x) => n + f(x.m), 0);
    const dkk = open.filter((x) => x.m.left != null && x.m.cur === 'DKK'), eur = open.filter((x) => x.m.left != null && x.m.cur === 'EUR');
    const paid = add(counted, (m) => m.paid), left = add(dkk, (m) => m.left), leftEur = add(eur, (m) => m.left), approx = open.some((x) => x.m.approx);
    const txt = (kr) => [kr || !leftEur ? amt(kr, 'DKK', approx) : '', leftEur ? num(leftEur, 'EUR') : ''].filter(Boolean).join(' + ');
    open.sort((a, b) => ORDER.indexOf(a.m.status) - ORDER.indexOf(b.m.status) || a.c.from.localeCompare(b.c.from));
    return { any: cs.length > 0, open, ask: cs.filter((x) => x.m.status === 'svar'), paid, paidTxt: num(paid, 'DKK'), leftTxt: txt(left), totalTxt: txt(left + paid), unknown: open.filter((x) => x.m.left == null).length,
      payouts: counted.flatMap((x) => x.m.payouts.map((p) => ({ ...p, c: x.c, i: x.i }))).sort((a, b) => b.date.localeCompare(a.date)),
      hidden: ((plan && plan.collabs) || []).filter((c) => c.money && !c.visible).length };
  }
  const row = (i, title, sub, right, extra = '') => `<button type="button" class="trow erow" data-paygo="${i}"><span class="tmain"><b>${esc(title)}</b><span>${sub}</span>${extra}</span><span class="eamt">${right}</span></button>`;

  // Kort linje på forsiden af Samarbejder
  function strip(plan) {
    const s = sum(plan); if (!s.any) return '';
    return `<button type="button" class="card estrip" data-tab="earn"><span class="stack"><span class="cap">Afventer betaling</span><b>${s.leftTxt}</b></span><span class="stack"><span class="cap">Udbetalt</span><b>${s.paidTxt}</b></span><span class="ego">Se ${admin() ? 'indtjening' : 'din indtjening'} →</span></button>`;
  }

  function view(v, d) {
    const s = sum(d.plan), mine = !admin();
    let h = `<div class="plan earn"><div class="stack"><span class="cap">${mine ? 'Indtjening' : 'Indtjening · sådan ser creatoren det'}</span><h1>${mine ? 'Din indtjening' : esc(nameOf(d.profile))}</h1></div>`;
    if (!s.any) h += '<p class="empty">Når et samarbejde har et honorar, kan du følge betalingen her.</p>';
    else {
      h += `<dl class="esum"><div class="emain"><dt>Afventer betaling</dt><dd>${s.leftTxt}</dd></div><div><dt>Udbetalt</dt><dd>${s.paidTxt}</dd></div><div><dt>I alt</dt><dd>${s.totalTxt}</dd></div></dl>
        ${s.unknown ? `<p class="muted" style="font-size:13px">${s.unknown === 1 ? 'Ét samarbejde har' : s.unknown + ' samarbejder har'} ikke et fast beløb endnu og er ikke talt med.</p>` : ''}`;
      h += `<section class="stack" style="gap:0"><h2>Afventer betaling</h2>${s.open.map(({ c, i, m }) => { const st = m.status === 'aftalt' && ((c.pay && c.pay.steps) || [])[0];
        return row(i, c.brand, `<span class="est ${m.status}">${LABEL[m.status]}</span>${st && st.when ? '' : esc(explain(c))}`, amt(m.left, m.cur, m.approx), `${st && st.when ? `<span>${esc(st.when)}${st.text ? ': ' + esc(st.text) : ''}</span>` : ''}${m.paid ? `<span>${num(m.paid, 'DKK')} er allerede udbetalt</span>` : ''}`); }).join('') || '<p class="muted epad">Der er ingen betalinger på vej lige nu.</p>'}</section>`;
      if (s.ask.length) h += `<section class="stack" style="gap:0"><h2>${mine ? 'Venter på dit svar' : 'Venter på creatorens svar'}</h2>${s.ask.map(({ c, i, m }) => row(i, c.brand, mine ? esc(explain(c)) : 'Tæller først med, når creatoren har sagt ja', amt(m.left, m.cur, m.approx))).join('')}</section>`;
      h += `<section class="stack" style="gap:0"><h2>Udbetalt</h2>${s.payouts.map((p) => row(p.i, p.c.brand, 'Udbetalt ' + dLong(p.date), num(p.amount, 'DKK'))).join('') || '<p class="muted epad">Der er ikke registreret nogen udbetalinger endnu.</p>'}</section>`;
      if (s.open.some((x) => x.m.approx)) h += '<p class="muted" style="font-size:13px">“ca.” betyder, at det endelige beløb kan svinge lidt, fx med valutakursen.</p>';
    }
    if (!mine && s.hidden) h += `<p class="muted" style="font-size:13px">${s.hidden === 1 ? 'Ét samarbejde med honorar er skjult' : s.hidden + ' samarbejder med honorar er skjult'} for creatoren og tæller ikke med her.</p>`;
    v.innerHTML = h + (mine ? '<p class="muted" style="font-size:13px">Spørgsmål om betaling? Skriv til <a href="mailto:sd@limestudio.dk">sd@limestudio.dk</a>.</p>' : '') + '</div>';
  }

  // Betalingsstatus inde i Honorar-kortet på et samarbejde
  function status(c) {
    const m = c.money; if (!m) return '';
    const pays = m.payouts.map((p) => `<div class="epay"><span>Udbetalt ${dLong(p.date)}</span><span class="num">${num(p.amount, 'DKK')}</span>${admin() ? `<button type="button" class="ux" data-paydel="${esc(c.key)}|${esc(p.id)}" aria-label="Fjern udbetalingen på ${num(p.amount, 'DKK')}">×</button>` : ''}</div>`).join('');
    return `<div class="ebox"><div class="epay"><span><span class="est ${m.status}">${m.status === 'svar' && admin() ? 'Venter på creatorens svar' : LABEL[m.status]}</span></span>${m.exact != null && m.status !== 'udbetalt' ? `<span class="num">Præcist beløb: ${num(m.exact, 'DKK')}</span>` : ''}</div>${pays}${m.paid && m.left ? `<div class="epay"><span>Mangler</span><span class="num">${amt(m.left, m.cur, m.approx)}</span></div>` : ''}</div>`;
  }
  // Kun admin: hvor langt er betalingen, præcist beløb og udbetalinger
  function panel(c) {
    const m = c.money; if (!m || !admin()) return '';
    const today = new Date().toLocaleDateString('sv-SE'), inp = (n) => (n == null ? '' : n.toLocaleString('da-DK', { maximumFractionDigits: 2 }));
    const steps = [['aftalt', 'Ikke faktureret'], ['faktureret', 'Faktureret'], ['klar', 'Brandet har betalt']];
    return `<div class="eadm"><span class="cap">Kun admin · betaling til creatoren</span>
      ${m.status === 'udbetalt' ? '<p class="muted" style="font-size:14px">Hele honoraret er registreret som udbetalt. Fjern udbetalingen med ×, hvis det er en fejl.</p>' : `
      <div class="eseg" role="group" aria-label="Betalingsstatus">${steps.map(([k, l]) => `<button type="button" class="${m.stage === k ? 'on' : ''}" aria-pressed="${m.stage === k}" data-paystage="${esc(c.key)}|${k}">${l}</button>`).join('')}</div>
      <form class="eform" data-payform="${esc(c.key)}|amount"><label>Præcist beløb til creatoren i kr. <span class="muted">(valgfrit)</span><input name="amount" inputmode="decimal" autocomplete="off" value="${esc(inp(m.exact))}" placeholder="${esc(m.total != null && m.cur === 'DKK' ? inp(m.total) : 'Fx 73.410')}"></label><button type="submit" class="btn">Gem beløb</button></form>
      <form class="eform" data-payform="${esc(c.key)}|add"><label>Udbetalt beløb i kr.<input name="amount" inputmode="decimal" autocomplete="off" required value="${esc(m.left && m.cur === 'DKK' && !m.approx ? inp(m.left) : '')}" placeholder="${esc(m.left && m.cur === 'DKK' ? inp(m.left) : 'Fx 73.410')}"></label><label>Dato<input name="date" type="date" required max="${today}" value="${today}"></label>
        <label class="echk"><input type="checkbox" name="last" checked> Det er hele resten, så honoraret er betalt færdigt</label><button type="submit" class="btn">Registrér udbetaling</button></form>`}</div>`;
  }

  async function send(key, body, msg) {
    const id = S.cur;
    try { const r = await api('/pay/' + encodeURIComponent(id), { method: 'POST', body: { key, ...body } }); if (S.data[id]) S.data[id].plan = r.plan; toast(msg); show(); } catch (e) { toast(e.message); }
  }
  document.addEventListener('click', async (e) => {
    const t = e.target.closest && e.target.closest('[data-paygo],[data-paystage],[data-paydel]'); if (!t) return;
    const ds = t.dataset;
    if (ds.paygo) { S.collab = Number(ds.paygo); S.tab = 'plan'; renderChrome(); window.scrollTo(0, 0); await show(); return setTimeout(() => gotoEl(document.getElementById('s-pay') ? 's-pay' : 'svar'), 250); }
    if (ds.paystage) { const [k, stage] = ds.paystage.split('|'); return send(k, { action: 'stage', stage }, 'Betalingsstatus er opdateret'); }
    const [k, pid] = ds.paydel.split('|'); if (confirm('Fjern udbetalingen? Den tæller så ikke længere som udbetalt hos creatoren.')) send(k, { action: 'del', pid }, 'Udbetalingen er fjernet');
  });
  document.addEventListener('submit', (e) => {
    const f = e.target; if (!f.dataset || !f.dataset.payform) return; e.preventDefault();
    const [k, action] = f.dataset.payform.split('|'), el = f.elements;
    if (action === 'amount') return send(k, { action, amount: el.amount.value.trim() || null }, 'Beløbet er gemt');
    send(k, { action, amount: el.amount.value, date: el.date.value, last: el.last.checked }, 'Udbetalingen er registreret');
  });
  return { strip, view, status, panel };
})();
