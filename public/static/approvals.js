// Limestudio Portal – "Godkendelse": alt content til godkendelse samlet ét sted (Sara 24-12-2026).
// Admin ser alle kreatører og brands. En creator ser sit eget content. Øverst står det, man selv skal gøre noget ved.
window.LSApprove = (() => {
  const { esc } = window.LS;
  let C = null, D = null, F = 'mig', RET = null, busy = false;

  const isImg = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name);
  const isVid = (f) => /^video\//.test(f.type) || /\.(mp4|mov|webm)$/i.test(f.name);
  const ago = (iso) => { if (!iso) return ''; const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return m < 2 ? 'lige nu' : m < 60 ? `${m} min. siden` : m < 1440 ? `${Math.round(m / 60)} t. siden` : new Date(iso).toLocaleDateString('da-DK', { day: 'numeric', month: 'short' }); };
  const fileUrl = (x, f, w) => `${C.API}/files/${encodeURIComponent(x.profile)}/c/${encodeURIComponent(x.task)}/${encodeURIComponent(f.f)}?vis${w && isImg(f) ? '&w=' + w : ''}`;

  // Hvem skal gøre noget? Admin: godkende, sende til kunden, se kundens svar. Creator: lave/rette content og se kundens svar.
  const mine = (x) => (C.admin() ? x.stage === 'lime' || x.stage === 'klar' || x.newsKunde : x.stage === 'creator' || x.newsKunde);
  const STEPS = () => [
    ['mig', C.admin() ? 'Mangler dig' : 'Mangler dig', mine],
    ['creator', 'Hos kreatøren', (x) => x.stage === 'creator'],
    ['lime', 'Venter på Limestudio', (x) => x.stage === 'lime' || x.stage === 'klar'],
    ['kunde', 'Hos kunden', (x) => x.stage === 'kunde'],
    ['faerdig', 'Godkendt af kunden', (x) => x.stage === 'faerdig'],
  ];

  function statusTxt(x) {
    const cs = x.cstatus;
    if (x.stage === 'faerdig') return `Godkendt af ${esc(x.brand || 'kunden')}${cs && cs.who ? ` (${esc(cs.who)})` : ''} · klar til at blive postet`;
    if (x.stage === 'kunde') return `Sendt til ${esc(x.brand || 'kunden')} · venter på svar`;
    if (x.stage === 'klar') return 'Godkendt af Limestudio · ikke sendt til kunden endnu';
    if (x.stage === 'lime') return `${esc(x.profileName)} har sendt til godkendelse`;
    if (x.status === 'rettelser') return x.cstatus && x.cstatus.status === 'rettelser' ? `${esc(x.brand || 'Kunden')} ønsker rettelser${C.admin() ? ` · ${esc(x.profileName)} retter og sender igen` : ''}` : `Limestudio ønsker rettelser: ${esc(x.note || '')}`;
    return C.admin() ? `${esc(x.profileName)} arbejder på det (kladde)` : 'Kladde · ikke sendt endnu';
  }

  function row(x) {
    const imgs = x.files.filter((f) => isImg(f) || isVid(f));
    const th = imgs[0] ? (isImg(imgs[0]) ? `<img src="${fileUrl(x, imgs[0], 400)}" alt="" loading="lazy">` : '<span class="apx-vid">▶</span>') : '<span class="apx-none">Ingen filer</span>';
    const com = x.comment && x.comment.text ? `<p class="apx-com"><b>${esc(x.comment.role === 'Kunde' ? ((x.comment.who || 'Kunden').toLowerCase().includes(String(x.brand).toLowerCase()) ? x.comment.who : (x.comment.who || 'Kunden') + ' (' + (x.brand || 'kunden') + ')') : x.comment.who || x.comment.role)}:</b> ${esc(x.comment.text)}</p>` : '';
    const id = `${x.profile}|${x.collab}|${x.task}`;
    const A = [];
    if (C.admin()) {
      if (x.stage === 'lime') A.push(`<button type="button" class="btn lime" data-ax="tilkunde" data-id="${esc(id)}">Godkend og send til ${esc(x.brand || 'kunden')}</button>`, `<button type="button" class="btn" data-ax="ret" data-id="${esc(id)}">Bed om rettelser</button>`);
      if (x.stage === 'klar') A.push(`<button type="button" class="btn lime" data-ax="tilkunde" data-id="${esc(id)}">Send til ${esc(x.brand || 'kunden')}</button>`);
      if ((x.stage === 'kunde' || x.stage === 'faerdig' || x.client) && x.link) A.push(`<button type="button" class="btn" data-ax="link" data-link="${esc(x.link)}">Kopiér kundelink</button>`);
    } else if (x.stage === 'creator') A.push(`<button type="button" class="btn lime" data-ax="open" data-id="${esc(id)}">${x.status === 'rettelser' ? 'Ret og send igen' : 'Åbn og send'}</button>`);
    A.push(`<button type="button" class="ubtn" data-ax="open" data-id="${esc(id)}">Åbn</button>`);
    if (x.news.length) A.push(`<button type="button" class="ubtn" data-ax="seen" data-id="${esc(id)}">Markér som set</button>`);
    const retBox = RET === id ? `<form class="apx-ret" data-retform="${esc(id)}"><textarea name="note" rows="3" placeholder="Hvad skal ${esc(x.profileName)} rette?" required></textarea>
      <div class="row"><button class="btn" type="submit">Send til ${esc(x.profileName)}</button><button class="ubtn" type="button" data-ax="retx">Fortryd</button></div></form>` : '';
    return `<article class="apx ${x.newsKunde ? 'apx-new' : ''}">
      <span class="apx-th">${th}${x.nfiles > 1 ? `<i>${x.nfiles}</i>` : ''}</span>
      <div class="apx-main">
        <span class="apx-top"><b>${esc(x.title)}</b>${x.newsKunde ? '<span class="apx-flag">Nyt svar fra kunden</span>' : ''}</span>
        <span class="apx-sub">${esc(x.brand)}${C.admin() || C.many() ? ' · ' + esc(x.profileName) : ''} · ${esc(x.kind)} · ${ago(x.at)}</span>
        <span class="apx-st">${statusTxt(x)}</span>
        ${com}
        <div class="row apx-act">${A.join('')}</div>${retBox}
      </div></article>`;
  }

  function render(v) {
    if (!D) { v.innerHTML = '<div class="stack"><span class="cap">Content</span><h1>Godkendelse</h1></div><p class="muted">Henter …</p>'; return; }
    const st = STEPS(), cur = st.find((s) => s[0] === F) || st[0];
    const list = D.items.filter(cur[2]);
    const groups = F === 'mig' && C.admin() ? [
      ['Nyt fra kunderne', list.filter((x) => x.newsKunde)],
      ['Venter på din godkendelse', list.filter((x) => !x.newsKunde && x.stage === 'lime')],
      ['Godkendt – klar til at sende til kunden', list.filter((x) => !x.newsKunde && x.stage === 'klar')],
    ] : F === 'mig' ? [['Nyt fra kunden', list.filter((x) => x.newsKunde)], ['Skal laves eller rettes', list.filter((x) => !x.newsKunde)]] : [['', list]];
    const empty = { mig: C.admin() ? 'Du har ikke noget, der venter på dig. Godt gået.' : 'Du har ikke noget, der venter på dig lige nu.', creator: 'Intet hos kreatørerne lige nu.', lime: 'Intet venter på Limestudio.', kunde: 'Intet ligger hos kunderne lige nu.', faerdig: 'Kunderne har ikke godkendt noget endnu.' }[F];
    v.innerHTML = `<div class="stack apx-head"><span class="cap">Content</span><h1>Godkendelse</h1>
      <p class="muted" style="max-width:68ch">${C.admin() ? 'Alt content fra kreatørerne samlet ét sted: kreatøren sender, du godkender og sender til kunden med ét tryk, og kunden svarer via sit link. Du får besked, når kunden svarer.' : 'Her ser du alt dit content til godkendelse, og hvor det er henne. Du får besked, når Limestudio eller kunden svarer.'}</p></div>
      <nav class="apx-steps" aria-label="Trin">${st.map(([k, l, f]) => { const n = D.items.filter(f).length; return `<button type="button" class="${k === F ? 'on' : ''}" data-apf="${k}">${l} <span>${n}</span></button>`; }).join('')}</nav>
      ${list.length ? groups.filter((g) => g[1].length).map(([h, xs]) => `<section class="apx-group">${h ? `<span class="cap">${h}</span>` : ''}${xs.map(row).join('')}</section>`).join('') : `<p class="muted apx-empty">${empty}</p>`}`;
  }

  async function load(v) {
    try { D = await C.api('/approvals'); } catch (e) { D = { items: [] }; C.toast(e.message); }
    C.setCount(D.items.filter(mine).length);
    if (C.isTab()) render(v);
  }

  async function act(t, v) {
    const ds = t.dataset;
    if (ds.apf) { F = ds.apf; RET = null; return render(v); }
    if (!ds.ax || busy) return;
    const [profile, collab, task] = (ds.id || '').split('|'), x = D && D.items.find((i) => i.profile === profile && i.task === task && i.collab === collab);
    const post = (body) => C.api('/files/' + encodeURIComponent(profile) + '/review/' + encodeURIComponent(task), { method: 'POST', body: { collab, ...body } });
    const seen = async () => { if (x && x.news.length) await C.api('/files/' + encodeURIComponent(profile) + '/notifs/seen', { method: 'POST', body: { ids: x.news } }).catch(() => {}); C.refreshNotifs(); };
    if (ds.ax === 'link') { try { await navigator.clipboard.writeText(ds.link); C.toast('Kundelinket er kopieret'); } catch { prompt('Kopiér linket:', ds.link); } return; }
    if (ds.ax === 'open') { await seen(); return C.open(profile, collab, task); }
    if (ds.ax === 'ret') { RET = ds.id; render(v); const ta = v.querySelector('.apx-ret textarea'); if (ta) ta.focus(); return; }
    if (ds.ax === 'retx') { RET = null; return render(v); }
    busy = true; t.disabled = true;
    try {
      if (ds.ax === 'seen') await seen();
      if (ds.ax === 'tilkunde') {
        await post({ action: 'tilkunde' }); await seen(); C.invalidate(profile);
        await load(v);
        const y = D.items.find((i) => i.profile === profile && i.task === task);
        if (y && y.link) { try { await navigator.clipboard.writeText(y.link); C.toast(`Sendt til ${x.brand || 'kunden'}. Kundelinket er kopieret, så du kan sende det`); } catch { C.toast('Godkendt og delt med kunden'); } }
        else C.toast('Godkendt og delt med kunden');
        busy = false; return;
      }
    } catch (e) { C.toast(e.message); }
    busy = false; await load(v);
  }

  async function submit(form, v) {
    const [profile, collab, task] = form.dataset.retform.split('|'), note = form.note.value.trim();
    if (!note) return;
    try { await C.api('/files/' + encodeURIComponent(profile) + '/review/' + encodeURIComponent(task), { method: 'POST', body: { collab, action: 'ret', note } }); C.invalidate(profile); C.toast('Sendt til kreatøren'); }
    catch (e) { return C.toast(e.message); }
    RET = null; await load(v);
  }

  function view(v, ctx) {
    C = ctx;
    if (!v.dataset.apx) {
      v.dataset.apx = '1';
      v.addEventListener('click', (e) => { const t = e.target.closest('[data-apf],[data-ax]'); if (t && C.isTab()) { e.stopPropagation(); act(t, v); } });
      v.addEventListener('submit', (e) => { const f = e.target.closest('[data-retform]'); if (f && C.isTab()) { e.preventDefault(); submit(f, v); } });
    }
    render(v); load(v);
  }
  // Antallet til fanen, uden at siden er åben
  async function count(ctx) { C = C || ctx; try { const d = await ctx.api('/approvals'); return d.items.filter(mine).length; } catch { return 0; } }
  return { view, count };
})();
