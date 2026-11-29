// Limestudio Portal – admin
const { esc, unent, fmt, pct, day, kindOf, items, followerSeries, sums, chart, audience, contentTable, grid, rings, er } = window.LS;
const $ = (s) => document.querySelector(s);
const S = { tab: 'overview', profiles: [], cur: null, data: {}, range: 30, filter: 'Alle', sort: 'Nyeste', gtab: 'Alle', shares: [], adding: false,
  share: { brand: '', level: 'kampagne', media: new Set(), expires: 60, rates: false, lang: 'da', created: null } };

const TABS = [['overview', 'Alle profiler'], ['dashboard', 'Dashboard'], ['profile', 'Profil'], ['kit', 'Mediekit'], ['share', 'Del med brand']];
const api = async (path, opts = {}) => {
  const r = await fetch('/api' + path, { headers: { 'content-type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (r.status === 401) { location.href = '/login'; throw new Error('login'); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Fejl');
  return j;
};
const toast = (t) => { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 2600); };
const nameOf = (p) => p.display_name || p.name || p.username;
const initials = (p) => { const w = nameOf(p).split(/\s+/).filter((x) => x.length > 2 || /^[A-ZÆØÅ]/.test(x)); return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : (w[0] || '?').slice(0, 2)).toUpperCase(); };

async function load() {
  const [profiles, status] = await Promise.all([api('/profiles'), api('/status')]);
  S.profiles = profiles;
  S.status = status;
  if (!S.cur && profiles[0]) S.cur = profiles[0].id;
  renderChrome();
  await show();
}
async function getData(id) {
  if (!S.data[id]) S.data[id] = await api('/profiles/' + encodeURIComponent(id));
  return S.data[id];
}

function renderChrome() {
  $('#tabs').innerHTML = TABS.map(([id, l]) => `<button type="button" class="pill ${S.tab === id ? 'on' : ''}" data-tab="${id}">${l}</button>`).join('');
  const ls = S.status && S.status.lastSync;
  $('#synced').textContent = ls ? `Opdateret ${day(ls.at)} kl. ${new Date(ls.at).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}` : (S.status && !S.status.windsor ? 'Windsor-nøgle mangler' : 'Ikke hentet endnu');
  $('#pbar').innerHTML = `<span class="cap" style="margin-right:6px">Profil</span>` + S.profiles.map((p) => `
    <button type="button" class="pchip ${p.id === S.cur && S.tab !== 'overview' ? 'on' : ''}" data-profile="${esc(p.id)}">
      <span class="av" style="${p.kind === 'Brand' ? 'background:#000;color:#fff' : ''}">${esc(initials(p))}</span>
      <span><span>${esc(nameOf(p))}</span><small>${esc(p.kind)} · @${esc(p.username)}</small></span></button>`).join('') +
    `<button type="button" class="add" id="addBtn">+ Tilføj profil</button>`;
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
  if (!S.profiles.length) {
    v.innerHTML = `<div class="stack"><span class="cap">Platform</span><h1>Ingen profiler endnu</h1></div>
      <p class="notice">${S.status && !S.status.windsor ? 'Windsor-nøglen mangler. Tilføj <b>WINDSOR_API_KEY</b> i Cloudflare under Settings → Variables and Secrets.' : 'Tryk <b>Opdater nu</b> for at hente profilerne fra Windsor.'}</p>`;
    return;
  }
  if (S.tab === 'overview') return overview(v);
  v.innerHTML = '<p class="muted">Henter …</p>';
  const d = await getData(S.cur);
  ({ dashboard, profile: profileView, kit, share: shareView })[S.tab](v, d);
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
      <select id="kind" aria-label="Type" style="border:0;border-bottom:1px solid #ccc;background:none;font-size:14px">${['Creator', 'Brand'].map((k) => `<option ${p.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></span></div>
    <div class="row">${[7, 30, 90].map((n) => `<button type="button" class="pill ${S.range === n ? 'on' : ''}" data-range="${n}">${n} dage</button>`).join('')}
      <button type="button" class="btn lime" data-tab="share">Del med brand →</button></div></section>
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

function kit(v, d) {
  const p = d.profile, s = sums(d.daily, 30);
  const top = [...(d.media || [])].sort((a, b) => (b.reach || 0) - (a.reach || 0)).slice(0, 3);
  const rates = p.rates && p.rates.length ? p.rates : [{ label: 'Story', price: '' }, { label: 'Opslag', price: '' }, { label: 'Reel', price: '' }, { label: 'Pakke', price: '' }];
  v.innerHTML = `<section class="head"><div class="stack"><span class="cap">Mediekit · live tal</span><h1>${esc(nameOf(p))}</h1><span class="muted" style="max-width:60ch;white-space:pre-line">${esc(unent(p.bio || ''))}</span></div>
    <button type="button" class="btn lime" id="kitLink">Lav mediekit-link</button></section>
  <section class="kpis"><div class="kpi"><span class="cap">Følgere</span><b>${fmt(p.followers)}</b><span>+${fmt(s.newf)} på 30 dage</span></div>
    <div class="kpi"><span class="cap">Rækkevidde 30 dage</span><b>${fmt(s.reach)}</b><span></span></div><div class="kpi"><span class="cap">Visninger 30 dage</span><b>${fmt(s.views)}</b><span></span></div></section>
  <section class="split"><div class="big stack" style="gap:12px"><h2>Publikum</h2>${audience(d.audience)}</div>
    <div class="side stack" style="gap:12px"><h2>Priser</h2><div class="list" style="border-top:1px solid #000">${rates.map((r, i) => `<div><input aria-label="Ydelse" data-rl="${i}" value="${esc(r.label)}" style="border:0;width:45%;padding:4px 0"><input aria-label="Pris" data-rp="${i}" value="${esc(r.price)}" placeholder="Pris, fx 10.000 DKK" style="border:0;text-align:right;width:50%;padding:4px 0"></div>`).join('')}</div>
      <div class="row"><button type="button" class="btn" id="saveRates">Gem priser</button><label class="row muted" style="font-size:13px"><input type="checkbox" id="kitRates" ${S.share.rates ? 'checked' : ''}> Vis priser i delt mediekit</label></div></div></section>
  <section class="stack" style="gap:12px"><h2>Udvalgt indhold <span class="muted" style="font-size:14px">· de 3 med størst rækkevidde</span></h2>${grid(top.map((m) => ({ ...m, kind: 'media', when: m.ts || m.date })))}</section>`;
}

async function shareView(v, d) {
  const p = d.profile;
  S.shares = await api('/shares?profile=' + encodeURIComponent(p.id));
  const sh = S.share;
  const recent = items(d).sort((a, b) => String(b.when).localeCompare(String(a.when))).slice(0, 40);
  const levels = [['kampagne', 'Kampagne', 'Kun de opslag og stories, du vælger nedenfor, og deres tal.'],
    ['profil', 'Hele profilen', 'Alle opslag, reels og stories, følgere, rækkevidde og publikum.'],
    ['mediekit', 'Mediekit', 'Bio, nøgletal, publikum, udvalgt indhold og evt. priser.']];
  v.innerHTML = `<div class="split"><section class="big stack" style="gap:22px">
    <div class="stack"><span class="cap">${esc(nameOf(p))} · Del med brand</span><h1>Nyt brand-dashboard</h1></div>
    <div class="field"><label for="brand">Brand</label><input id="brand" value="${esc(sh.brand)}" placeholder="Fx Kari Traa"></div>
    <div class="stack" style="gap:10px"><span class="cap">Adgang</span>${levels.map(([id, t, ds]) => `<button type="button" class="choice ${sh.level === id ? 'on' : ''}" data-level="${id}"><b><span class="dot"></span>${t}</b><span>${ds}</span></button>`).join('')}</div>
    ${sh.level === 'kampagne' ? `<div class="stack" style="gap:4px"><span class="cap">Vælg kampagnens opslag og stories (${sh.media.size} valgt)</span><div style="max-height:360px;overflow:auto;border-top:1px solid #000">${recent.map((m) => `<label class="pick"><input type="checkbox" data-mid="${esc(m.id)}" ${sh.media.has(m.id) ? 'checked' : ''}><span class="tag">${LS.label(m)}</span><span class="muted" style="white-space:nowrap">${day(m.when)}</span><span class="cap2">${esc(unent(m.caption || (m.kind === 'story' ? 'Story' : '')).split('\n')[0])}</span><span class="r" style="margin-left:auto">${fmt(m.reach)}</span></label>`).join('')}</div></div>` : ''}
    ${sh.level === 'mediekit' ? `<label class="row" style="font-size:14px"><input type="checkbox" id="showRates" ${sh.rates ? 'checked' : ''}> Vis priser (rettes under Mediekit)</label>` : ''}
    <div class="row" style="gap:24px;align-items:flex-end"><div class="field" style="min-width:200px"><label for="lng">Sprog</label><select id="lng"><option value="da" ${sh.lang === 'da' ? 'selected' : ''}>Dansk</option><option value="en" ${sh.lang === 'en' ? 'selected' : ''}>Engelsk</option></select></div>
    <div class="field" style="min-width:220px"><label for="exp">Linket udløber</label><select id="exp">${[[30, 'Efter 30 dage'], [60, 'Efter 60 dage'], [90, 'Efter 90 dage'], [0, 'Aldrig']].map(([n, l]) => `<option value="${n}" ${Number(sh.expires) === n ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <p class="muted" style="font-size:13px">Brandet kan selv skifte mellem dansk og engelsk øverst på siden.</p>
    <div class="row"><button type="button" class="btn lime" id="createShare">Opret link</button></div>
    ${sh.created ? `<div class="notice row" style="justify-content:space-between"><span style="word-break:break-all">${esc(sh.created)}</span><span class="row"><button type="button" class="btn" data-copy="${esc(sh.created)}">Kopiér</button><a class="btn" href="${esc(sh.created)}" target="_blank" rel="noopener">Åbn</a></span></div>` : ''}
  </section>
  <aside class="side stack" style="gap:12px"><h2>Aktive delinger</h2><div style="border-top:1px solid #000">
    ${S.shares.length ? S.shares.map((x) => { const url = location.origin + '/b/' + x.token; const exp = x.expires && x.expires < new Date().toISOString();
      return `<div style="padding:14px 0;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:4px">
      <div class="row" style="justify-content:space-between"><span style="font-size:16px">${esc(x.brand || 'Uden navn')}</span><span class="tag">${esc(x.level)} · ${x.lang === 'en' ? 'EN' : 'DA'}</span></div>
      <span class="muted" style="font-size:13px">${x.level === 'kampagne' ? x.media_ids.length + ' stk. indhold · ' : ''}${exp ? 'Udløbet' : x.expires ? 'Udløber ' + day(x.expires) : 'Udløber aldrig'} · set ${x.views} gange</span>
      <div class="row" style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;gap:16px"><button type="button" data-copy="${esc(url)}" style="text-decoration:underline">Kopiér</button><a href="${esc(url)}" target="_blank" rel="noopener">Åbn</a><button type="button" data-del="${esc(x.token)}" style="text-decoration:underline">Luk adgang</button></div></div>`; }).join('') : '<p class="empty">Ingen delinger endnu.</p>'}
  </div><p class="muted" style="font-size:13px">Brands skal ikke logge ind. De ser kun det, du har valgt, og tallene opdateres automatisk.</p></aside></div>`;
}

/* ---------------- hændelser ---------------- */
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, a');
  if (!t) return;
  const ds = t.dataset;
  if (ds.tab) { S.tab = ds.tab; renderChrome(); return show(); }
  if (ds.profile || ds.open) { S.cur = ds.profile || ds.open; if (S.tab === 'overview') S.tab = 'dashboard'; S.share.created = null; S.share.media = new Set(); renderChrome(); return show(); }
  if (ds.range) { S.range = Number(ds.range); return show(); }
  if (ds.filter) { S.filter = ds.filter; return show(); }
  if (ds.sort) { S.sort = ds.sort; return show(); }
  if (ds.gtab) { S.gtab = ds.gtab; return show(); }
  if (ds.level) { S.share.brand = $('#brand').value; S.share.level = ds.level; return show(); }
  if (ds.copy) { try { await navigator.clipboard.writeText(ds.copy); toast('Link kopieret'); } catch { prompt('Kopiér linket:', ds.copy); } return; }
  if (ds.del) { if (!confirm('Luk adgangen til dette link? Brandet kan derefter ikke længere åbne det.')) return; await api('/shares/' + ds.del, { method: 'DELETE' }); toast('Adgang lukket'); return show(); }
  if (t.id === 'addBtn') { S.adding = true; return renderChrome(); }
  if (t.id === 'closeAdd') { S.adding = false; return renderChrome(); }
  if (t.id === 'syncBtn') {
    t.disabled = true; t.textContent = 'Henter …';
    try { const r = await api('/sync', { method: 'POST' }); toast(r.errors && r.errors.length ? 'Hentet, men med fejl: ' + r.errors[0] : 'Tallene er opdateret'); S.data = {}; await load(); }
    catch (err) { toast('Kunne ikke hente: ' + err.message); }
    t.disabled = false; t.textContent = 'Opdater nu'; return;
  }
  if (t.id === 'createShare') {
    const sh = S.share; sh.brand = $('#brand').value.trim(); sh.expires = Number($('#exp').value);
    if (sh.level === 'kampagne' && !sh.media.size) return toast('Vælg mindst ét opslag eller én story');
    const r = await api('/shares', { method: 'POST', body: { profile: S.cur, brand: sh.brand, level: sh.level, media_ids: [...sh.media], expires_days: sh.expires, show_rates: sh.rates, lang: sh.lang } });
    sh.created = r.url; toast('Link oprettet'); return show();
  }
  if (t.id === 'saveRates') {
    const rates = [...document.querySelectorAll('[data-rl]')].map((el) => ({ label: el.value.trim(), price: document.querySelector(`[data-rp="${el.dataset.rl}"]`).value.trim() })).filter((r) => r.label);
    await api('/profiles/' + encodeURIComponent(S.cur), { method: 'PATCH', body: { rates } });
    S.data[S.cur].profile.rates = rates; toast('Priser gemt'); return;
  }
  if (t.id === 'kitLink') { S.tab = 'share'; S.share.level = 'mediekit'; S.share.rates = $('#kitRates') ? $('#kitRates').checked : S.share.rates; renderChrome(); return show(); }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.mid) { el.checked ? S.share.media.add(el.dataset.mid) : S.share.media.delete(el.dataset.mid); const c = el.closest('.stack').querySelector('.cap'); if (c) c.textContent = `Vælg kampagnens opslag og stories (${S.share.media.size} valgt)`; }
  if (el.id === 'showRates' || el.id === 'kitRates') S.share.rates = el.checked;
  if (el.id === 'exp') S.share.expires = Number(el.value);
  if (el.id === 'lng') S.share.lang = el.value;
  if (el.id === 'kind') api('/profiles/' + encodeURIComponent(S.cur), { method: 'PATCH', body: { kind: el.value } }).then(async () => { S.data = {}; S.profiles = await api('/profiles'); renderChrome(); toast('Gemt'); });
});
document.addEventListener('input', (e) => { if (e.target.id === 'brand') S.share.brand = e.target.value; });

load().catch((e) => { if (e.message !== 'login') $('#view').innerHTML = `<p class="notice">Noget gik galt: ${esc(e.message)}</p>`; });
