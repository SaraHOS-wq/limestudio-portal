// Kundelink: kunden ser kun det content, Limestudio har delt, og kan kommentere eller godkende
(() => {
  const { esc, preview, mediaType, driveMedia } = window.LS;
  const token = location.pathname.split('/').filter(Boolean).pop();
  const API = '/api/public/apv/' + encodeURIComponent(token);
  const v = document.getElementById('view');
  let D = null;
  const nameKey = 'ls_apv_name';
  const getName = () => { try { return localStorage.getItem(nameKey) || ''; } catch (_) { return ''; } };
  const dt = (iso) => new Date(iso).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const toast = (t) => { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 2600); };
  const ROLE = { Kunde: '', Limestudio: 'Limestudio', Talent: 'Creator' };
  const KIND = { Reel: 'Video', Karrusel: 'Karrusel', Stories: 'Stories', LinkedIn: 'LinkedIn-opslag', Opslag: 'Opslag' };
  const item = (x) => {
    const furl = (f, dl) => `${API}/f/${encodeURIComponent(x.task)}/${encodeURIComponent(f.f)}${dl ? '?dl' : ''}`;
    const media = [...x.files.map((f) => ({ url: furl(f) + (mediaType(f) === 'image' ? '?w=1080' : ''), type: mediaType(f), name: f.name })), ...(x.drive || []).map(driveMedia)];
    const cs = x.cstatus;
    return `<section class="apv-item" id="i-${esc(x.task)}"><div class="pvwrap">${preview({ format: x.format, name: D.creator, handle: D.handle || D.creator, caption: x.caption, gen: x.gen, media })}</div>
      <div class="apv-side"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><span class="cap">${esc(KIND[x.kind] || x.kind)}</span>${cs ? `<span class="tag ${cs.status === 'godkendt' ? 'on' : 'warn'}">${cs.status === 'godkendt' ? 'Godkendt' : 'Rettelser ønsket'} af ${esc(cs.who)}</span>` : '<span class="tag">Afventer jeres svar</span>'}</div>
        <h2>${esc(x.title)}</h2>
        ${x.files.length || (x.drive || []).length ? `<div class="apv-files">${x.files.map((f) => `<a href="${furl(f, true)}">↓ ${esc(f.name)} <span class="muted">${f.size > 1048576 ? (f.size / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(f.size / 1024)) + ' KB'}</span></a>`).join('')}${(x.drive || []).map((d) => `<a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">Google Drive · ${esc(d.name)}</a>`).join('')}</div><span class="muted" style="font-size:12px">Hent filerne i original kvalitet</span>` : ''}
        ${x.format !== 'ig' && x.caption ? `<details><summary class="muted" style="font-size:13px">Se opslagsteksten</summary><p style="white-space:pre-wrap;font-size:14px;margin-top:6px">${esc(x.caption)}</p></details>` : ''}
        <span class="cap" style="margin-top:6px">Kommentarer</span>
        ${(x.comments || []).length ? `<div class="coms">${x.comments.map((k) => `<div class="com ${k.role === 'Kunde' ? 'kunde' : ''}"><span class="muted" style="font-size:12px"><b>${esc(k.who)}</b>${ROLE[k.role] && ROLE[k.role] !== k.who ? ' · ' + ROLE[k.role] : ''} · ${dt(k.at)}</span><span>${esc(k.text)}</span></div>`).join('')}</div>` : '<p class="muted" style="font-size:14px">Ingen kommentarer endnu.</p>'}
        <form class="stack" style="gap:8px" data-task="${esc(x.task)}"><input name="n" placeholder="Dit navn" autocomplete="name" value="${esc(getName())}" required minlength="2" maxlength="80">
          <textarea name="t" rows="3" placeholder="Skriv en kommentar, fx hvad der skal ændres …" maxlength="2000"></textarea>
          <div class="row" style="gap:8px;flex-wrap:wrap"><button type="submit" class="btn" value="kommentar">Send kommentar</button><span style="flex:1"></span><button type="submit" class="btn" value="ret">Ønsker rettelser</button><button type="submit" class="btn lime" value="godkend">Godkend</button></div></form></div></section>`;
  };
  const render = () => {
    v.innerHTML = `<div class="stack" style="gap:6px"><span class="cap">Til godkendelse · via Limestudio</span><h1>${esc(D.brand)}${D.creator ? ` × <em style="font-style:italic;color:var(--mid)">${esc(D.creator)}</em>` : ''}</h1>
      <span class="muted">${esc(D.title || '')}</span><p style="max-width:62ch;font-size:15px">Her er det content, der er klar til jer. Skriv en kommentar direkte under hvert opslag, eller tryk “Godkend”. Limestudio og ${esc(D.creator || 'creatoren')} får besked med det samme.</p></div>
      ${D.items.length ? D.items.map(item).join('') : '<p class="notice">Der er ikke delt noget content endnu. Kig forbi igen senere.</p>'}`;
  };
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-task]'); if (!f) return;
    e.preventDefault();
    const act = (e.submitter && e.submitter.value) || 'kommentar', fd = new FormData(f), name = String(fd.get('n') || '').trim(), text = String(fd.get('t') || '').trim();
    if (act !== 'godkend' && !text) return toast(act === 'ret' ? 'Skriv hvad der skal rettes' : 'Skriv en kommentar');
    if (act === 'godkend' && !confirm('Godkend dette content?')) return;
    try { localStorage.setItem(nameKey, name); } catch (_) {}
    [...f.querySelectorAll('button')].forEach((b) => { b.disabled = true; });
    try { const r = await fetch(`${API}/c/${encodeURIComponent(f.dataset.task)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, text, act }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Noget gik galt');
      const x = D.items.find((i) => i.task === j.item.task); Object.assign(x, j.item);
      document.getElementById('i-' + x.task).outerHTML = item(x);
      toast(act === 'godkend' ? 'Tak – det er godkendt' : act === 'ret' ? 'Tak – Limestudio har fået besked' : 'Kommentaren er sendt');
    } catch (err) { toast(err.message); [...f.querySelectorAll('button')].forEach((b) => { b.disabled = false; }); }
  });
  fetch(API).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Linket virker ikke'); D = j; document.title = `${j.brand} · Content til godkendelse · Limestudio`; render(); })
    .catch((err) => { v.innerHTML = `<div class="stack"><span class="cap">Limestudio</span><h1>Linket virker ikke</h1></div><p class="notice">${esc(err.message)}</p>`; });
})();
