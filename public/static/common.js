// Fælles visninger til portalen og brand-links.
window.LS = (() => {
  // Sprog: dansk (standard) eller engelsk. t('dansk tekst') giver den engelske udgave, når sproget er 'en'.
  let LANG = 'da';
  const EN = {
    'Kurven bygges op, efterhånden som portalen gemmer tal hver dag.': 'The chart builds up as the portal stores numbers every day.',
    'Følgere over tid': 'Followers over time',
    'Publikum vises, når Instagram har nok følgere at måle på (mindst 100).': 'Audience is shown once Instagram has enough followers to measure (at least 100).',
    'Alder': 'Age', 'Kvinder': 'Women', 'Mænd': 'Men', 'Uoplyst': 'Unknown', 'Byer': 'Cities',
    'Intet indhold i perioden.': 'No content in this period.', 'Ingen opslag endnu.': 'No posts yet.',
    'svar': 'replies', 'delinger': 'shares', 'forlod': 'exits', 'gemt': 'saved', 'delt': 'shared', 'gns.': 'avg.', 'sek': 'sec',
    'Indhold': 'Content', 'Dato': 'Date', 'Rækkevidde': 'Reach', 'Visninger': 'Views', 'Interaktioner': 'Interactions', 'Detaljer': 'Details',
    'Engagement': 'Engagement', 'Likes': 'Likes', 'Kommentarer': 'Comments', 'Gemt': 'Saved', 'Delt': 'Shared', 'Svar': 'Replies', 'Forlod': 'Exits',
    'Karrusel': 'Carousel', 'Billede': 'Image', 'Video': 'Video', 'Reel': 'Reel', 'Story': 'Story', 'Opslag': 'Posts',
    'Stories vises her, når portalen har gemt nogen. De gemmes to gange i døgnet.': 'Stories appear here once the portal has saved some. They are saved twice a day.',
  };
  const t = (s) => (LANG === 'en' && EN[s]) || s;
  const setLang = (l, extra) => { LANG = l === 'en' ? 'en' : 'da'; if (extra) Object.assign(EN, extra); document.documentElement.lang = LANG; };
  const lang = () => LANG;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const unent = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const fmt = (n) => {
    if (n === null || n === undefined || isNaN(n)) return '–';
    const a = Math.abs(n);
    const dec = (x) => (LANG === 'en' ? x : x.replace('.', ','));
    if (a >= 1e6) return dec((n / 1e6).toFixed(1)) + (LANG === 'en' ? 'M' : ' mio.');
    if (a >= 1e4) return dec((n / 1e3).toFixed(1)) + 'K';
    return Math.round(n).toLocaleString(LANG === 'en' ? 'en-GB' : 'da-DK');
  };
  const pct = (x) => (x === null || x === undefined || !isFinite(x) ? '–' : (LANG === 'en' ? (x * 100).toFixed(1) + '%' : (x * 100).toFixed(1).replace('.', ',') + ' %'));
  const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const day = (s) => { if (!s) return ''; const d = new Date(s.length <= 10 ? s + 'T12:00:00Z' : s); return LANG === 'en' ? `${d.getDate()} ${MONTHS_EN[d.getMonth()]}` : `${d.getDate()}. ${MONTHS[d.getMonth()]}`; };
  const isoDay = (off) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + off); return d.toISOString().slice(0, 10); };

  const kindOf = (m) => {
    if (m.kind === 'story') return 'Story';
    if (m.product === 'REELS' || m.type === 'REELS' || m.type === 'REEL') return 'Reel';
    return 'Opslag';
  };
  const label = (m) => t(m.kind === 'story' ? 'Story' : kindOf(m) === 'Reel' ? 'Reel' : m.type === 'CAROUSEL_ALBUM' ? 'Karrusel' : m.type === 'VIDEO' ? 'Video' : 'Billede');
  const img = (m) => (m.kind === 'story' ? m.thumb : (m.type === 'VIDEO' || kindOf(m) === 'Reel' ? m.thumb || m.url : m.url || m.thumb)) || '';
  const er = (m) => (m.reach ? (m.kind === 'story' ? (m.interactions || 0) : (m.engagement || 0)) / m.reach : null);

  // Samler opslag og stories i én liste
  const items = (data) => [
    ...(data.media || []).map((m) => ({ ...m, kind: 'media', when: m.ts || m.date })),
    ...(data.stories || []).map((s) => ({ ...s, kind: 'story', when: s.ts })),
  ];

  // Følgere over tid: rigtige daglige målinger, ellers regnet baglæns fra nye følgere pr. dag
  function followerSeries(daily, now, days) {
    const by = Object.fromEntries((daily || []).map((d) => [d.date, d]));
    const out = [];
    let f = now ?? null;
    for (let i = 0; i <= days; i++) {
      const date = isoDay(-i);
      const d = by[date];
      if (d && d.followers) f = d.followers;
      out.push({ date, v: f });
      if (f !== null && d && d.new_followers) f -= d.new_followers;
    }
    return out.reverse().filter((p) => p.v !== null);
  }
  function sums(daily, days) {
    const from = isoDay(-days);
    const r = { reach: 0, views: 0, interactions: 0, newf: 0 };
    for (const d of daily || []) if (d.date > from) { r.reach += d.reach || 0; r.views += d.views || 0; r.interactions += d.interactions || 0; r.newf += d.new_followers || 0; }
    return r;
  }
  function chart(series) {
    if (series.length < 2) return `<p class="empty">${t('Kurven bygges op, efterhånden som portalen gemmer tal hver dag.')}</p>`;
    const vs = series.map((p) => p.v), min = Math.min(...vs), max = Math.max(...vs);
    const pts = series.map((p, i) => [Math.round((i / (series.length - 1)) * 600), Math.round(185 - ((p.v - min) / (max - min || 1)) * 160)]);
    const line = pts.map((p) => p.join(',')).join(' ');
    return `<svg class="chart" viewBox="0 0 600 200" preserveAspectRatio="none" role="img" aria-label="${t('Følgere over tid')}">
      <line x1="0" y1="50" x2="600" y2="50" stroke="#eee"/><line x1="0" y1="100" x2="600" y2="100" stroke="#eee"/><line x1="0" y1="150" x2="600" y2="150" stroke="#eee"/>
      <polyline points="0,200 ${line} 600,200" fill="#eef7dd" stroke="none"/><polyline points="${line}" fill="none" stroke="#000" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>
      <div class="row muted" style="justify-content:space-between;font-size:12px"><span>${day(series[0].date)} · ${fmt(series[0].v)}</span><span>${day(series[series.length - 1].date)} · ${fmt(series[series.length - 1].v)}</span></div>`;
  }

  function audience(aud) {
    if (!aud || !aud.length) return `<p class="empty">${t('Publikum vises, når Instagram har nok følgere at måle på (mindst 100).')}</p>`;
    const ga = aud.filter((a) => a.dim === 'gender_age');
    const total = ga.reduce((s, a) => s + a.size, 0) || 1;
    const ages = {}, gender = { F: 0, M: 0, U: 0 };
    for (const a of ga) { const [g, age] = a.name.split('.'); ages[age] = (ages[age] || 0) + a.size; gender[g] = (gender[g] || 0) + a.size; }
    const order = ['13-17', '18-24', '25-34', '35-44', '45-54', '55-64', '65+'];
    const bars = order.filter((k) => ages[k]).map((k) => {
      const p = ages[k] / total;
      return `<div class="bar"><span>${k.replace('-', '–')}</span><i><em style="width:${Math.max(2, p * 100 / 0.6).toFixed(0)}%;max-width:100%"></em></i><span class="r">${Math.round(p * 100)}${LANG === 'en' ? '%' : ' %'}</span></div>`;
    }).join('');
    const cities = aud.filter((a) => a.dim === 'city').slice(0, 5);
    const ctotal = cities.length ? aud.filter((a) => a.dim === 'city').reduce((s, a) => s + a.size, 0) : 1;
    return `<div class="bars"><span class="cap">${t('Alder')}</span>${bars}</div>
      <p class="muted" style="font-size:13px;margin-top:10px">${t('Kvinder')} ${Math.round(gender.F / total * 100)} % · ${t('Mænd')} ${Math.round(gender.M / total * 100)} % · ${t('Uoplyst')} ${Math.round((gender.U || 0) / total * 100)} %</p>
      ${cities.length ? `<div style="margin-top:16px"><span class="cap">${t('Byer')}</span><div class="list">${cities.map((c) => `<div><span>${esc(c.name.split(',')[0])}</span><span class="num">${Math.round(c.size / ctotal * 100)} %</span></div>`).join('')}</div></div>` : ''}`;
  }

  function contentTable(list) {
    if (!list.length) return `<p class="empty">${t('Intet indhold i perioden.')}</p>`;
    const rows = list.map((m) => {
      const isS = m.kind === 'story';
      const detail = isS
        ? [m.replies ? `${fmt(m.replies)} ${t('svar')}` : '', m.shares ? `${fmt(m.shares)} ${t('delinger')}` : '', m.exits ? `${fmt(m.exits)} ${t('forlod')}` : ''].filter(Boolean).join(' · ')
        : [m.saved ? `${fmt(m.saved)} ${t('gemt')}` : '', m.shares ? `${fmt(m.shares)} ${t('delt')}` : '', m.avg_watch ? `${t('gns.')} ${LANG === 'en' ? (m.avg_watch / 1000).toFixed(1) : (m.avg_watch / 1000).toFixed(1).replace('.', ',')} ${t('sek')}` : ''].filter(Boolean).join(' · ');
      const src = img(m);
      const cap = isS ? 'Story' : unent(m.caption || '').split('\n')[0];
      const link = m.permalink ? `<a href="${esc(m.permalink)}" target="_blank" rel="noopener" style="text-decoration:none">` : '<span>';
      return `<tr>
        <td>${link}<span class="cell">${src ? `<img class="thumb" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">` : '<span class="thumb"></span>'}
          <span class="stack" style="gap:3px"><span class="cap2">${esc(cap) || '–'}</span><span><span class="tag">${label(m)}</span></span></span></span>${m.permalink ? '</a>' : '</span>'}</td>
        <td class="muted" style="white-space:nowrap">${day(m.when)}</td>
        <td class="r">${fmt(m.reach)}</td><td class="r">${fmt(m.views)}</td>
        <td class="r">${fmt(isS ? m.interactions : m.engagement)}</td>
        <td class="muted" style="font-size:12px">${esc(detail) || '–'}</td>
        <td class="r">${pct(er(m))}</td></tr>`;
    }).join('');
    return `<div class="tablewrap"><table><thead><tr><th>${t('Indhold')}</th><th>${t('Dato')}</th><th class="r">${t('Rækkevidde')}</th><th class="r">${t('Visninger')}</th><th class="r">${t('Interaktioner')}</th><th>${t('Detaljer')}</th><th class="r">${t('Engagement')}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function grid(media) {
    if (!media.length) return `<p class="empty">${t('Ingen opslag endnu.')}</p>`;
    return `<div class="grid">${media.map((m) => {
      const src = img(m);
      // Instagrams billedlinks udløber efter nogle uger; opslagets eget /media/-link virker altid
      const fb = /^https:\/\/www\.instagram\.com\/(p|reel)\/[^/]+\/$/.test(m.permalink || '') ? m.permalink + 'media/?size=l' : '';
      return `<a class="tile" href="${esc(m.permalink || '#')}" target="_blank" rel="noopener" aria-label="${esc(unent(m.caption || '').slice(0, 80))}">
        ${src || fb ? `<img src="${esc(src || fb)}" data-fb="${esc(fb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="if(this.dataset.fb&&this.src!==this.dataset.fb){this.src=this.dataset.fb}else{this.style.visibility='hidden'}">` : ''}
        ${kindOf(m) === 'Reel' ? `<span class="badge">${t('Reel')}</span>` : m.type === 'CAROUSEL_ALBUM' ? `<span class="badge">${t('Karrusel')}</span>` : ''}
        <span class="ov"><span style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#bdbdbd">${label(m)} · ${day(m.when || m.date)}</span>
          <span class="cap2" style="font-size:13px">${esc(unent(m.caption || '').split('\n')[0])}</span>
          <dl><dt>${t('Rækkevidde')}</dt><dd>${fmt(m.reach)}</dd><dt>${t('Visninger')}</dt><dd>${fmt(m.views)}</dd><dt>${t('Likes')}</dt><dd>${fmt(m.likes)}</dd><dt>${t('Kommentarer')}</dt><dd>${fmt(m.comments)}</dd><dt>${t('Gemt')}</dt><dd>${fmt(m.saved)}</dd><dt>${t('Delt')}</dt><dd>${fmt(m.shares)}</dd><dt>${t('Engagement')}</dt><dd class="lime">${pct(er(m))}</dd></dl>
        </span></a>`;
    }).join('')}</div>`;
  }

  function rings(stories) {
    if (!stories.length) return `<p class="muted" style="font-size:13px">${t('Stories vises her, når portalen har gemt nogen. De gemmes to gange i døgnet.')}</p>`;
    return `<div class="rings">${stories.slice(0, 20).map((s) => `<div class="ring" tabindex="0">
      <span class="o">${s.thumb ? `<img src="${esc(s.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">` : '<span></span>'}</span>
      <span style="font-size:11px">${day(s.ts)}</span>
      <span class="tip">${t('Rækkevidde')} ${fmt(s.reach)}<br>${t('Visninger')} ${fmt(s.views)}<br>${t('Svar')} ${fmt(s.replies)} · ${t('Delt')} ${fmt(s.shares)}${s.exits ? `<br>${t('Forlod')} ${fmt(s.exits)}` : ''}</span></div>`).join('')}</div>`;
  }

  // Forhåndsvisning af content: Instagram-opslag, LinkedIn-opslag eller storyline (bruges i portalen og på kundelinket)
  // o = { format, name, handle, caption, gen: { linkedin, story:[{text, media}] }, media: [{ url, type: 'image'|'video'|'drive'|'file', name, open }] }
  function preview(o) {
    const fmt = o.format || 'ig', media = o.media || [], name = o.name || 'Creator', handle = (o.handle || name).replace(/^@/, '');
    const L = (da, en) => (o.lang === 'en' ? en : da);
    const av = `<span class="pv-av">${esc((name.match(/\b\p{L}/gu) || ['?']).slice(0, 2).join('').toUpperCase())}</span>`;
    const one = (m, cls = '') => !m ? `<div class="pv-ph ${cls}">${L('Intet billede endnu', 'No image yet')}</div>`
      : m.type === 'video' ? `<video class="${cls}" src="${esc(m.url)}#t=0.1" controls playsinline preload="metadata"></video>`
      : m.type === 'image' ? `<img class="${cls}" src="${esc(m.url)}" alt="${esc(m.name || '')}" loading="lazy">`
      : m.type === 'drive' ? `<a class="pv-ph pv-drive ${cls}" href="${esc(m.open || m.url)}" target="_blank" rel="noopener noreferrer">${m.thumb ? `<img src="${esc(m.thumb)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span>Google Drive<br><b>${esc(m.name || L('Åbn filen', 'Open file'))}</b></span></a>`
      : `<a class="pv-ph ${cls}" href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.name || 'Fil')}</a>`;
    const text = (s) => esc(String(s || '')).replace(/(#[\p{L}\p{N}_]+|@[\w.]+)/gu, '<span class="pv-tag">$1</span>').replace(/\n/g, '<br>');
    if (fmt === 'linkedin') {
      const body = (o.gen && o.gen.linkedin) || o.caption || '';
      const grid = media.length > 1 ? `<div class="pv-li-grid n${Math.min(media.length, 4)}">${media.slice(0, 4).map((m, i) => `<div>${one(m)}${i === 3 && media.length > 4 ? `<span class="pv-more">+${media.length - 4}</span>` : ''}</div>`).join('')}</div>` : `<div class="pv-li-one">${one(media[0])}</div>`;
      return `<div class="pv pv-li"><div class="pv-li-head">${av}<span><b>${esc(name)}</b><small>Creator · ${L('1 t', '1h')} · 🌐</small></span><span class="pv-follow">${L('+ Følg', '+ Follow')}</span></div>
        <div class="pv-li-text">${text(body) || L('<span class="muted">Ingen tekst endnu – tryk “Generér opslag”.</span>', '<span class="muted">No text yet.</span>')}</div>${grid}
        <div class="pv-li-bar"><span>👍 <em>${L('Synes godt om', 'Like')}</em></span><span>💬 <em>${L('Kommentér', 'Comment')}</em></span><span>🔁 <em>${L('Del', 'Repost')}</em></span><span>➤ <em>Send</em></span></div></div>`;
    }
    if (fmt === 'story') {
      const st = (o.gen && o.gen.story && o.gen.story.length) ? o.gen.story : (media.length ? media.map((_, i) => ({ text: i === 0 ? String(o.caption || '').split(/\n/)[0].slice(0, 120) : '', media: i })) : [{ text: String(o.caption || '').slice(0, 120), media: null }]);
      return `<div class="pv pv-story">${st.map((f, i) => `<div class="pv-frame"><div class="pv-bars">${st.map((_, j) => `<i class="${j <= i ? 'on' : ''}"></i>`).join('')}</div>
        <div class="pv-sh">${av}<b>${esc(handle)}</b><small>${i + 1}/${st.length}</small></div>${f.media !== null && media[f.media] ? one(media[f.media], 'pv-bg') : '<div class="pv-bg pv-empty"></div>'}
        ${f.text ? `<div class="pv-stext">${text(f.text)}</div>` : ''}</div>`).join('')}</div>`;
    }
    return `<div class="pv pv-ig"><div class="pv-ig-head">${av}<span><b>${esc(handle)}</b><small>${L('Betalt partnerskab', 'Paid partnership')}</small></span><span>···</span></div>
      <div class="pv-ig-media">${media.length ? media.map((m) => `<div class="pv-slide">${one(m)}</div>`).join('') : one(null)}</div>
      ${media.length > 1 ? `<div class="pv-dots">${media.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
      <div class="pv-ig-acts"><span>♡</span><span>💬</span><span>➤</span><span style="flex:1"></span><span>🔖</span></div>
      <div class="pv-ig-text"><b>${esc(handle)}</b> ${text(o.caption) || L('<span class="muted">Ingen tekst endnu.</span>', '<span class="muted">No caption yet.</span>')}</div></div>`;
  }
  // Google Drive-link → id til forhåndsvisning
  const driveId = (u) => { const m = String(u || '').match(/\/d\/([\w-]{10,})|[?&]id=([\w-]{10,})/); return m ? m[1] || m[2] : null; };
  const driveMedia = (d) => { const id = driveId(d.url); return { type: 'drive', url: d.url, open: d.url, name: d.name, thumb: id ? `https://drive.google.com/thumbnail?id=${id}&sz=w1000` : '' }; };
  const mediaType = (f) => (/^video\//.test(f.type || '') || /\.(mp4|mov|m4v|webm)$/i.test(f.name || '') ? 'video' : /^image\/(jpeg|png|webp|gif|avif)/.test(f.type || '') || /\.(jpe?g|png|webp|gif|avif)$/i.test(f.name || '') ? 'image' : 'file');

  return { t, setLang, lang, esc, unent, fmt, pct, day, isoDay, kindOf, label, img, er, items, followerSeries, sums, chart, audience, contentTable, grid, rings, preview, driveId, driveMedia, mediaType };
})();
