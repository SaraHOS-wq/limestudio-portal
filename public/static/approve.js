// Kundelink: kunden ser kun det content, Limestudio har delt, og kan kommentere eller godkende (dansk eller engelsk pr. link)
(() => {
  const { esc, preview, mediaType, driveMedia } = window.LS;
  const token = location.pathname.split('/').filter(Boolean).pop();
  const API = '/api/public/apv/' + encodeURIComponent(token);
  const v = document.getElementById('view');
  let D = null, EN = false;
  const T = (da, en) => (EN ? en : da);
  const nameKey = 'ls_apv_name';
  const getName = () => { try { return localStorage.getItem(nameKey) || ''; } catch (_) { return ''; } };
  const dt = (iso) => new Date(iso).toLocaleString(EN ? 'en-GB' : 'da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const toast = (t) => { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 2600); };
  const role = (r) => ({ Limestudio: 'Limestudio', Talent: 'Creator' })[r] || '';
  const kind = (k) => (EN ? { Reel: 'Video', Karrusel: 'Carousel', Stories: 'Stories', LinkedIn: 'LinkedIn post', Opslag: 'Post' } : { Reel: 'Video', Karrusel: 'Karrusel', Stories: 'Stories', LinkedIn: 'LinkedIn-opslag', Opslag: 'Opslag' })[k] || k;
  const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1).replace('.', EN ? '.' : ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const item = (x) => {
    const furl = (f, dl) => `${API}/f/${encodeURIComponent(x.task)}/${encodeURIComponent(f.f)}${dl ? '?dl' : ''}`;
    const media = [...x.files.map((f) => ({ url: furl(f) + (mediaType(f) === 'image' ? '?w=1080' : ''), type: mediaType(f), name: f.name })), ...(x.drive || []).map(driveMedia)];
    const cs = x.cstatus;
    return `<section class="apv-item" id="i-${esc(x.task)}"><div class="pvwrap">${preview({ format: x.format, name: D.creator, handle: D.handle || D.creator, caption: x.caption, gen: x.gen, media, lang: EN ? 'en' : 'da' })}</div>
      <div class="apv-side"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><span class="cap">${esc(kind(x.kind))}</span>${cs ? `<span class="tag ${cs.status === 'godkendt' ? 'on' : 'warn'}">${cs.status === 'godkendt' ? T('Godkendt', 'Approved') : T('Rettelser ønsket', 'Changes requested')} ${T('af', 'by')} ${esc(cs.who)}</span>` : `<span class="tag">${T('Afventer jeres svar', 'Awaiting your feedback')}</span>`}</div>
        <h2>${esc(EN ? x.title.replace(/^Karrusel/, 'Carousel') : x.title)}</h2>
        ${x.files.length || (x.drive || []).length ? `<div class="apv-files">${x.files.map((f) => `<a href="${furl(f, true)}">↓ ${esc(f.name)} <span class="muted">${size(f.size)}</span></a>`).join('')}${(x.drive || []).map((d) => `<a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">Google Drive · ${esc(d.name)}</a>`).join('')}</div><span class="muted" style="font-size:12px">${T('Hent filerne i original kvalitet', 'Download the files in original quality')}</span>` : ''}
        ${x.format !== 'ig' && x.caption ? `<details><summary class="muted" style="font-size:13px">${T('Se opslagsteksten', 'See the caption')}</summary><p style="white-space:pre-wrap;font-size:14px;margin-top:6px">${esc(x.caption)}</p></details>` : ''}
        <span class="cap" style="margin-top:6px">${T('Kommentarer', 'Comments')}</span>
        ${(x.comments || []).length ? `<div class="coms">${x.comments.map((k) => `<div class="com ${k.role === 'Kunde' ? 'kunde' : ''}"><span class="muted" style="font-size:12px"><b>${esc(k.who)}</b>${role(k.role) && role(k.role) !== k.who ? ' · ' + role(k.role) : ''} · ${dt(k.at)}</span><span>${esc(k.text)}</span></div>`).join('')}</div>` : `<p class="muted" style="font-size:14px">${T('Ingen kommentarer endnu.', 'No comments yet.')}</p>`}
        <form class="stack" style="gap:8px" data-task="${esc(x.task)}"><input name="n" placeholder="${T('Dit navn', 'Your name')}" autocomplete="name" value="${esc(getName())}" required minlength="2" maxlength="80">
          <textarea name="t" rows="3" placeholder="${T('Skriv en kommentar, fx hvad der skal ændres …', 'Write a comment, e.g. what should be changed …')}" maxlength="2000"></textarea>
          <div class="row" style="gap:8px;flex-wrap:wrap"><button type="submit" class="btn" value="kommentar">${T('Send kommentar', 'Send comment')}</button><span style="flex:1"></span><button type="submit" class="btn" value="ret">${T('Ønsker rettelser', 'Request changes')}</button><button type="submit" class="btn lime" value="godkend">${T('Godkend', 'Approve')}</button></div></form></div></section>`;
  };
  const render = () => {
    document.documentElement.lang = EN ? 'en' : 'da';
    const sub = document.querySelector('header.top .muted'); if (sub) sub.textContent = T('Content til godkendelse', 'Content for approval');
    const foot = document.querySelector('footer span'); if (foot) foot.textContent = T('Delt af Limestudio · kun til godkendelse, må ikke deles videre', 'Shared by Limestudio · for approval only, please do not share');
    v.innerHTML = `<div class="stack" style="gap:6px"><span class="cap">${T('Til godkendelse · via Limestudio', 'For approval · via Limestudio')}</span><h1>${esc(D.brand)}${D.creator ? ` × <em style="font-style:italic;color:var(--mid)">${esc(D.creator)}</em>` : ''}</h1>
      ${EN ? '' : `<span class="muted">${esc(D.title || '')}</span>`}<p style="max-width:62ch;font-size:15px">${EN ? `Here is the content that is ready for you. Leave a comment under each post, or press “Approve”. Limestudio and ${esc(D.creator || 'the creator')} are notified right away.` : `Her er det content, der er klar til jer. Skriv en kommentar direkte under hvert opslag, eller tryk “Godkend”. Limestudio og ${esc(D.creator || 'creatoren')} får besked med det samme.`}</p></div>
      ${D.items.length ? D.items.map(item).join('') : `<p class="notice">${T('Der er ikke delt noget content endnu. Kig forbi igen senere.', 'No content has been shared yet. Please check back later.')}</p>`}`;
  };
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-task]'); if (!f) return;
    e.preventDefault();
    const act = (e.submitter && e.submitter.value) || 'kommentar', fd = new FormData(f), name = String(fd.get('n') || '').trim(), text = String(fd.get('t') || '').trim();
    if (act !== 'godkend' && !text) return toast(act === 'ret' ? T('Skriv hvad der skal rettes', 'Please describe what should be changed') : T('Skriv en kommentar', 'Please write a comment'));
    if (act === 'godkend' && !confirm(T('Godkend dette content?', 'Approve this content?'))) return;
    try { localStorage.setItem(nameKey, name); } catch (_) {}
    [...f.querySelectorAll('button')].forEach((b) => { b.disabled = true; });
    try { const r = await fetch(`${API}/c/${encodeURIComponent(f.dataset.task)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, text, act }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || T('Noget gik galt', 'Something went wrong'));
      const x = D.items.find((i) => i.task === j.item.task); Object.assign(x, j.item);
      document.getElementById('i-' + x.task).outerHTML = item(x);
      toast(act === 'godkend' ? T('Tak – det er godkendt', 'Thank you – it is approved') : act === 'ret' ? T('Tak – Limestudio har fået besked', 'Thank you – Limestudio has been notified') : T('Kommentaren er sendt', 'Your comment has been sent'));
    } catch (err) { toast(err.message); [...f.querySelectorAll('button')].forEach((b) => { b.disabled = false; }); }
  });
  fetch(API).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Linket virker ikke / This link does not work'); D = j; EN = j.lang === 'en'; document.title = `${j.brand} · ${T('Content til godkendelse', 'Content for approval')} · Limestudio`; render(); })
    .catch((err) => { v.innerHTML = `<div class="stack"><span class="cap">Limestudio</span><h1>${T('Linket virker ikke', 'This link does not work')}</h1></div><p class="notice">${esc(err.message)}</p>`; });
})();
