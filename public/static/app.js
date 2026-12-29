// Limestudio Portal – admin
const { esc, unent, fmt, pct, day, kindOf, items, followerSeries, sums, chart, audience, contentTable, grid, rings, er } = window.LS;
const $ = (s) => document.querySelector(s);
const S = { tab: 'overview', profiles: [], cur: null, data: {}, range: 30, filter: 'Alle', sort: 'Nyeste', gtab: 'Alle', shares: [], adding: false,
  share: { brand: '', level: 'kampagne', media: new Set(), expires: 60, rates: false, lang: 'da', created: null, rateRows: null, deal: null, editing: null } };

const ALL_TABS = [['overview', 'Alle profiler'], ['leads', 'Reach out'], ['signups', 'Tilmeldinger'], ['plan', 'Samarbejder'], ['approve', 'Godkendelse'], ['earn', 'Indtjening'], ['dashboard', 'Dashboard'], ['strategy', 'Content strategi'], ['profile', 'Profil'], ['kit', 'Mediekit'], ['share', 'Del med brand'], ['users', 'Brugere']];
const admin = () => S.me && S.me.role === 'admin';
const tabs = () => ALL_TABS.filter(([id]) => S.me && S.me.sections.includes(id === 'earn' || id === 'approve' ? 'plan' : id));
// Portalen kan også køre inde i HOS Studio under /creator – alle API-kald og links skal have samme forstavelse
const API = (/^\/creator(\/|$)/.test(location.pathname) ? '/creator' : '') + '/api';
const api = async (path, opts = {}) => {
  const r = await fetch(API + path, { headers: { 'content-type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (r.status === 401) { location.href = '/login'; throw new Error('login'); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Fejl');
  return j;
};
const toast = (t) => { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 2600); };
const nameOf = (p) => p.display_name || p.name || p.username;
const initials = (p) => { const w = nameOf(p).split(/\s+/).filter((x) => x.length > 2 || /^[A-ZÆØÅ]/.test(x)); return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : (w[0] || '?').slice(0, 2)).toUpperCase(); };

async function load() {
  if (!S.me) {
    S.me = await api('/me');
    if (!admin()) { S.tab = (tabs()[0] || ['dashboard'])[0]; document.body.classList.add('viewer'); $('#syncBtn').remove(); }
  }
  const [profiles, status] = await Promise.all([api('/profiles'), api('/status')]);
  S.profiles = profiles;
  S.status = status;
  if (admin()) S.users = await api('/users');
  if (!S.cur && profiles[0]) S.cur = profiles[0].id;
  renderChrome();
  loadNotifCount();
  pushInit();
  if (admin()) api('/push/status').then((x) => { S.pushStatus = x; if (S.tab === 'plan') show(); }).catch(() => {});
  await show();
}
async function getData(id) {
  if (!S.data[id]) S.data[id] = await api('/profiles/' + encodeURIComponent(id));
  return S.data[id];
}

function renderChrome() {
  document.body.classList.toggle('adm', !!admin());
  document.body.classList.toggle('one', !admin() && S.profiles.length <= 1);
  $('#tabs').innerHTML = tabs().map(([id, l]) => `<button type="button" class="pill ${S.tab === id ? 'on' : ''}" data-tab="${id}">${l}${id === 'plan' && S.ncount ? ` <span class="nbadge">${S.ncount}</span>` : ''}${id === 'approve' && S.acount ? ` <span class="nbadge">${S.acount}</span>` : ''}</button>`).join('');
  const ls = S.status && S.status.lastSync;
  $('#synced').textContent = ls ? `Opdateret ${day(ls.at)} kl. ${new Date(ls.at).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}` : (S.status && !S.status.windsor ? 'Windsor-nøgle mangler' : 'Ikke hentet endnu');
  $('#pbar').innerHTML = `<span class="cap" style="margin-right:6px">Profil</span>` + S.profiles.map((p) => `
    <button type="button" class="pchip ${p.id === S.cur && S.tab !== 'overview' ? 'on' : ''}" data-profile="${esc(p.id)}">
      <span class="av" style="${p.kind === 'Brand' ? 'background:#000;color:#fff' : ''}">${esc(initials(p))}</span>
      <span><span>${esc(nameOf(p))}</span><small>${esc(p.kind)} · @${esc(p.username)}</small></span></button>`).join('') +
    (admin() ? `<button type="button" class="add" id="addBtn">+ Tilføj profil</button>` : '') +
    (admin() ? `<span class="psync"><span class="muted">${esc($('#synced').textContent)}</span><button class="btn" id="syncBtn2" type="button">Opdater nu</button></span>` : '');
  $('#addPanel').innerHTML = S.adding ? `<section style="max-width:1320px;margin:0 auto;padding:24px 24px 0"><div class="panel">
    <h2>Tilføj en profil</h2>
    <p style="max-width:70ch">Nye profiler kobles på via Windsor. Personen logger selv ind med sin Instagram, så du aldrig ser deres kodeord. Gør det gerne sammen med dem på din computer.</p>
    <ol style="padding-left:20px;display:flex;flex-direction:column;gap:6px;max-width:70ch">
      <li>Åbn Windsor og vælg <b style="font-weight:500">Instagram → Add account</b>. Vælg <b style="font-weight:500">"Use another profile"</b> på Instagrams login-skærm.</li>
      <li>Log ind med profilens Instagram, godkend og <b style="font-weight:500">gem kontoen</b> i Windsor.</li>
      <li>Tryk <b style="font-weight:500">Opdater nu</b> her i portalen. Profilen dukker op i bjælken ovenfor.</li></ol>
    <div class="row"><a class="btn lime" href="https://onboard.windsor.ai/" target="_blank" rel="noopener">Åbn Windsor</a><button class="btn" type="button" id="closeAdd">Luk</button></div>
  </div></section>` : '';
}

async function show() {
  const v = $('#view');
  // Er formularen til et samarbejde åben, må baggrundsopdateringer ikke tegne siden igen, mens der skrives
  if (S.cform && S.tab === 'plan' && $('#cform')) return;
  if (S.tab === 'users') return usersView(v);
  if (S.tab === 'signups') return signupsView(v);
  if (S.tab === 'leads') return leadsView(v);
  if (!S.profiles.length) {
    if (!admin()) { v.innerHTML = `<div class="stack"><span class="cap">Velkommen${S.me.name ? ', ' + esc(S.me.name.split(' ')[0]) : ''}</span><h1>Din profil er på vej</h1></div><p class="notice">Limestudio er ved at koble din Instagram på. Du får besked, når dine tal kan ses her.</p>`; return; }
    v.innerHTML = `<div class="stack"><span class="cap">Platform</span><h1>Ingen profiler endnu</h1></div>
      <p class="notice">${S.status && !S.status.windsor ? 'Windsor-nøglen mangler. Tilføj <b>WINDSOR_API_KEY</b> i Cloudflare under Settings → Variables and Secrets.' : 'Tryk <b>Opdater nu</b> for at hente profilerne fra Windsor.'}</p>`;
    return;
  }
  if (S.tab === 'overview') return overview(v);
  if (S.tab === 'approve') return window.LSApprove.view(v, approveCtx());
  v.innerHTML = '<p class="muted">Henter …</p>';
  const d = await getData(S.cur);
  if (S.tab === 'strategy') return admin() && window.LSStrategy ? window.LSStrategy.view(v, d, { api, toast, nameOf, current: () => S.cur }) : (v.innerHTML = '<p class="muted">Ikke tilgængelig.</p>');
  if (S.tab === 'earn') return window.LSEarn.view(v, d);
  ({ dashboard, profile: profileView, plan: planView, kit, share: shareView })[S.tab](v, d);
}

function overview(v) {
  v.innerHTML = `<div class="stack"><span class="cap">Platform</span><h1>Alle profiler</h1></div>
  <div class="tablewrap"><table style="min-width:760px"><thead><tr><th>Profil</th><th>Type</th><th class="r">Følgere</th><th class="r">Nye følgere 30 dage</th><th class="r">Engagement 30 dage</th><th class="r">Aktive delinger</th><th>Opdateret</th></tr></thead><tbody>
  ${S.profiles.map((p) => `<tr><td><button type="button" class="cell" data-open="${esc(p.id)}" style="min-height:44px"><span class="av" style="${p.kind === 'Brand' ? 'background:#000;color:#fff' : ''}">${esc(initials(p))}</span><span style="text-align:left">${esc(nameOf(p))}<br><small class="muted">@${esc(p.username)}</small></span></button></td>
    <td class="muted">${esc(p.kind)}</td><td class="r">${fmt(p.followers)}</td><td class="r" style="color:var(--green)">+${fmt(p.growth30)}</td><td class="r">${pct(p.er30)}</td><td class="r">${p.shares}</td><td class="muted">${day(p.updated)}</td></tr>`).join('')}
  </tbody></table></div>
  <p class="muted" style="font-size:13px">Klik på en profil for at åbne dens dashboard.</p>`;
}

function filtered(d) {
  const from = LS.isoDay(-S.range);
  let list = items(d).filter((m) => (m.when || '').slice(0, 10) > from);
  if (S.filter !== 'Alle') list = list.filter((m) => kindOf(m) === S.filter);
  list.sort(S.sort === 'Bedste' ? (a, b) => (b.reach || 0) - (a.reach || 0) : (a, b) => String(b.when).localeCompare(String(a.when)));
  return list;
}

function dashboard(v, d) {
  const p = d.profile, s = sums(d.daily, S.range);
  const media = (d.media || []).filter((m) => (m.date || '') > LS.isoDay(-S.range));
  const avgEr = media.length ? media.reduce((a, m) => a + (er(m) || 0), 0) / media.length : null;
  const list = filtered(d);
  v.innerHTML = `
  <section class="head"><div class="stack"><span class="cap">${esc(p.kind)} · Instagram</span><h1>${esc(nameOf(p))}</h1><span class="muted">@${esc(p.username)} · ${fmt(p.followers)} følgere · ${fmt(p.media_count)} opslag ·
      ${admin() ? `<select id="kind" aria-label="Type" style="border:0;border-bottom:1px solid #ccc;background:none;font-size:14px">${['Creator', 'Brand'].map((k) => `<option ${p.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select>` : ''}</span></div>
    <div class="row">${[7, 30, 90].map((n) => `<button type="button" class="pill ${S.range === n ? 'on' : ''}" data-range="${n}">${n} dage</button>`).join('')}
      ${admin() ? '<button type="button" class="btn" data-tab="strategy">Content strategi →</button>' : ''}<button type="button" class="btn lime" data-tab="share">Del med brand →</button></div></section>
  <section class="kpis">
    <div class="kpi"><span class="cap">Følgere</span><b>${fmt(p.followers)}</b><span>+${fmt(s.newf)} på ${S.range} dage</span></div>
    <div class="kpi"><span class="cap">Rækkevidde</span><b>${fmt(s.reach)}</b><span class="muted" style="color:var(--mid)">Summen af daglig rækkevidde</span></div>
    <div class="kpi"><span class="cap">Visninger</span><b>${fmt(s.views)}</b><span class="muted" style="color:var(--mid)">Opslag, reels og stories</span></div>
    <div class="kpi"><span class="cap">Interaktioner</span><b>${fmt(s.interactions)}</b><span class="muted" style="color:var(--mid)">Likes, kommentarer, gem, delinger</span></div>
    <div class="kpi"><span class="cap">Engagement</span><b>${pct(avgEr)}</b><span class="muted" style="color:var(--mid)">Gns. pr. opslag af rækkevidden</span></div>
  </section>
  <section class="split"><div class="big stack" style="gap:12px"><h2>Følgere</h2>${chart(followerSeries(d.daily, p.followers, S.range))}</div>
    <div class="side stack" style="gap:14px"><h2>Publikum</h2>${audience(d.audience)}</div></section>
  <section class="stack" style="gap:14px"><div class="head"><h2>Alt indhold <span class="muted" style="font-size:14px">· ${list.length} i perioden</span></h2>
    <div class="row">${['Alle', 'Opslag', 'Reel', 'Story'].map((f) => `<button type="button" class="pill ${S.filter === f ? 'on' : ''}" data-filter="${f}">${f === 'Reel' ? 'Reels' : f === 'Story' ? 'Stories' : f}</button>`).join('')}
    <span style="width:1px;height:28px;background:#e0e0e0;margin:0 4px"></span>${['Nyeste', 'Bedste'].map((f) => `<button type="button" class="pill ${S.sort === f ? 'on' : ''}" data-sort="${f}">${f}</button>`).join('')}</div></div>
    ${contentTable(list)}
    <p class="muted" style="font-size:13px">Stories gemmes automatisk to gange i døgnet, så tallene bliver liggende efter de 24 timer. "Bedste" sorterer efter rækkevidde.</p></section>`;
}

function profileView(v, d) {
  const p = d.profile;
  const media = (d.media || []).map((m) => ({ ...m, kind: 'media', when: m.ts || m.date })).filter((m) => S.gtab === 'Alle' || kindOf(m) === 'Reel');
  v.innerHTML = `<div style="max-width:940px;margin:0 auto;width:100%;display:flex;flex-direction:column;gap:28px">
  <section class="igh"><div class="igav">${esc(initials(p))}</div>
    <div class="stack" style="gap:12px;flex:1 1 300px"><div class="row"><span style="font-size:22px">@${esc(p.username)}</span><span class="tag">${esc(p.kind)}</span></div>
      <div class="igstats"><span><b style="font-weight:500">${fmt(p.media_count)}</b> opslag</span><span><b style="font-weight:500">${fmt(p.followers)}</b> følgere</span><span><b style="font-weight:500">${fmt(p.follows)}</b> følger</span></div>
      <div style="white-space:pre-line"><b style="font-weight:500">${esc(p.name || '')}</b>\n${esc(unent(p.bio || ''))}</div>
      ${p.website ? `<a href="${esc(p.website)}" target="_blank" rel="noopener" style="font-size:14px">${esc(p.website.replace(/^https?:\/\//, ''))}</a>` : ''}</div></section>
  <section class="stack" style="gap:10px"><span class="cap">Stories · hold musen over for tal</span>${rings(d.stories || [])}</section>
  <section><div class="gtabs">${['Alle', 'Reels'].map((t) => `<button type="button" class="${S.gtab === (t === 'Alle' ? 'Alle' : 'Reel') ? 'on' : ''}" data-gtab="${t === 'Alle' ? 'Alle' : 'Reel'}">${t === 'Alle' ? 'Alle opslag' : 'Reels'}</button>`).join('')}</div>${grid(media)}</section>
  <p class="muted" style="font-size:13px">Hold musen over et opslag for at se performance. Klik åbner opslaget på Instagram. Portalen viser opslag fra de seneste 90 dage.</p></div>`;
}

/* ---------------- samarbejder: hvad skal laves, måned for måned ---------------- */
const MDA = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const ymOf = (iso) => iso.slice(0, 7);
const monthName = (ym) => { const [y, m] = ym.split('-').map(Number); return `${MDA[m - 1][0].toUpperCase() + MDA[m - 1].slice(1)} ${y}`; };
const dShort = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d}. ${MDA[m - 1].slice(0, 3)}`; };
const span = (a, b) => (a === b ? dShort(a) : a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))}.–${dShort(b)}` : `${dShort(a)} – ${dShort(b)}`);
const taskKind = (t) => (/karrusel/i.test(t) ? 'Karrusel' : /reel|video|tiktok/i.test(t) ? 'Reel' : /stor(y|ies)/i.test(t) ? 'Stories' : /linkedin/i.test(t) ? 'LinkedIn' : 'Opgave');
function planView(v, d) {
  if (S.cform && admin()) return collabForm(v, d);
  const plan = d.plan, p = d.profile, done = new Set(d.done || []);
  S.up = S.up || {};
  if (plan && S.up[p.id] === undefined) { S.up[p.id] = null; api('/files/' + encodeURIComponent(p.id) + '/uploads').then((u) => { S.up[p.id] = u; if (S.tab === 'plan' && S.cur === p.id) show(); }).catch(() => { S.up[p.id] = { files: [], links: {}, off: true }; }); }
  const up = S.up[p.id] || { files: [], links: {} };
  S.sig = S.sig || {};
  if (plan && S.sig[p.id] === undefined && plan.collabs.some((c) => (c.docs || []).some((x) => x.sign))) { S.sig[p.id] = null; api('/files/' + encodeURIComponent(p.id) + '/signatures').then((x) => { S.sig[p.id] = x; if (S.tab === 'plan' && S.cur === p.id) show(); }).catch(() => { S.sig[p.id] = {}; }); }
  const sigs = S.sig[p.id] || {};
  const myRole = admin() ? 'Limestudio' : 'Talent';
  const dDate = (iso) => new Date(iso).toLocaleString('da-DK', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fbase = API + '/files/' + encodeURIComponent(p.id);
  S.rev = S.rev || {};
  if (plan && S.rev[p.id] === undefined) { S.rev[p.id] = null; api('/files/' + encodeURIComponent(p.id) + '/reviews').then((x) => { S.rev[p.id] = x; if (S.tab === 'plan' && S.cur === p.id) show(); }).catch(() => { S.rev[p.id] = {}; }); }
  const revs = S.rev[p.id] || {};
  S.gift = S.gift || {};
  if (plan && S.gift[p.id] === undefined && (plan.collabs || []).some((c) => c.gift)) { S.gift[p.id] = null; api('/files/' + encodeURIComponent(p.id) + '/gifts').then((x) => { S.gift[p.id] = x; if (S.tab === 'plan' && S.cur === p.id) show(); }).catch(() => { S.gift[p.id] = {}; }); }
  const gifts = S.gift[p.id] || {};
  // Ekstra content, kundelinks og notifikationer
  S.rvx = S.rvx || {}; S.apv = S.apv || {}; S.notif = S.notif || {};
  const lazy = (bag, path, fb) => { if (plan && bag[p.id] === undefined) { bag[p.id] = null; api('/files/' + encodeURIComponent(p.id) + path).then((x) => { bag[p.id] = x; if (S.tab === 'plan' && S.cur === p.id) show(); }).catch(() => { bag[p.id] = fb; }); } return bag[p.id] || fb; };
  const extras = lazy(S.rvx, '/extras', {}), apvs = admin() ? lazy(S.apv, '/apv', {}) : {}, notifs = lazy(S.notif, '/notifs', []);
  const nLine = (n) => `<div class="nrow ${n.unread ? 'unread' : ''}"><span><b>${esc(n.brand || '')}</b> · ${esc(n.text)}</span><span class="row" style="gap:10px"><span class="muted" style="font-size:12px">${dDate(n.at)}</span>${n.task ? `<button type="button" class="ubtn" data-nopen="${esc(n.collab)}|${esc(n.task)}">Åbn</button>` : ''}</span></div>`;
  const RS = { kladde: ['Kladde', ''], afventer: ['Til godkendelse', 'on'], godkendt: ['Godkendt', 'on'], rettelser: ['Rettelser', ''] };
  if (!plan || !(plan.collabs || []).length) { v.innerHTML = `<div class="plan wide"><div class="row" style="justify-content:space-between;align-items:flex-end;gap:12px"><div class="stack"><span class="cap">Samarbejder</span><h1>${esc(nameOf(p))}</h1></div>${admin() ? '<button type="button" class="btn" data-cnew="1">+ Nyt samarbejde</button>' : ''}</div><p class="empty">Ingen kommende samarbejder endnu.</p>${wishBlock(p)}</div>`; return; }
  const today = new Date().toISOString().slice(0, 10), nowYm = today.slice(0, 7);
  const first = S.me && S.me.role !== 'admin' && S.me.name ? esc(S.me.name.split(' ')[0]) : null;
  const lastDay = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
  // Ens model for alle samarbejder: måneder med opgaver, deadline = sidste dag i måneden (eller samarbejdets slutdato)
  const model = (c) => { const rows = {};
    const at = (ym) => (rows[ym] = rows[ym] || { ym, items: [], theme: null });
    for (const m of c.months) { const r = at(m.month); r.theme = m; m.tasks.forEach((t, i) => r.items.push({ key: m.keys[i], text: t, kind: taskKind(t) })); }
    for (const ms of [...(c.milestones || [])].reverse()) at(ymOf(ms.date)).items.unshift({ key: ms.key, text: ms.text, kind: dShort(ms.date), date: ms.date });
    // Vis alle måneder i perioden – også dem uden opslag, så det står tydeligt, at der ikke skal postes
    if (c.months.length) for (let ym = ymOf(c.from); ym <= ymOf(c.to); ) { at(ym); const [y, mo] = ym.split('-').map(Number); ym = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; }
    const months = Object.keys(rows).sort().map((k) => ({ ...rows[k], due: [lastDay(k), c.to].sort()[0] }));
    const all = months.flatMap((r) => r.items), n = all.filter((x) => done.has(x.key)).length;
    const open = (r) => r.items.some((x) => !done.has(x.key));
    const late = months.filter((r) => r.due < today && open(r));
    const next = months.find((r) => r.due >= today && open(r));
    const nextItem = (late[0] || next) && (late[0] || next).items.find((x) => !done.has(x.key));
    // Samarbejder, som creatoren først skal sige ja til (gift.kind 'accept')
    const acc = c.gift && (c.gift.kind === 'accept' || c.gift.kind === 'rsvp') ? gifts[c.key] : undefined;
    // Invitationer (gift.kind 'rsvp'): creatoren markerer selv, om hun deltager
    const status = c.cancelled ? (today > c.to ? 'Afsluttet' : 'Aflyst') : c.gift && c.gift.kind === 'rsvp' ? (acc ? (acc.want === 'ja' ? 'Deltager' : 'Deltager ikke') : today > c.to ? 'Afsluttet' : 'Afventer svar') : c.gift && c.gift.kind === 'accept' && !(acc && acc.want === 'ja') ? (acc ? 'Takket nej' : 'Afventer') : today < c.from ? 'Kommende' : today > c.to ? 'Afsluttet' : 'I gang';
    return { months, all, n, late, next, nextItem, nextDue: nextItem && (nextItem.date || (late[0] || next).due), status }; };
  // Aflyste samarbejder (cancelled i planen) bliver stående med et bånd hen over billedet, men uden opgaver og deadlines
  const cover = (c, cls) => (c.cancelled ? `<span class="cxl">${coverImg(c, cls)}<b>Aflyst</b></span>` : coverImg(c, cls));
  const coverImg = (c, cls) => (c.cover ? `<img class="${cls}" src="${esc(c.cover)}" alt="" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">` : `<div class="${cls}"></div>`);
  const tripLine = (t) => `<div class="trip ${t.to < today || t.cancelled ? 'past' : ''}"><span>${t.cancelled ? `<s>${esc(t.place)}</s> <span class="tag warn">Aflyst</span>` : `<b>${esc(t.place)}</b>`}${t.maybe ? ' <span class="tag">måske</span>' : ''}</span><span class="muted">${span(t.from, t.to)}${t.note ? ' · ' + esc(t.note) : ''}</span></div>`;
  const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  // Content til godkendelse: billeder/video (fuld kvalitet) eller Google Drive-links + tekst, forhåndsvisning, kundedeling og kommentarer
  const isImgF = (f) => LS.mediaType(f) === 'image', isVidF = (f) => LS.mediaType(f) === 'video';
  const ROLE_L = { Kunde: 'Kunden', Limestudio: 'Limestudio', Talent: 'Creator' };
  const review = (x, fs, link) => { const rv = revs[x.key] || { status: 'kladde', caption: '' }, [lbl, on] = RS[rv.status] || RS.kladde;
    // Tomt content foldes sammen, så siden ikke bliver lang – det åbnes med ét tryk
    if (!revs[x.key] && !fs.length && !(S.rvOpen && S.rvOpen[x.key]) && !x.extra) return `<div class="rev slim" id="rv-${esc(x.key)}"><button type="button" class="ubtn" data-rvopen="${esc(x.key)}">+ Læg ${x.kind === 'Reel' ? 'video' : x.kind === 'Karrusel' ? 'billeder' : 'content'} ind til godkendelse</button></div>`;
    const locked = !admin() && (rv.status === 'afventer' || rv.status === 'godkendt'), url = (f, w) => `${fbase}/c/${encodeURIComponent(x.key)}/${encodeURIComponent(f.f)}?vis${w && isImgF(f) ? '&w=' + w : ''}`, dl = (f) => `${fbase}/c/${encodeURIComponent(x.key)}/${encodeURIComponent(f.f)}`;
    const drive = rv.drive || [], cst = rv.cstatus, coms = rv.comments || [], hasContent = fs.length || drive.length;
    const imgs = fs.map((f) => `<span class="rthumb">${isImgF(f) ? `<a href="${url(f)}" target="_blank" rel="noopener"><img src="${url(f, 400)}" alt="${esc(f.name)}" loading="lazy" decoding="async"></a>` : isVidF(f) ? `<video src="${url(f)}#t=0.1" preload="metadata" playsinline controls></video>` : `<a href="${url(f)}" target="_blank" rel="noopener"><span>${esc(f.name)}</span></a>`}<a class="rdl" href="${dl(f)}" title="Hent original · ${kb(f.size)}" aria-label="Hent original">↓</a>${locked ? '' : `<button type="button" class="ux" data-fdel="${esc(x.key)}|${esc(f.f)}" aria-label="Slet ${esc(f.name)}">×</button>`}</span>`).join('')
      + drive.map((d, i) => `<span class="rthumb drive"><a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer"><span><b>Google Drive</b><br>${esc(d.name)}</span></a>${locked ? '' : `<button type="button" class="ux" data-ddel="${esc(x.key)}|${i}" aria-label="Fjern link">×</button>`}</span>`).join('');
    const disc = c.disclosure ? `${c.disclosure}${c.disclosureAlt ? ' eller ' + c.disclosureAlt : ''}` : '';
    const what = x.kind === 'Reel' ? 'Video' : x.kind === 'Karrusel' ? 'Billeder' : 'Billeder og video';
    const fmt = rv.format || (x.kind === 'Stories' ? 'story' : x.kind === 'LinkedIn' ? 'linkedin' : 'ig'), pvOpen = S.pv && S.pv[x.key];
    const media = [...fs.map((f) => ({ url: url(f, 1080), type: LS.mediaType(f), name: f.name })), ...drive.map(LS.driveMedia)];
    return `<div class="rev" id="rv-${esc(x.key)}"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><span class="cap">${esc(x.kind)} til godkendelse</span><span class="row" style="gap:6px">${rv.client ? '<span class="tag">Delt med kunden</span>' : ''}${cst ? `<span class="tag ${cst.status === 'godkendt' ? 'on' : 'warn'}">Kunden: ${cst.status === 'godkendt' ? 'godkendt' : 'rettelser'}</span>` : ''}<span class="tag ${on}">${lbl}</span></span></div>
      ${rv.status === 'rettelser' && rv.note ? `<p class="rnote"><b>Rettelser fra Limestudio:</b> ${esc(rv.note)}</p>` : ''}
      ${rv.status === 'godkendt' ? `<p class="rnote ok"><b>Godkendt.</b> ${admin() ? 'Creatoren kan poste det.' : 'Du må poste det. Indsæt linket bagefter, så er opgaven klaret.'}</p>` : ''}
      ${rv.status === 'afventer' && !admin() ? `<p class="rnote">Sendt til godkendelse. Du får besked her, når Limestudio har set det.</p>` : ''}
      <div class="rstep"><b>1 · ${what}</b><span class="muted">I den rækkefølge, de skal vises · gemmes i fuld kvalitet</span></div>
      <div class="rimgs">${imgs}${locked ? '' : `<label class="drop" data-draft="1"><input type="file" multiple accept="image/*,video/*" class="upin" data-upin="${esc(x.key)}"><b>+</b><span>Læg ${x.kind === 'Reel' ? 'video' : 'billeder/video'} ind</span><small>Også store videoer</small></label>
        <button type="button" class="drop" data-drive="${esc(x.key)}"><b>+</b><span>Google Drive-link</span><small>Original fra Drive</small></button>`}</div>
      <div class="rstep"><b>2 · Opslagstekst</b>${disc ? `<span class="muted">Start med ${esc(disc)}${c.tag ? ' og tag ' + esc(c.tag) : ''}</span>` : ''}</div>
      <textarea rows="6" placeholder="${esc(disc ? disc + '\n\n' : '')}Skriv teksten til opslaget her …" ${locked ? 'readonly' : ''}>${esc(rv.caption || '')}</textarea>
      <div class="uacts" style="margin:0">${admin()
        ? `<button type="button" class="ubtn" data-rev="${esc(x.key)}|gem">Gem tekst</button>${rv.caption ? `<button type="button" class="ubtn" data-copytxt="${esc(x.key)}">Kopiér tekst</button>` : ''}${rv.status !== 'godkendt' && (hasContent || rv.caption) ? `<span style="flex:1"></span><button type="button" class="btn" data-rev="${esc(x.key)}|ret">Bed om rettelser</button><button type="button" class="btn lime" data-rev="${esc(x.key)}|godkend">Godkend</button>` : ''}`
        : locked ? (rv.status === 'godkendt' ? `<button type="button" class="btn lime" data-link="${esc(x.key)}">${link ? 'Skift link' : 'Indsæt link til opslaget'}</button>` : '')
        : `<button type="button" class="ubtn" data-rev="${esc(x.key)}|gem">Gem kladde</button><span style="flex:1"></span><button type="button" class="btn lime" data-rev="${esc(x.key)}|send"${hasContent ? '' : ' disabled title="Læg billeder eller video ind først"'}>3 · Send til godkendelse</button>`}</div>
      ${link ? `<span class="ufile">Link: <a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48))}</a></span>` : ''}
      <div class="rstep"><b>Forhåndsvisning</b><span class="muted">${admin() ? 'Det valgte format er det, kunden ser' : 'Sådan kommer det til at se ud'}</span></div>
      <div class="pvbar">${[['ig', 'Instagram'], ['linkedin', 'LinkedIn'], ['story', 'Storyline']].map(([k, l]) => `<button type="button" class="pvtab ${pvOpen && fmt === k ? 'on' : ''}" data-fmt="${esc(x.key)}|${k}">${l}</button>`).join('')}${pvOpen ? `<button type="button" class="pvtab" data-pv="${esc(x.key)}">Skjul</button>` : ''}
        <button type="button" class="pvgen" data-gen="${esc(x.key)}|${fmt}">✨ Generér opslag</button></div>
      ${pvOpen ? `<div class="pvwrap">${LS.preview({ format: fmt, name: nameOf(p), handle: p.username, caption: rv.caption, gen: rv.gen, media })}</div>
        ${fmt === 'linkedin' && rv.gen && !locked ? `<details><summary class="muted" style="font-size:13px">Ret LinkedIn-teksten</summary><textarea rows="8" data-gtxt="${esc(x.key)}">${esc(rv.gen.linkedin || '')}</textarea><button type="button" class="ubtn" data-gsave="${esc(x.key)}">Gem LinkedIn-tekst</button></details>` : ''}
        ${rv.gen ? `<span class="muted" style="font-size:12px">${rv.gen.ai ? 'Skrevet med AI ud fra opslagsteksten' : 'Lavet ud fra opslagsteksten'} · ${dDate(rv.gen.at)}</span>` : ''}` : ''}
      ${admin() ? `<label class="shr"><input type="checkbox" data-share="${esc(x.key)}" ${rv.client ? 'checked' : ''}> <span><b>Del med kunden</b> <span class="muted">· kommer med på kundelinket for ${esc(c.brand)}</span></span></label>` : ''}
      <div class="rstep"><b>Kommentarer</b><span class="muted">${coms.length ? coms.length + ' i alt' : 'Ingen endnu'}${rv.client ? ' · kunden kan se og skrive her' : ''}</span></div>
      ${coms.length ? `<div class="coms">${coms.map((k) => `<div class="com ${k.role === 'Kunde' ? 'kunde' : ''}"><span class="muted" style="font-size:12px"><b>${esc(k.who)}</b>${k.who === k.role ? '' : ' · ' + esc(ROLE_L[k.role] || k.role)}${k.role === 'Kunde' ? ' hos ' + esc(c.brand) : ''} · ${dDate(k.at)}</span><span>${esc(k.text)}</span></div>`).join('')}</div>` : ''}
      <div class="row" style="gap:8px;align-items:flex-end"><textarea rows="2" data-comtxt="${esc(x.key)}" placeholder="Skriv en kommentar …" style="flex:1"></textarea><button type="button" class="btn" data-com="${esc(x.key)}">Send</button></div></div>`; };
  const RKINDS = ['Karrusel', 'Reel', 'Stories', 'LinkedIn'];
  const content = (x) => { if (x.date || up.off) return '';
    const fs = up.files.filter((f) => f.task === x.key), link = up.links[x.key];
    if (RKINDS.includes(x.kind) || x.extra) return review(x, fs, link);
    return `<div class="upl">${fs.map((f) => `<span class="ufile"><a href="${fbase}/c/${encodeURIComponent(x.key)}/${encodeURIComponent(f.f)}?vis" target="_blank" rel="noopener">${esc(f.name)}</a> <span class="muted">${kb(f.size)}</span><button type="button" class="ux" data-fdel="${esc(x.key)}|${esc(f.f)}" aria-label="Slet ${esc(f.name)}">×</button></span>`).join('')}
      ${link ? `<span class="ufile">Link: <a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48))}</a><button type="button" class="ux" data-ldel="${esc(x.key)}" aria-label="Fjern link">×</button></span>` : ''}
      <span class="uacts"><button type="button" class="ubtn" data-up="${esc(x.key)}">+ Tilføj content</button><button type="button" class="ubtn" data-link="${esc(x.key)}">${link ? 'Skift link' : '+ Link til opslaget'}</button></span></div>`; };
  // Admin: content bor ét sted (afsnittet "Content"/"Godkendt content"). Under opgaverne står kun en linje, der fører derhen
  const reviewable = (x) => !x.date && (x.extra || RKINDS.includes(x.kind)), filesOf = (k) => up.files.filter((f) => f.task === k);
  const hasReview = (x) => !!(x.extra || revs[x.key] || filesOf(x.key).length || (admin() && S.rvOpen && S.rvOpen[x.key]));
  const statusOf = (x) => (revs[x.key] || {}).status || 'kladde';
  const ATXT = { afventer: 'Venter på din godkendelse', kladde: 'Kladde hos creatoren', rettelser: 'Rettelser hos creatoren', godkendt: 'Godkendt' };
  const okAt = (rv) => { const l = [...(rv.log || [])].reverse().find((y) => y.act === 'godkend'); return l ? l.at : rv.at; };
  const dayOf = (iso) => (iso ? dShort(new Date(iso).toLocaleDateString('sv-SE')) : '');
  const thumbs = (k, max) => { const fs = filesOf(k), n = (((revs[k] || {}).drive) || []).length, rest = fs.length + n - Math.min(fs.length, max);
    return fs.slice(0, max).map((f) => { const u = `${fbase}/c/${encodeURIComponent(k)}/${encodeURIComponent(f.f)}?vis`;
      return isImgF(f) ? `<img src="${u}&w=400" alt="" loading="lazy" decoding="async">` : isVidF(f) ? `<video src="${u}#t=0.1" preload="metadata" muted playsinline></video>` : `<span class="cmore">Fil</span>`; }).join('')
      + (rest > 0 ? `<span class="cmore">${fs.length ? '+' + rest : 'Drive'}</span>` : !fs.length ? `<span class="cmore">${(revs[k] || {}).caption ? 'Tekst' : 'Tomt'}</span>` : ''); };
  const clientTxt = (rv) => (!rv.cstatus ? '' : rv.cstatus.status === 'godkendt' ? 'Kunden har godkendt' : 'Kunden ønsker rettelser');
  const taskContent = (x) => (!admin() || !reviewable(x) || up.off || !hasReview(x) ? content(x)
    : `<div class="cref"><span class="muted">${ATXT[statusOf(x)]}</span><button type="button" class="ubtn" data-copen="${esc(x.key)}">Se content</button></div>`);
  const check = (x) => `<label class="chk ${done.has(x.key) ? 'done' : ''}"><input type="checkbox" data-done="${x.key}" ${done.has(x.key) ? 'checked' : ''}><span class="box"></span><span class="txt">${esc(x.text)}</span><span class="tag">${esc(x.kind)}</span></label>${taskContent(x)}`;
  const bar = (n, t) => `<div class="pgbar"><span style="width:${t ? Math.round((n / t) * 100) : 0}%"></span></div>`;
  const period = (c) => `${span(c.from, c.to)} ${c.to.slice(0, 4)}`;
  const list = plan.collabs.map((c, i) => ({ c, i, m: model(c) })).sort((a, b) => a.c.from.localeCompare(b.c.from));
  const ci = S.collab;

  // ---- oversigt: alle samarbejder øverst, samme opbygning på hvert kort
  if (ci == null || !plan.collabs[ci]) {
    const unread = notifs.filter((n) => n.unread);
    // "Det skal du nu": det næste i hvert aktivt samarbejde, sorteret efter deadline – så man ikke skal åbne hvert kort
    const ended = (m) => ['Afsluttet', 'Takket nej', 'Deltager ikke'].includes(m.status);
    const active = list.filter(({ m }) => !ended(m)), finished = list.filter(({ m }) => ended(m));
    const todo = active.filter(({ c }) => !c.cancelled).map(({ c, i, m }) => { const g = c.gift, ans = g && gifts[c.key];
      if (g && !ans && S.gift[p.id]) return { i, c, key: 'svar', text: g.kind === 'rsvp' ? 'Svar på invitationen' : g.kind === 'accept' ? 'Sig ja eller nej til samarbejdet' : 'Svar på gaven', due: m.nextDue || c.from, ask: true };
      return m.nextItem ? { i, c, key: m.nextItem.key, text: m.nextItem.text, due: m.nextDue, late: m.nextDue < today } : null; }).filter(Boolean).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
    const dueTxt = (d) => { if (!d) return ''; const n = Math.round((new Date(d) - new Date(today)) / 864e5); return n < 0 ? 'For sent' : n === 0 ? 'I dag' : n === 1 ? 'I morgen' : n <= 14 ? `Om ${n} dage` : dShort(d); };
    const todoBox = todo.length ? `<section class="card todo"><span class="cap">${first ? 'Det skal du nu' : 'Næste deadlines'}</span>${todo.slice(0, 6).map((x) => `<button type="button" class="trow ${x.late ? 'late' : ''}" data-todo="${x.i}|${esc(x.key)}"><span class="tmain"><b>${esc(x.c.brand)}</b><span>${esc(x.text)}</span></span><span class="tag ${x.late ? 'warn' : x.ask ? 'on' : ''}">${x.ask && !x.due ? 'Svar' : dueTxt(x.due)}</span></button>`).join('')}</section>` : '';
    // Admin: content på tværs af alle samarbejder – det, der venter, og det, der er godkendt
    const allC = admin() ? list.flatMap(({ c, m }) => [...m.all.filter((x) => reviewable(x) && hasReview(x)), ...Object.entries(extras).filter(([, e]) => e.collab === c.key).map(([k, e]) => ({ key: k, text: e.title, kind: e.kind, extra: true }))].map((x) => ({ x, c, rv: revs[x.key] || {} }))) : [];
    const waitC = allC.filter(({ rv }) => rv.status === 'afventer'), okC = allC.filter(({ rv }) => rv.status === 'godkendt').sort((a, b) => String(okAt(b.rv)).localeCompare(String(okAt(a.rv))));
    const waitBox = waitC.length ? `<section class="card todo"><span class="cap">Venter på din godkendelse</span>${waitC.map(({ x, c, rv }) => `<button type="button" class="trow" data-nopen="${esc(c.key)}|${esc(x.key)}"><span class="tmain"><b>${esc(c.brand)}</b><span>${esc(x.text)}${clientTxt(rv) ? ' · ' + clientTxt(rv) : ''}</span></span><span class="go">Se og godkend</span></button>`).join('')}</section>` : '';
    const okBox = okC.length ? `<section class="stack" style="gap:14px;max-width:none"><div class="row" style="justify-content:space-between;align-items:baseline"><h2>Godkendt content <span class="muted">(${okC.length})</span></h2>${okC.length > 6 ? `<button type="button" class="ubtn" data-okall="1">${S.okAll ? 'Vis færre' : 'Vis alle'}</button>` : ''}</div>
      <div class="okgrid">${okC.slice(0, S.okAll ? undefined : 6).map(({ x, c, rv }) => `<button type="button" class="okcard" data-nopen="${esc(c.key)}|${esc(x.key)}"><span class="okimg">${thumbs(x.key, 1).replace(/<span class="cmore">\+\d+<\/span>/, '')}</span><b>${esc(c.brand)}</b><span>${esc(x.text)}</span><span class="muted">Godkendt ${dayOf(okAt(rv))}</span></button>`).join('')}</div></section>` : '';
    const card = ({ c, i, m }) => `<button type="button" class="ccard" data-collab="${i}">${cover(c, 'ccover')}<span class="cbody">
        <span class="row" style="justify-content:space-between;gap:8px"><span class="cname">${esc(c.brand)}</span><span class="tag ${m.status === 'I gang' || m.status === 'Deltager' ? 'on' : m.status === 'Afventer svar' || c.cancelled ? 'warn' : ''}">${m.status}</span></span>
        ${admin() && !c.visible ? '<span class="tag" style="border-color:#c2410c;color:#c2410c;align-self:flex-start">Skjult for creator</span>' : ''}
        <span class="muted ctitle" style="font-size:14px">${esc(c.title)}</span>
        <dl class="facts"><dt class="mh">Periode</dt><dd class="mh">${period(c)}</dd><dt class="mh">Indhold</dt><dd class="mh">${esc(c.deliver || '')}</dd>
          <dt>Næste</dt><dd>${c.cancelled ? 'Du skal ikke gøre noget' : m.nextItem ? `${esc(m.nextItem.text)} <span class="muted">· inden ${dShort(m.nextDue)}</span>` : m.all.length ? 'Alt er lavet' : 'Afventer aftale'}</dd></dl>
        ${m.all.length && !c.cancelled ? `<span class="row" style="gap:10px;align-items:center"><span style="flex:1">${bar(m.n, m.all.length)}</span><span class="muted" style="font-size:12px">${m.n}/${m.all.length}</span></span>` : ''}
      </span></button>`;
    const fold = (id, sum, body) => `<details class="fold" data-fold="${id}" ${(S.fold || {})[id] ? 'open' : ''}><summary><span>${sum}</span></summary>${body}</details>`;
    v.innerHTML = `<div class="plan wide">${pushBox()}${unread.length ? `<section class="card nbox"><div class="row" style="justify-content:space-between;gap:8px"><span class="cap">Nyt · ${unread.length}</span><button type="button" class="ubtn" data-nseen="1">Markér som læst</button></div>${unread.slice(0, 10).map(nLine).join('')}</section>` : ''}<div class="row" style="justify-content:space-between;align-items:center;gap:8px"><h2 style="font-size:26px;font-weight:400;letter-spacing:-.02em">${first ? 'Hej ' + first + ' – dine samarbejder' : 'Samarbejder · ' + esc(nameOf(p))}</h2>${admin() ? '<button type="button" class="btn" data-cnew="1">+ Nyt samarbejde</button>' : '<span class="muted mh" style="font-size:13px">Klik på et samarbejde for at se alt, hvad du skal lave</span>'}</div>
    ${waitBox}${window.LSEarn.strip(plan)}
    ${todoBox}
    <div class="ccards">${active.map(card).join('')}</div>
    ${okBox}
    ${finished.length ? fold('done', `Afsluttede samarbejder <span class="muted">(${finished.length})</span>`, `<div class="ccards">${finished.map(card).join('')}</div>`) : ''}
    ${fold('wish', first ? 'Brand-ønsker · hvem drømmer du om at arbejde med?' : 'Brand-ønsker', wishBlock(p))}
    ${(plan.trips || []).length ? fold('trips', `Rejser <span class="muted">(${plan.trips.length})</span>`, `<div class="stack" style="gap:6px;max-width:760px">${plan.trips.map(tripLine).join('')}</div>`) : ''}
    <p class="muted" style="font-size:13px">Skal noget ændres? Skriv til <a href="mailto:sd@limestudio.dk">sd@limestudio.dk</a>.</p></div>`;
    return;
  }

  // ---- ét samarbejde: samme fire afsnit hver gang
  const c = plan.collabs[ci], m = model(c);
  // Brief til godkendelse: indtil creatoren har sagt ja, vises samarbejdet som et tilbud/brief (samme opstilling som brand-linket)
  const briefMode = !!(c.brief && c.gift && c.gift.kind === 'accept' && !((gifts[c.key] || {}).want === 'ja'));
  let h = `<div class="plan"><button type="button" class="back" data-collab="">← Alle samarbejder</button>`;
  if (briefMode) { const b = c.brief, o = b.offer || { lines: [] }, cur = o.currency || 'DKK';
    const mny = (n) => (n === null || n === undefined ? '' : cur === 'EUR' ? '€' + Number(n).toLocaleString('da-DK') : Number(n).toLocaleString('da-DK') + ' kr.');
    const sum = (o.lines || []).reduce((x, l) => x + (l.price || 0) * (l.qty || 1), 0), pk = o.package ?? null;
    h += `<section class="chero">${cover(c, 'hcover')}<div class="hbody"><div class="row" style="justify-content:space-between;gap:8px"><span class="cap">Brief fra ${esc(c.brand)} · via Limestudio</span><span class="tag">${m.status}</span></div>
      <h1>${esc(nameOf(p))} × <em style="font-style:italic;color:var(--mid)">${esc(b.title || c.brand)}</em></h1>${b.lead ? `<span class="muted" style="font-size:15px">${esc(b.lead)}</span>` : ''}${admin() ? '' : `<span><button type="button" class="btn lime" data-goto="svar">Svar på briefen</button></span>`}</div></section>%%JUMP%%
    <section class="card" id="s-offer"><span class="cap">Tilbud</span><h2>Det har ${esc(c.brand)} købt</h2><div class="list" style="border-top:1px solid #000;margin-top:0">
      ${(o.lines || []).map((l) => `<div style="font-size:15px"><span>${l.qty} × ${esc(l.type)}</span><span class="num">${mny(l.price * l.qty)}</span></div>`).join('')}
      ${pk !== null && sum && pk !== sum ? `<div style="font-size:15px"><span class="muted">Listepris</span><span class="num muted" style="text-decoration:line-through">${mny(sum)}</span></div><div style="font-size:15px"><span class="muted">Rabat${o.pct ? ` (${o.pct} %)` : ''}</span><span class="num muted">−${mny(sum - pk)}</span></div>` : ''}
      <div style="font-size:17px"><span><b style="font-weight:500">${pk !== null ? 'Pakkepris' : 'Pris i alt'}</b></span><span class="num"><b style="font-weight:500">${mny(pk !== null ? pk : sum)}</b></span></div></div>
      ${c.pay && (c.pay.rows || []).length ? `<div class="list" style="border-top:1px solid #000;margin-top:14px"><div class="muted" style="font-size:12px"><span>Sådan fordeles honoraret</span><span class="row" style="gap:0"><span style="width:100px;text-align:right">EUR</span><span style="width:110px;text-align:right">DKK</span></span></div>${c.pay.rows.map((x) => `<div style="font-size:15px${x.bold ? ';font-weight:500' : ''}"><span>${esc(x.label)}</span><span class="row" style="gap:0"><span class="num" style="width:100px;text-align:right">${esc(x.eur || '')}</span><span class="num" style="width:110px;text-align:right">${esc(x.dkk || '')}</span></span></div>`).join('')}</div>` : ''}
      ${c.pay && c.pay.note ? `<p class="muted" style="font-size:13px">${esc(c.pay.note)}</p>` : ''}</section>
    ${(b.points || []).length ? `<section class="card" id="s-brief"><span class="cap">Brief</span><h2>Det ønsker ${esc(c.brand)}</h2><ul class="musts">${b.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
    ${(b.about || []).length ? `<section class="card" id="s-about"><span class="cap">Læs om brandet her</span><h2>Om ${esc(c.brand)}</h2>${b.about.map((x) => `<p style="font-size:15px">${esc(x)}</p>`).join('')}</section>` : ''}`;
  } else h += `
  <section class="chero">${cover(c, 'hcover')}<div class="hbody"><div class="row" style="justify-content:space-between;gap:8px"><h1>${esc(c.brand)}</h1><span class="tag ${m.status === 'I gang' ? 'on' : c.cancelled ? 'warn' : ''}">${m.status}</span></div><span>${esc(c.title)}</span>${c.cancelled ? '' : `<span class="muted" style="font-size:14px">${esc(c.summary)}</span>`}
    <dl class="facts row3"><div><dt>Periode</dt><dd>${period(c)}</dd></div><div><dt>Indhold</dt><dd>${esc(c.deliver || '')}</dd></div><div><dt>Lavet</dt><dd>${m.all.length && !c.cancelled ? `${m.n} af ${m.all.length}` : '–'}</dd></div></dl></div></section>%%JUMP%%`;
  // Kun admin: synlighed og kundelink samlet ét sted, med én tydelig handling pr. linje
  if (admin()) { const ap = apvs[c.key], nShared = Object.values(revs).filter((r) => r.client && r.clientCollab === c.key).length, lang = (ap && ap.lang) || 'da';
    h += `<section class="card admbar"><div class="arow"><span class="stack" style="gap:2px"><span class="cap">Creatoren</span><span>${c.visible ? 'Kan se samarbejdet' : 'Kan ikke se samarbejdet endnu'}</span></span><span class="acts">${c.visible ? `<button type="button" class="ubtn" data-cvis="${esc(c.key)}" data-on="0">Skjul</button>` : ''}<button type="button" class="ubtn" data-cedit="${esc(c.key)}">Ret samarbejde</button>${c.visible ? '' : `<button type="button" class="btn lime" data-cvis="${esc(c.key)}" data-on="1">Gør synlig</button>`}</span></div>
      ${briefMode ? '' : `<div class="arow"><span class="stack" style="gap:2px"><span class="cap">Kundelink</span><span>${ap ? `Åbent for ${esc(c.brand)} <span class="muted">· ${nShared ? nShared + ' content delt' : 'intet content delt endnu'}</span>` : `<span class="muted">Lad ${esc(c.brand)} se og godkende det content, du deler</span>`}</span>
        ${ap ? `<span class="lang"><span class="muted">Sprog</span>${[['da', 'Dansk'], ['en', 'Engelsk']].map(([l, n]) => `<button type="button" class="${lang === l ? 'on' : ''}" aria-pressed="${lang === l}" data-apvlang="${esc(c.key)}|${l}">${n}</button>`).join('')}</span>` : ''}</span>
        <span class="acts">${ap ? `<button type="button" class="ubtn" data-apvoff="${esc(c.key)}">Luk linket</button><a class="ubtn" href="${esc(ap.url)}" target="_blank" rel="noopener">Åbn</a><button type="button" class="btn" data-copy="${esc(ap.url)}">Kopiér link</button>` : `<button type="button" class="btn" data-apv="${esc(c.key)}">Lav kundelink</button>`}</span></div>`}</section>`; }
  // Gave uden forpligtelser: billeder af mulighederne + svar (ja/nej, farve, størrelse)
  if (c.gift) { const g = c.gift, a = gifts[c.key], editing = S.giftEdit === c.key || !a, opts = g.options || [], accept = g.kind === 'accept' || g.kind === 'rsvp', rsvp = g.kind === 'rsvp';
    const groups = [...new Set(opts.map((o) => o.model))];
    const pick = (o, i) => `<label class="gopt"><input type="radio" name="opt" value="${i}" ${a && a.option === i ? 'checked' : ''} ${editing ? '' : 'disabled'}><img src="${esc(o.img)}" alt="${esc(o.model + ' · ' + o.color)}" loading="lazy"><b>${esc(o.color)}</b><span class="muted">Str. ${esc(o.sizes.join(', '))}</span></label>`;
    const gallery = groups.map((gm) => `<div class="stack" style="gap:8px"><span class="cap">${esc(gm)}</span><div class="gopts">${opts.map((o, i) => (o.model === gm ? pick(o, i) : '')).join('')}</div></div>`).join('');
    const ansTxt = a ? rsvp ? `<b>${a.want === 'ja' ? 'Jeg deltager' : 'Jeg deltager ikke'}</b>` : (a.want === 'ja' ? (accept || !a.model ? '<b>Ja tak</b>' : `<b>Ja tak</b> · ${esc(a.model)} · ${esc(a.color)} · str. ${esc(a.size)}`) : '<b>Nej tak</b>') : '';
    const sel = a && a.option != null ? opts[a.option] : null;
    h += `<section class="card gift" id="svar"><div class="row" style="justify-content:space-between;align-items:baseline;gap:8px"><span class="stack" style="gap:4px"><span class="cap">${rsvp ? 'Invitation · dit svar' : accept ? 'Samarbejde · dit svar' : 'Gave · uden forpligtelser'}</span><h2>${esc(g.question || 'Ønsker du den?')}</h2></span>${a ? `<span class="tag on">Svar sendt</span>` : `<span class="tag">Afventer svar</span>`}</div>
      ${g.intro ? `<p style="font-size:15px">${esc(g.intro)}</p>` : ''}
      ${(g.facts || []).length ? `<dl class="facts">${g.facts.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`).join('')}</dl>` : ''}
      ${g.img ? `<div class="ginv"><img src="${esc(g.img)}" alt="${esc(g.imgAlt || 'Invitation')}" loading="lazy"></div>` : ''}
      ${admin() ? `<p class="notice">${a ? `${esc(a.who === 'Limestudio' ? 'Udfyldt af Limestudio' : 'Svar fra ' + a.who)}: ${ansTxt}${a.note ? ` · “${esc(a.note)}”` : ''} <span class="muted">· ${dDate(a.at)}</span>` : 'Intet svar endnu.'}</p>` : ''}
      ${!editing ? `<p class="rnote ok">Dit svar: ${ansTxt}${a.note ? ` · “${esc(a.note)}”` : ''}</p>${a.want === 'ja' && sel ? `<div class="gopts">${pick(sel, a.option)}</div>` : ''}<div class="uacts" style="margin:0"><button type="button" class="ubtn" data-gedit="${esc(c.key)}">Ret svar</button></div>`
      : `<form class="stack" style="gap:16px" data-gift="${esc(c.key)}">
        <div class="row gwant"><label class="choice2"><input type="radio" name="want" value="ja" ${rsvp ? (a && a.want === 'ja' ? 'checked' : '') : !a || a.want === 'ja' ? 'checked' : ''}> ${rsvp ? 'Jeg deltager' : 'Ja tak'}</label><label class="choice2"><input type="radio" name="want" value="nej" ${a && a.want === 'nej' ? 'checked' : ''}> ${rsvp ? 'Jeg deltager ikke' : 'Nej tak'}</label></div>
        ${accept ? '' : `<div class="gyes stack" style="gap:16px" ${a && a.want === 'nej' ? 'hidden' : ''}><div class="stack" style="gap:6px"><b>1 · Vælg farve</b></div>${gallery}
        <label class="stack" style="gap:6px;max-width:260px"><b>2 · Vælg størrelse</b><select name="size" data-gsize="${esc(c.key)}">${sel ? sel.sizes.map((z) => `<option ${a.size === z ? 'selected' : ''}>${esc(z)}</option>`).join('') : '<option value="">Vælg farve først</option>'}</select></label></div>`}
        <label class="stack" style="gap:6px"><b>Kommentar</b> <span class="muted" style="font-size:13px">Valgfrit</span><textarea name="note" rows="2" placeholder="${rsvp ? 'Fx hvis du kommer lidt senere eller tager nogen med' : accept ? 'Fx spørgsmål eller ønsker til briefen' : 'Fx hvis du er i tvivl om størrelsen'}">${esc((a && a.note) || '')}</textarea></label>
        <div class="row" style="gap:10px"><button type="submit" class="btn lime">Send svar</button>${a ? `<button type="button" class="ubtn" data-gedit="">Fortryd</button>` : ''}</div></form>`}
    </section>`; }
  if (briefMode) { h += `<p class="muted" style="font-size:13px">Spørgsmål til briefen? Skriv til <a href="mailto:sd@limestudio.dk">sd@limestudio.dk</a>.</p></div>`; v.innerHTML = jumpify(h); return; }
  // Ulæste notifikationer for dette samarbejde vises øverst og markeres som set
  const myN = notifs.filter((n) => n.collab === c.key && n.unread);
  if (myN.length) { h += `<section class="card nbox"><span class="cap">Nyt</span>${myN.slice(0, 8).map(nLine).join('')}</section>`;
    setTimeout(() => { api('/files/' + encodeURIComponent(p.id) + '/notifs/seen', { method: 'POST', body: { collab: c.key } }).then(() => { (S.notif[p.id] || []).forEach((n) => { if (n.collab === c.key) n.unread = false; }); loadNotifCount(); }).catch(() => {}); }, 1500); }
  if (c.cancelled) {
    h += `<section class="card" id="s-now"><h2>${esc(c.cancelled.title || 'Samarbejdet er aflyst')}</h2><p>${esc(c.cancelled.text || 'Det er ikke længere aktuelt, og du skal ikke gøre noget.')}</p>
      ${c.rules.length ? `<details><summary>Se, hvad der var aftalt</summary><ul class="musts">${c.rules.map((r) => `<li>${r}</li>`).join('')}</ul></details>` : ''}</section>
      <p class="muted" style="font-size:13px">Spørgsmål? Skriv til <a href="mailto:sd@limestudio.dk">sd@limestudio.dk</a>.</p></div>`;
    v.innerHTML = jumpify(h); return;
  }
  // Samlet overblik: alt content til godkendelse i dette samarbejde (plan-opgaver + ekstra content)
  const xs = Object.entries(extras).filter(([, e]) => e.collab === c.key).map(([k, e]) => ({ key: k, text: e.title, kind: e.kind, extra: true }));
  const rItems = [...m.all.filter((x) => RKINDS.includes(x.kind) && !x.date && (revs[x.key] || up.files.some((f) => f.task === x.key))), ...xs];
  let contentCard = `<section class="card" id="s-content"><div class="row" style="justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap"><span class="stack" style="gap:4px"><span class="cap">Content til godkendelse</span><h2>Samlet overblik</h2></span><button type="button" class="btn" data-xnew="${esc(c.key)}">+ Nyt content</button></div>
    ${S.xnew === c.key ? `<form class="row xform" data-xform="${esc(c.key)}" style="gap:8px;flex-wrap:wrap"><input name="t" placeholder="Titel, fx “LinkedIn-opslag om lanceringen”" required maxlength="120" style="flex:2;min-width:220px"><select name="k">${['Reel', 'Karrusel', 'Stories', 'LinkedIn', 'Opslag'].map((k) => `<option>${k}</option>`).join('')}</select><button type="submit" class="btn lime">Opret</button><button type="button" class="ubtn" data-xnew="">Fortryd</button></form>` : ''}
    ${rItems.length ? `<div class="rlist">${rItems.map((x) => { const rv = revs[x.key] || {}, [lbl, on] = RS[rv.status] || RS.kladde, nc = (rv.comments || []).length, cs = rv.cstatus;
      return `<button type="button" class="rrow" data-jump="${esc(x.key)}"><span><b>${esc(x.text)}</b> <span class="muted">· ${esc(x.kind)}</span></span><span class="row" style="gap:6px">${nc ? `<span class="tag">${nc} kommentar${nc > 1 ? 'er' : ''}</span>` : ''}${rv.client && rv.clientCollab === c.key ? '<span class="tag">Delt</span>' : ''}${cs ? `<span class="tag ${cs.status === 'godkendt' ? 'on' : 'warn'}">Kunde: ${cs.status}</span>` : ''}<span class="tag ${on}">${lbl}</span></span></button>`; }).join('')}</div>` : '<p class="muted">Intet content endnu. Læg det ind under opgaverne nedenfor, eller tryk “+ Nyt content” for fx et LinkedIn-opslag eller en ekstra video.</p>'}
    ${xs.map((x) => `<div class="xitem"><div class="row" style="justify-content:space-between;gap:8px"><b>${esc(x.text)}</b>${admin() ? `<button type="button" class="ubtn" data-xdel="${esc(x.key)}">Slet</button>` : ''}</div>${content(x)}</div>`).join('')}</section>`;
  if (!admin() && !rItems.length && S.xnew !== c.key) contentCard = `<section class="card slimcard" id="s-content"><div class="row" style="justify-content:space-between;align-items:center;gap:8px"><span class="stack" style="gap:2px"><span class="cap">Content til godkendelse</span><span class="muted" style="font-size:14px">Intet endnu · læg det ind under opgaven</span></span><button type="button" class="ubtn" data-xnew="${esc(c.key)}">+ Ekstra content</button></div></section>`;
  // Admin: alt content ét sted – først det, der venter, så det hos creatoren. Det godkendte har sit eget afsnit
  if (admin()) {
    const items = [...m.all.filter((x) => reviewable(x) && hasReview(x)), ...xs], by = (...st) => items.filter((x) => st.includes(statusOf(x)));
    const isOpen = (x) => { const o = (S.cOpen || {})[x.key]; return o === undefined ? statusOf(x) === 'afventer' || !!(S.rvOpen && S.rvOpen[x.key]) : o; };
    const full = (x) => `<div class="cfull">${content(x)}${x.extra ? `<button type="button" class="ubtn cdel" data-xdel="${esc(x.key)}">Slet dette content</button>` : ''}</div>`;
    const row = (x) => { const rv = revs[x.key] || {}, nc = (rv.comments || []).length, o = isOpen(x);
      return `<div class="citem" id="ci-${esc(x.key)}"><button type="button" class="crow" data-ctog="${esc(x.key)}|${o ? 0 : 1}" aria-expanded="${o}"><span class="cth">${thumbs(x.key, 1).replace(/<span class="cmore">\+\d+<\/span>/, '')}</span><span class="tmain"><b>${esc(x.text)}</b><span>${[esc(x.kind), statusOf(x) === 'afventer' ? '' : ATXT[statusOf(x)], clientTxt(rv), nc ? `${nc} kommentar${nc > 1 ? 'er' : ''}` : ''].filter(Boolean).join(' · ')}</span></span><span class="go">${o ? 'Luk' : 'Åbn'}</span></button>${o ? full(x) : ''}</div>`; };
    const okRow = (x) => { const rv = revs[x.key] || {}, o = isOpen(x), link = up.links[x.key], nc = (rv.comments || []).length;
      return `<div class="citem okitem" id="ci-${esc(x.key)}"><div class="row" style="justify-content:space-between;align-items:baseline;gap:4px 12px"><b>${esc(x.text)}</b><span class="muted" style="font-size:13px">${link ? 'Slået op' : done.has(x.key) ? 'Markeret som lavet' : 'Klar til at blive slået op'}</span></div>
        <span class="muted" style="font-size:13px">Godkendt ${dayOf(okAt(rv))}${rv.cstatus ? ` · ${clientTxt(rv)} ${dayOf(rv.cstatus.at)}` : ''}${nc ? ` · ${nc} kommentar${nc > 1 ? 'er' : ''}` : ''}</span>
        ${o ? '' : `${filesOf(x.key).length || (rv.drive || []).length ? `<button type="button" class="cstrip" data-ctog="${esc(x.key)}|1" aria-label="Åbn ${esc(x.text)}">${thumbs(x.key, 6)}</button>` : ''}${rv.caption ? `<p class="ccap">${esc(rv.caption)}</p>` : ''}`}
        <span class="acts"><button type="button" class="ubtn" data-ctog="${esc(x.key)}|${o ? 0 : 1}">${o ? 'Luk' : 'Se det hele'}</button>${rv.caption ? `<button type="button" class="ubtn" data-copytxt="${esc(x.key)}">Kopiér tekst</button>` : ''}${link ? `<a class="ubtn" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Se opslaget</a>` : ''}</span>${o ? full(x) : ''}</div>`; };
    const wait = by('afventer'), work = by('kladde', 'rettelser'), ok = by('godkendt').sort((a, b) => String(okAt(revs[b.key])).localeCompare(String(okAt(revs[a.key]))));
    const form = (contentCard.match(/<form class="row xform"[\s\S]*?<\/form>/) || [''])[0];
    h += `<section class="card" id="s-content"><div class="row" style="justify-content:space-between;align-items:center;gap:8px"><h2>Content</h2>${form ? '' : `<button type="button" class="ubtn" data-xnew="${esc(c.key)}">+ Nyt content</button>`}</div>${form}
      ${wait.length ? `<div class="cgroup"><span class="cap">Venter på din godkendelse</span>${wait.map(row).join('')}</div>` : ''}
      ${work.length ? `<div class="cgroup"><span class="cap">Hos creatoren</span>${work.map(row).join('')}</div>` : ''}
      ${wait.length || work.length ? '' : `<p class="muted" style="font-size:14px">${ok.length ? 'Intet venter på dig lige nu.' : 'Intet content endnu. Det dukker op her, når creatoren lægger det ind.'}</p>`}</section>`;
    if (ok.length) h += `<section class="card" id="s-ok"><h2>Godkendt content <span class="muted">(${ok.length})</span></h2>${ok.map(okRow).join('')}</section>`;
  }
  // 1. Det skal du lave
  h += m.late.map((r) => `<section class="card warn"><h2>Mangler fra ${monthName(r.ym).toLowerCase()}</h2>${r.items.filter((x) => !done.has(x.key)).map(check).join('')}</section>`).join('');
  if (!m.all.length) h += `<section class="card now" id="s-now"><span class="cap">1 · Det skal du lave</span><h2>Afventer aftale</h2><p class="muted">${esc(c.pending || 'Indholdet er ikke aftalt endnu.')}</p></section>`;
  else if (m.next) { const left = Math.max(0, Math.round((new Date(m.next.due) - new Date(today)) / 864e5));
    h += `<section class="card now" id="s-now"><div class="nowhead"><div class="stack" style="gap:4px"><span class="cap">1 · ${m.next.ym === nowYm ? 'Det skal du lave nu' : 'Det næste du skal lave'}</span><h2>${monthName(m.next.ym)}</h2></div><div class="due"><b>${left}</b><span>dage til<br>${dShort(m.next.due)}</span></div></div>
      ${m.next.theme ? `${m.next.theme.theme || m.next.theme.desc ? `<p class="theme">${m.next.theme.theme ? `<b>Tema:</b> ${esc(m.next.theme.theme)}. ` : ''}<span class="muted">${esc(m.next.theme.desc)}</span></p>` : ''}` : `<p class="theme"><b>Ingen opslag denne måned.</b> <span class="muted">Du skal ikke lægge noget op for ${esc(c.brand)} i ${MDA[Number(m.next.ym.slice(5)) - 1]} – kun det her:</span></p>`}<div class="list2">${m.next.items.map(check).join('')}</div></section>`; }
  else h += `<section class="card now" id="s-now"><span class="cap">1 · Det skal du lave</span><h2>Alt er lavet</h2><p class="muted">Godt gået – der er ikke flere opgaver i dette samarbejde.</p></section>`;
  if (!admin()) h += contentCard;
  // 2. Husk
  if (c.disclosure || c.rules.length) h += `<section class="card" id="s-husk"><div class="row" style="justify-content:space-between;align-items:baseline"><span class="stack" style="gap:4px"><span class="cap">2 · Husk</span><h2>${c.gift && c.gift.kind === 'rsvp' ? 'Godt at vide' : 'Før du poster'}</h2></span>${c.disclosure ? `<button type="button" class="btn" data-copy="${esc(c.disclosure)}">Kopiér “${esc(c.disclosure)}”</button>` : ''}</div>
    ${c.disclosure ? `<ul class="musts"><li>Du skal skrive enten <b>“${esc(c.disclosure)}”</b>${c.disclosureAlt ? ` eller <b>“${esc(c.disclosureAlt)}”</b>` : ''}. Start teksten med det på opslag – og skriv det på <b>hver</b> story.</li><li>${c.tag ? `Tag <b>${esc(c.tag)}</b> og slå` : 'Slå'} <b>betalt partnerskab</b> til.</li></ul>
      ${c.rules.length ? `<details><summary>Alle aftaler med ${esc(c.brand)}</summary><ol class="rules">${c.rules.map((r) => `<li>${r}</li>`).join('')}</ol></details>` : ''}`
    : `<ul class="musts">${c.rules.map((r) => `<li>${r}</li>`).join('')}</ul>`}</section>`;
  // 3. Honorar (kun hvis samarbejdet har en honoraraftale)
  if (c.pay) h += `<section class="card" id="s-pay"><span class="cap">3 · Honorar</span><div class="row" style="justify-content:space-between;align-items:baseline;gap:8px"><h2>Det får du</h2><b style="font-size:26px;font-weight:400;letter-spacing:-.02em">${esc(c.pay.amount)}</b></div>
    ${window.LSEarn.status(c)}
    ${c.pay.note ? `<p class="muted" style="font-size:14px">${esc(c.pay.note)}</p>` : ''}
    ${(c.pay.rows || []).length ? `<div class="list" style="border-top:1px solid #000;margin-top:0"><div class="muted" style="font-size:12px"><span>&nbsp;</span><span class="row" style="gap:0"><span style="width:110px;text-align:right">EUR</span><span style="width:110px;text-align:right">DKK</span></span></div>${c.pay.rows.map((x) => `<div style="font-size:15px${x.bold ? ';font-weight:500' : ''}"><span>${esc(x.label)}</span><span class="row" style="gap:0"><span class="num" style="width:110px;text-align:right">${esc(x.eur || '')}</span><span class="num" style="width:110px;text-align:right">${esc(x.dkk || '')}</span></span></div>`).join('')}</div>` : ''}
    <div>${(c.pay.steps || []).map((x) => `<div class="trip"><span><b>${esc(x.when)}</b></span><span class="muted">${esc(x.text)}</span></div>`).join('')}</div>
    ${c.pay.small ? `<p class="muted" style="font-size:13px">${esc(c.pay.small)}</p>` : ''}${window.LSEarn.panel(c)}</section>`;
  // Dokumenter (kontrakter)
  const docRow = (x) => { const ss = sigs[x.file] || [], mine = ss.find((y) => y.role === myRole), u = fbase + '/doc/' + encodeURIComponent(x.file);
    const status = !x.sign ? esc(x.note || 'PDF') : ss.length ? ss.map((y) => `Underskrevet af ${esc(y.name)} · ${dDate(y.at)}`).join('<br>') : esc(x.note || 'Venter på underskrift');
    return `<div class="trip"><span><a href="${u}${ss.length ? '?underskrevet' : ''}" target="_blank" rel="noopener"><b>${esc(x.name)}</b></a></span><span class="muted">${status}</span>
      ${x.sign && !mine && S.sig[p.id] ? `<form class="signf" data-sign="${esc(x.file)}"><p style="font-size:14px">Læs <a href="${u}" target="_blank" rel="noopener">aftalen</a>, og underskriv den her.</p>
        <input name="n" autocomplete="name" placeholder="Dit fulde navn" required minlength="4" value="${esc(admin() ? '' : (S.me.name || ''))}">
        <label class="row" style="gap:8px;font-size:14px"><input type="checkbox" name="a" required> Jeg har læst og accepterer aftalen</label>
        <button type="submit" class="btn lime">Underskriv</button></form>` : ''}</div>`; };
  if ((c.docs || []).length) h += `<section class="card" id="s-docs"><span class="cap">Dokumenter</span><h2>Aftaler</h2><div>${c.docs.map(docRow).join('')}</div></section>`;
  // 4. Hele planen
  if (m.all.length) h += `<section class="stack" id="s-plan" style="gap:10px"><div class="row" style="justify-content:space-between;align-items:baseline"><span class="stack" style="gap:4px"><span class="cap">${c.pay ? 4 : 3} · Overblik</span><h2>Hele planen</h2></span><span class="muted" style="font-size:14px">${m.n} af ${m.all.length} lavet</span></div>${bar(m.n, m.all.length)}
    <div class="months">${m.months.map((r) => { const n = r.items.filter((x) => done.has(x.key)).length, complete = r.items.length > 0 && n === r.items.length, quiet = !r.theme;
      return `<details class="mon ${r.due < today ? 'past' : ''}"><summary><span class="mname">${monthName(r.ym)}</span><span class="mtheme">${quiet ? '<span class="muted">Ingen opslag denne måned</span>' : esc(r.theme.theme)}</span><span class="mstat">${!r.items.length ? '<span class="tag">Fri</span>' : complete ? '<span class="tag on">Færdig</span>' : `${n}/${r.items.length}`}</span></summary>
        <div class="mbody">${quiet ? `<p class="muted" style="font-size:14px">Du skal ikke lægge noget op for ${esc(c.brand)} i ${MDA[Number(r.ym.slice(5)) - 1]}.${r.items.length ? ' Husk kun:' : ''}</p>` : r.theme.desc ? `<p class="muted" style="font-size:14px">${esc(r.theme.desc)}</p>` : ''}${r.items.map(check).join('')}</div></details>`; }).join('')}</div></section>`;
  h += `<p class="muted" style="font-size:13px">Skal noget ændres? Skriv til <a href="mailto:sd@limestudio.dk">sd@limestudio.dk</a>.</p></div>`;
  v.innerHTML = jumpify(h);
}
// Genvejsbjælke øverst i et samarbejde: hop direkte til afsnittene i stedet for at scrolle (vigtigst på mobil)
const JUMPS = [['s-now', 'Opgaver'], ['s-offer', 'Tilbud'], ['s-brief', 'Brief'], ['svar', 'Dit svar'], ['s-content', 'Content'], ['s-ok', 'Godkendt'], ['s-husk', 'Husk'], ['s-pay', 'Honorar'], ['s-docs', 'Aftaler'], ['s-plan', 'Hele planen'], ['s-about', 'Om brandet']];
function jumpify(h) {
  const got = JUMPS.filter(([id]) => h.includes(`id="${id}"`));
  return h.replace('%%JUMP%%', got.length > 1 ? `<nav class="jump" aria-label="Gå til">${got.map(([id, l]) => `<button type="button" class="pill" data-goto="${id}">${l}</button>`).join('')}</nav>` : '');
}
const toContent = (k) => { const el = document.getElementById('ci-' + k) || document.getElementById('rv-' + k); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
const gotoEl = (id) => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

/* ---------------- opret og ret samarbejder (kun admin) ---------------- */
const ruleText = (r) => unent(String(r).replace(/<[^>]+>/g, '')).trim();
const QUICK = ['Karrusel', 'Reel', 'Story-serie (3 stories)', 'Opslag', 'LinkedIn-opslag'];
function openCollabForm(c, brand) {
  const pay = (c && c.pay) || {};
  S.cform = { key: c ? c.key : null, own: !c || !!c.own, dirty: false, brand: c ? c.brand : brand || '', title: (c && c.title) || '', from: c ? c.from : '', to: c ? c.to : '', summary: (c && c.summary) || '', deliver: (c && c.deliver) || '', tag: (c && c.tag) || '',
    ad: c ? !!c.disclosure : true, cover: undefined, oldCover: (c && c.cover) || '', rules: c ? c.rules.map(ruleText).join('\n') : '', amount: pay.amount || '', note: pay.note || '', rows: (pay.rows || []).length > 0,
    steps: (pay.steps || []).map((x) => ({ ...x })), milestones: c ? c.milestones.map((x) => ({ ...x })) : [],
    months: c ? Object.fromEntries(c.months.map((m) => [m.month, { theme: m.theme || '', desc: m.desc || '', tasks: m.tasks.map((t, i) => ({ text: t, key: m.keys[i] })) }])) : {} };
}
// Alle måneder i perioden + måneder uden for perioden, der allerede har indhold
function formMonths(f) {
  const out = new Set(Object.keys(f.months).filter((k) => { const m = f.months[k]; return m.tasks.length || m.theme || m.desc; }));
  if (f.from && f.to && f.from <= f.to) for (let ym = ymOf(f.from), n = 0; ym <= ymOf(f.to) && n < 36; n++) { out.add(ym); const [y, mo] = ym.split('-').map(Number); ym = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; }
  return [...out].sort();
}
function readCollabForm() {
  const f = S.cform, el = $('#cform'); if (!f || !el) return;
  for (const k of ['brand', 'title', 'from', 'to', 'summary', 'deliver', 'tag', 'rules', 'amount', 'note']) f[k] = el.elements[k].value;
  f.ad = el.elements.ad.checked;
  f.steps = [...el.querySelectorAll('[data-step]')].map((r) => ({ when: r.querySelector('[data-a]').value, text: r.querySelector('[data-b]').value }));
  f.milestones = [...el.querySelectorAll('[data-ms]')].map((r) => ({ key: r.dataset.ms, date: r.querySelector('[data-a]').value, text: r.querySelector('[data-b]').value }));
  for (const b of el.querySelectorAll('[data-month]')) f.months[b.dataset.month] = { theme: b.querySelector('[data-theme]').value, desc: b.querySelector('[data-desc]').value,
    tasks: [...b.querySelectorAll('[data-task]')].map((r) => ({ key: r.dataset.task, text: r.querySelector('input').value })) };
}
function collabForm(v, d) {
  const f = S.cform, p = d.profile, cov = f.cover === undefined ? f.oldCover : f.cover;
  const fld = (k, l, attr = '', hint = '') => `<div class="field"><label for="cf_${k}">${l}</label><input id="cf_${k}" name="${k}" value="${esc(f[k])}" ${attr}>${hint ? `<span class="muted" style="font-size:13px">${hint}</span>` : ''}</div>`;
  const area = (k, l, rows, max, ph) => `<div class="field"><label for="cf_${k}">${l}</label><textarea id="cf_${k}" name="${k}" rows="${rows}" ${max ? `maxlength="${max}"` : ''} placeholder="${esc(ph)}">${esc(f[k])}</textarea></div>`;
  const x = (what, label) => `<button type="button" class="ux" data-cdel="${what}" aria-label="${label}">×</button>`;
  const months = formMonths(f), inPeriod = (ym) => f.from && f.to && ym >= ymOf(f.from) && ym <= ymOf(f.to);
  v.innerHTML = `<form class="plan cform" id="cform" novalidate><button type="button" class="back" data-ccancel="1">← ${f.key ? 'Tilbage til samarbejdet' : 'Alle samarbejder'}</button>
    <div class="stack"><span class="cap">${esc(nameOf(p))}</span><h1>${f.key ? 'Ret samarbejde' : 'Nyt samarbejde'}</h1>${f.key ? '' : '<span class="muted">Samarbejdet er skjult for creatoren, indtil du selv gør det synligt. Kun brand og datoer skal udfyldes.</span>'}</div>
    <section class="cfs">${fld('brand', 'Brand', 'maxlength="80" autocomplete="off" required')}
      ${fld('title', 'Hvad går det ud på?', 'maxlength="160" autocomplete="off" placeholder="Fx Forårskampagne 2027"')}
      <div class="cgrid">${fld('from', 'Startdato', 'type="date" required')}${fld('to', 'Slutdato', 'type="date" required')}</div>
      ${area('summary', 'Kort beskrivelse', 3, 2000, 'Det vigtigste om aftalen')}
      <div class="cgrid">${fld('deliver', 'Indhold i alt', 'maxlength="200" autocomplete="off" placeholder="Fx 2 karruseller · 3 story-serier"')}${fld('tag', 'Brandets profil', 'maxlength="80" autocomplete="off" autocapitalize="off" placeholder="@brand"')}</div>
      <div class="field"><span class="cap">Billede</span><div class="row" style="gap:14px">${cov ? `<img class="cfcover" src="${esc(cov)}" alt="">` : ''}<label class="btn cfpick"><input type="file" accept="image/*" class="upin" id="cfcover">${cov ? 'Skift billede' : 'Vælg billede'}</label>${cov ? '<button type="button" class="ulink" data-cdel="cover">Fjern</button>' : ''}</div></div></section>
    <section class="cfs"><h2>Opgaver måned for måned</h2>
      ${months.length ? months.map((ym) => { const m = f.months[ym] || { theme: '', desc: '', tasks: [] };
        return `<div class="cfm" data-month="${ym}"><b>${monthName(ym)}</b>${inPeriod(ym) ? '' : '<span class="lred" style="font-size:13px">Ligger uden for perioden</span>'}
          ${m.tasks.map((t, i) => `<div class="cfr" data-task="${esc(t.key || '')}"><input value="${esc(t.text)}" maxlength="200" aria-label="Opgave" placeholder="Hvad skal laves?">${x(`task|${ym}|${i}`, 'Fjern opgave')}</div>`).join('')}
          <div class="row cfadd"><span class="muted">Tilføj:</span>${QUICK.map((q) => `<button type="button" class="ulink" data-ctask="${ym}|${esc(q)}">${esc(q.replace(/ \(.*/, ''))}</button>`).join('')}<button type="button" class="ulink" data-ctask="${ym}|">Andet</button></div>
          <details ${m.theme || m.desc ? 'open' : ''}><summary>Tema for måneden</summary><div class="stack" style="gap:10px;padding-top:10px"><input data-theme value="${esc(m.theme)}" maxlength="120" aria-label="Tema" placeholder="Tema, fx Forårskjoler i hverdagen"><input data-desc value="${esc(m.desc)}" maxlength="600" aria-label="Beskrivelse af temaet" placeholder="Uddybning"></div></details></div>`; }).join('') : '<p class="muted">Vælg start- og slutdato ovenfor, så kommer månederne frem her.</p>'}</section>
    <section class="cfs"><h2>Vigtige datoer</h2>
      ${f.milestones.map((m, i) => `<div class="cfr" data-ms="${esc(m.key || '')}"><input data-a type="date" value="${esc(m.date)}" aria-label="Dato"><input data-b value="${esc(m.text)}" maxlength="200" aria-label="Hvad sker der" placeholder="Fx Send content til godkendelse">${x(`ms|${i}`, 'Fjern dato')}</div>`).join('')}
      <button type="button" class="ulink" data-cadd="ms">+ Tilføj dato</button></section>
    <section class="cfs"><h2>Husk, før der postes</h2>
      <label class="row" style="font-size:15px;flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" name="ad" ${f.ad ? 'checked' : ''}> <span>Skal markeres som reklame <span class="muted">(“REKLAME FOR …” eller “ANNONCE FOR …”)</span></span></label>
      ${area('rules', 'Aftaler og regler · én pr. linje', 5, 0, 'Fx Karruseller godkendes af brandet, før de postes')}</section>
    <section class="cfs"><h2>Honorar</h2><p class="muted" style="font-size:13px">Creatoren kan se det, når samarbejdet er synligt.</p>
      ${fld('amount', 'Beløb', 'maxlength="80" autocomplete="off" placeholder="Fx 18.000 kr. ekskl. moms"')}${fld('note', 'Note til honoraret', 'maxlength="600" autocomplete="off"')}
      ${f.rows ? '<p class="notice">Samarbejdet har også en opdeling af honoraret i EUR og DKK. Den kan ikke rettes her, så skriv til Claude, hvis beløbet ændres.</p>' : ''}
      ${f.steps.map((s, i) => `<div class="cfr" data-step><input data-a value="${esc(s.when)}" maxlength="80" aria-label="Hvornår" placeholder="Hvornår"><input data-b value="${esc(s.text)}" maxlength="300" aria-label="Hvad sker der" placeholder="Fx Limestudio fakturerer 50 %">${x(`step|${i}`, 'Fjern betaling')}</div>`).join('')}
      <button type="button" class="ulink" data-cadd="step">+ Tilføj betaling</button></section>
    <div class="row" style="justify-content:space-between"><span class="row"><button type="submit" class="btn lime">${f.key ? 'Gem ændringer' : 'Opret samarbejde'}</button><button type="button" class="btn" data-ccancel="1">Fortryd</button></span>${f.key && f.own ? '<button type="button" class="ulink lred" data-cremove="1">Slet samarbejde</button>' : ''}</div></form>`;
}
const redrawForm = () => { const y = window.scrollY; collabForm($('#view'), S.data[S.cur]); window.scrollTo(0, y); };
const leaveForm = () => { if (S.cform && S.cform.dirty && !confirm('Du har ændringer, der ikke er gemt. Vil du forlade siden?')) return false; S.cform = null; return true; };
// Har opgaven flueben, filer, tekst eller link? Så spørges der, før den fjernes
const taskUsed = (k) => { const id = S.cur, up = (S.up || {})[id] || {}; return !!k && (((S.data[id] || {}).done || []).includes(k) || (up.files || []).some((x) => x.task === k) || !!(up.links || {})[k] || !!((S.rev || {})[id] || {})[k]); };
// Billedet skaleres ned i browseren, så siden bliver ved med at være hurtig
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try { const im = new Image(); im.src = url; await im.decode();
    for (const [w, q] of [[1200, 0.82], [1000, 0.72], [800, 0.6]]) { const r = Math.min(1, w / im.naturalWidth, w / im.naturalHeight), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * r)); c.height = Math.max(1, Math.round(im.naturalHeight * r));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/jpeg', q); if (out.length < 600000) return out; }
    throw new Error('for stort'); } finally { URL.revokeObjectURL(url); }
}
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t) return; const ds = t.dataset;
  if (ds.cnew) { if (ds.cprof) { if (!S.profiles.some((p) => p.id === ds.cprof)) return toast('Creatoren er ikke koblet på portalen endnu'); S.cur = ds.cprof; S.tab = 'plan'; S.leadOpen = null; renderChrome(); }
    S.collab = null; openCollabForm(null, ds.cbrand); window.scrollTo(0, 0); return show(); }
  if (ds.cedit) { openCollabForm(S.data[S.cur].plan.collabs.find((c) => c.key === ds.cedit)); window.scrollTo(0, 0); return show(); }
  const f = S.cform; if (!f || !t.closest('#cform')) return;
  if (ds.ccancel) { readCollabForm(); if (!leaveForm()) return; window.scrollTo(0, 0); return show(); }
  if (ds.ctask !== undefined) { readCollabForm(); const [ym, q] = ds.ctask.split('|'), m = f.months[ym] = f.months[ym] || { theme: '', desc: '', tasks: [] };
    const base = q.replace(/ \(.*/, ''), n = Object.values(f.months).flatMap((x) => x.tasks).filter((x) => x.text.startsWith(base)).length + 1;
    m.tasks.push({ text: q ? q.replace(base, `${base} ${n}`) : '' }); f.dirty = true; redrawForm(); const r = document.querySelectorAll(`[data-month="${ym}"] [data-task] input`); if (r.length) r[r.length - 1].focus(); return; }
  if (ds.cadd) { readCollabForm(); if (ds.cadd === 'ms') f.milestones.push({ date: '', text: '' }); else f.steps.push({ when: '', text: '' }); f.dirty = true; redrawForm();
    const r = document.querySelectorAll(ds.cadd === 'ms' ? '[data-ms] [data-a]' : '[data-step] [data-a]'); r[r.length - 1].focus(); return; }
  if (ds.cdel) { readCollabForm(); const [w, a, b] = ds.cdel.split('|'), list = w === 'task' ? f.months[a].tasks : w === 'ms' ? f.milestones : f.steps, i = Number(w === 'task' ? b : a);
    if (w === 'cover') f.cover = null;
    else { if (w !== 'step' && taskUsed(list[i].key) && !confirm('Der er allerede flueben, content eller tekst på denne. Fjern den alligevel?')) return; list.splice(i, 1); }
    f.dirty = true; return redrawForm(); }
  if (ds.cremove) { if (!confirm(`Slet samarbejdet med ${f.brand}? Det forsvinder også for creatoren og på kundelinket.`)) return;
    try { const r = await api('/collabs/' + encodeURIComponent(S.cur) + '/' + encodeURIComponent(f.key), { method: 'DELETE' }); S.data[S.cur].plan = r.plan; S.cform = null; S.collab = null; toast('Samarbejdet er slettet'); window.scrollTo(0, 0); show(); } catch (err) { toast(err.message); } }
});
document.addEventListener('input', (e) => { if (S.cform && e.target.closest('#cform')) S.cform.dirty = true; });
document.addEventListener('change', async (e) => { const el = e.target; if (!S.cform || !el.closest('#cform')) return;
  if (el.id === 'cfcover') { const file = el.files[0]; if (!file) return; const f = S.cform;
    let img; try { img = await shrinkImage(file); } catch (_) { return toast('Billedet kunne ikke læses. Prøv et JPG- eller PNG-billede.'); }
    if (S.cform !== f) return; readCollabForm(); f.cover = img; f.dirty = true; return redrawForm(); }
  if ((el.name === 'from' || el.name === 'to') && el.value >= '2020') { const before = formMonths(S.cform).join(); readCollabForm(); const f = S.cform;
    if (el.name === 'from' && f.from && (!f.to || f.to < f.from)) { f.to = f.from; }
    if (formMonths(f).join() !== before || el.name === 'from') { redrawForm(); const x = $(`#cf_${el.name}`); if (x) x.focus(); } } });
document.addEventListener('submit', async (e) => { if (e.target.id !== 'cform') return; e.preventDefault(); readCollabForm();
  const f = S.cform, id = S.cur, btn = e.target.querySelector('button[type=submit]');
  if (!f.brand.trim()) { toast('Skriv hvilket brand det er'); return $('#cf_brand').focus(); }
  if (!f.from || !f.to) { toast('Vælg start- og slutdato'); return $(f.from ? '#cf_to' : '#cf_from').focus(); }
  btn.disabled = true;
  const body = { brand: f.brand, title: f.title, from: f.from, to: f.to, summary: f.summary, deliver: f.deliver, tag: f.tag, ad: f.ad, cover: f.cover, rules: f.rules.split('\n'), amount: f.amount, note: f.note, steps: f.steps, milestones: f.milestones,
    months: Object.entries(f.months).map(([month, m]) => ({ month, ...m })) };
  try { const r = await api('/collabs/' + encodeURIComponent(id) + (f.key ? '/' + encodeURIComponent(f.key) : ''), { method: 'POST', body });
    S.data[id].plan = r.plan; S.cform = null; if (S.cur === id) S.collab = r.plan.collabs.findIndex((c) => c.key === r.key);
    toast(f.key ? (r.same ? 'Ingen ændringer' : 'Ændringerne er gemt') : 'Samarbejdet er oprettet – kun du kan se det'); window.scrollTo(0, 0); show();
  } catch (err) { toast(err.message); btn.disabled = false; } });

function kit(v, d) {
  const p = d.profile, s = sums(d.daily, 30);
  const top = [...(d.media || [])].sort((a, b) => (b.reach || 0) - (a.reach || 0)).slice(0, 3);
  const rates = p.rates && p.rates.length ? p.rates : [{ label: 'Story', price: '' }, { label: 'Opslag', price: '' }, { label: 'Reel', price: '' }, { label: 'Pakke', price: '' }];
  v.innerHTML = `<section class="head"><div class="stack"><span class="cap">Mediekit · live tal</span><h1>${esc(nameOf(p))}</h1><span class="muted" style="max-width:60ch;white-space:pre-line">${esc(unent(p.bio || ''))}</span></div>
    ${admin() ? '<button type="button" class="btn lime" id="kitLink">Lav mediekit-link</button>' : ''}</section>
  <section class="kpis"><div class="kpi"><span class="cap">Følgere</span><b>${fmt(p.followers)}</b><span>+${fmt(s.newf)} på 30 dage</span></div>
    <div class="kpi"><span class="cap">Rækkevidde 30 dage</span><b>${fmt(s.reach)}</b><span></span></div><div class="kpi"><span class="cap">Visninger 30 dage</span><b>${fmt(s.views)}</b><span></span></div></section>
  <section class="split"><div class="big stack" style="gap:12px"><h2>Publikum</h2>${audience(d.audience)}</div>
    <div class="side stack" style="gap:12px"><h2>Priser</h2>${!admin() ? `<div class="list" style="border-top:1px solid #000">${(p.rates || []).filter((r) => r.label).map((r) => `<div><span>${esc(r.label)}</span><span>${esc(r.price)}</span></div>`).join('') || '<p class="empty">Ingen priser endnu.</p>'}</div></div></section>` : `<div class="list" style="border-top:1px solid #000">${rates.map((r, i) => `<div><input aria-label="Ydelse" data-rl="${i}" value="${esc(r.label)}" style="border:0;width:45%;padding:4px 0"><input aria-label="Pris" data-rp="${i}" value="${esc(r.price)}" placeholder="Pris, fx 10.000 DKK" style="border:0;text-align:right;width:50%;padding:4px 0"></div>`).join('')}</div>
      <div class="row"><button type="button" class="btn" id="saveRates">Gem priser</button><label class="row muted" style="font-size:13px"><input type="checkbox" id="kitRates" ${S.share.rates ? 'checked' : ''}> Vis priser i delt mediekit</label></div></div></section>`}
  <section class="stack" style="gap:12px"><h2>Udvalgt indhold <span class="muted" style="font-size:14px">· de 3 med størst rækkevidde</span></h2>${grid(top.map((m) => ({ ...m, kind: 'media', when: m.ts || m.date })))}</section>`;
}

/* ---------------- del med brand: priser + content-aftale ---------------- */
const CONTENT_TYPES = ['Instagram-karrusel', 'Instagram story-serie', 'Instagram reel', 'Instagram-opslag', 'TikTok-video', 'Brugsrettigheder (organisk)', 'Whitelisting / annoncer', 'Event / deltagelse', 'Produktion af content (uden opslag)'];
const DEAL_ST = [['udkast', 'Udkast'], ['sendt', 'Sendt til brand'], ['forhandling', 'Forhandling'], ['accepteret', 'Accepteret'], ['afvist', 'Afvist']];
const EUR_DKK = 7.46;
const blankDeal = () => ({ lines: [], currency: 'DKK', package: null, disc_kind: 'none', disc_value: null, status: 'udkast', note: '', terms: '', show: false });
const DISC = [['none', 'Ingen rabat'], ['pct', 'Rabat i %'], ['amt', 'Rabat i beløb'], ['pkg', 'Fast pakkepris']];
// Endelig pris ud fra listepris og rabat-valget; gemmes også som deal.package, så brand-linket kender prisen
function dealFinal(d) {
  const sum = dealSum(d), v = toNum(d.disc_value);
  if (d.disc_kind === 'pct' && v !== null) return Math.round(sum * (1 - v / 100) * 100) / 100;
  if (d.disc_kind === 'amt' && v !== null) return Math.max(0, sum - v);
  if (d.disc_kind === 'pkg' && v !== null) return v;
  return sum;
}
const money = (n, cur) => (n === null || n === undefined || n === '' || isNaN(n) ? '–' : cur === 'EUR' ? '€' + Number(n).toLocaleString('da-DK', { maximumFractionDigits: 2 }) : Number(n).toLocaleString('da-DK', { maximumFractionDigits: 2 }) + ' kr.');
// "10.000 DKK", "€1.000", "10.000,-", "8.000-10.000 kr" → første tal (dansk tusindtalspunktum)
const toNum = (v) => { if (typeof v === 'number') return isFinite(v) ? v : null; const m = String(v ?? '').match(/\d[\d.,\s]*/); if (!m) return null;
  let t = m[0].replace(/\s/g, '').replace(/[.,]$/, ''); t = t.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.'); const n = Number(t); return isFinite(n) ? n : null; };
// Find mediekittets pris til en content-type: { n, cur, raw } eller null
function ratePrice(rows, type) {
  const t = String(type || '').toLowerCase();
  const key = /karrusel|carousel/.test(t) ? /karrusel|carousel|karussel/ : /stor/.test(t) ? /stor/ : /reel/.test(t) ? /reel/ : /tiktok/.test(t) ? /tiktok/ : /opslag|post/.test(t) ? /opslag|post|feed|billede/ : null;
  if (!key) return null;
  let r = (rows || []).find((x) => key.test(String(x.label).toLowerCase()) && toNum(x.price) !== null);
  if (!r && /karrusel|carousel/.test(t)) r = (rows || []).find((x) => /opslag|post|feed/.test(String(x.label).toLowerCase()) && toNum(x.price) !== null);
  return r ? { n: toNum(r.price), cur: /eur|€/i.test(r.price) ? 'EUR' : 'DKK', raw: r.price } : null;
}
const inCur = (rp, cur) => (!rp ? null : rp.cur === cur ? rp.n : cur === 'EUR' ? Math.round(rp.n / EUR_DKK / 50) * 50 : Math.round(rp.n * EUR_DKK / 100) * 100);
const dealSum = (d) => (d.lines || []).reduce((x, l) => x + (toNum(l.price) || 0) * (Number(l.qty) || 1), 0);
function dealSummary(d) {
  if (!d || !(d.lines || []).length) return '';
  const what = d.lines.map((l) => `${l.qty} × ${l.type}`).join(' + ');
  const price = d.package !== null && d.package !== undefined && d.package !== '' ? d.package : dealSum(d);
  return `${what} · ${money(price, d.currency)} · ${(DEAL_ST.find(([k]) => k === d.status) || DEAL_ST[0])[1]}${d.show ? ' · vises for brandet' : ''}`;
}
// Læs formularens felter ind i S.share (uden at tegne siden igen)
function readShareForm() {
  const sh = S.share; const b = $('#brand'); if (!b) return;
  sh.brand = b.value;
  if ($('#exp')) sh.expires = Number($('#exp').value);
  if ($('[data-rl]')) sh.rateRows = [...document.querySelectorAll('[data-rl]')].map((el) => ({ label: el.value, price: document.querySelector(`[data-rp="${el.dataset.rl}"]`).value }));
  const d = sh.deal; if (!d || !$('#dcur')) return;
  d.currency = $('#dcur').value; d.disc_kind = $('#dkind').value; d.disc_value = $('#dval') ? toNum($('#dval').value) : null; d.status = $('#dst').value; d.note = $('#dnote').value; d.terms = $('#dterms').value; d.show = $('#dshow').checked;
  d.lines = [...document.querySelectorAll('[data-dl]')].map((row) => ({ type: row.querySelector('[data-dt]').value, qty: Number(row.querySelector('[data-dq]').value) || 1, price: toNum(row.querySelector('[data-dp]').value) }));
  d.package = d.disc_kind === 'none' || d.disc_value === null ? null : dealFinal(d);
}
function dealTotals() {
  const d = S.share.deal; const box = $('#dtot'); if (!d || !box) return;
  const sum = dealSum(d); const pk = d.disc_kind !== 'none' && toNum(d.disc_value) !== null ? dealFinal(d) : null;
  document.querySelectorAll('[data-dl]').forEach((row, i) => { const l = d.lines[i]; const c = row.querySelector('[data-dsum]'); if (c && l) c.textContent = l.price === null ? '–' : money(l.price * l.qty, d.currency); });
  const final = pk !== null ? pk : sum;
  const disc = pk !== null && sum > 0 ? sum - pk : 0;
  box.innerHTML = `<div><span>Listepris (${d.lines.reduce((x, l) => x + l.qty, 0)} stk.)</span><span class="num">${money(sum, d.currency)}</span></div>
    ${pk !== null ? `<div><span>Rabat${d.disc_kind === 'pct' ? ' (' + String(toNum(d.disc_value)).replace('.', ',') + ' %)' : ''}</span><span class="num">${disc ? (disc > 0 ? '−' : '+') + money(Math.abs(disc), d.currency) + (sum && d.disc_kind !== 'pct' ? ` (${Math.round(Math.abs(disc) / sum * 100)} %)` : '') : '–'}</span></div>` : ''}
    <div style="font-size:15px"><span><b style="font-weight:500">Pris til brandet</b></span><span class="num"><b style="font-weight:500">${money(final, d.currency)}</b></span></div>
    <div class="muted"><span>Sarah 80 % / Limestudio 20 % <span style="font-size:11px">(kun for dig – brandet ser det aldrig)</span></span><span class="num">${money(Math.round(final * 0.8), d.currency)} / ${money(Math.round(final * 0.2), d.currency)}</span></div>
    ${d.currency === 'EUR' ? `<div class="muted"><span>Ca. i DKK (kurs ${String(EUR_DKK).replace('.', ',')})</span><span class="num">${money(Math.round(final * EUR_DKK), 'DKK')}</span></div>` : ''}`;
}
function loadShareIntoForm(x, p) {
  const kit = (p.rates || []).filter((r) => r.label);
  Object.assign(S.share, { editing: x.token, brand: x.brand || '', level: x.level, media: new Set(x.media_ids), rates: !!x.show_rates, lang: x.lang || 'da', created: null,
    rateRows: (x.rates || kit).map((r) => ({ ...r })), deal: x.deal && (x.deal.lines || []).length ? { ...blankDeal(), ...x.deal, lines: x.deal.lines.map((l) => ({ ...l })) } : null });
  const dd = S.share.deal; if (dd && (!dd.disc_kind || (dd.disc_kind === 'none' && dd.package !== null && dd.package !== undefined))) { dd.disc_kind = dd.package !== null && dd.package !== undefined ? 'pkg' : 'none'; dd.disc_value = dd.package ?? null; }
}
function resetShareForm() { Object.assign(S.share, { brand: '', level: 'kampagne', media: new Set(), expires: 60, rates: false, lang: 'da', created: null, rateRows: null, deal: null, editing: null }); }

async function shareView(v, d) {
  const p = d.profile;
  S.shares = await api('/shares?profile=' + encodeURIComponent(p.id));
  if (S.pendingEdit) { const pe = S.shares.find((y) => y.token === S.pendingEdit); S.pendingEdit = null; if (pe) loadShareIntoForm(pe, p); }
  const sh = S.share;
  const kitRates = (p.rates || []).filter((r) => r.label);
  if (!sh.rateRows) sh.rateRows = kitRates.length ? kitRates.map((r) => ({ ...r })) : [{ label: 'Story', price: '' }, { label: 'Opslag', price: '' }, { label: 'Reel', price: '' }];
  const ratesChanged = JSON.stringify(sh.rateRows.filter((r) => r.label.trim()).map((r) => ({ label: r.label.trim(), price: r.price.trim() }))) !== JSON.stringify(kitRates.map((r) => ({ label: r.label, price: r.price })));
  const dl = sh.deal;
  const recent = items(d).sort((a, b) => String(b.when).localeCompare(String(a.when))).slice(0, 40);
  const levels = [['kampagne', 'Kampagne', 'Kun de opslag og stories, du vælger nedenfor, og deres tal.'],
    ['profil', 'Hele profilen', 'Alle opslag, reels og stories, følgere, rækkevidde og publikum.'],
    ['mediekit', 'Mediekit', 'Bio, nøgletal, publikum, udvalgt indhold og evt. priser.']];
  const editing = sh.editing ? S.shares.find((x) => x.token === sh.editing) : null;
  const rateBox = sh.level === 'mediekit' ? `<div class="stack" style="gap:8px"><label class="row" style="font-size:14px"><input type="checkbox" id="showRates" ${sh.rates ? 'checked' : ''}> Vis priser på linket</label>
      ${sh.rates ? `<div class="list" style="border-top:1px solid #000;margin-top:0">${sh.rateRows.map((r, i) => `<div><input aria-label="Ydelse" data-rl="${i}" value="${esc(r.label)}" style="border:0;width:45%;padding:4px 0"><input aria-label="Pris" data-rp="${i}" value="${esc(r.price)}" placeholder="Pris, fx 10.000 DKK" style="border:0;text-align:right;width:50%;padding:4px 0"></div>`).join('')}</div>
      <div class="row" style="gap:16px"><button type="button" class="ulink" data-raterow="1">+ Linje</button><span class="muted" style="font-size:13px">${ratesChanged ? 'Rettet kun for dette link – mediekittet er uændret.' : 'Sarahs priser fra Mediekit. Ret dem her, hvis brandet skal have andre priser.'}</span>${ratesChanged ? '<button type="button" class="ulink" data-ratereset="1">Brug mediekittets priser</button>' : ''}</div>` : ''}</div>` : '';
  const dealBox = !dl ? `<div class="row"><button type="button" class="btn" data-dealon="1">+ Tilføj content og pris</button><span class="muted" style="font-size:13px">Hvad brandet køber: karrusel, stories, reel …</span></div>`
    : `<div class="stack" style="gap:12px;border:1px solid #000;padding:16px">
      <div class="row" style="justify-content:space-between"><span class="cap">Content og pris</span><button type="button" class="ulink" data-dealoff="1">Fjern</button></div>
      <div class="row" style="gap:18px;align-items:flex-end"><div class="field" style="min-width:140px"><label for="dcur">Valuta</label><select id="dcur">${['DKK', 'EUR'].map((c) => `<option ${dl.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div class="field" style="min-width:200px"><label for="dst">Status</label><select id="dst">${DEAL_ST.map(([k, l]) => `<option value="${k}" ${dl.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <datalist id="ctypes">${CONTENT_TYPES.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
      <div style="border-top:1px solid #000">${dl.lines.map((l, i) => { const rp = ratePrice(sh.rateRows, l.type);
        return `<div data-dl="${i}" class="row" style="gap:10px;padding:8px 0;border-bottom:1px solid var(--line);flex-wrap:wrap;align-items:center">
        <input data-dt list="ctypes" value="${esc(l.type)}" placeholder="Content, fx Instagram-karrusel" aria-label="Content" style="flex:2 1 200px;border:1px solid #ddd;padding:6px 8px">
        <input data-dq type="number" min="1" max="999" value="${esc(l.qty)}" aria-label="Antal" style="width:64px;border:1px solid #ddd;padding:6px 8px">
        <span class="muted">×</span><input data-dp inputmode="decimal" value="${l.price === null ? '' : esc(l.price)}" placeholder="Pris pr. stk." aria-label="Pris pr. stk." style="width:120px;text-align:right;border:1px solid #ddd;padding:6px 8px">
        <span data-dsum class="num" style="width:110px;text-align:right">–</span><button type="button" class="ulink" data-dlrm="${i}" aria-label="Fjern linje">×</button>
        ${rp ? `<span class="muted" style="flex-basis:100%;font-size:12px">Mediekit: ${esc(rp.raw)}${rp.cur !== dl.currency ? ` ≈ ${money(inCur(rp, dl.currency), dl.currency)}` : ''}</span>` : l.type ? `<span class="muted" style="flex-basis:100%;font-size:12px">Ingen pris for det i Mediekit – skriv den her${sh.rateRows.some((r) => toNum(r.price) !== null) ? '' : ' (Mediekit har ingen priser endnu)'}.</span>` : ''}</div>`; }).join('') || '<p class="empty" style="padding:10px 0">Intet content valgt endnu.</p>'}</div>
      <div class="row" style="gap:8px;flex-wrap:wrap">${CONTENT_TYPES.slice(0, 5).map((t) => `<button type="button" class="pill" data-dadd="${esc(t)}">+ ${esc(t.replace('Instagram ', 'IG ').replace('Instagram-', 'IG-'))}</button>`).join('')}<button type="button" class="pill" data-dadd="">+ Andet</button></div>
      <div class="row" style="gap:18px;align-items:flex-end"><div class="field" style="min-width:200px"><label for="dkind">Rabat</label><select id="dkind">${DISC.map(([k, l]) => `<option value="${k}" ${dl.disc_kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${dl.disc_kind && dl.disc_kind !== 'none' ? `<div class="field" style="min-width:180px"><label for="dval">${dl.disc_kind === 'pct' ? 'Procent' : dl.disc_kind === 'amt' ? 'Rabat i ' + dl.currency : 'Pakkepris i ' + dl.currency}</label><input id="dval" inputmode="decimal" value="${dl.disc_value === null || dl.disc_value === undefined ? '' : esc(dl.disc_value)}" placeholder="${dl.disc_kind === 'pct' ? 'Fx 10' : 'Fx 1500'}"></div>` : ''}</div>
      <div id="dtot" class="list" style="border-top:1px solid #000;margin-top:0"></div>
      <div class="field"><label for="dterms">Vilkår til brandet <span style="text-transform:none;letter-spacing:0">(vises på linket, hvis slået til)</span></label><textarea id="dterms" rows="2" maxlength="600" placeholder="Fx Inkl. 30 dages organiske brugsrettigheder. Ekskl. moms.">${esc(dl.terms || '')}</textarea></div>
      <div class="field"><label for="dnote">Interne noter <span style="text-transform:none;letter-spacing:0">(kun Limestudio)</span></label><textarea id="dnote" rows="3" maxlength="3000" placeholder="Fx Brandet spørger om pakkepris på €1.500">${esc(dl.note || '')}</textarea></div>
      <label class="row" style="font-size:14px"><input type="checkbox" id="dshow" ${dl.show ? 'checked' : ''}> Vis content og pris på brand-linket</label>
      <p class="muted" style="font-size:13px">Kun du kan se aftalen her. Sarah ser den ikke i sin portal.</p></div>`;
  v.innerHTML = `<div class="split"><section class="big stack" style="gap:22px">
    <div class="stack"><span class="cap">${esc(nameOf(p))} · Del med brand</span><h1>${editing ? 'Ret brand-link' : 'Nyt brand-dashboard'}</h1></div>
    <div class="field"><label for="brand">Brand</label><input id="brand" value="${esc(sh.brand)}" placeholder="Fx Kari Traa"></div>
    <div class="stack" style="gap:10px"><span class="cap">Adgang</span>${levels.map(([id, t, ds]) => `<button type="button" class="choice ${sh.level === id ? 'on' : ''}" data-level="${id}"><b><span class="dot"></span>${t}</b><span>${ds}</span></button>`).join('')}</div>
    ${sh.level === 'kampagne' ? `<div class="stack" style="gap:4px"><span class="cap">Vælg kampagnens opslag og stories (${sh.media.size} valgt)</span><div style="max-height:360px;overflow:auto;border-top:1px solid #000">${recent.map((m) => `<label class="pick"><input type="checkbox" data-mid="${esc(m.id)}" ${sh.media.has(m.id) ? 'checked' : ''}><span class="tag">${LS.label(m)}</span><span class="muted" style="white-space:nowrap">${day(m.when)}</span><span class="cap2">${esc(unent(m.caption || (m.kind === 'story' ? 'Story' : '')).split('\n')[0])}</span><span class="r" style="margin-left:auto">${fmt(m.reach)}</span></label>`).join('')}</div></div>` : ''}
    ${rateBox}
    ${dealBox}
    <div class="row" style="gap:24px;align-items:flex-end"><div class="field" style="min-width:200px"><label for="lng">Sprog</label><select id="lng"><option value="da" ${sh.lang === 'da' ? 'selected' : ''}>Dansk</option><option value="en" ${sh.lang === 'en' ? 'selected' : ''}>Engelsk</option></select></div>
    ${editing ? `<span class="muted" style="font-size:13px">${editing.expires ? 'Udløber ' + day(editing.expires) : 'Udløber aldrig'}</span>` : `<div class="field" style="min-width:220px"><label for="exp">Linket udløber</label><select id="exp">${[[30, 'Efter 30 dage'], [60, 'Efter 60 dage'], [90, 'Efter 90 dage'], [0, 'Aldrig']].map(([n, l]) => `<option value="${n}" ${Number(sh.expires) === n ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`}</div>
    <p class="muted" style="font-size:13px">Brandet kan selv skifte mellem dansk og engelsk øverst på siden.</p>
    <div class="row">${editing ? `<button type="button" class="btn lime" id="saveShare">Gem ændringer</button><button type="button" class="btn" id="cancelEdit">Annuller</button>` : `<button type="button" class="btn lime" id="createShare">Opret link</button>`}</div>
    ${sh.created ? `<div class="notice row" style="justify-content:space-between"><span style="word-break:break-all">${esc(sh.created)}</span><span class="row"><button type="button" class="btn" data-copy="${esc(sh.created)}">Kopiér</button><a class="btn" href="${esc(sh.created)}" target="_blank" rel="noopener">Åbn</a></span></div>` : ''}
  </section>
  <aside class="side stack" style="gap:12px"><h2>Aktive delinger</h2><div style="border-top:1px solid #000">
    ${S.shares.length ? S.shares.map((x) => { const url = location.origin + '/b/' + x.token; const exp = x.expires && x.expires < new Date().toISOString();
      return `<div style="padding:14px 0;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:4px${x.token === sh.editing ? ';background:var(--soft)' : ''}">
      <div class="row" style="justify-content:space-between"><span style="font-size:16px">${esc(x.brand || 'Uden navn')}</span><span class="tag">${esc(x.level)} · ${x.lang === 'en' ? 'EN' : 'DA'}</span></div>
      <span class="muted" style="font-size:13px">${x.level === 'kampagne' ? x.media_ids.length + ' stk. indhold · ' : ''}${exp ? 'Udløbet' : x.expires ? 'Udløber ' + day(x.expires) : 'Udløber aldrig'} · set ${x.views} gange${x.rates && x.show_rates ? ' · egne priser' : ''}</span>
      ${dealSummary(x.deal) ? `<span style="font-size:13px">${esc(dealSummary(x.deal))}</span>` : ''}
      <div class="row" style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;gap:16px"><button type="button" data-copy="${esc(url)}" style="text-decoration:underline">Kopiér</button><a href="${esc(url)}" target="_blank" rel="noopener">Åbn</a><button type="button" data-sedit="${esc(x.token)}" style="text-decoration:underline">Ret</button><button type="button" data-del="${esc(x.token)}" style="text-decoration:underline">Luk adgang</button></div></div>`; }).join('') : '<p class="empty">Ingen delinger endnu.</p>'}
  </div><p class="muted" style="font-size:13px">Brands skal ikke logge ind. De ser kun det, du har valgt, og tallene opdateres automatisk.</p></aside></div>`;
  dealTotals();
}

/* ---------------- brand-ønsker ---------------- */
// Creatoren foreslår brands; Limestudio rækker ud og styrer forløbet i "Brand-ønsker"
const WS = [['ny', 'Ny', 'Modtaget'], ['kontaktet', 'Kontaktet', 'Vi har rakt ud'], ['dialog', 'I dialog', 'I dialog'], ['aftale', 'Aftale', 'Aftale på plads'], ['afvist', 'Ikke nu', 'Ikke lige nu']];
const wsLabel = (st, forCreator) => { const x = WS.find(([k]) => k === st) || WS[0]; return forCreator ? x[2] : x[1]; };
const TEAM = ['Sara', 'Ofelia', 'Tindra', 'Vigga'];
const todayIso = () => new Date().toISOString().slice(0, 10);
const openLead = (w) => !['aftale', 'afvist'].includes(w.status);
const linkify = (t) => { const u = String(t || '').trim(); if (/^https?:\/\/\S+$/.test(u)) return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40))}</a>`;
  if (/^@[\w.]+$/.test(u)) return `<a href="https://instagram.com/${esc(u.slice(1))}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`; return esc(u); };
function loadWishes(force) {
  if (S.wishes && !force) return;
  if (S.wishesLoading) return;
  S.wishesLoading = true;
  api('/wishes').then((x) => { S.wishes = x; }).catch(() => { S.wishes = S.wishes || []; }).finally(() => { S.wishesLoading = false; if (S.tab === 'plan' || S.tab === 'leads') show(); });
}
function wishBlock(p) {
  loadWishes();
  const mine = (S.wishes || []).filter((w) => w.profile === p.id);
  const me = !admin();
  const row = (w) => `<div class="wish"><div class="row" style="justify-content:space-between;gap:8px;align-items:baseline"><b class="wbrand">${esc(w.brand)}</b><span class="tag ${w.status === 'aftale' ? 'on' : ''} ws-${w.status}">${esc(wsLabel(w.status, me))}</span></div>
      ${w.why ? `<p class="muted" style="font-size:14px;white-space:pre-line">${esc(w.why)}</p>` : ''}
      ${w.contact ? `<span style="font-size:13px">Kontakt: ${linkify(w.contact)}</span>` : ''}
      ${w.reply ? `<p class="rnote"><b>Limestudio:</b> ${esc(w.reply)}</p>` : ''}
      <span class="row muted" style="font-size:12px;justify-content:space-between">Sendt ${day(w.created)}${me && w.mine && w.status === 'ny' ? `<button type="button" class="ulink" data-wdel="${esc(w.id)}">Træk tilbage</button>` : ''}${!me ? `<button type="button" class="ulink" data-wopen="${esc(w.id)}">Åbn i Reach out →</button>` : ''}</span></div>`;
  return `<section class="card wishes" id="wishes"><div class="stack" style="gap:4px"><span class="cap">Brand-ønsker</span><h2>${me ? 'Hvem drømmer du om at arbejde med?' : 'Brands ' + esc(nameOf(p).split(' ')[0]) + ' gerne vil arbejde med'}</h2>
      <p class="muted" style="font-size:14px">${me ? 'Skriv de brands, du gerne vil samarbejde med. Limestudio rækker ud, og du kan følge med her.' : 'Ønsker sendt fra creatoren. Styr dem under Reach out.'}</p></div>
    ${me ? `<form class="wform" data-wishform="${esc(p.id)}">
      <div class="field"><label for="wb">Brand</label><input id="wb" name="brand" required maxlength="80" placeholder="Fx Patagonia" autocomplete="off"></div>
      <div class="field"><label for="ww">Hvorfor passer I sammen?</label><textarea id="ww" name="why" rows="3" maxlength="1500" placeholder="Fx: Jeg bruger deres jakker på alle mine ture, og mine følgere spørger tit til dem."></textarea></div>
      <div class="field"><label for="wc">Kontakt eller link <span style="text-transform:none;letter-spacing:0">(hvis du har)</span></label><input id="wc" name="contact" maxlength="300" placeholder="Fx @brand, en mail eller et navn"></div>
      <div><button type="submit" class="btn lime">Send ønske</button></div></form>` : ''}
    ${S.wishes == null ? '<p class="muted">Henter …</p>' : mine.length ? `<div class="wlist">${mine.map(row).join('')}</div>` : `<p class="muted" style="font-size:14px">${me ? 'Du har ikke sendt nogen ønsker endnu.' : 'Ingen ønsker endnu.'}</p>`}
  </section>`;
}
// Rækker er standard; "Kort" (tavlen) kan vælges og huskes i browseren
const leadView = () => { try { return localStorage.getItem('ls_lead_view') === 'cards' ? 'cards' : 'rows'; } catch { return 'rows'; } };
// Content-aftaler fra "Del med brand", der matcher et brand i Reach out (kun admin)
const normB = (x) => String(x || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
function dealsForLead(w) {
  const k = normB(w.brand); if (k.length < 3 || !S.allShares) return [];
  return S.allShares.filter((x) => (x.deal && (x.deal.lines || []).length) && (normB(x.brand).includes(k) || (normB(x.brand).length >= 3 && k.includes(normB(x.brand)))));
}
function leadsView(v) {
  loadWishes();
  if (admin() && !S.allShares && !S.allSharesLoading) { S.allSharesLoading = true; api('/shares').then((x) => { S.allShares = x; if (S.tab === 'leads' && S.leadOpen) show(); }).catch(() => {}).finally(() => { S.allSharesLoading = false; }); }
  const all = S.wishes;
  const head = `<section class="head"><div class="stack"><span class="cap">Creators · brands vi rækker ud til</span><h1>Reach out</h1></div>
    <div class="row"><span class="seg" role="group" aria-label="Visning">${[['rows', 'Rækker'], ['cards', 'Kort']].map(([k, l]) => `<button type="button" class="${leadView() === k ? 'on' : ''}" data-wview="${k}">${l}</button>`).join('')}</span>
      <button type="button" class="btn lime" data-wnew="1">+ Nyt brand</button><button type="button" class="btn" data-wreload="1">Hent igen</button></div></section>`;
  if (!all) { v.innerHTML = head + '<p class="muted">Henter …</p>' + leadSheet(); return; }
  const today = todayIso(), pf = S.leadProfile || '', q = (S.leadQ || '').toLowerCase();
  const pname = (id) => { const x = S.profiles.find((p) => p.id === id); return x ? nameOf(x) : null; };
  const dt = (w) => w.details || {};
  const cats = [...new Set(all.map((w) => dt(w).category).filter(Boolean))].sort(), stages = [...new Set(all.map((w) => dt(w).stage).filter(Boolean))].sort();
  const cf = S.leadCat || '', sf = S.leadStage || '';
  const list = all.filter((w) => (!pf || (pf === '_none' ? !pname(w.profile) : w.profile === pf)) && (!cf || dt(w).category === cf) && (!sf || dt(w).stage === sf)
    && (!q || [w.brand, w.why, w.owner, dt(w).name, dt(w).title, dt(w).email, w.next_step].join(' ').toLowerCase().includes(q)));
  const late = list.filter((w) => openLead(w) && w.due && w.due < today);
  const rowsMode = leadView() === 'rows';
  const col = S.leadCol || (rowsMode ? 'alle' : 'ny');
  const sorted = (xs) => xs.sort((a, b) => (b.priority - a.priority) || String(a.due || '9999').localeCompare(String(b.due || '9999')) || String(b.created).localeCompare(String(a.created)));
  const card = (w) => { const over = openLead(w) && w.due && w.due < today;
    return `<button type="button" class="lcard ${over ? 'late' : ''}" data-wopen="${esc(w.id)}">
      <span class="row" style="justify-content:space-between;gap:6px;align-items:baseline"><b>${w.priority ? '<span class="star" title="Prioritet">★</span> ' : ''}${esc(w.brand)}</b>${w.owner ? `<span class="av sm" title="Ansvarlig: ${esc(w.owner)}">${esc(w.owner.slice(0, 2).toUpperCase())}</span>` : ''}</span>
      <span class="muted lsub">${w.source === 'creator' ? 'Ønske fra ' + esc((pname(w.profile) || '').split(' ')[0]) : pname(w.profile) ? 'Til ' + esc(pname(w.profile).split(' ')[0]) : 'Limestudio'} · ${day(w.created)}</span>
      ${dt(w).name ? `<span class="lcontact">${esc(dt(w).name)}${dt(w).title ? ' · ' + esc(dt(w).title.slice(0, 60)) : ''}</span>` : ''}
      ${dt(w).category || dt(w).stage ? `<span class="row" style="gap:4px">${dt(w).category ? `<span class="tag">${esc(dt(w).category)}</span>` : ''}${dt(w).stage && dt(w).stage !== 'Not started' ? `<span class="tag stage">${esc(dt(w).stage)}</span>` : ''}</span>` : ''}
      ${w.why ? `<span class="lwhy">${esc(w.why)}</span>` : ''}
      ${w.next_step || w.due ? `<span class="lnext">${w.next_step ? esc(w.next_step) : 'Næste skridt'}${w.due ? ` <span class="${over ? 'lred' : 'muted'}">· ${over ? 'overskredet ' : ''}${dShort(w.due)}</span>` : ''}</span>` : ''}
    </button>`; };
  const cols = WS.map(([k, l]) => { const xs = sorted(list.filter((w) => w.status === k));
    return `<section class="lcol ${col === k ? 'on' : ''}"><div class="lhead"><span>${l}</span><span class="muted">${xs.length}</span></div>${xs.map(card).join('') || '<p class="muted" style="font-size:13px;padding:8px 0">Ingen</p>'}</section>`; }).join('');
  v.innerHTML = head + `
  <section class="kpis"><div class="kpi"><span class="cap">Nye</span><b>${list.filter((w) => w.status === 'ny').length}</b><span class="muted" style="color:var(--mid)">Ønsker og brands, ingen har taget endnu</span></div>
    <div class="kpi"><span class="cap">I gang</span><b>${list.filter((w) => w.status === 'kontaktet' || w.status === 'dialog').length}</b><span class="muted" style="color:var(--mid)">Kontaktet eller i dialog</span></div>
    <div class="kpi"><span class="cap">Opfølgning overskredet</span><b style="${late.length ? 'color:#c2410c' : ''}">${late.length}</b><span class="muted" style="color:var(--mid)">Deadline er passeret</span></div>
    <div class="kpi"><span class="cap">Aftaler</span><b>${list.filter((w) => w.status === 'aftale').length}</b><span>Blev til samarbejder</span></div></section>
  <section class="lfilter row"><select id="leadProfile" aria-label="Creator"><option value="">Alle creators</option><option value="_none" ${pf === '_none' ? 'selected' : ''}>Kun Limestudio (ingen creator)</option>${S.profiles.filter((p) => p.kind !== 'Brand').map((p) => `<option value="${esc(p.id)}" ${pf === p.id ? 'selected' : ''}>${esc(nameOf(p))}</option>`).join('')}</select>
    ${cats.length ? `<select id="leadCat" aria-label="Kategori"><option value="">Alle kategorier</option>${cats.map((c) => `<option ${cf === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
    ${stages.length ? `<select id="leadStage" aria-label="Fase fra Notion"><option value="">Alle faser</option>${stages.map((c) => `<option ${sf === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
    <input id="leadQ" type="search" placeholder="Søg brand, kontakt, ansvarlig …" value="${esc(S.leadQ || '')}" aria-label="Søg"></section>
  <nav class="lpills row ${rowsMode ? 'always' : ''}" aria-label="Status">${(rowsMode ? [['alle', 'Alle'], ...WS] : WS).map(([k, l]) => `<button type="button" class="pill ${col === k ? 'on' : ''}" data-wcol="${k}">${l} · ${k === 'alle' ? list.length : list.filter((w) => w.status === k).length}</button>`).join('')}</nav>
  ${rowsMode ? leadRows(sorted(list.filter((w) => col === 'alle' || w.status === col)), pname, dt, today) : `<div class="board">${cols}</div>`}
  <p class="muted" style="font-size:13px">Klik på et brand for at sætte ansvarlig, næste skridt og deadline. Ønsker fra creatoren dukker op under "Ny". Creatoren kan se status og "Besked til creator" – aldrig de interne noter.</p>` + leadSheet();
}
// Kontaktsektion: hvem vi skal skrive til hos brandet (kun Limestudio kan se den)
const CF = [['name', 'Kontaktperson', 'text', 'Fx Mie Marie Ejdrup'], ['title', 'Titel', 'text', 'Fx CEO'], ['phone', 'Direkte telefon', 'tel', '+45 …'], ['phone_main', 'Hovednummer', 'tel', '+45 …'],
  ['email', 'Mail', 'email', 'navn@brand.com'], ['web', 'Hjemmeside', 'url', 'https://…'], ['instagram', 'Instagram', 'text', 'https://instagram.com/… eller @brand'], ['address', 'Adresse', 'text', 'Gade, postnr. by'], ['category', 'Kategori', 'text', 'Fx Brand, Rejse & turisme']];
const igUrl = (v) => (/^@?[\w.]+$/.test(v) ? 'https://instagram.com/' + v.replace(/^@/, '') : v);
const webUrl = (v) => (/^https?:\/\//.test(v) ? v : 'https://' + v);
function contactSection(w) {
  const d = w.details || {}, tel = (v) => v.replace(/[^\d+]/g, '');
  const acts = [d.phone && `<a class="cact" href="tel:${esc(tel(d.phone))}">Ring direkte</a>`, d.phone_main && `<a class="cact" href="tel:${esc(tel(d.phone_main))}">Ring hovednr.</a>`,
    d.email && `<a class="cact" href="mailto:${esc(d.email)}">Skriv mail</a>`, d.web && `<a class="cact" href="${esc(webUrl(d.web))}" target="_blank" rel="noopener noreferrer">Hjemmeside ↗</a>`,
    d.instagram && `<a class="cact" href="${esc(igUrl(d.instagram))}" target="_blank" rel="noopener noreferrer">Instagram ↗</a>`,
    d.notion && `<a class="cact" href="${esc(d.notion)}" target="_blank" rel="noopener noreferrer">Notion ↗</a>`].filter(Boolean).join('');
  return `<fieldset class="csec"><legend class="cap">Kontakt hos brandet</legend>${acts ? `<div class="row" style="gap:6px">${acts}</div>` : ''}
    <div class="cgrid">${CF.map(([k, l, t, ph]) => `<div class="field${k === 'address' || k === 'instagram' ? ' wide' : ''}"><label for="c_${k}">${l}</label><input id="c_${k}" name="c_${k}" type="${t === 'url' ? 'text' : t}" value="${esc(d[k] || '')}" placeholder="${esc(ph)}" autocomplete="off"></div>`).join('')}</div></fieldset>`;
}
function leadRows(xs, pname, dt, today) {
  if (!xs.length) return '<p class="empty">Ingen her.</p>';
  const stTag = (w) => `<span class="tag ${w.status === 'aftale' ? 'on' : ''} ws-${w.status}">${esc(wsLabel(w.status))}</span>`;
  return `<div class="ltable" role="table"><div class="ltr lth" role="row"><span>Brand og kontakt</span><span>Creator</span><span>Status</span><span>Kategori</span><span>Næste skridt</span><span>Deadline</span><span>Ansvarlig</span></div>
    ${xs.map((w) => { const d = dt(w), over = openLead(w) && w.due && w.due < today;
      return `<button type="button" class="ltr ${over ? 'late' : ''}" data-wopen="${esc(w.id)}" role="row">
        <span class="lname"><span class="ln1">${w.priority ? '<span class="star">★</span> ' : ''}${esc(w.brand)}</span><span class="ln2">${esc([d.name, d.title].filter(Boolean).join(' · ') || d.email || (w.source === 'creator' ? 'Ønske fra creatoren' : '–'))}</span></span>
        <span class="lcell muted">${esc((pname(w.profile) || 'Limestudio').split(' ')[0])}</span>
        <span class="lcell">${stTag(w)}${d.stage && d.stage !== 'Not started' ? `<span class="lstage">${esc(d.stage)}</span>` : ''}</span>
        <span class="lcell muted">${esc(d.category || '–')}</span>
        <span class="lcell lnx">${esc(w.next_step || '–')}</span>
        <span class="lcell ${over ? 'lred' : 'muted'}">${w.due ? dShort(w.due) : '–'}</span>
        <span class="lcell">${w.owner ? `<span class="av sm" title="${esc(w.owner)}">${esc(w.owner.slice(0, 2).toUpperCase())}</span>` : '<span class="muted">–</span>'}</span></button>`; }).join('')}</div>`;
}
function leadSheet() {
  const id = S.leadOpen; if (!id) return '';
  const w = id === 'new' ? { id: 'new', brand: '', why: '', contact: '', status: 'ny', owner: '', next_step: '', due: '', note: '', reply: '', priority: 0, profile: S.leadProfile && S.leadProfile !== '_none' ? S.leadProfile : '', details: {}, log: [] }
    : (S.wishes || []).find((x) => x.id === id);
  if (!w) return '';
  const isNew = w.id === 'new';
  const actLabel = (a) => (a === 'oprettet' ? 'Oprettet' : 'Flyttet til ' + wsLabel(a).toLowerCase());
  return `<div class="sheetbg" data-wclose="1"></div><aside class="sheet" role="dialog" aria-label="${esc(w.brand || 'Nyt brand')}"><form class="stack" style="gap:18px" data-wedit="${esc(w.id)}">
    <div class="row" style="justify-content:space-between"><span class="cap">${isNew ? 'Nyt brand' : w.source === 'creator' ? 'Ønske fra creatoren' : 'Lagt ind af Limestudio'}</span><button type="button" class="ulink" data-wclose="1">Luk ×</button></div>
    <div class="field"><label for="sb">Brand</label><input id="sb" name="brand" value="${esc(w.brand)}" required maxlength="80"></div>
    <div class="row" style="gap:18px;align-items:flex-end"><div class="field" style="flex:1 1 160px"><label for="ss">Status</label><select id="ss" name="status">${WS.map(([k, l]) => `<option value="${k}" ${w.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field" style="flex:1 1 160px"><label for="sp">Creator</label><select id="sp" name="profile"><option value="">Ingen – Limestudio</option>${S.profiles.map((p) => `<option value="${esc(p.id)}" ${w.profile === p.id ? 'selected' : ''}>${esc(nameOf(p))}</option>`).join('')}</select></div></div>
    <div class="row" style="gap:18px;align-items:flex-end"><div class="field" style="flex:1 1 160px"><label for="so">Ansvarlig</label><input id="so" name="owner" list="team" value="${esc(w.owner || '')}" maxlength="60" placeholder="Hvem tager den?"><datalist id="team">${TEAM.map((t) => `<option value="${t}">`).join('')}</datalist></div>
      <div class="field" style="flex:1 1 160px"><label for="sd">Deadline</label><input id="sd" name="due" type="date" value="${esc(w.due || '')}"></div></div>
    <div class="field"><label for="sn">Næste skridt</label><input id="sn" name="next_step" value="${esc(w.next_step || '')}" maxlength="200" placeholder="Fx Find marketingansvarlig og send mediekit"></div>
    ${dealsForLead(w).length ? `<div class="stack" style="gap:6px"><span class="cap">Content-aftaler (Del med brand)</span>${dealsForLead(w).map((x) => `<div class="notice" style="font-size:13px"><b style="font-weight:500">${esc(x.brand)}</b>${S.profiles.find((p) => p.id === x.profile) ? ' · ' + esc(nameOf(S.profiles.find((p) => p.id === x.profile))) : ''}<br>${esc(dealSummary(x.deal))} <button type="button" class="ulink" data-sgo="${esc(x.token)}" data-sprof="${esc(x.profile)}">Åbn</button></div>`).join('')}</div>` : ''}
    ${contactSection(w)}
    <div class="field"><label for="sc">Kontakt fra creatoren</label><input id="sc" name="contact" value="${esc(w.contact || '')}" maxlength="300" placeholder="Fx @brand eller et navn"></div>
    <div class="field"><label for="sw">Hvorfor (creatorens begrundelse)</label><textarea id="sw" name="why" rows="3" maxlength="1500">${esc(w.why || '')}</textarea></div>
    <div class="field"><label for="sr">Besked til creator <span style="text-transform:none;letter-spacing:0">(kan ses af creatoren)</span></label><textarea id="sr" name="reply" rows="2" maxlength="1000" placeholder="Fx Vi har skrevet til dem – venter på svar">${esc(w.reply || '')}</textarea></div>
    <div class="field"><label for="snote">Interne noter <span style="text-transform:none;letter-spacing:0">(kun Limestudio)</span></label><textarea id="snote" name="note" rows="5" maxlength="4000" placeholder="Kontaktpersoner, hvad der er sagt, priser …">${esc(w.note || '')}</textarea></div>
    <label class="row" style="font-size:14px"><input type="checkbox" name="priority" ${w.priority ? 'checked' : ''}> Prioritet ★</label>
    <div class="row" style="justify-content:space-between"><button type="submit" class="btn lime">${isNew ? 'Opret' : 'Gem'}</button>${isNew ? '' : `<button type="button" class="ulink" data-wdel="${esc(w.id)}">Slet</button>`}</div>
    ${w.status === 'aftale' ? `<p class="notice" style="font-size:13px">Aftalen er på plads. ${w.profile ? `Opret samarbejdet, så creatoren kan få planen. <button type="button" class="ulink" data-cnew="1" data-cprof="${esc(w.profile)}" data-cbrand="${esc(w.brand)}">Opret samarbejde</button>` : 'Vælg en creator ovenfor og gem, så kan du oprette samarbejdet herfra.'}</p>` : ''}
    ${(w.log || []).length ? `<div class="stack" style="gap:4px"><span class="cap">Historik</span>${[...w.log].reverse().map((x) => `<span class="muted" style="font-size:13px">${day(x.at)} · ${esc(actLabel(x.act))} · ${esc(x.who)}</span>`).join('')}</div>` : ''}
  </form></aside>`;
}

/* ---------------- brugere (kun admin) ---------------- */
const SECTION_LABEL = { dashboard: 'Dashboard', profile: 'Profil', plan: 'Samarbejder', kit: 'Mediekit' };
function scopeBoxes(prefix, u) {
  return `<div class="stack" style="gap:6px"><span class="cap">Profiler de må se</span>${S.profiles.map((p) => `<label class="row" style="font-size:14px"><input type="checkbox" data-${prefix}p="${esc(p.id)}" ${u && u.profiles.includes(p.id) ? 'checked' : ''}> ${esc(nameOf(p))} <span class="muted">@${esc(p.username)}</span></label>`).join('') || '<p class="muted">Ingen profiler endnu.</p>'}</div>
  <div class="stack" style="gap:6px"><span class="cap">Dele de må se</span>${Object.entries(SECTION_LABEL).map(([k, l]) => `<label class="row" style="font-size:14px"><input type="checkbox" data-${prefix}s="${k}" ${(u ? u.sections : ['dashboard', 'profile']).includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div>`;
}
const picked = (root, prefix) => ({ profiles: [...root.querySelectorAll(`[data-${prefix}p]:checked`)].map((x) => x.getAttribute(`data-${prefix}p`)),
  sections: [...root.querySelectorAll(`[data-${prefix}s]:checked`)].map((x) => x.getAttribute(`data-${prefix}s`)) });
function usersView(v) {
  const users = S.users || [];
  v.innerHTML = `<div class="stack"><span class="cap">Adgang</span><h1>Brugere</h1><p class="muted" style="max-width:70ch">Brugere kan kun <b style="font-weight:500">se</b> de profiler og dele, du krydser af. De kan ikke dele med brands, hente data, ændre noget eller se andre profiler.</p></div>
  <div class="split"><section class="big stack" style="gap:16px">
    ${users.length ? users.map((u) => `<div class="panel stack" style="gap:14px" data-user="${esc(u.id)}">
      <div class="row" style="justify-content:space-between"><span><span style="font-size:18px">${esc(u.name || u.email)}</span><br><small class="muted">${esc(u.email)}</small></span>
        <span class="tag">${!u.active ? 'Deaktiveret' : u.invitePending ? 'Afventer kode' : u.last_login ? 'Sidst logget ind ' + day(u.last_login) : 'Aktiv'}</span></div>
      <div class="row" style="gap:40px;align-items:flex-start">${scopeBoxes('e', u)}</div>
      <div class="row"><button type="button" class="btn" data-usave="${esc(u.id)}">Gem adgang</button><button type="button" class="btn" data-uinvite="${esc(u.id)}">${u.hasPassword ? 'Nyt kode-link' : 'Nyt invitationslink'}</button>
        <button type="button" class="btn" data-uactive="${esc(u.id)}" data-on="${u.active ? 0 : 1}">${u.active ? 'Deaktivér' : 'Aktivér'}</button><button type="button" data-udel="${esc(u.id)}" style="text-decoration:underline;font-size:12px;letter-spacing:.06em;text-transform:uppercase">Slet</button></div>
      ${S.inviteFor === u.id ? `<div class="notice row" style="justify-content:space-between"><span style="word-break:break-all">${esc(S.invite)}</span><button type="button" class="btn" data-copy="${esc(S.invite)}">Kopiér</button></div>` : ''}
    </div>`).join('') : '<p class="empty">Ingen brugere endnu.</p>'}
  </section>
  <aside class="side stack" style="gap:14px" id="newUser"><h2>Ny bruger</h2>
    <div class="field"><label for="uemail">Mail</label><input id="uemail" type="email"></div>
    <div class="field"><label for="uname">Navn</label><input id="uname"></div>
    ${scopeBoxes('n', null)}
    <button type="button" class="btn lime" id="createUser" style="align-self:flex-start">Opret og lav invitationslink</button>
    <p class="muted" style="font-size:13px">Send linket til personen. De vælger selv deres adgangskode – du ser den aldrig. Linket virker i 14 dage.</p></aside></div>`;
}

/* ---------------- kursustilmeldinger (kun admin) ---------------- */
// Hentes fra hjemmesidens formular hos Netlify. Datoer uden årstal er gættet ud fra tilmeldingsdatoen.
async function signupsView(v) {
  if (!S.signups) {
    v.innerHTML = '<p class="muted">Henter tilmeldinger fra hjemmesiden …</p>';
    try { S.signups = await api('/signups'); } catch (err) { v.innerHTML = `<div class="stack"><span class="cap">Kurser</span><h1>Tilmeldinger</h1></div><p class="notice">Kunne ikke hente tilmeldingerne: ${esc(err.message)}</p><div class="row"><button type="button" class="btn" id="reloadSignups">Prøv igen</button></div>`; return; }
  }
  const head = `<div class="stack"><span class="cap">Kurser · fra limestudio.dk</span><h1>Tilmeldinger</h1></div>`;
  if (!S.signups.configured) {
    v.innerHTML = `${head}<div class="panel" style="max-width:760px"><h2>Forbind til hjemmesidens formular</h2>
      <p>Tilmeldingerne ligger hos Netlify. Portalen skal have en nøgle for at kunne læse dem.</p>
      <ol style="padding-left:20px;display:flex;flex-direction:column;gap:6px">
        <li>Gå til Netlify → <b style="font-weight:500">User settings → Applications → Personal access tokens</b> og lav en ny nøgle, fx kaldet "Limestudio portal".</li>
        <li>Gå til Cloudflare → Workers → <b style="font-weight:500">limestudio-portal → Settings → Variables and Secrets</b>.</li>
        <li>Tilføj en <b style="font-weight:500">Secret</b> med navnet <b style="font-weight:500">NETLIFY_TOKEN</b> og nøglen som værdi.</li></ol>
      <div class="row"><a class="btn lime" href="https://app.netlify.com/user/applications#personal-access-tokens" target="_blank" rel="noopener">Åbn Netlify</a><button type="button" class="btn" id="reloadSignups">Tjek igen</button></div></div>`;
    return;
  }
  const today = new Date().toISOString().slice(0, 10), when = S.when || 'Kommende';
  const groups = {};
  for (const x of S.signups.signups) (groups[x.key] = groups[x.key] || { ...x, rows: [] }).rows.push(x);
  const list = Object.values(groups);
  list.forEach((g) => g.rows.sort((a, b) => String(a.at).localeCompare(String(b.at))));
  const dated = list.filter((g) => g.date), undated = list.filter((g) => !g.date);
  const upcoming = dated.filter((g) => g.end >= today).sort((a, b) => a.date.localeCompare(b.date));
  const past = dated.filter((g) => g.end < today).sort((a, b) => b.date.localeCompare(a.date));
  const shown = when === 'Kommende' ? upcoming : when === 'Afholdt' ? past : [...upcoming, ...past];
  const count = (rs) => { const w = rs.filter((r) => r.waitlist).length; return `${rs.length - w} tilmeldt${w ? ` · ${w} på venteliste` : ''}`; };
  const stamp = (s) => `${day(s)} ${new Date(s).getFullYear()}`;
  const table = (rs) => `<div class="tablewrap"><table style="min-width:860px"><thead><tr><th>Navn</th><th>Virksomhed</th><th>Mail</th><th>Telefon</th><th>Tilmeldt</th><th>Besked</th></tr></thead><tbody>
    ${rs.map((r) => `<tr><td>${esc(r.navn)}${r.waitlist ? ' <span class="tag">venteliste</span>' : ''}</td><td>${esc(r.virksomhed)}</td>
      <td><a href="mailto:${esc(r.email)}">${esc(r.email)}</a></td><td style="white-space:nowrap"><a href="tel:${esc(r.telefon.replace(/\s/g, ''))}">${esc(r.telefon)}</a></td>
      <td class="muted" style="white-space:nowrap">${stamp(r.at)}</td><td class="muted" style="max-width:40ch;white-space:pre-line">${esc(r.besked)}</td></tr>`).join('')}</tbody></table></div>`;
  const card = (g, sub) => { const mails = [...new Set(g.rows.filter((r) => !r.waitlist).map((r) => r.email).filter(Boolean))].join(', ');
    return `<section class="stack" style="gap:10px"><div class="head" style="align-items:flex-end"><div class="stack" style="gap:4px"><span class="cap">${sub}</span>
      <h2>${esc(g.course)}${g.place ? ' · ' + esc(g.place) : ''}</h2><span class="muted" style="font-size:14px">${count(g.rows)}</span></div>
      ${mails ? `<button type="button" class="btn" data-copy="${esc(mails)}" data-copied="Mails kopieret">Kopiér mails</button>` : ''}</div>${table(g.rows)}</section>`; };
  const dateLine = (g) => `${esc(g.dateText)} ${g.end.slice(0, 4)}${g.end < today ? ' · afholdt' : g.date <= today ? ' · i gang' : ''}`;
  v.innerHTML = `<section class="head">${head}<div class="row">${['Kommende', 'Afholdt', 'Alle'].map((f) => `<button type="button" class="pill ${when === f ? 'on' : ''}" data-when="${f}">${f}</button>`).join('')}
    <button type="button" class="btn" id="reloadSignups">Hent igen</button></div></section>
  <section class="kpis"><div class="kpi"><span class="cap">Kommende hold</span><b>${upcoming.length}</b><span>${count(upcoming.flatMap((g) => g.rows))}</span></div>
    <div class="kpi"><span class="cap">Forespørgsler uden dato</span><b>${undated.reduce((a, g) => a + g.rows.length, 0)}</b><span class="muted" style="color:var(--mid)">Næste dagskursus, privat workshop</span></div>
    <div class="kpi"><span class="cap">Tilmeldinger i alt</span><b>${S.signups.signups.length}</b><span class="muted" style="color:var(--mid)">Siden formularen kom op</span></div></section>
  ${shown.length ? shown.map((g) => card(g, dateLine(g))).join('') : `<p class="empty">${when === 'Afholdt' ? 'Ingen afholdte hold endnu.' : 'Ingen tilmeldinger til kommende hold.'}</p>`}
  ${undated.length && when !== 'Afholdt' ? `<h2 style="margin-top:12px">Forespørgsler uden dato</h2>${undated.map((g) => card(g, 'Ingen fast dato')).join('')}` : ''}
  <p class="muted" style="font-size:13px">Hentes direkte fra formularen på limestudio.dk og gemmes ikke i portalen. Spam, som Netlify har frasorteret, vises ikke. Årstallet er gættet ud fra, hvornår personen tilmeldte sig.</p>`;
}

/* ---------------- hændelser ---------------- */
const curCollab = () => { const pl = S.data[S.cur] && S.data[S.cur].plan; return pl && S.collab != null && pl.collabs[S.collab] ? pl.collabs[S.collab].key : ''; };
// Én fast statuslinje under store uploads (i stedet for mange toasts)
const progress = (txt) => { let d = document.getElementById('uprog'); if (txt === null) { if (d) d.remove(); return; }
  if (!d) { d = document.createElement('div'); d.id = 'uprog'; d.className = 'toast'; document.body.append(d); } d.textContent = txt; };
// Store filer (over 90 MB, fx video): uploades i dele direkte til lageret i original kvalitet – op til 5 GB
async function bigUpload(id, task, f, draft) {
  const base = '/files/' + encodeURIComponent(id) + '/mpu/' + encodeURIComponent(task);
  const st = await api(`${base}?name=${encodeURIComponent(f.name || 'video.mp4')}&type=${encodeURIComponent(f.type || 'application/octet-stream')}&size=${f.size}`, { method: 'POST' });
  const n = Math.ceil(f.size / st.part), parts = [], q = `${API}${base}/${encodeURIComponent(st.f)}?u=${encodeURIComponent(st.upload)}`;
  for (let i = 0; i < n; i++) {
    progress(`Uploader ${f.name} … ${Math.round((i / n) * 100)} %`);
    let j = null;
    for (let tr = 0; tr < 3 && !j; tr++) { try { const r = await fetch(`${q}&n=${i + 1}`, { method: 'PUT', body: f.slice(i * st.part, (i + 1) * st.part) }); if (r.ok) j = await r.json(); } catch (_) {} }
    if (!j) { fetch(q, { method: 'DELETE' }).catch(() => {}); progress(null); throw new Error(`Upload af ${f.name} fejlede – tjek forbindelsen og prøv igen`); }
    parts.push({ n: j.n, etag: j.etag });
  }
  progress('Gemmer …');
  const r = await fetch(`${q}${draft ? '&kladde' : ''}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ parts }) });
  const j = await r.json().catch(() => ({})); progress(null);
  if (!r.ok) throw new Error(j.error || 'Upload fejlede');
  return j;
}
async function uploadFiles(task, files, draft) {
  const id = S.cur, big = files.filter((f) => f.size > 5 * 1073741824);
  if (big.length) toast(`${big.length} fil(er) er over 5 GB og springes over – del dem som Google Drive-link`);
  let n = 0;
  for (const f of files.filter((x) => x.size <= 5 * 1073741824)) {
    if (f.size > 90 * 1048576) { try { const j = await bigUpload(id, task, f, draft); n++; if (j.done) S.data[id].done = j.done; } catch (err) { toast(err.message); } continue; }
    toast(`Uploader ${f.name} …`);
    let r, j = {};
    try { const body = new Blob([await f.arrayBuffer()], { type: f.type || 'application/octet-stream' });
      r = await fetch(API + '/files/' + encodeURIComponent(id) + '/c/' + encodeURIComponent(task) + '?name=' + encodeURIComponent(f.name || 'billede.jpg') + (draft ? '&kladde' : ''), { method: 'POST', headers: { 'content-type': body.type }, body });
      j = await r.json().catch(() => ({})); } catch (err) { toast('Upload fejlede – tjek forbindelsen og prøv igen'); continue; }
    if (!r.ok) { toast(j.error || `Upload fejlede (${r.status})`); continue; }
    n++; if (j.done) S.data[id].done = j.done;
  }
  S.up[id] = undefined;
  if (n) toast(draft ? `${n} fil(er) tilføjet` : `${n} fil(er) uploadet – opgaven er krydset af`);
  show();
}
// Push-notifikationer på telefonen/computeren (Sara 19-12-2026). iPhone: kun når portalen er lagt på hjemmeskærmen (iOS 16.4+).
const inFrame = (() => { try { return window.top !== window.self; } catch (_) { return true; } })();
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
S.push = { ok: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !/^\/creator(\/|$)/.test(location.pathname), sub: null, hide: localStorage.getItem('ls_push_hide') === '1' };
const b64ToBytes = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - (s.length % 4)) % 4); return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
async function pushInit() {
  if (!S.push.ok) return;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    S.push.sub = await reg.pushManager.getSubscription();
    // Opfrisk tilmeldingen ved hvert besøg (så den følger brugerens adgang)
    if (S.push.sub && Notification.permission === 'granted') await api('/push/sub', { method: 'POST', body: { sub: S.push.sub.toJSON() } });
    if (S.push.sub && S.tab === 'plan') show();
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'notif-open') { S.tab = 'plan'; S.collab = null; renderChrome(); show(); } });
  } catch (e) { console.warn('push', e); }
}
async function pushOn() {
  if (Notification.permission === 'denied') return toast('Notifikationer er blokeret. Slå dem til under Indstillinger → Notifikationer → Limestudio.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('Notifikationer blev ikke slået til');
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('/push/key');
  S.push.sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  await api('/push/sub', { method: 'POST', body: { sub: S.push.sub.toJSON() } });
  toast('Notifikationer er slået til på denne enhed');
  api('/push/test', { method: 'POST', body: { sub: S.push.sub.toJSON() } }).catch(() => {});
  show();
}
async function pushOff() {
  if (S.push.sub) { await api('/push/unsub', { method: 'POST', body: { sub: S.push.sub.toJSON() } }).catch(() => {}); await S.push.sub.unsubscribe().catch(() => {}); }
  S.push.sub = null; toast('Notifikationer er slået fra på denne enhed'); show();
}
function pushBox() {
  const st = admin() && S.pushStatus ? `<p class="muted" style="font-size:12px;margin:0">Telefoner/computere med notifikationer: Limestudio ${S.pushStatus.admin} · creator ${S.pushStatus.creatorN}${S.pushStatus.creator.length ? ' (' + S.pushStatus.creator.map(esc).join(', ') + ')' : ''}${(S.pushStatus.log || []).length ? `<br>Seneste push: ${S.pushStatus.log.slice(0, 4).map((l) => `${new Date(l.at).toLocaleString("da-DK", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} til ${esc(l.who || l.role)} ${l.status >= 200 && l.status < 300 ? '✓' : '✗ ' + (l.status || '') + ' ' + esc(l.err || '')}`).join(' · ')}` : ''}</p>` : '';
  return st + pushBox1();
}
function pushBox1() {
  if (S.push.sub && Notification.permission === 'granted') return `<p class="muted" style="font-size:13px;margin:0">🔔 Notifikationer er slået til på denne enhed · <button type="button" class="ubtn" data-push="test">Send test</button> <button type="button" class="ubtn" data-push="off">Slå fra</button></p>`;
  if (S.push.hide) return '';
  const wrap = (body) => `<section class="card nbox"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start"><span class="stack" style="gap:4px"><span class="cap">Få besked på telefonen</span>${body}</span><button type="button" class="ubtn" data-push="hide" aria-label="Skjul">×</button></div></section>`;
  if (/^\/creator(\/|$)/.test(location.pathname) || inFrame) return wrap(`<span style="font-size:14px">Notifikationer slås til i selve portalen: åbn <a href="https://limestudio-portal.sara-85e.workers.dev/" target="_blank" rel="noopener">limestudio-portal.sara-85e.workers.dev</a> på telefonen, og læg den på hjemmeskærmen.</span>`);
  if (isIOS && !standalone()) return wrap(`<span style="font-size:14px">På iPhone skal portalen ligge på hjemmeskærmen: tryk på <b style="font-weight:500">Del</b> (firkanten med pilen) → <b style="font-weight:500">Føj til hjemmeskærm</b>. Åbn portalen fra ikonet, og tryk så på knappen her.</span>`);
  if (!S.push.ok) return '';
  return wrap(`<span style="font-size:14px">Få en notifikation, når der sker noget i dine samarbejder – fx når en opgave er krydset af, content er uploadet eller godkendt.</span><span><button type="button" class="btn" data-push="on">Slå notifikationer til</button></span>`);
}
// App-ikonets tal (iPhone/Mac): antal ulæste
const setBadge = (n) => { try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch (_) {} };
// Antal ulæste notifikationer (vises på fanen Samarbejder)
// "Godkendelse": samlet sted for content til godkendelse (approvals.js)
function approveCtx() {
  return { API, api, toast, admin, many: () => S.profiles.length > 1, isTab: () => S.tab === 'approve',
    setCount: (n) => { if (S.acount !== n) { S.acount = n; renderChrome(); } }, refreshNotifs: () => loadNotifCount(),
    invalidate: (id) => { S.rev[id] = undefined; },
    open: async (profile, collab, task) => {
      S.cur = profile; S.collab = null; const d = await getData(profile), i = d && d.plan ? d.plan.collabs.findIndex((x) => x.key === collab) : -1;
      if (i >= 0) { S.collab = i; if (admin()) S.cOpen = { ...(S.cOpen || {}), [task]: true }; }
      S.tab = 'plan'; renderChrome(); window.scrollTo(0, 0); await show(); if (i >= 0) setTimeout(() => toContent(task), 300);
    } };
}
async function loadNotifCount() {
  try { if (admin()) S.ncount = (await api('/notifs')).total || 0;
    else if (S.me.sections.includes('plan')) { let t = 0; for (const p of S.profiles) { try { t += (await api('/files/' + encodeURIComponent(p.id) + '/notifs')).filter((n) => n.unread).length; } catch (_) {} } S.ncount = t; }
  } catch (_) { S.ncount = 0; }
  if (window.LSApprove && S.me && (admin() || S.me.sections.includes('plan'))) S.acount = await window.LSApprove.count(approveCtx());
  setBadge(S.ncount);
  // Inde i HOS Studio: fortæl menuen, hvor mange ulæste der er (grønt tal ved Samarbejder)
  if (admin() && inFrame) { try { parent.postMessage({ hosCreatorNotifs: S.ncount || 0 }, location.origin); } catch (_) {} }
  renderChrome();
}
document.addEventListener('toggle', (e) => { const d = e.target; if (d && d.dataset && d.dataset.fold) { S.fold = S.fold || {}; S.fold[d.dataset.fold] = d.open; } }, true);
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, a');
  if (!t) return;
  const ds = t.dataset;
  if (ds.push) {
    if (ds.push === 'hide') { localStorage.setItem('ls_push_hide', '1'); S.push.hide = true; return show(); }
    try { if (ds.push === 'on') await pushOn(); else if (ds.push === 'off') await pushOff(); else { await api('/push/test', { method: 'POST', body: { sub: S.push.sub.toJSON() } }); toast('Test sendt'); } }
    catch (err) { toast(err.message || 'Det lykkedes ikke'); }
    return;
  }
  if (ds.up) { const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true; inp.accept = 'image/*,video/*,.pdf,.zip'; inp.className = 'upin';
    document.body.appendChild(inp); // iOS Safari: input skal ligge i siden, ellers kommer der ingen change-hændelse
    inp.addEventListener('change', () => { const fs = [...inp.files]; inp.remove(); if (fs.length) uploadFiles(ds.up, fs, ds.draft === '1'); }); inp.click(); return; }
  if (ds.rev) { const [task, action] = ds.rev.split('|'); const box = t.closest('.rev'); const cap = box && box.querySelector('textarea');
    let note = ''; if (action === 'ret') { note = prompt('Hvad skal rettes? (creatoren kan se beskeden)') || ''; if (!note) return; }
    if (action === 'send' && !confirm('Send content og tekst til godkendelse hos Limestudio?')) return;
    try { S.rev[S.cur] = await api('/files/' + encodeURIComponent(S.cur) + '/review/' + encodeURIComponent(task), { method: 'POST', body: { action, caption: cap ? cap.value : undefined, note, collab: curCollab() } });
      toast({ gem: 'Teksten er gemt', send: 'Sendt til godkendelse', godkend: 'Godkendt', ret: 'Rettelser sendt til creatoren' }[action]); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.fmt) { const [k, f] = ds.fmt.split('|'); S.pv = S.pv || {}; const rv = (S.rev[S.cur] || {})[k] || {};
    if (S.pv[k] && (rv.format || '') === f) return; S.pv[k] = true;
    try { S.rev[S.cur] = await api('/files/' + encodeURIComponent(S.cur) + '/review/' + encodeURIComponent(k), { method: 'POST', body: { action: 'format', format: f, collab: curCollab() } }); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.rvopen) { S.rvOpen = S.rvOpen || {}; S.rvOpen[ds.rvopen] = true; await show(); if (admin()) toContent(ds.rvopen); return; }
  if (ds.ctog) { const [k, on] = ds.ctog.split('|'); S.cOpen = { ...(S.cOpen || {}), [k]: on === '1' }; await show(); if (on !== '1') { const el = document.getElementById('ci-' + k); if (el && el.getBoundingClientRect().top < 0) toContent(k); } return; }
  if (ds.copen) { S.cOpen = { ...(S.cOpen || {}), [ds.copen]: true }; await show(); return toContent(ds.copen); }
  if (ds.okall) { S.okAll = !S.okAll; return show(); }
  if (ds.pv) { S.pv[ds.pv] = false; return show(); }
  if (ds.gen) { const [k, f] = ds.gen.split('|'); const box = t.closest('.rev'), cap = box && box.querySelector('textarea:not([data-comtxt]):not([data-gtxt])');
    t.disabled = true; t.textContent = 'Genererer …'; S.pv = S.pv || {};
    try { S.rev[S.cur] = await api('/files/' + encodeURIComponent(S.cur) + '/review/' + encodeURIComponent(k), { method: 'POST', body: { action: 'gen', format: f === 'ig' ? 'linkedin' : f, caption: cap && !cap.readOnly ? cap.value : undefined, collab: curCollab(), creator: nameOf(S.profiles.find((x) => x.id === S.cur) || {}) } });
      S.pv[k] = true; toast('Opslaget er genereret'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.gsave) { const ta = document.querySelector(`textarea[data-gtxt="${CSS.escape(ds.gsave)}"]`);
    try { S.rev[S.cur] = await api('/files/' + encodeURIComponent(S.cur) + '/review/' + encodeURIComponent(ds.gsave), { method: 'POST', body: { action: 'gentekst', linkedin: ta ? ta.value : '', collab: curCollab() } }); toast('LinkedIn-teksten er gemt'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.com) { const ta = document.querySelector(`textarea[data-comtxt="${CSS.escape(ds.com)}"]`); const text = ta ? ta.value.trim() : ''; if (!text) return toast('Skriv en kommentar');
    try { S.rev[S.cur] = await api('/files/' + encodeURIComponent(S.cur) + '/review/' + encodeURIComponent(ds.com), { method: 'POST', body: { action: 'kommentar', text, collab: curCollab() } }); toast('Kommentaren er sendt'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.drive) { const u = prompt('Indsæt linket til filen i Google Drive (del den med “Alle med linket”, så kunden også kan se den):'); if (!u) return;
    const name = prompt('Navn på filen (valgfrit):', '') || '';
    try { S.rev[S.cur] = await api('/files/' + encodeURIComponent(S.cur) + '/review/' + encodeURIComponent(ds.drive), { method: 'POST', body: { action: 'drive', url: u, name, collab: curCollab() } }); toast('Drive-linket er tilføjet'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.ddel) { const [k, i] = ds.ddel.split('|'); if (!confirm('Fjern Drive-linket?')) return;
    try { S.rev[S.cur] = await api('/files/' + encodeURIComponent(S.cur) + '/review/' + encodeURIComponent(k), { method: 'POST', body: { action: 'drivedel', i: Number(i), collab: curCollab() } }); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.xnew !== undefined) { S.xnew = ds.xnew || null; return show(); }
  if (ds.xdel) { if (!confirm('Slet dette content? Tekst og kommentarer forsvinder.')) return;
    try { S.rvx[S.cur] = (await api('/files/' + encodeURIComponent(S.cur) + '/extra/' + encodeURIComponent(ds.xdel), { method: 'DELETE' })).extras; S.rev[S.cur] = undefined; toast('Slettet'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.apv) { const pr = S.profiles.find((x) => x.id === S.cur) || {};
    try { const r = await api('/files/' + encodeURIComponent(S.cur) + '/apv', { method: 'POST', body: { collab: ds.apv, creator: nameOf(pr), handle: pr.username } }); S.apv[S.cur] = { ...(S.apv[S.cur] || {}), [ds.apv]: r };
      try { await navigator.clipboard.writeText(r.url); toast('Kundelinket er lavet og kopieret'); } catch { toast('Kundelinket er lavet'); } } catch (err) { toast(err.message); }
    return show(); }
  if (ds.apvlang) { const [ck, lang] = ds.apvlang.split('|');
    try { const r = await api('/files/' + encodeURIComponent(S.cur) + '/apv', { method: 'POST', body: { collab: ck, lang } }); S.apv[S.cur] = { ...(S.apv[S.cur] || {}), [ck]: r }; toast(lang === 'en' ? 'Kundelinket er nu på engelsk' : 'Kundelinket er nu på dansk'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.apvoff) { if (!confirm('Luk kundelinket? Kunden kan ikke længere åbne det. Kommentarerne bliver liggende.')) return;
    try { await api('/files/' + encodeURIComponent(S.cur) + '/apv/' + encodeURIComponent(ds.apvoff), { method: 'DELETE' }); const m = { ...(S.apv[S.cur] || {}) }; delete m[ds.apvoff]; S.apv[S.cur] = m; toast('Linket er lukket'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.goto) { gotoEl(ds.goto); return; }
  if (ds.todo) { const [i, key] = ds.todo.split('|'); S.collab = Number(i); window.scrollTo(0, 0); await show();
    setTimeout(() => { if (key === 'svar') return gotoEl('svar'); const el = document.querySelector(`[data-done="${CSS.escape(key)}"]`); const box = el && el.closest('.chk');
      if (box) { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); box.classList.add('flash'); setTimeout(() => box.classList.remove('flash'), 1800); } else gotoEl('s-now'); }, 250); return; }
  if (ds.jump) { const el = document.getElementById('rv-' + ds.jump); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  if (ds.nseen) { try { await api('/files/' + encodeURIComponent(S.cur) + '/notifs/seen', { method: 'POST', body: {} }); (S.notif[S.cur] || []).forEach((n) => { n.unread = false; }); loadNotifCount(); } catch (err) { toast(err.message); } return show(); }
  if (ds.nopen) { const [ck, task] = ds.nopen.split('|'); const pl = S.data[S.cur] && S.data[S.cur].plan, i = pl ? pl.collabs.findIndex((x) => x.key === ck) : -1;
    if (i < 0) return toast('Samarbejdet findes ikke længere');
    S.collab = i; if (admin()) S.cOpen = { ...(S.cOpen || {}), [task]: true }; if (S.tab !== 'plan') { S.tab = 'plan'; renderChrome(); } await show();
    setTimeout(() => toContent(task), 300); return; }
  if (ds.copytxt) { navigator.clipboard.writeText(((S.rev[S.cur] || {})[ds.copytxt] || {}).caption || '').then(() => toast('Teksten er kopieret')); return; }
  if (ds.link) { const cur = (S.up[S.cur] && S.up[S.cur].links[ds.link]) || ''; const u = prompt('Indsæt linket til opslaget (fx fra Instagram):', cur); if (!u) return;
    try { const r = await api('/files/' + encodeURIComponent(S.cur) + '/link/' + encodeURIComponent(ds.link), { method: 'POST', body: { url: u } }); S.up[S.cur].links = r.links; S.data[S.cur].done = r.done; toast('Link gemt – opgaven er krydset af'); } catch (err) { toast(err.message); } return show(); }
  if (ds.ldel) { const r = await api('/files/' + encodeURIComponent(S.cur) + '/link/' + encodeURIComponent(ds.ldel), { method: 'DELETE' }); S.up[S.cur].links = r.links; toast('Link fjernet'); return show(); }
  if (ds.fdel) { const [k, f] = ds.fdel.split('|'); if (!confirm('Slet filen?')) return; await api('/files/' + encodeURIComponent(S.cur) + '/c/' + encodeURIComponent(k) + '/' + encodeURIComponent(f), { method: 'DELETE' });
    S.up[S.cur].files = S.up[S.cur].files.filter((x) => !(x.task === k && x.f === f)); toast('Filen er slettet'); return show(); }
  if (ds.gedit !== undefined) { S.giftEdit = ds.gedit || null; return show(); }
  if (ds.cvis) { const on = ds.on === '1'; if (on && !confirm('Gør samarbejdet synligt for creatoren?')) return;
    try { const r = await api('/plan-visible/' + encodeURIComponent(S.cur), { method: 'POST', body: { key: ds.cvis, on } }); S.data[S.cur].plan = r.plan; toast(on ? 'Synlig for creatoren' : 'Skjult for creatoren'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.wnew) { S.leadOpen = 'new'; return show(); }
  if (ds.wreload) { S.wishes = null; loadWishes(true); return show(); }
  if (ds.wcol) { S.leadCol = ds.wcol; return show(); }
  if (ds.wview) { try { localStorage.setItem('ls_lead_view', ds.wview); } catch {} S.leadCol = null; return show(); }
  if (ds.wclose) { S.leadOpen = null; return show(); }
  if (ds.wopen) { S.leadOpen = ds.wopen; if (S.tab !== 'leads') { S.tab = 'leads'; renderChrome(); } return show(); }
  if (ds.wdel) { if (!confirm(admin() ? 'Slet brandet fra listen?' : 'Træk ønsket tilbage?')) return;
    try { await api('/wishes/' + encodeURIComponent(ds.wdel), { method: 'DELETE' }); S.wishes = S.wishes.filter((w) => w.id !== ds.wdel); S.leadOpen = null; toast(admin() ? 'Slettet' : 'Ønsket er trukket tilbage'); } catch (err) { toast(err.message); }
    return show(); }
  if (ds.collab !== undefined) { S.collab = ds.collab === '' ? null : Number(ds.collab); window.scrollTo(0, 0); return show(); }
  if ((ds.tab || ds.profile || ds.open || t.id === 'syncBtn' || t.id === 'syncBtn2') && S.cform) { readCollabForm(); if (!leaveForm()) return; }
  if (ds.tab) { S.tab = ds.tab; renderChrome(); return show(); }
  if (ds.profile || ds.open) { S.collab = null; S.cur = ds.profile || ds.open; if (S.tab === 'overview' || S.tab === 'users') S.tab = admin() ? 'dashboard' : S.me.sections[0]; Object.assign(S.share, { created: null, media: new Set(), rateRows: null, deal: null, editing: null }); renderChrome(); return show(); }
  if (ds.range) { S.range = Number(ds.range); return show(); }
  if (ds.filter) { S.filter = ds.filter; return show(); }
  if (ds.sort) { S.sort = ds.sort; return show(); }
  if (ds.gtab) { S.gtab = ds.gtab; return show(); }
  if (ds.level) { readShareForm(); S.share.level = ds.level; return show(); }
  if (ds.dealon) { readShareForm(); S.share.deal = blankDeal(); return show(); }
  if (ds.dealoff) { if (!confirm('Fjern content og pris fra dette link?')) return; readShareForm(); S.share.deal = null; return show(); }
  if (ds.dadd !== undefined) { readShareForm(); const dd = S.share.deal; const rp = ratePrice(S.share.rateRows, ds.dadd);
    dd.lines.push({ type: ds.dadd, qty: 1, price: inCur(rp, dd.currency) }); show(); setTimeout(() => { if (!ds.dadd) { const x = document.querySelectorAll('[data-dt]'); if (x.length) x[x.length - 1].focus(); } }, 400); return; }
  if (ds.dlrm !== undefined) { readShareForm(); S.share.deal.lines.splice(Number(ds.dlrm), 1); return show(); }
  if (ds.raterow) { readShareForm(); S.share.rateRows.push({ label: '', price: '' }); return show(); }
  if (ds.ratereset) { readShareForm(); S.share.rateRows = null; return show(); }
  if (ds.sgo) { S.leadOpen = null; S.cur = ds.sprof; S.tab = 'share'; S.share.editing = null; S.pendingEdit = ds.sgo; renderChrome(); return show(); }
  if (ds.sedit) { const x = S.shares.find((y) => y.token === ds.sedit); if (!x) return; loadShareIntoForm(x, S.data[S.cur].profile); window.scrollTo(0, 0); return show(); }
  if (ds.copy) { try { await navigator.clipboard.writeText(ds.copy); toast(ds.copied || 'Link kopieret'); } catch { prompt('Kopiér:', ds.copy); } return; }
  if (ds.when) { S.when = ds.when; return show(); }
  if (t.id === 'reloadSignups') { S.signups = null; return show(); }
  if (ds.del) { if (!confirm('Luk adgangen til dette link? Brandet kan derefter ikke længere åbne det.')) return; await api('/shares/' + ds.del, { method: 'DELETE' }); toast('Adgang lukket'); return show(); }
  if (t.id === 'createUser') {
    const box = $('#newUser'), sc = picked(box, 'n');
    try { const r = await api('/users', { method: 'POST', body: { email: $('#uemail').value, name: $('#uname').value, ...sc } });
      S.users = await api('/users'); S.inviteFor = S.users.find((u) => u.email === $('#uemail').value.trim().toLowerCase())?.id; S.invite = r.invite; toast('Bruger oprettet'); return show(); }
    catch (err) { return toast(err.message); }
  }
  if (ds.usave) { const sc = picked(t.closest('[data-user]'), 'e'); await api('/users/' + ds.usave, { method: 'PATCH', body: sc }); S.users = await api('/users'); toast('Adgang gemt'); return show(); }
  if (ds.uinvite) { const r = await api('/users/' + ds.uinvite + '/invite', { method: 'POST' }); S.users = await api('/users'); S.inviteFor = ds.uinvite; S.invite = r.invite; toast('Nyt link lavet'); return show(); }
  if (ds.uactive) { await api('/users/' + ds.uactive, { method: 'PATCH', body: { active: ds.on === '1' } }); S.users = await api('/users'); toast('Gemt'); return show(); }
  if (ds.udel) { if (!confirm('Slet brugeren? De kan derefter ikke logge ind.')) return; await api('/users/' + ds.udel, { method: 'DELETE' }); S.users = await api('/users'); toast('Bruger slettet'); return show(); }
  if (t.id === 'addBtn') { S.adding = true; return renderChrome(); }
  if (t.id === 'closeAdd') { S.adding = false; return renderChrome(); }
  if (t.id === 'syncBtn' || t.id === 'syncBtn2') {
    t.disabled = true; t.textContent = 'Henter …';
    try { const r = await api('/sync', { method: 'POST' }); toast(r.errors && r.errors.length ? 'Hentet, men med fejl: ' + r.errors[0] : 'Tallene er opdateret'); S.data = {}; await load(); }
    catch (err) { toast('Kunne ikke hente: ' + err.message); }
    t.disabled = false; t.textContent = 'Opdater nu'; return;
  }
  if (t.id === 'createShare' || t.id === 'saveShare') {
    readShareForm(); const sh = S.share; sh.brand = sh.brand.trim();
    if (sh.level === 'kampagne' && !sh.media.size) return toast('Vælg mindst ét opslag eller én story');
    if (sh.deal && sh.deal.lines.some((l) => !String(l.type).trim())) return toast('Skriv hvilket content hver linje er');
    const body = { profile: S.cur, brand: sh.brand, level: sh.level, media_ids: [...sh.media], show_rates: sh.rates, lang: sh.lang,
      rates: sh.rates && sh.level === 'mediekit' ? sh.rateRows : null, deal: sh.deal || {} };
    t.disabled = true;
    try {
      if (t.id === 'saveShare') { await api('/shares/' + encodeURIComponent(sh.editing), { method: 'PATCH', body }); resetShareForm(); toast('Linket er opdateret'); }
      else { const r = await api('/shares', { method: 'POST', body: { ...body, expires_days: sh.expires } }); resetShareForm(); sh.created = r.url; toast('Link oprettet'); }
    } catch (err) { t.disabled = false; return toast(err.message); }
    S.allShares = null; return show();
  }
  if (t.id === 'cancelEdit') { resetShareForm(); return show(); }
  if (t.id === 'saveRates') {
    const rates = [...document.querySelectorAll('[data-rl]')].map((el) => ({ label: el.value.trim(), price: document.querySelector(`[data-rp="${el.dataset.rl}"]`).value.trim() })).filter((r) => r.label);
    await api('/profiles/' + encodeURIComponent(S.cur), { method: 'PATCH', body: { rates } });
    S.data[S.cur].profile.rates = rates; toast('Priser gemt'); return;
  }
  if (t.id === 'kitLink') { S.tab = 'share'; S.share.level = 'mediekit'; S.share.rates = $('#kitRates') ? $('#kitRates').checked : S.share.rates; renderChrome(); return show(); }
});
document.addEventListener('change', async (e) => { const sh = e.target.closest && e.target.closest('input[data-share]');
  if (sh) { const on = sh.checked; if (on && !confirm('Del dette content med kunden? Det kommer med på kundelinket.')) { sh.checked = false; return; }
    try { S.rev[S.cur] = await api('/files/' + encodeURIComponent(S.cur) + '/review/' + encodeURIComponent(sh.dataset.share), { method: 'POST', body: { action: 'share', on, collab: curCollab() } }); toast(on ? 'Delt med kunden' : 'Ikke længere delt med kunden'); } catch (err) { toast(err.message); }
    return show(); }
  const i = e.target.closest && e.target.closest('input[data-upin]'); if (!i) return;
  const fs = [...i.files]; i.value = ''; if (fs.length) uploadFiles(i.dataset.upin, fs, true); });
['dragover', 'dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => {
  const d = e.target.closest && e.target.closest('.drop');
  if (!d) return;
  e.preventDefault();
  d.classList.toggle('over', ev === 'dragover');
  if (ev === 'drop' && e.dataTransfer.files.length) uploadFiles(d.dataset.up, [...e.dataTransfer.files], d.dataset.draft === '1');
}));
document.addEventListener('submit', async (e) => {
  const xf = e.target.closest('form[data-xform]');
  if (xf) { e.preventDefault(); const fd = new FormData(xf);
    try { const r = await api('/files/' + encodeURIComponent(S.cur) + '/extra', { method: 'POST', body: { collab: xf.dataset.xform, title: fd.get('t'), kind: fd.get('k') } }); S.rvx[S.cur] = r.extras; S.xnew = null; S.cOpen = { ...(S.cOpen || {}), [r.key]: true }; toast('Oprettet – læg billeder/video og tekst ind'); await show();
      setTimeout(() => toContent(r.key), 200); } catch (err) { toast(err.message); }
    return; }
  const wf = e.target.closest('form[data-wishform]');
  if (wf) { e.preventDefault(); const btn = wf.querySelector('button[type=submit]'); btn.disabled = true;
    try { const w = await api('/wishes', { method: 'POST', body: { profile: wf.dataset.wishform, brand: wf.brand.value, why: wf.why.value, contact: wf.contact.value } });
      S.wishes = [w, ...(S.wishes || [])]; toast('Tak! Dit ønske er sendt til Limestudio'); show(); } catch (err) { toast(err.message); btn.disabled = false; }
    return; }
  const ef = e.target.closest('form[data-wedit]');
  if (ef) { e.preventDefault(); const btn = ef.querySelector('button[type=submit]'); btn.disabled = true;
    const b = { brand: ef.brand.value, status: ef.status.value, owner: ef.owner.value, due: ef.due.value, next_step: ef.next_step.value, contact: ef.contact.value, why: ef.why.value, reply: ef.reply.value, note: ef.note.value, priority: ef.priority.checked,
      profile: ef.profile.value, details: { ...(((S.wishes || []).find((x) => x.id === ef.dataset.wedit) || {}).details || {}), ...Object.fromEntries(CF.map(([k]) => [k, ef['c_' + k].value])) } };
    try { const id = ef.dataset.wedit;
      if (id === 'new') { const w = await api('/wishes', { method: 'POST', body: b });
        const w2 = b.status !== 'ny' || b.reply ? await api('/wishes/' + encodeURIComponent(w.id), { method: 'PATCH', body: b }) : w; S.wishes = [w2, ...(S.wishes || [])]; S.leadCol = w2.status; }
      else { const w = await api('/wishes/' + encodeURIComponent(id), { method: 'PATCH', body: b }); S.wishes = S.wishes.map((x) => (x.id === id ? w : x)); S.leadCol = w.status; }
      S.leadOpen = null; toast('Gemt'); show(); } catch (err) { toast(err.message); btn.disabled = false; }
    return; }
  const gf = e.target.closest('form[data-gift]');
  if (gf) { e.preventDefault(); const want = (gf.querySelector('input[name=want]:checked') || {}).value, opt = gf.querySelector('input[name=opt]:checked');
    const hasOpts = !!gf.querySelector('input[name=opt]');
    if (!want) return toast('Vælg om du deltager');
    if (hasOpts && want === 'ja' && !opt) return toast('Vælg en farve');
    if (hasOpts && want === 'ja' && !gf.size.value) return toast('Vælg en størrelse');
    const btn = gf.querySelector('button[type=submit]'); btn.disabled = true;
    try { const r = await api('/files/' + encodeURIComponent(S.cur) + '/gift/' + encodeURIComponent(gf.dataset.gift), { method: 'POST', body: { want, option: opt ? Number(opt.value) : null, size: gf.size ? gf.size.value : '', note: gf.note.value } });
      S.gift[S.cur] = r.gifts; S.data[S.cur].done = r.done; S.giftEdit = null; toast(want === 'ja' ? 'Tak! Dit svar er sendt til Limestudio' : 'Tak for svaret'); show(); } catch (err) { toast(err.message); btn.disabled = false; }
    return; }
  const f = e.target.closest('form[data-sign]');
  if (!f) return;
  e.preventDefault();
  const btn = f.querySelector('button'); btn.disabled = true;
  try { const r = await api('/files/' + encodeURIComponent(S.cur) + '/sign/' + encodeURIComponent(f.dataset.sign), { method: 'POST', body: { name: f.n.value, accept: f.a.checked } });
    S.sig[S.cur][f.dataset.sign] = r.signatures; toast('Aftalen er underskrevet'); show(); } catch (err) { toast(err.message); btn.disabled = false; }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.done) {
    const key = el.dataset.done, on = el.checked;
    el.closest('.chk').classList.toggle('done', on);
    api('/plan/' + encodeURIComponent(S.cur) + '/done', { method: 'POST', body: { key, done: on } })
      .then((r) => { S.data[S.cur].done = r.done; toast(on ? 'Sat flueben' : 'Flueben fjernet'); })
      .catch(() => { el.checked = !on; toast('Kunne ikke gemme – prøv igen'); });
    return;
  }
  if (el.name === 'opt' || el.name === 'want') { const gf = el.closest('form[data-gift]'); if (gf) { const c = ((S.data[S.cur].plan || {}).collabs || []).find((x) => x.key === gf.dataset.gift);
    if (el.name === 'want' && gf.querySelector('.gyes')) gf.querySelector('.gyes').hidden = el.value === 'nej';
    if (el.name === 'opt' && c) { const o = c.gift.options[Number(el.value)]; gf.size.innerHTML = o.sizes.length > 1 ? '<option value="">Vælg størrelse</option>' + o.sizes.map((z) => `<option>${esc(z)}</option>`).join('') : `<option>${esc(o.sizes[0])}</option>`; } } return; }
  if (el.dataset.mid) { el.checked ? S.share.media.add(el.dataset.mid) : S.share.media.delete(el.dataset.mid); const c = el.closest('.stack').querySelector('.cap'); if (c) c.textContent = `Vælg kampagnens opslag og stories (${S.share.media.size} valgt)`; }
  if (el.id === 'showRates' || el.id === 'kitRates') { S.share.rates = el.checked; if (el.id === 'showRates') { readShareForm(); show(); } }
  if (el.id === 'dkind') { readShareForm(); if (S.share.deal.disc_kind === 'none') S.share.deal.disc_value = null; return show(); }
  if (el.id === 'dcur') { readShareForm(); const dd = S.share.deal;
    dd.lines.forEach((l) => { const rp = ratePrice(S.share.rateRows, l.type); if (rp) l.price = inCur(rp, dd.currency); }); return show(); }
  if (el.dataset && el.dataset.dt !== undefined) { readShareForm(); const i = Number(el.closest('[data-dl]').dataset.dl); const l = S.share.deal.lines[i];
    const rp = ratePrice(S.share.rateRows, l.type); if (rp && l.price === null) l.price = inCur(rp, S.share.deal.currency); return show(); }
  if (el.id === 'exp') S.share.expires = Number(el.value);
  if (el.id === 'lng') S.share.lang = el.value;
  if (el.id === 'leadProfile') { S.leadProfile = el.value; show(); }
  if (el.id === 'leadCat') { S.leadCat = el.value; show(); }
  if (el.id === 'leadStage') { S.leadStage = el.value; show(); }
  if (el.id === 'kind') api('/profiles/' + encodeURIComponent(S.cur), { method: 'PATCH', body: { kind: el.value } }).then(async () => { S.data = {}; S.profiles = await api('/profiles'); renderChrome(); toast('Gemt'); });
});
document.addEventListener('input', (e) => { if (e.target.id === 'brand') S.share.brand = e.target.value;
  if (S.share.deal && e.target.closest && e.target.closest('#view .split') && (e.target.matches('[data-dq],[data-dp],#dval'))) { readShareForm(); dealTotals(); }
  if (e.target.id === 'leadQ') { S.leadQ = e.target.value; clearTimeout(S.qt); S.qt = setTimeout(() => { show(); const q = $('#leadQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 250); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.leadOpen) { S.leadOpen = null; show(); } });

// Opdater: hent alt på ny (træk ned for at opdatere, og automatisk når appen åbnes igen efter en pause)
let refreshing = false;
async function refresh(quiet) {
  if (refreshing || !S.me || S.cform) return; refreshing = true;
  try {
    S.data = {}; for (const k of ['up', 'gift', 'rvx', 'apv', 'notif', 'rev', 'sig']) S[k] = {};
    S.profiles = await api('/profiles');
    renderChrome(); loadNotifCount(); await show();
    if (!quiet) toast('Opdateret');
  } catch (e) { if (e.message !== 'login') toast('Kunne ikke opdatere: ' + e.message); } finally { refreshing = false; }
}
(() => {
  let y0 = null, dy = 0; const ptr = document.createElement('div'); ptr.className = 'ptr'; document.body.append(ptr);
  const set = (h, txt) => { ptr.style.height = h + 'px'; ptr.style.opacity = h ? 1 : 0; ptr.textContent = txt || ''; };
  document.addEventListener('touchstart', (e) => {
    y0 = (window.scrollY <= 0 && e.touches.length === 1 && !e.target.closest('textarea,input,select,[contenteditable],.sheet,.lb,.overlay')) ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (y0 === null) return; dy = e.touches[0].clientY - y0;
    if (dy <= 0 || window.scrollY > 0) { set(0); return; }
    const h = Math.min(70, dy / 2); set(h, h >= 45 ? '↻ Slip for at opdatere' : '↓ Træk for at opdatere'); }, { passive: true });
  document.addEventListener('touchend', () => {
    if (y0 !== null && dy / 2 >= 45 && window.scrollY <= 0) { set(46, 'Opdaterer …'); refresh().finally(() => set(0)); } else set(0);
    y0 = null; dy = 0; }, { passive: true });
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 30000) refresh(true); });
})();

load().catch((e) => { if (e.message !== 'login') $('#view').innerHTML = `<p class="notice">Noget gik galt: ${esc(e.message)}</p>`; });
