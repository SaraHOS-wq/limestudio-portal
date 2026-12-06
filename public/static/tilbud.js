// Limestudio Portal – Tilbud (kun admin)
// Liste over tilbud, redigering med A4-forhåndsvisning og udskrift/PDF i samme stil som Lime Studios tilbud.
window.Tilbud = (() => {
  const LOGO = 'data:image/png;base64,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';
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const daDate = (s) => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); const M = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december']; return d + '. ' + M[m - 1] + ' ' + y; };
  const STATUS = ['Kladde', 'Sendt', 'Accepteret', 'Afvist'];
  const blankPk = () => ({ navn: 'Ny pakke', tid: '1 dag, kl. 9–15', pris: '', kort: '', punkter: '', bagefter: '', fremhaev: false });
  const blank = () => ({ kunde: { firma: '', att: '', adresse: '', cvr: '' }, dato: today(), gyldighed: '30 dage fra dato', emne: 'Claude', titel: 'Kom godt i gang med Claude',
    intro: 'Tak for en god snak. Her er måderne at komme i gang med Claude på.', pakker: [blankPk()],
    noter: { priser: 'Alle priser er ekskl. moms.', opfolgning: '', naeste: 'Giv mig besked om, hvilken pakke du ønsker, så finder vi datoer.' }, status: 'Kladde' });

  /* ---------- dokumentet (samme stil som PDF-tilbuddene) ---------- */
  const DOC_CSS = `.doc{font-family:Inter,sans-serif;font-weight:300;color:#0a0a0a;font-size:8.6pt;line-height:1.5}
.doc *{box-sizing:border-box;margin:0;padding:0}
.pg{width:210mm;min-height:297mm;padding:20mm 22mm 16mm;background:#fff;position:relative;page-break-after:always;margin:0 auto 18px;box-shadow:0 1px 4px rgba(0,0,0,.12)}
.pg:last-child{page-break-after:auto}
.hd{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:18mm}.hd img{width:40mm}
.hd .r{text-align:right;font-size:6pt;letter-spacing:.22em;color:#777;text-transform:uppercase;line-height:1.7}
.eb{font-size:6pt;letter-spacing:.22em;color:#777;text-transform:uppercase;margin-bottom:3mm}
h1{font-weight:300;font-size:31pt;line-height:1.05;margin-bottom:7mm}h2{font-weight:300;font-size:20pt;margin-bottom:3mm}
.lead{max-width:136mm;font-size:9pt;line-height:1.7;color:#333;white-space:pre-line}
.meta{display:grid;grid-template-columns:repeat(4,1fr);border-top:.6pt solid #0a0a0a;margin:12mm 0;padding-top:3mm;font-size:7.6pt;line-height:1.6;white-space:pre-line}
.lbl{font-size:5.8pt;letter-spacing:.22em;color:#777;text-transform:uppercase;margin-bottom:2mm;display:block}
.cards{display:grid;border-top:.6pt solid #0a0a0a}
.card{padding:6mm 6mm 6mm 0}.card+.card{border-left:.4pt solid #ddd;padding-left:6mm}.card.hl{background:#f4f4f2;padding-left:6mm}
.tag{display:inline-block;background:#9bd63a;font-size:5.6pt;letter-spacing:.2em;padding:.7mm 1.6mm;margin-bottom:3mm;font-weight:400}
.ct{font-size:13pt;margin-bottom:1mm}.cs{font-size:6.6pt;color:#777;white-space:pre-line}
.price{font-size:16pt;margin:5mm 0 3mm}.price small{font-size:5.8pt;letter-spacing:.15em;color:#777;margin-left:1.5mm}
.cd{font-size:7.4pt;color:#333;line-height:1.6}
.sec{display:grid;grid-template-columns:42mm 1fr;gap:6mm;padding:4mm 0 5mm;border-top:.6pt solid #0a0a0a;page-break-inside:avoid}
.sec .n{font-size:11pt}.sec .s{font-size:6.6pt;color:#777;margin-top:1mm;white-space:pre-line}.sec .p{font-size:10.5pt;margin-top:4mm}
.sec .d{font-size:7.6pt;color:#333;margin-bottom:3mm;white-space:pre-line}
ul{list-style:none}li{font-size:7.6pt;padding:1.4mm 0;border-bottom:.4pt solid #e6e6e6}li:last-child{border-bottom:0}
.af{font-size:7.4pt;margin-top:2.5mm}.af b,.sg b{font-weight:500}
.notes{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm;border-top:.6pt solid #0a0a0a;padding-top:3mm;margin-top:12mm;font-size:7.2pt;color:#333;white-space:pre-line}
.sg{display:flex;justify-content:space-between;align-items:flex-end;margin-top:14mm;font-size:7.6pt}
.sg .r{text-align:right;font-size:6pt;letter-spacing:.22em;color:#555;line-height:1.9;text-transform:uppercase}
.ft{position:absolute;bottom:9mm;left:22mm;right:22mm;font-size:5.8pt;letter-spacing:.22em;color:#a8a8a8;text-transform:uppercase}
@media print{.pg{margin:0;box-shadow:none}@page{size:A4;margin:0}}`;
  function docHTML(t){
    const k=t.kunde||{},P=t.pakker||[],dato=daDate(t.dato);
    const hd=sub=>`<div class="hd"><img src="${LOGO}" alt="Lime Studio"><div class="r">${esc(sub)}<br>${esc(dato)}</div></div>`;
    const kunde=[k.firma,k.cvr&&("CVR "+k.cvr),k.att&&("Att. "+k.att),k.adresse].filter(Boolean).map(esc).join("<br>");
    const cards=P.map(p=>`<div class="card${p.fremhaev?" hl":""}">${p.fremhaev?'<span class="tag">ANBEFALET</span>':""}<div class="ct">${esc(p.navn)}</div><div class="cs">${esc(p.tid)}</div><div class="price">${esc(p.pris)}<small>EKSKL. MOMS</small></div><div class="cd">${esc(p.kort)}</div></div>`).join("");
    const secs=P.map(p=>{const li=(p.punkter||"").split("\n").map(s=>s.trim()).filter(Boolean).map(s=>`<li>${esc(s)}</li>`).join("");
      return `<div class="sec"><div><div class="n">${esc(p.navn)}</div><div class="s">${esc(p.tid)}</div><div class="p">${esc(p.pris)}</div></div><div>${p.kort?`<p class="d">${esc(p.kort)}</p>`:""}<ul>${li}</ul>${p.bagefter?`<p class="af"><b>Det står du med bagefter:</b> ${esc(p.bagefter)}</p>`:""}</div></div>`}).join("");
    const n=t.noter||{};
    const sub="Tilbud · "+(k.firma||"");
    return `<div class="doc"><section class="pg">${hd("Tilbud")}<div style="margin-top:10mm"><div class="eb">${esc((t.emne||"")+(k.firma?" · "+k.firma:""))}</div><h1>${esc(t.titel)}</h1><p class="lead">${esc(t.intro)}</p></div>
  <div class="meta"><div><span class="lbl">Kunde</span>${kunde}</div><div><span class="lbl">Fra</span>Lime Studio<br>ved Sara Dahl</div><div><span class="lbl">Dato</span>${esc(dato)}</div><div><span class="lbl">Gyldighed</span>${esc(t.gyldighed)}</div></div>
  <div class="eb">${P.length===1?"Pakke":P.length+" pakker"}</div><div class="cards" style="grid-template-columns:repeat(${Math.max(P.length,1)},1fr)">${cards}</div><div class="ft">Lime Studio</div></section>
  <section class="pg">${hd(sub)}<h2>Pakkerne i detaljer</h2>${secs}
  <div class="notes"><div><span class="lbl">Priser</span>${esc(n.priser)}</div><div><span class="lbl">Opfølgning</span>${esc(n.opfolgning)}</div><div><span class="lbl">Næste skridt</span>${esc(n.naeste)}</div></div>
  <div class="sg"><div>De bedste hilsner<br><b>Sara Dahl</b></div><div class="r">Lime Studio<br>sd@limestudio.dk<br>+45 40 89 16 09</div></div><div class="ft">Lime Studio</div></section></div>`;
  }

  // A4-dokumentet som selvstændig side (til udskrift og "Gem som PDF")
  const printable = (t) => `<!DOCTYPE html><html lang="da"><head><meta charset="utf-8"><title>Tilbud – ${esc(t.kunde.firma)} – Lime Studio</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500&display=swap" rel="stylesheet">
<style>body{margin:0;background:#e9e9e5;padding:20px 0}${DOC_CSS}@media print{body{background:#fff;padding:0}}</style></head>
<body>${docHTML(t)}<script>document.fonts.ready.then(()=>setTimeout(()=>print(),300))<\/script></body></html>`;

  let ctx, offers = [], cur = null, dirty = false, importing = false;
  const S = (id) => document.getElementById(id);
  const sorted = () => [...offers].sort((a, b) => (b.dato || '').localeCompare(a.dato || '') || (b.updated || '').localeCompare(a.updated || ''));
  const firstPrice = (o) => (o.pakker || []).map((p) => p.pris).filter(Boolean).join(' / ');
  const mark = (on) => { dirty = on; const s = S('oState'); if (s) s.textContent = on ? 'Ikke gemt' : 'Gemt'; };

  /* ---------- liste ---------- */
  function listView(v) {
    const list = sorted();
    v.innerHTML = `<section class="head"><div class="stack"><span class="cap">Kurser og salg</span><h1>Tilbud</h1></div>
      <div class="row"><button type="button" class="btn" data-oimport="1">Importér</button><button type="button" class="btn lime" data-onew="1">Nyt tilbud</button></div></section>
      ${importing ? `<section class="panel stack" style="gap:10px"><h2>Importér tilbud</h2><p class="muted" style="font-size:13px;max-width:70ch">Indsæt tilbud som JSON (ét tilbud eller en liste), fx fra den gamle tilbudsside. Tilbud med samme id bliver overskrevet.</p>
        <textarea id="oImp" rows="8" style="width:100%;border:1px solid #e0e0e0;padding:10px;font-family:ui-monospace,monospace;font-size:12px"></textarea>
        <div class="row"><button type="button" class="btn lime" data-oimpgo="1">Importér</button><button type="button" class="btn" data-oimport="0">Luk</button></div></section>` : ''}
      ${list.length ? `<div class="tablewrap"><table style="min-width:720px"><thead><tr><th>Kunde</th><th>Titel</th><th>Dato</th><th>Pris</th><th>Status</th></tr></thead><tbody>
      ${list.map((o) => `<tr><td><button type="button" class="cell" data-oopen="${esc(o.id)}" style="min-height:44px;text-align:left">${esc(o.kunde?.firma || 'Uden navn')}<br><small class="muted">${esc(o.kunde?.att || '')}</small></button></td>
        <td>${esc(o.titel)}</td><td class="muted">${esc(daDate(o.dato))}</td><td class="num">${esc(firstPrice(o))}</td><td><span class="ostatus s-${esc((o.status || 'Kladde').toLowerCase())}">${esc(o.status || 'Kladde')}</span></td></tr>`).join('')}
      </tbody></table></div>` : `<p class="empty">Ingen tilbud endnu. Tryk <b>Nyt tilbud</b> for at lave det første.</p>`}`;
  }

  /* ---------- redigering ---------- */
  const F = (lab, key, val, type) => type === 'ta'
    ? `<label class="olab" for="o_${key}">${lab}</label><textarea id="o_${key}" data-ok="${key}" rows="3">${esc(val)}</textarea>`
    : `<label class="olab" for="o_${key}">${lab}</label><input id="o_${key}" data-ok="${key}" value="${esc(val)}"${type === 'date' ? ' type="date"' : ''}>`;
  function formHTML() {
    const t = cur, k = t.kunde, n = t.noter;
    return `<fieldset><legend>Kunde</legend><div class="orow"><div>${F('Firma', 'kunde.firma', k.firma)}</div><div>${F('Att.', 'kunde.att', k.att)}</div></div>${F('Adresse', 'kunde.adresse', k.adresse, 'ta')}
      <div class="orow"><div>${F('CVR', 'kunde.cvr', k.cvr)}</div><div><label class="olab" for="o_status">Status</label><select id="o_status" data-ok="status">${STATUS.map((s) => `<option${s === t.status ? ' selected' : ''}>${s}</option>`).join('')}</select></div></div></fieldset>
    <fieldset><legend>Forside</legend><div class="orow"><div>${F('Dato', 'dato', t.dato, 'date')}</div><div>${F('Gyldighed', 'gyldighed', t.gyldighed)}</div></div>${F('Emne (lille tekst over titlen)', 'emne', t.emne)}${F('Titel', 'titel', t.titel)}${F('Intro', 'intro', t.intro, 'ta')}</fieldset>
    <fieldset><legend>Pakker</legend>${t.pakker.map((p, i) => `<div class="opk"><div class="row" style="justify-content:space-between"><b style="font-weight:500">${esc(p.navn) || 'Pakke ' + (i + 1)}</b><span><button type="button" class="olnk" data-oup="${i}" aria-label="Flyt op">↑</button><button type="button" class="olnk" data-orm="${i}">Fjern</button></span></div>
      <div class="orow"><div>${F('Navn', 'p.' + i + '.navn', p.navn)}</div><div>${F('Pris', 'p.' + i + '.pris', p.pris)}</div></div>${F('Tid / format', 'p.' + i + '.tid', p.tid, 'ta')}${F('Kort beskrivelse', 'p.' + i + '.kort', p.kort, 'ta')}${F('Indhold (én linje pr. punkt)', 'p.' + i + '.punkter', p.punkter, 'ta')}${F('Det står du med bagefter', 'p.' + i + '.bagefter', p.bagefter, 'ta')}
      <label class="ochk"><input type="checkbox" data-ok="p.${i}.fremhaev"${p.fremhaev ? ' checked' : ''}> Fremhæv som anbefalet</label></div>`).join('')}
      <button type="button" class="btn" data-oadd="1">Tilføj pakke</button></fieldset>
    <fieldset><legend>Afslutning</legend>${F('Priser', 'noter.priser', n.priser, 'ta')}${F('Opfølgning', 'noter.opfolgning', n.opfolgning, 'ta')}${F('Næste skridt', 'noter.naeste', n.naeste, 'ta')}</fieldset>`;
  }
  function editView(v) {
    v.innerHTML = `<section class="head"><div class="stack"><button type="button" class="back" data-oback="1">← Alle tilbud</button><h1 style="font-size:clamp(28px,3vw,38px)">${esc(cur.kunde.firma || 'Nyt tilbud')}</h1></div>
      <div class="row"><span class="muted" id="oState" style="font-size:13px">${dirty ? 'Ikke gemt' : 'Gemt'}</span>
        ${cur.id ? '<button type="button" class="btn" data-odel="1">Slet</button><button type="button" class="btn" data-odup="1">Dupliker</button>' : ''}
        <button type="button" class="btn" data-oprint="1">Udskriv / PDF</button><button type="button" class="btn lime" data-osave="1">Gem</button></div></section>
      <div class="oedit"><form id="oForm" class="oform" autocomplete="off">${formHTML()}</form><div class="opv" id="oPv"></div></div>`;
    const host = document.createElement('div'); S('oPv').append(host);
    host.attachShadow({ mode: 'open' });
    preview();
  }
  function preview() {
    const wrap = S('oPv'); if (!wrap) return;
    const host = wrap.firstChild, sh = host.shadowRoot;
    sh.innerHTML = `<style>@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500&display=swap');${DOC_CSS}.sc{transform-origin:top left}</style><div class="sc">${docHTML(cur)}</div>`;
    fit();
  }
  function fit() {
    const wrap = S('oPv'); if (!wrap) return;
    const host = wrap.firstChild, sc = host.shadowRoot.querySelector('.sc'); if (!sc) return;
    const s = Math.min(1, (wrap.clientWidth - 32) / (210 * 3.7795));
    sc.style.transform = `scale(${s})`; host.style.height = sc.scrollHeight * s + 'px';
  }
  window.addEventListener('resize', fit);

  /* ---------- hændelser (kun inden for tilbudsvisningen) ---------- */
  const open = (id) => { const o = offers.find((x) => x.id === id); if (!o) return; cur = structuredClone(o); cur.kunde ??= {}; cur.noter ??= {}; cur.pakker ??= []; dirty = false; render(); };
  const leave = () => !dirty || confirm('Tilbuddet er ikke gemt. Vil du gå videre uden at gemme?');
  async function save() {
    const body = { ...cur }; delete body.updated;
    const r = cur.id ? await ctx.api('/offers/' + cur.id, { method: 'PATCH', body }) : await ctx.api('/offers', { method: 'POST', body });
    offers = offers.filter((o) => o.id !== r.id).concat(r);
    cur = structuredClone(r); mark(false); ctx.toast('Tilbud gemt'); render();
  }
  async function onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.onew) { cur = blank(); dirty = true; return render(); }
    if (d.oimport) { importing = d.oimport === '1'; return render(); }
    if (d.oimpgo) {
      let data; try { data = JSON.parse(S('oImp').value); } catch { return ctx.toast('Det er ikke gyldig JSON'); }
      const list = (Array.isArray(data) ? data : [data]).map((x) => (x && x.data && !x.kunde ? { ...x.data, id: x.id } : x));
      try { const r = await ctx.api('/offers', { method: 'POST', body: list }); offers = await ctx.api('/offers'); importing = false; ctx.toast(`${r.length} tilbud importeret`); return render(); }
      catch (err) { return ctx.toast('Kunne ikke importere: ' + err.message); }
    }
    if (d.oopen) return open(d.oopen);
    if (d.oback) { if (!leave()) return; cur = null; dirty = false; return render(); }
    if (d.osave) { try { await save(); } catch (err) { ctx.toast('Kunne ikke gemme: ' + err.message); } return; }
    if (d.odup) { if (!leave()) return; const t = structuredClone(cur); delete t.id; delete t.updated; t.dato = today(); t.status = 'Kladde'; t.kunde.firma = (t.kunde.firma || '') + ' (kopi)'; cur = t; dirty = true; return render(); }
    if (d.odel) {
      if (!confirm('Slet tilbuddet? Det kan ikke fortrydes.')) return;
      await ctx.api('/offers/' + cur.id, { method: 'DELETE' }); offers = offers.filter((o) => o.id !== cur.id); cur = null; dirty = false; ctx.toast('Tilbud slettet'); return render();
    }
    if (d.oprint) { const w = window.open('', '_blank'); if (!w) return ctx.toast('Tillad pop-up-vinduer for at udskrive'); w.document.write(printable(cur)); w.document.close(); return; }
    if (d.oadd) { cur.pakker.push(blankPk()); mark(true); return render(); }
    if (d.orm !== undefined) { cur.pakker.splice(+d.orm, 1); mark(true); return render(); }
    if (d.oup !== undefined) { const i = +d.oup; if (i > 0) [cur.pakker[i - 1], cur.pakker[i]] = [cur.pakker[i], cur.pakker[i - 1]]; mark(true); return render(); }
  }
  function onInput(e) {
    const el = e.target, k = el.dataset.ok; if (!k || !cur) return;
    const v = el.type === 'checkbox' ? el.checked : el.value, p = k.split('.');
    if (p[0] === 'p') cur.pakker[+p[1]][p[2]] = v; else if (p.length === 2) cur[p[0]][p[1]] = v; else cur[k] = v;
    mark(true); preview();
    if (p[0] === 'p' && p[2] === 'navn') el.closest('.opk').querySelector('b').textContent = v;
  }

  let view;
  function render() { cur ? editView(view) : listView(view); }
  window.addEventListener('beforeunload', (e) => { if (dirty && cur) { e.preventDefault(); e.returnValue = ''; } });

  return async function show(v, c) {
    ctx = c;
    if (view !== v) { view = v; v.addEventListener('click', (e) => { if (v.dataset.view === 'tilbud') onClick(e); }); v.addEventListener('input', (e) => { if (v.dataset.view === 'tilbud') onInput(e); }); v.addEventListener('submit', (e) => e.preventDefault()); }
    v.dataset.view = 'tilbud';
    v.innerHTML = '<p class="muted">Henter …</p>';
    offers = await ctx.api('/offers');
    if (cur && cur.id && !dirty) cur = structuredClone(offers.find((o) => o.id === cur.id) || cur);
    render();
  };
})();
