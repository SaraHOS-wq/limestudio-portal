// Offentlig brand-visning: /b/<token>
const { esc, unent, fmt, pct, day, kindOf, items, followerSeries, sums, chart, audience, contentTable, grid, rings, er } = window.LS;
const view = document.getElementById('view');
const token = location.pathname.split('/').filter(Boolean).pop();
let D = null, filter = 'Alle';
const LEVEL = { kampagne: 'Kampagne', profil: 'Hele profilen', mediekit: 'Mediekit' };

function totals(list) {
  const t = { reach: 0, views: 0, inter: 0, saved: 0, shares: 0 };
  for (const m of list) { t.reach += m.reach || 0; t.views += m.views || 0; t.inter += (m.kind === 'story' ? m.interactions : m.engagement) || 0; t.saved += m.saved || 0; t.shares += m.shares || 0; }
  return t;
}
const kpi = (label, value, sub = '') => `<div class="kpi"><span class="cap">${label}</span><b>${value}</b><span class="muted" style="color:var(--mid)">${sub}</span></div>`;
const filters = () => `<div class="row">${['Alle', 'Opslag', 'Reel', 'Story'].map((f) => `<button type="button" class="pill ${filter === f ? 'on' : ''}" data-filter="${f}">${f === 'Reel' ? 'Reels' : f === 'Story' ? 'Stories' : f}</button>`).join('')}</div>`;

function render() {
  const p = D.profile;
  const name = esc(p.name || p.username);
  document.getElementById('lvl').textContent = LEVEL[D.level] || '';
  document.title = `${p.name || p.username}${D.brand ? ' × ' + D.brand : ''} · Limestudio`;
  const all = items(D).sort((a, b) => String(b.when).localeCompare(String(a.when)));
  const shown = filter === 'Alle' ? all : all.filter((m) => kindOf(m) === filter);
  const head = `<section class="head"><div class="stack"><span class="cap">Delt af Limestudio · ${LEVEL[D.level]}</span>
    <h1>${name}${D.brand ? ` × <em style="font-style:italic;color:var(--mid)">${esc(D.brand)}</em>` : ''}</h1>
    <span class="muted">@${esc(p.username)} · ${fmt(p.followers)} følgere</span></div></section>`;

  if (D.level === 'kampagne') {
    const t = totals(all);
    const avg = all.length ? all.reduce((s, m) => s + (er(m) || 0), 0) / all.length : null;
    view.innerHTML = head + `<section class="kpis">${kpi('Rækkevidde', fmt(t.reach), 'Samlet for kampagnen')}${kpi('Visninger', fmt(t.views))}${kpi('Interaktioner', fmt(t.inter))}${kpi('Gemt og delt', fmt(t.saved + t.shares))}${kpi('Engagement', pct(avg), 'Gns. af rækkevidden')}</section>
      <section class="stack" style="gap:14px"><div class="head"><h2>Kampagnens indhold <span class="muted" style="font-size:14px">· ${all.length}</span></h2></div>${contentTable(all)}</section>
      ${all.some((m) => m.kind === 'media') ? `<section class="stack" style="gap:12px"><h2>Opslag</h2>${grid(all.filter((m) => m.kind === 'media'))}</section>` : ''}`;
    return;
  }
  if (D.level === 'mediekit') {
    const s = sums(D.daily, 30);
    const top = [...(D.media || [])].sort((a, b) => (b.reach || 0) - (a.reach || 0)).slice(0, 6).map((m) => ({ ...m, kind: 'media', when: m.ts || m.date }));
    view.innerHTML = `<section class="head"><div class="stack" style="gap:10px"><span class="cap">Mediekit · live tal</span><h1>${name}</h1>
        <span class="muted">@${esc(p.username)}</span><p style="max-width:60ch;white-space:pre-line;font-size:17px">${esc(unent(p.bio || ''))}</p></div></section>
      <section class="kpis">${kpi('Følgere', fmt(p.followers), `+${fmt(s.newf)} på 30 dage`)}${kpi('Rækkevidde 30 dage', fmt(s.reach))}${kpi('Visninger 30 dage', fmt(s.views))}${kpi('Interaktioner 30 dage', fmt(s.interactions))}</section>
      <section class="split"><div class="big stack" style="gap:12px"><h2>Publikum</h2>${audience(D.audience)}</div>
        ${D.rates && D.rates.length ? `<div class="side stack" style="gap:12px"><h2>Priser</h2><div class="list" style="border-top:1px solid #000">${D.rates.filter((r) => r.price).map((r) => `<div><span>${esc(r.label)}</span><span class="num">${esc(r.price)}</span></div>`).join('')}</div></div>` : ''}</section>
      <section class="stack" style="gap:12px"><h2>Udvalgt indhold</h2>${grid(top)}</section>
      <section class="row" style="justify-content:space-between;border-top:1px solid #000;padding-top:18px"><span class="cap">Samarbejde</span><a class="btn lime" href="mailto:sd@limestudio.dk?subject=${encodeURIComponent('Samarbejde med ' + (p.name || p.username))}">Kontakt Limestudio</a></section>`;
    return;
  }
  // Hele profilen
  const s = sums(D.daily, 30);
  const media = (D.media || []).map((m) => ({ ...m, kind: 'media', when: m.ts || m.date }));
  view.innerHTML = head + `<section class="kpis">${kpi('Følgere', fmt(p.followers), `+${fmt(s.newf)} på 30 dage`)}${kpi('Rækkevidde 30 dage', fmt(s.reach))}${kpi('Visninger 30 dage', fmt(s.views))}${kpi('Interaktioner 30 dage', fmt(s.interactions))}</section>
    <section class="split"><div class="big stack" style="gap:12px"><h2>Følgere</h2>${chart(followerSeries(D.daily, p.followers, 30))}</div><div class="side stack" style="gap:14px"><h2>Publikum</h2>${audience(D.audience)}</div></section>
    <section class="stack" style="gap:10px"><h2>Stories</h2>${rings(D.stories || [])}</section>
    <section class="stack" style="gap:14px"><div class="head"><h2>Alt indhold <span class="muted" style="font-size:14px">· ${shown.length}</span></h2>${filters()}</div>${contentTable(shown)}</section>
    <section class="stack" style="gap:12px"><h2>Profil</h2>${grid(media)}<p class="muted" style="font-size:13px">Hold musen over et opslag for at se tallene.</p></section>`;
}

document.addEventListener('click', (e) => { const b = e.target.closest('[data-filter]'); if (b) { filter = b.dataset.filter; render(); } });

fetch('/api/public/share/' + encodeURIComponent(token)).then(async (r) => {
  const j = await r.json();
  if (!r.ok) { view.innerHTML = `<div class="stack"><span class="cap">Limestudio</span><h1>${esc(j.error || 'Linket virker ikke')}</h1><p class="muted">Kontakt <a href="mailto:sd@limestudio.dk">sd@limestudio.dk</a> for et nyt link.</p></div>`; return; }
  D = j; render();
}).catch(() => { view.innerHTML = '<p class="notice">Kunne ikke hente data. Prøv igen om lidt.</p>'; });
