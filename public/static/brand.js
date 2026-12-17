// Offentlig brand-visning: /b/<token> – på dansk eller engelsk
const { t, setLang, lang, esc, unent, fmt, pct, day, kindOf, items, followerSeries, sums, chart, audience, contentTable, grid, rings, er } = window.LS;
const view = document.getElementById('view');
const token = location.pathname.split('/').filter(Boolean).pop();
let D = null, filter = 'Alle', shownGrid = 9;

// Engelske udgaver af brand-sidens tekster
const EN_BRAND = {
  'Kampagne': 'Campaign', 'Hele profilen': 'Full profile', 'Mediekit': 'Media kit',
  'Delt af Limestudio': 'Shared by Limestudio', 'følgere': 'followers',
  'Samlet for kampagnen': 'Total for the campaign', 'Gemt og delt': 'Saved and shared', 'Gns. af rækkevidden': 'Avg. of reach',
  'Kampagnens indhold': 'Campaign content', 'Mediekit · live tal': 'Media kit · live numbers', 'Følgere': 'Followers',
  'Rækkevidde 30 dage': 'Reach, 30 days', 'Visninger 30 dage': 'Views, 30 days', 'Interaktioner 30 dage': 'Interactions, 30 days',
  'på 30 dage': 'in 30 days', 'Publikum': 'Audience', 'Priser': 'Rates', 'Udvalgt indhold': 'Featured content',
  'Samarbejde': 'Collaboration', 'Kontakt Limestudio': 'Contact Limestudio', 'Stories': 'Stories', 'Alt indhold': 'All content',
  'Profil': 'Profile', 'Hold musen over et opslag for at se tallene.': 'Hover over a post to see the numbers.',
  'Alle': 'All', 'Reels': 'Reels', 'Linket virker ikke': 'This link does not work',
  'Linket findes ikke.': 'This link does not exist.', 'Linket er udløbet.': 'This link has expired.', 'Profilen findes ikke længere.': 'The profile no longer exists.',
  'Kontakt': 'Contact', 'for et nyt link.': 'for a new link.', 'Kunne ikke hente data. Prøv igen om lidt.': 'Could not load data. Please try again shortly.',
  'Henter …': 'Loading …', 'Tilbud': 'Proposal', 'Listepris': 'List price', 'Pakkepris': 'Package price', 'Pris i alt': 'Total', 'Rabat': 'Discount',
  'Instagram-karrusel': 'Instagram carousel', 'Instagram story-serie': 'Instagram Story series', 'Instagram reel': 'Instagram Reel', 'Instagram-opslag': 'Instagram post',
  'TikTok-video': 'TikTok video', 'Brugsrettigheder (organisk)': 'Usage rights (organic)', 'Whitelisting / annoncer': 'Whitelisting / paid ads', 'Event / deltagelse': 'Event / appearance',
  'Produktion af content (uden opslag)': 'Content production (no posting)', 'stk.': 'pcs.', 'Vis flere': 'Show more', 'Delt af Limestudio · tallene opdateres automatisk': 'Shared by Limestudio · numbers update automatically',
};
// Content-tilbud (kun hvis Limestudio har valgt at vise det på linket)
const money = (n, cur) => { if (n === null || n === undefined) return '–'; const x = Number(n).toLocaleString(lang() === 'en' ? 'en-GB' : 'da-DK', { maximumFractionDigits: 2 }); return cur === 'EUR' ? '€' + x : lang() === 'en' ? 'DKK ' + x : x + ' kr.'; };
function offer() {
  const o = D.offer; if (!o || !(o.lines || []).length) return '';
  const sum = o.lines.reduce((x, l) => x + (l.price || 0) * (l.qty || 1), 0);
  const pk = o.package !== null && o.package !== undefined ? o.package : null;
  return `<section class="stack" style="gap:12px;max-width:720px"><h2>${t('Tilbud')}${D.brand ? ` <span class="muted" style="font-size:14px">· ${esc(D.brand)}</span>` : ''}</h2><div class="list" style="border-top:1px solid #000;margin-top:0">
    ${o.lines.map((l) => `<div style="font-size:15px"><span>${l.qty} × ${esc(t(l.type))}</span><span class="num">${l.price !== null && l.price !== undefined ? money(l.price * l.qty, o.currency) : ''}</span></div>`).join('')}
    ${pk !== null && sum && pk !== sum ? `<div style="font-size:15px"><span class="muted">${t('Listepris')}</span><span class="num muted" style="text-decoration:line-through">${money(sum, o.currency)}</span></div>
      ${pk < sum ? `<div style="font-size:15px"><span class="muted">${t('Rabat')}${o.pct ? ` (${String(o.pct).replace('.', lang() === 'en' ? '.' : ',')} %)` : ''}</span><span class="num muted">−${money(Math.round((sum - pk) * 100) / 100, o.currency)}</span></div>` : ''}` : ''}
    <div style="font-size:17px"><span><b style="font-weight:500">${t(pk !== null ? 'Pakkepris' : 'Pris i alt')}</b></span><span class="num"><b style="font-weight:500">${money(pk !== null ? pk : sum, o.currency)}</b></span></div></div>
    ${o.terms ? `<p class="muted" style="font-size:14px;white-space:pre-line">${esc(o.terms)}</p>` : ''}</section>`;
}
const LEVEL = { kampagne: 'Kampagne', profil: 'Hele profilen', mediekit: 'Mediekit' };

function totals(list) {
  const r = { reach: 0, views: 0, inter: 0, saved: 0, shares: 0 };
  for (const m of list) { r.reach += m.reach || 0; r.views += m.views || 0; r.inter += (m.kind === 'story' ? m.interactions : m.engagement) || 0; r.saved += m.saved || 0; r.shares += m.shares || 0; }
  return r;
}
const kpi = (label, value, sub = '') => `<div class="kpi"><span class="cap">${label}</span><b>${value}</b><span class="muted" style="color:var(--mid)">${sub}</span></div>`;
const filters = () => `<div class="row">${['Alle', 'Opslag', 'Reel', 'Story'].map((f) => `<button type="button" class="pill ${filter === f ? 'on' : ''}" data-filter="${f}">${t(f === 'Reel' ? 'Reels' : f === 'Story' ? 'Stories' : f)}</button>`).join('')}</div>`;

function chrome() {
  document.getElementById('lvl').innerHTML = `<span class="cap" style="margin-right:12px">${D ? t(LEVEL[D.level]) : ''}</span>` +
    ['da', 'en'].map((l) => `<button type="button" class="pill ${lang() === l ? 'on' : ''}" data-lang="${l}" style="min-height:32px;padding:0 10px" aria-label="${l === 'da' ? 'Dansk' : 'English'}">${l.toUpperCase()}</button>`).join(' ');
  const foot = document.getElementById('foot');
  if (foot) foot.textContent = t('Delt af Limestudio · tallene opdateres automatisk');
}

function render() {
  chrome();
  const p = D.profile;
  const name = esc(p.name || p.username);
  document.title = `${p.name || p.username}${D.brand ? ' × ' + D.brand : ''} · Limestudio`;
  const all = items(D).sort((a, b) => String(b.when).localeCompare(String(a.when)));
  const shown = filter === 'Alle' ? all : all.filter((m) => kindOf(m) === filter);
  const head = `<section class="head"><div class="stack"><span class="cap">${t('Delt af Limestudio')} · ${t(LEVEL[D.level])}</span>
    <h1>${name}${D.brand ? ` × <em style="font-style:italic;color:var(--mid)">${esc(D.brand)}</em>` : ''}</h1>
    <span class="muted">@${esc(p.username)} · ${fmt(p.followers)} ${t('følgere')}</span></div></section>`;

  if (D.level === 'kampagne') {
    const s = totals(all);
    const avg = all.length ? all.reduce((x, m) => x + (er(m) || 0), 0) / all.length : null;
    view.innerHTML = head + offer() + `<section class="kpis">${kpi(t('Rækkevidde'), fmt(s.reach), t('Samlet for kampagnen'))}${kpi(t('Visninger'), fmt(s.views))}${kpi(t('Interaktioner'), fmt(s.inter))}${kpi(t('Gemt og delt'), fmt(s.saved + s.shares))}${kpi(t('Engagement'), pct(avg), t('Gns. af rækkevidden'))}</section>
      <section class="stack" style="gap:14px"><div class="head"><h2>${t('Kampagnens indhold')} <span class="muted" style="font-size:14px">· ${all.length}</span></h2></div>${contentTable(all)}</section>
      ${all.some((m) => m.kind === 'media') ? `<section class="stack" style="gap:12px"><h2>${t('Opslag')}</h2>${grid(all.filter((m) => m.kind === 'media'))}</section>` : ''}`;
    return;
  }
  if (D.level === 'mediekit') {
    const s = sums(D.daily, 30);
    const feat = D.featured || [];
    const top = (feat.length ? feat.map((id) => (D.media || []).find((m) => m.id === id)).filter(Boolean) : [...(D.media || [])].sort((a, b) => (b.reach || 0) - (a.reach || 0)).slice(0, 6)).map((m) => ({ ...m, kind: 'media', when: m.ts || m.date }));
    view.innerHTML = `<section class="head"><div class="stack" style="gap:10px"><span class="cap">${t('Mediekit · live tal')}</span><h1>${name}</h1>
        <span class="muted">@${esc(p.username)}</span><p style="max-width:60ch;white-space:pre-line;font-size:17px">${esc(unent(p.bio || ''))}</p></div></section>${offer()}
      <section class="kpis">${kpi(t('Følgere'), fmt(p.followers), `+${fmt(s.newf)} ${t('på 30 dage')}`)}${kpi(t('Rækkevidde 30 dage'), fmt(s.reach))}${kpi(t('Visninger 30 dage'), fmt(s.views))}${kpi(t('Interaktioner 30 dage'), fmt(s.interactions))}</section>
      <section class="split"><div class="big stack" style="gap:12px"><h2>${t('Publikum')}</h2>${audience(D.audience)}</div>
        ${D.rates && D.rates.length ? `<div class="side stack" style="gap:12px"><h2>${t('Priser')}</h2><div class="list" style="border-top:1px solid #000">${D.rates.filter((r) => r.price).map((r) => `<div><span>${esc(r.label)}</span><span class="num">${esc(r.price)}</span></div>`).join('')}</div></div>` : ''}</section>
      <section class="stack" style="gap:12px"><h2>${t('Udvalgt indhold')}</h2>${grid(top)}</section>
      <section class="row" style="justify-content:space-between;border-top:1px solid #000;padding-top:18px"><span class="cap">${t('Samarbejde')}</span><a class="btn lime" href="mailto:sd@limestudio.dk?subject=${encodeURIComponent((lang() === 'en' ? 'Collaboration with ' : 'Samarbejde med ') + (p.name || p.username))}">${t('Kontakt Limestudio')}</a></section>`;
    return;
  }
  // Hele profilen
  const s = sums(D.daily, 30);
  const media = (D.media || []).map((m) => ({ ...m, kind: 'media', when: m.ts || m.date }));
  view.innerHTML = head + offer() + `<section class="kpis">${kpi(t('Følgere'), fmt(p.followers), `+${fmt(s.newf)} ${t('på 30 dage')}`)}${kpi(t('Rækkevidde 30 dage'), fmt(s.reach))}${kpi(t('Visninger 30 dage'), fmt(s.views))}${kpi(t('Interaktioner 30 dage'), fmt(s.interactions))}</section>
    <section class="stack" style="gap:16px"><h2>${t('Profil')}</h2>${rings(D.stories || [])}${grid(media.slice(0, shownGrid))}
      ${media.length > shownGrid ? `<div><button type="button" class="btn" data-more="1">${t('Vis flere')} (${media.length - shownGrid})</button></div>` : ''}
      <p class="muted" style="font-size:13px">${t('Hold musen over et opslag for at se tallene.')}</p></section>
    <section class="split"><div class="big stack" style="gap:12px"><h2>${t('Følgere')}</h2>${chart(followerSeries(D.daily, p.followers, 30))}</div><div class="side stack" style="gap:14px"><h2>${t('Publikum')}</h2>${audience(D.audience)}</div></section>
    <section class="stack" style="gap:14px"><div class="head"><h2>${t('Alt indhold')} <span class="muted" style="font-size:14px">· ${shown.length}</span></h2>${filters()}</div>${contentTable(shown)}</section>`;
}

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-more]')) { shownGrid += 12; render(); return; }
  const b = e.target.closest('[data-filter]');
  if (b) { filter = b.dataset.filter; render(); return; }
  const l = e.target.closest('[data-lang]');
  if (l) { setLang(l.dataset.lang, EN_BRAND); try { localStorage.setItem('ls_lang', l.dataset.lang); } catch {} if (D) render(); else chrome(); }
});

// Sprog: brandets eget valg (gemt i browseren) > linkets sprog > dansk
let saved = null; try { saved = localStorage.getItem('ls_lang'); } catch {}
setLang(saved || 'da', EN_BRAND);
fetch('/api/public/share/' + encodeURIComponent(token)).then(async (r) => {
  const j = await r.json();
  if (!saved && j.lang) setLang(j.lang, EN_BRAND);
  if (!r.ok) { chrome(); view.innerHTML = `<div class="stack"><span class="cap">Limestudio</span><h1>${esc(t(j.error || 'Linket virker ikke'))}</h1><p class="muted">${t('Kontakt')} <a href="mailto:sd@limestudio.dk">sd@limestudio.dk</a> ${t('for et nyt link.')}</p></div>`; return; }
  D = j; render();
}).catch(() => { chrome(); view.innerHTML = `<p class="notice">${t('Kunne ikke hente data. Prøv igen om lidt.')}</p>`; });
