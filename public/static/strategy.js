// Content strategi (kun admin): datadrevet 7-dages plan + hooks ud fra profilens bedste opslag og reels.
// Alt regnes ud her i browseren fra de tal, portalen allerede har (opslag 90 dage, publikum, dagstal).
// Valgfrit: "Skriv med AI" kalder /api/strategy/<id>/ai, som kun virker, hvis ANTHROPIC_API_KEY er sat på portalen.
window.LSStrategy = (() => {
  const { esc, fmt, pct, unent } = window.LS;
  const TZ = 'Europe/Copenhagen';
  const DAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
  const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
  const st = { seed: 0, ai: {}, aiBusy: false, aiErr: '' };

  /* ---------------- Hjælpere ---------------- */
  const median = (a) => { const s = a.filter((x) => isFinite(x)).sort((x, y) => x - y); if (!s.length) return 0; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const clean = (s) => unent(String(s || '')).replace(/&lt;/g, '<').trim();
  const dkParts = (iso) => {
    const d = new Date(iso);
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
    return { wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), hour: Number(p.hour) };
  };
  const format = (m) => (m.product === 'REELS' || m.type === 'REELS' || m.type === 'VIDEO' ? 'Reel' : m.type === 'CAROUSEL_ALBUM' ? 'Karrusel' : 'Billede');
  const firstLine = (cap) => { const c = clean(cap).split('\n').map((x) => x.trim()).find((x) => x) || ''; const s = c.split(/(?<=[.!?])\s/)[0]; return s.length > 110 ? s.slice(0, 107) + '…' : s; };
  // Lille, forudsigelig tilfældighed, så "Ny variation" giver nye forslag, men samme seed giver samme plan
  const rng = (seed) => { let x = (seed * 9301 + 49297) % 233280 || 1; return () => { x = (x * 9301 + 49297) % 233280; return x / 233280; }; };
  const rot = (arr, n) => (arr.length ? arr.map((_, i) => arr[(i + n) % arr.length]) : arr);

  /* ---------------- Temaer ---------------- */
  // Korte captions siger ikke meget, så nøgleord samles i temaer (dansk + engelsk)
  const THEMES = [
    ['Natur og bjerge', /\b(alp|alps|alperne|hike|hiking|vandre|mountain|bjerg|nature|natur|santnerpass|norwegian|norsk|fjeld|trail|forest|skov)/i, 'naturen og bjergene'],
    ['Rejser', /\b(trip|travel|rejse|ferie|france|frankrig|italy|italien|vive la|abroad|book the trip|weekend away|getaway)/i, 'rejser'],
    ['Løb og træning', /\b(run|runner|running|løb|marathon|maraton|half|pb\b|interval|5k|10k|træning|training|workout|race)/i, 'løb og træning'],
    ['Sæson og stemning', /\b(autumn|efterår|winter|vinter|summer|sommer|spring|forår|season|sæson|december|golden|cozy|hygge|jul|christmas)/i, 'sæsonen lige nu'],
    ['Photo dump / camera roll', /\b(moodboard|camera roll|roll|stills|mix|dump|recap|from the past|scenes|full circle)/i, 'photo dumps'],
    ['København og hjemme', /\b(cph|copenhagen|københavn|home|hjemme|back home)/i, 'København'],
    ['Mad og vaner', /\b(salad|salat|bowl|dates|food|mad|breakfast|morgenmad|snack|recipe|opskrift|coffee|kaffe)/i, 'mad og hverdagsvaner'],
    ['Venner og relationer', /\b(friend|friends|veninde|plus one|together|sammen|bff)/i, 'veninderne'],
    ['Outfits og styling', /\b(dress|kjole|outfit|look|puffer|sæt|sættet|str\b|størrelse|styling|wear|jakke|jacket|stil)/i, 'sæsonens outfits'],
    ['Fest og events', /\b(wedding|bryllup|julefrokost|nytår|nytårs|party|fest|event|gallafest|bal|christmas party)/i, 'festsæsonen'],
    ['Bag om / BTS', /\b(behind the scenes|bagom|bag om|shoot|shooting|bts|showroom)/i, 'livet bag kulisserne'],
    ['Designere og brands', /\b(paloma wool|cecilie bahnsen|christopher esber|realisation|réalisation|prada|jean paul gaultier|misha|rat&boa|venroy|auguste|zara|caroline hundsholt)/i, 'designerkjoler'],
    ['Personlig historie', /\b(i've|i’ve|jeg har|my biggest|min største|challenge|udfordring|grateful|taknemmelig|lucky|heldig|journey|rejsen mod|lesson|lærte)/i, 'min egen rejse'],
  ];
  const themeOf = (cap) => THEMES.filter(([, re]) => re.test(clean(cap))).map(([n]) => n);

  /* ---------------- Hook-stile ---------------- */
  const STYLES = [
    ['Spørgsmål', (h) => /\?\s*$|^(er du|har du|kender du|hvorfor|hvordan|hvad|do you|have you|why|how)\b/i.test(h)],
    ['Tal og lister', (h) => /^\d|\b\d+\s*(ting|tips|steder|måder|grunde|things|tips|places|ways|reasons)\b/i.test(h)],
    ['POV / relaterbar', (h) => /^pov\b|\bwhen you\b|\bnår du\b|er du også/i.test(h)],
    ['Råd og how-to', (h) => /\b(sådan|guide|tips|how to|always|altid|never|aldrig|you won’t regret|you'll never regret|du vil aldrig)\b/i.test(h)],
    ['Følelse / drøm', (h) => /\b(dream|drøm|love|elsk|born to|wish|lucky|grateful|heart|♥|🫀|<3|favorite|favorit)/i.test(h)],
    ['Personlig historie', (h) => /^(one year ago|for et år|i |jeg |my |min |mit )/i.test(h) && h.length > 40],
    ['Kort stemning', (h) => h.length <= 30],
  ];
  const styleOf = (h) => (STYLES.find(([, f]) => f(h)) || ['Beskrivende'])[0];

  // Hook-formler pr. stil. {t} = tema (fx "en tur i naturen"). Skrevet på dansk til danske følgere.
  const FORMULAS = {
    'Spørgsmål': ['Hvad er dit bedste tip, når det gælder {t}?', 'Er du også helt vild med {t}?', 'Hvorfor taler ingen om det her, når det gælder {t}?', 'Hvad vælger du, når det gælder {t}: 1, 2 eller 3?'],
    'Tal og lister': ['3 ting, jeg aldrig springer over, når det gælder {t}', '5 ting, du skal vide om {t}', '3 fejl, de fleste laver med {t}', '7 billeder, der siger alt om {t}'],
    'POV / relaterbar': ['POV: du har endelig fået styr på {t}', 'POV: du er veninden, der altid har styr på {t}', 'Når nogen spørger, hvad jeg elsker allermest: {t}', 'Er du også lidt for meget, når det kommer til {t}?'],
    'Råd og how-to': ['Sådan får du mest ud af {t}', 'Mit bedste råd, når det gælder {t}', 'Gem den her til næste gang, det handler om {t}', 'Det her ville jeg ønske, jeg havde vidst om {t} noget før'],
    'Følelse / drøm': ['Det bedste ved {t}? Det her', 'Et lille kærlighedsbrev til {t}', 'Derfor bliver jeg aldrig træt af {t}', 'Billeder, der minder mig om, hvorfor jeg elsker {t}'],
    'Personlig historie': ['Det har {t} lært mig om mig selv', 'Det sværeste ved {t}, som ingen fortæller dig', 'For et år siden havde jeg aldrig troet, at {t} ville fylde så meget', 'Min ærlige historie om {t}'],
    'Kort stemning': ['{T}. Intet andet', 'Alt jeg har brug for: {t}', '{T} – sådan føles det', 'Bare {t}'],
    'Beskrivende': ['Alt du skal vide om {t} på 30 sekunder', 'Mit ærlige bud på {t}', 'Det her er grunden til, at jeg elsker {t}', '{T}, som du ikke har set det før'],
  };
  // Brands taler i "vi"-form
  const weForm = (s) => s.replace(/\bjeg\b/g, 'vi').replace(/\bJeg\b/g, 'Vi').replace(/\bMit\b/g, 'Vores').replace(/\bMin\b/g, 'Vores').replace(/\bmig\b/g, 'os');


  /* ---------------- Danske datoer (de næste 14 dage) ---------------- */
  function dkCalendar(from) {
    const y = from.getFullYear();
    const easter = (Y) => { const a = Y % 19, b = Math.floor(Y / 100), c = Y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451); const mo = Math.floor((h + l - 7 * m + 114) / 31); return new Date(Y, mo - 1, ((h + l - 7 * m + 114) % 31) + 1); };
    const nthSun = (Y, mo, n) => { const d = new Date(Y, mo, 1); d.setDate(1 + ((7 - d.getDay()) % 7) + (n - 1) * 7); return d; };
    const list = [];
    for (const Y of [y, y + 1]) {
      const e = easter(Y), add = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
      list.push([new Date(Y, 0, 1), 'Nytårsdag – nye mål og "mit år"-content'], [new Date(Y, 1, 14), 'Valentinsdag'], [add(e, -49), 'Fastelavn'], [add(e, -3), 'Påske (skærtorsdag)'],
        [nthSun(Y, 4, 2), 'Mors dag'], [new Date(Y, 5, 5), 'Grundlovsdag og fars dag'], [new Date(Y, 5, 23), 'Sankthans'], [new Date(Y, 9, 31), 'Halloween'],
        [new Date(Y, 10, 27 - ((new Date(Y, 10, 27).getDay() + 2) % 7)), 'Black Friday'], [new Date(Y, 11, 1), 'December og julekalender'], [new Date(Y, 11, 24), 'Juleaften'],
        [new Date(Y, 11, 31), 'Nytårsaften – outfits og årets recap']);
      if (Y === y) { list.push([new Date(Y, 11, 13), 'Lucia']); }
    }
    const end = new Date(from); end.setDate(end.getDate() + 21);
    return list.filter(([d]) => d >= new Date(from.getFullYear(), from.getMonth(), from.getDate()) && d <= end).sort((a, b) => a[0] - b[0]);
  }

  /* ---------------- Analyse ---------------- */
  function analyse(d) {
    const p = d.profile;
    const brand = p.kind === 'Brand';
    const posts = (d.media || []).filter((m) => (m.reach || m.views)).map((m) => {
      const reach = m.reach || m.views || 0;
      const w = (m.likes || 0) + 2 * (m.comments || 0) + 3 * (m.saved || 0) + 4 * (m.shares || 0);
      const hook = firstLine(m.caption);
      return { ...m, reach, wer: reach ? w / reach : 0, saveShare: reach ? ((m.saved || 0) + (m.shares || 0)) / reach : 0, fmt: format(m), hook, style: styleOf(hook), themes: themeOf(m.caption), when: m.ts || m.date, ...dkParts(m.ts || (m.date + 'T12:00:00Z')) };
    });
    // Score: placering (percentil) på rækkevidde, vægtet engagement, gem+delinger pr. rækkevidde og gem+delinger i alt. Robust mod enkelte virale opslag.
    const rank = (key) => { const s = posts.map((x) => x[key]).sort((a, b) => a - b); return (v) => (s.length > 1 ? s.filter((x) => x < v).length / (s.length - 1) : 1); };
    for (const x of posts) x.ss = (x.saved || 0) + (x.shares || 0);
    const rR = rank('reach'), rW = rank('wer'), rS = rank('saveShare'), rA = rank('ss');
    for (const x of posts) x.score = 0.4 * rR(x.reach) + 0.25 * rW(x.wer) + 0.15 * rS(x.saveShare) + 0.2 * rA(x.ss);
    const top = [...posts].sort((a, b) => b.score - a.score);
    const medReach = median(posts.map((x) => x.reach));

    // Formater
    const formats = ['Reel', 'Karrusel', 'Billede'].map((f) => { const l = posts.filter((x) => x.fmt === f); return { f, n: l.length, reach: median(l.map((x) => x.reach)), wer: avg(l.map((x) => x.wer)), score: avg(l.map((x) => x.score)) }; }).filter((x) => x.n);
    formats.sort((a, b) => b.reach - a.reach);
    const reels = posts.filter((x) => x.fmt === 'Reel');
    const reelWatch = reels.length ? { watch: median(reels.map((x) => x.avg_watch || 0)) / 1000, skip: median(reels.map((x) => x.skip_rate || 0)) } : null;

    // Ugedage og tidspunkter (dansk tid)
    const SLOTS = [['morgen', 6, 10, '07:30'], ['frokost', 11, 14, '12:00'], ['eftermiddag', 15, 18, '16:30'], ['aften', 19, 23, '20:00']];
    const slotOf = (h) => SLOTS.find(([, a, b]) => h >= a && h <= b) || SLOTS[3];
    const byDay = DAYS.map((name, wd) => { const l = posts.filter((x) => x.wd === wd); return { wd, name, n: l.length, score: l.length ? avg(l.map((x) => x.score)) : null }; });
    const bySlot = SLOTS.map(([name, , , time]) => { const l = posts.filter((x) => slotOf(x.hour)[0] === name); return { name, time, n: l.length, score: l.length ? avg(l.map((x) => x.score)) : null }; });
    const bestSlot = [...bySlot].filter((x) => x.n >= 2).sort((a, b) => b.score - a.score)[0] || { name: 'aften', time: '20:00', n: 0 };
    const daySlot = (wd) => { const l = posts.filter((x) => x.wd === wd); const s = SLOTS.map(([name, , , time]) => { const k = l.filter((x) => slotOf(x.hour)[0] === name); return { name, time, n: k.length, score: k.length ? avg(k.map((x) => x.score)) : -1 }; }).sort((a, b) => b.score - a.score)[0]; return s && s.n ? s : bestSlot; };

    // Temaer
    const overall = avg(posts.map((x) => x.score)) || 0.5;
    const themes = THEMES.map(([name, , phrase]) => { const l = posts.filter((x) => x.themes.includes(name)); return { name, phrase, n: l.length, score: l.length ? avg(l.map((x) => x.score)) : 0, reach: median(l.map((x) => x.reach)), best: [...l].sort((a, b) => b.score - a.score)[0] }; })
      .filter((x) => x.n >= 2).map((x) => ({ ...x, lift: x.score / overall })).sort((a, b) => b.lift - a.lift);

    // Hook-stile
    const styles = Object.entries(posts.reduce((o, x) => { (o[x.style] ||= []).push(x); return o; }, {})).map(([name, l]) => ({ name, n: l.length, score: avg(l.map((x) => x.score)), lift: avg(l.map((x) => x.score)) / overall, best: [...l].sort((a, b) => b.score - a.score)[0] })).sort((a, b) => b.score - a.score);

    // Sprog i captions (dansk vs. engelsk) – betyder noget, når følgerne primært er danske
    const daWords = /\b(og|jeg|det|til|med|på|er|en|af|for|vi|kjole|du|ikke|har|som|den)\b|[æøå]/i;
    const daShare = posts.length ? posts.filter((x) => daWords.test(clean(x.caption))).length / posts.length : 0;
    const daTop = top.slice(0, 5).filter((x) => daWords.test(clean(x.caption))).length;

    // Publikum
    const aud = d.audience || [];
    const countries = aud.filter((a) => a.dim === 'country');
    const ctot = countries.reduce((s, a) => s + (a.size || 0), 0);
    const dk = countries.find((a) => /^(DK|Denmark|Danmark)$/i.test(a.name));
    const dkShare = ctot && dk ? dk.size / ctot : null;
    const cities = aud.filter((a) => a.dim === 'city').slice(0, 5).map((a) => a.name.split(',')[0]);
    const ga = aud.filter((a) => a.dim === 'gender_age');
    const ages = {}; let women = 0, gtot = 0;
    for (const a of ga) { const [g, age] = String(a.name).split('.'); if (age) ages[age] = (ages[age] || 0) + a.size; if (g === 'F' || g === 'M') gtot += a.size; if (g === 'F') women += a.size; }
    const topAge = Object.entries(ages).sort((a, b) => b[1] - a[1])[0];

    // Tempo: opslag pr. uge de seneste 30 dage
    const since = Date.now() - 30 * 864e5;
    const perWeek = posts.filter((x) => new Date(x.when).getTime() > since).length / (30 / 7);
    // Vækst: nye følgere sidste 30 dage
    const daily = (d.daily || []).filter((x) => x.date >= new Date(since).toISOString().slice(0, 10));
    const newF = daily.reduce((s, x) => s + (x.new_followers || 0), 0);

    return { p, brand, posts, top, medReach, formats, reelWatch, byDay, bySlot, bestSlot, daySlot, themes, styles, overall, daShare, daTop,
      aud: { dkShare, cities, women: gtot ? women / gtot : null, topAge: topAge ? topAge[0] : null, ctot, countries: countries.slice(0, 4) }, perWeek, newF };
  }

  /* ---------------- 7-dages plan + hooks ---------------- */
  function build(a, seed) {
    const r = rng(seed + 1);
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    // Temaer: de bedste med løft, ellers profilens hyppigste. Altid mindst 3.
    let themes = a.themes.filter((t) => t.lift >= 1);
    if (themes.length < 3) themes = [...themes, ...a.themes.filter((t) => !themes.includes(t))].slice(0, 4);
    if (!themes.length) themes = [{ name: 'Dit univers', phrase: a.brand ? 'ugens favoritter' : 'min hverdag', n: 0, lift: 1 }];
    themes = rot(themes.slice(0, 5), seed % Math.max(1, Math.min(5, themes.length)));
    const styles = a.styles.length ? a.styles.map((s) => s.name) : ['Følelse / drøm', 'Råd og how-to'];
    // Stile, der virker for profilen, + to vækst-stile (spørgsmål og tal skaber stop og gem), så der testes noget nyt
    const good = a.styles.filter((x) => x.lift >= 1).map((x) => x.name);
    const mix = [...new Set([...(good.length ? good : styles).slice(0, 3), 'Tal og lister', 'Spørgsmål', 'POV / relaterbar', 'Råd og how-to'])];
    const hook = (style, phrase, k) => { const f = FORMULAS[style] || FORMULAS['Beskrivende']; const s = f[(k + seed) % f.length].replace('{t}', phrase).replace('{T}', cap(phrase)); return a.brand ? weForm(s) : s; };

    // Formater: lad det bedste format bære ugen, men test altid reels (rækkevidde til nye, danske følgere)
    const best = (a.formats[0] || { f: 'Karrusel' }).f;
    const plan7 = a.brand
      ? [best, 'Reel', 'Karrusel', 'Reel', best, 'Karrusel', 'Reel']
      : [best, 'Reel', best, 'Karrusel', 'Reel', best, 'Reel'];
    const goals = ['Rækkevidde', 'Gem', 'Delinger', 'Nye følgere', 'Engagement', 'Gem', 'Delinger'];
    const CTA = a.brand
      ? { 'Rækkevidde': 'Send den til veninden, du skal til fest med', 'Gem': 'Gem den til næste gang, du mangler et outfit', 'Delinger': 'Tag den veninde, der skal have den her kjole', 'Nye følgere': 'Følg med for nye kjoler hver uge', 'Engagement': 'Hvilken vil du vælge – 1, 2 eller 3? Skriv i kommentarerne' , 'Klik': 'Lej looket – link i bio' }
      : { 'Rækkevidde': 'Send den til én, du skal med', 'Gem': 'Gem den til din næste tur', 'Delinger': 'Del med den veninde, der skal se det her', 'Nye følgere': 'Følg med – del 2 kommer', 'Engagement': 'Hvilket billede er dit favorit? Skriv tallet' };
    const ideas = {
      Reel: a.brand ? ['Én kjole, tre måder at style den på', 'Fra hanger til fest på 10 sekunder (før/efter)', 'Kunden prøver kjolen for første gang – ægte reaktion', 'Bag om: sådan gør vi kjolerne klar til næste fest'] : ['7 klip fra ugen med tekst-hook i første sekund', 'Før/efter: fra hverdag til eventyr', 'En tur på 20 sekunder – voiceover på dansk', 'Hvad jeg pakker til en dag i naturen'],
      Karrusel: a.brand ? ['Ugens 5 mest lejede kjoler', 'Outfit-guide til den næste fest (slide 1 = hook)', 'Designerguide: 4 brands du kan leje hos os'] : ['Photo dump fra ugen – stærkeste billede først', 'Moodboard for sæsonen', '5 steder/ting jeg elsker lige nu'],
      Billede: a.brand ? ['Ét stærkt look med pris og størrelse i teksten'] : ['Ét stærkt portræt + personlig tekst'],
    };
    const start = new Date(); start.setDate(start.getDate() + 1);
    // De stærkeste idéer på de stærkeste ugedage
    const dayRank = [...a.byDay].filter((x) => x.n).sort((x, y) => y.score - x.score).map((x) => x.wd);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const date = new Date(start); date.setDate(start.getDate() + i);
      days.push({ date, wd: date.getDay() });
    }
    const order = [...days].sort((x, y) => { const ix = dayRank.indexOf(x.wd), iy = dayRank.indexOf(y.wd); return (ix < 0 ? 9 : ix) - (iy < 0 ? 9 : iy); });
    const strength = new Map(order.map((d, i) => [d.wd, i]));
    const plan = days.map((d, i) => {
      const k = strength.get(d.wd); // 0 = stærkeste dag
      const th = themes[k % themes.length];
      const style = mix[(k + i + seed) % mix.length];
      const f = k === 0 ? best : plan7[i];
      const goal = goals[(i + seed) % goals.length];
      const slot = a.daySlot(d.wd);
      const ref = th.best || a.top[k % Math.max(1, a.top.length)];
      return { date: d.date, wd: d.wd, strong: k <= 1, time: slot.time, slotName: slot.name, format: f, theme: th.name, hook: hook(style, th.phrase, i), style, goal, cta: CTA[goal] || CTA['Engagement'],
        idea: ideas[f][(i + seed) % ideas[f].length], ref };
    });

    // Danske mærkedage inden for 10 dage får en plads i planen (på den første ikke-stjerne-dag fra dag 2)
    const soon = dkCalendar(start).filter(([dt]) => (dt - start) / 864e5 <= 10 && (dt - start) / 864e5 >= 1);
    if (soon.length) {
      const [dt, label] = soon[0];
      const short = label.split(' – ')[0];
      const slot = plan.find((x, i) => i >= 1 && !x.strong && x.date < dt) || plan.find((x) => x.date < dt);
      if (slot) {
        const days = Math.round((dt - slot.date) / 864e5);
        Object.assign(slot, { theme: short, goal: 'Gem', cta: CTA['Gem'], ref: null,
          hook: a.brand ? `${short} om ${days} dage: 3 looks, du stadig kan nå at leje` : `${short} om ${days} dage – sådan gør jeg den til min`,
          idea: a.brand ? `Vis 3 looks til ${short.toLowerCase()} med pris og størrelse – slut med "lej før det er for sent"` : `Forbered ${short.toLowerCase()} sammen med følgerne: outfit, plan eller tradition – på dansk` });
      }
    }
    // Hook-bank: 3 pr. tema i de stile, der virker + nye at teste
    const bank = [];
    themes.slice(0, 4).forEach((th, ti) => { mix.slice(0, 5).forEach((s, si) => { if ((si + ti + seed) % 2 === 0 || bank.length < 6) bank.push({ theme: th.name, style: s, text: hook(s, th.phrase, ti + si) }); }); });
    // Remix af de bedste hooks: del 2, samme hook i nyt format
    const remix = a.top.slice(0, 4).filter((x) => x.hook).map((x) => ({ from: x, ideas: [`"${x.hook}" – del 2`, `Samme idé som ${x.fmt.toLowerCase()} → lav den som ${x.fmt === 'Reel' ? 'karrusel' : 'reel'}`, a.daShare < 0.5 ? `Dansk version: oversæt hooket og læg det som tekst i første sekund` : `Svar på dit eget opslag: "I spurgte – her er mere om ${(x.themes[0] || 'det her').toLowerCase()}"`] }));
    return { plan, bank: bank.slice(0, 16), remix, themes };
  }

  /* ---------------- Visning ---------------- */
  const D = (dt) => `${DAYS[dt.getDay()]} ${dt.getDate()}. ${MONTHS[dt.getMonth()]}`;
  function insights(a) {
    const out = [];
    const f0 = a.formats[0], f1 = a.formats[1];
    if (f0 && f1) out.push(`<b>${esc(f0.f)}</b> når længst ud (median rækkevidde ${fmt(f0.reach)} mod ${fmt(f1.reach)} for ${esc(f1.f.toLowerCase())}).${f1.wer > f0.wer * 1.15 ? ` Til gengæld får ${esc(f1.f.toLowerCase())} mere engagement pr. visning.` : ''}`);
    else if (f0) out.push(`Alle opslag de seneste 90 dage er <b>${esc(f0.f.toLowerCase())}</b>. Median rækkevidde ${fmt(f0.reach)}.`);
    if (!a.posts.some((x) => x.fmt === 'Reel')) out.push('Du har ingen reels de seneste 90 dage. Reels er den nemmeste vej til nye følgere, der ikke kender dig endnu – planen tester derfor 3 reels i ugen.');
    else if (a.reelWatch && a.reelWatch.skip > 0.6) out.push(`Dine reels bliver sprunget over af <b>${pct(a.reelWatch.skip)}</b> i starten (gns. visning ${a.reelWatch.watch.toFixed(1).replace('.', ',')} sek). De første 1–2 sekunder skal have et tydeligt hook med tekst på skærmen.`);
    if (a.themes[0]) out.push(`Temaet <b>${esc(a.themes[0].name.toLowerCase())}</b> klarer sig bedst (${a.themes[0].lift.toFixed(1).replace('.', ',')}× dit gennemsnit, ${a.themes[0].n} opslag).${a.themes[1] ? ` Derefter <b>${esc(a.themes[1].name.toLowerCase())}</b>.` : ''}`);
    if (a.styles[0]) out.push(`Hook-stilen <b>${esc(a.styles[0].name.toLowerCase())}</b> giver de bedste resultater hos dig – fx "${esc(a.styles[0].best.hook || '…')}".`);
    const bd = [...a.byDay].filter((x) => x.n >= 2).sort((x, y) => y.score - x.score);
    if (bd.length >= 2) out.push(`Bedste dage: <b>${esc(bd[0].name)}</b> og <b>${esc(bd[1].name)}</b>. Bedste tidspunkt: <b>${esc(a.bestSlot.name)}</b> (ca. kl. ${a.bestSlot.time} dansk tid).`);
    out.push(`Du poster ca. <b>${a.perWeek.toFixed(1).replace('.', ',')}</b> gange om ugen. ${a.perWeek < 4 ? 'Planen løfter det til 7 opslag – det er den hurtigste vækstmotor.' : 'Hold tempoet, og flyt energien over i stærkere hooks.'}`);
    if (a.aud.dkShare !== null) {
      const dkTxt = `<b>${pct(a.aud.dkShare)}</b> af dine følgere er i Danmark${a.aud.cities.length ? ` (flest i ${esc(a.aud.cities.slice(0, 3).join(', '))})` : ''}.`;
      out.push(a.daShare < 0.5 ? `${dkTxt} Men kun ${pct(a.daShare)} af dine captions er på dansk. Test danske hooks som tekst på billedet – det giver danske følgere en grund til at stoppe op og dele.` : `${dkTxt} Dine captions er primært på dansk – godt, det matcher målgruppen.`);
    }
    return out;
  }

  function view(v, d, ctx) {
    const a = analyse(d);
    const pid = String(a.p.id);
    if (!a.posts.length) { v.innerHTML = `<div class="stack"><span class="cap">Content strategi</span><h1>${esc(ctx.nameOf(a.p))}</h1></div><p class="notice">Der er ingen opslag med tal endnu. Tryk "Opdater nu", og prøv igen.</p>`; return; }
    const b = build(a, st.seed);
    const cal = dkCalendar(new Date(Date.now() + 864e5));
    const ai = st.ai[pid];
    const card = (x, i) => `<a class="sg-post" href="${esc(x.permalink || '#')}" target="_blank" rel="noopener">
        <span class="sg-rank">${i + 1}</span>${x.thumb || x.url ? `<img loading="lazy" src="${esc(x.thumb || x.url)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
        <span class="sg-pbody"><b>"${esc(x.hook || 'Uden tekst')}"</b><small>${esc(x.fmt)} · ${fmt(x.reach)} rækkevidde · ${fmt(x.saved)} gem · ${fmt(x.shares)} delinger · ${esc(x.style)}</small></span></a>`;
    v.innerHTML = `
    <section class="head"><div class="stack"><span class="cap">Content strategi · kun admin</span><h1>${esc(ctx.nameOf(a.p))}</h1>
      <span class="muted">Bygget på ${a.posts.length} opslag de seneste 90 dage · median rækkevidde ${fmt(a.medReach)} · +${fmt(a.newF)} følgere de seneste 30 dage</span></div>
      <div class="row"><button type="button" class="btn" id="sgNew">Ny variation</button><button type="button" class="btn" id="sgCopy">Kopiér plan</button><button type="button" class="btn lime" id="sgAi">${st.aiBusy ? 'Skriver …' : ai ? 'Skriv igen med AI' : 'Skriv med AI'}</button></div></section>
    ${st.aiErr ? `<p class="notice">${esc(st.aiErr)}</p>` : ''}
    <section class="sg-grid">
      <div class="panel stack" style="gap:10px"><h2>Målgruppen</h2>
        ${a.aud.dkShare !== null ? `<div class="sg-big">${pct(a.aud.dkShare)}<small>følgere i Danmark</small></div>` : '<p class="muted">Publikumsdata kommer, når Instagram har nok følgere at måle på.</p>'}
        <p class="muted" style="margin:0">${[a.aud.cities.length ? 'Byer: ' + esc(a.aud.cities.join(', ')) : '', a.aud.women !== null ? `${pct(a.aud.women)} kvinder (af dem med oplyst køn)` : '', a.aud.topAge ? `største aldersgruppe ${esc(a.aud.topAge)} år` : ''].filter(Boolean).join(' · ')}</p>
        ${a.aud.countries.length > 1 ? `<p class="muted" style="margin:0;font-size:13px">${a.aud.countries.map((c) => `${esc(c.name)} ${pct(c.size / a.aud.ctot)}`).join(' · ')}</p>` : ''}</div>
      <div class="panel stack" style="gap:8px"><h2>Det siger dataene</h2><ul class="sg-list">${insights(a).map((x) => `<li>${x}</li>`).join('')}</ul></div>
    </section>
    ${cal.length ? `<section class="panel"><h2>Aktuelt i Danmark de næste 3 uger</h2><p style="margin:6px 0 0">${cal.map(([dt, n]) => `<span class="tag" style="margin:0 6px 6px 0;display:inline-block">${dt.getDate()}. ${MONTHS[dt.getMonth()]} · ${esc(n)}</span>`).join('')}</p></section>` : ''}
    ${ai ? aiBlock(ai) : ''}
    <section class="stack" id="sgTrends" style="gap:12px"></section>
    <section class="stack" style="gap:12px"><div class="head"><h2>7-dages plan ${ai ? '<span class="muted" style="font-size:14px">· automatisk udgave</span>' : ''}</h2><span class="muted" style="font-size:13px">Tider er dansk tid. ★ = dine stærkeste dage.</span></div>
      <div class="sg-days">${b.plan.map((x) => `<article class="sg-day ${x.strong ? 'on' : ''}">
        <div class="sg-dh"><b>${x.strong ? '★ ' : ''}${esc(D(x.date))}</b><span>kl. ${esc(x.time)}</span></div>
        <div class="row" style="gap:6px"><span class="tag">${esc(x.format)}</span><span class="tag">${esc(x.theme)}</span><span class="tag">Mål: ${esc(x.goal)}</span></div>
        <p class="sg-hook">"${esc(x.hook)}"</p>
        <p class="sg-idea">${esc(x.idea)}</p>
        <p class="sg-cta"><span class="cap">CTA</span> ${esc(x.cta)}</p>
        ${x.ref && x.ref.permalink ? `<a class="sg-ref" href="${esc(x.ref.permalink)}" target="_blank" rel="noopener">Bygger på: "${esc(x.ref.hook || 'opslag')}" (${fmt(x.ref.reach)})</a>` : ''}
        <p class="sg-story"><span class="cap">Stories</span> ${esc(storyIdea(x, a))}</p></article>`).join('')}</div></section>
    <section class="split"><div class="big stack" style="gap:10px"><h2>Dine bedste opslag</h2><p class="muted" style="margin:0;font-size:13px">Rangeret efter rækkevidde, vægtet engagement (gem og delinger tæller mest) – ikke kun likes.</p>
      <div class="sg-posts">${a.top.slice(0, 6).map(card).join('')}</div></div>
      <div class="side stack" style="gap:10px"><h2>Hook-stile</h2><table class="sg-table"><thead><tr><th>Stil</th><th class="r">Opslag</th><th class="r">Score</th></tr></thead><tbody>
        ${a.styles.map((s) => `<tr><td>${esc(s.name)}</td><td class="r">${s.n}</td><td class="r" style="color:${s.lift >= 1 ? 'var(--green)' : 'inherit'}">${s.lift.toFixed(1).replace('.', ',')}×</td></tr>`).join('')}</tbody></table>
        <h2 style="margin-top:10px">Temaer</h2><table class="sg-table"><thead><tr><th>Tema</th><th class="r">Opslag</th><th class="r">Score</th></tr></thead><tbody>
        ${a.themes.map((s) => `<tr><td>${esc(s.name)}</td><td class="r">${s.n}</td><td class="r" style="color:${s.lift >= 1 ? 'var(--green)' : 'inherit'}">${s.lift.toFixed(1).replace('.', ',')}×</td></tr>`).join('') || '<tr><td colspan="3" class="muted">For få opslag pr. tema endnu.</td></tr>'}</tbody></table></div></section>
    <section class="stack" style="gap:10px"><h2>Hook-bank</h2><p class="muted" style="margin:0;font-size:13px">Bygget på dine bedste temaer og de hook-stile, der virker hos dig, plus nye stile at teste. Klik for at kopiere.</p>
      <div class="sg-bank">${b.bank.map((h) => `<button type="button" class="sg-chip" data-sgcopy="${esc(h.text)}"><span>${esc(h.text)}</span><small>${esc(h.theme)} · ${esc(h.style)}</small></button>`).join('')}</div>
      ${b.remix.length ? `<h2 style="margin-top:8px">Genbrug dine vindere</h2><div class="sg-bank">${b.remix.map((r) => r.ideas.map((t) => `<button type="button" class="sg-chip" data-sgcopy="${esc(t)}"><span>${esc(t)}</span><small>Fra "${esc(r.from.hook)}"</small></button>`).join('')).join('')}</div>` : ''}</section>
    <p class="muted" style="font-size:13px">Opdateres automatisk, når portalen henter nye tal (to gange i døgnet). Planen er kun synlig for admin.</p>`;

    v.querySelector('#sgNew').onclick = () => { st.seed++; view(v, d, ctx); };
    v.querySelector('#sgCopy').onclick = () => copy(planText(a, b, ai), ctx);
    v.querySelector('#sgAi').onclick = () => runAi(v, d, ctx, pid);
    v.querySelectorAll('[data-sgcopy]').forEach((el) => { el.onclick = () => copy(el.dataset.sgcopy, ctx); });
    trends(v.querySelector('#sgTrends'), ctx, pid);
    if (st.ai[pid] === undefined && !st.aiBusy) { st.ai[pid] = null; ctx.api('/strategy/' + encodeURIComponent(pid) + '/ai').then((x) => { if (x && x.plan) { st.ai[pid] = x; if (document.body.contains(v) && ctx.current() === pid) view(v, d, ctx); } }).catch(() => {}); }
  }

  /* ---------------- Trender lige nu (hashtag-radar) ---------------- */
  // Henter top-opslag på hashtags via Metas officielle Hashtag Search (kræver IG_GRAPH_TOKEN på portalen).
  const tr = {}; // pr. profil: { data, busy, err, edit, filter }
  const hookOf = (c) => { const line = String(c || '').split(/\n/).map((x) => x.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/\s+/g, ' ').trim()).find((x) => x.length > 2) || ''; return line.length > 140 ? line.slice(0, 137).trim() + '…' : line; };
  const ago = (ts) => { const h = Math.max(1, Math.round((Date.now() - Date.parse(ts)) / 3600e3)); return h < 48 ? h + ' t siden' : Math.round(h / 24) + ' dage siden'; };
  function trends(el, ctx, pid) {
    if (!el) return;
    const t = tr[pid] || (tr[pid] = { data: null, busy: false, err: '', edit: false, filter: '', all: false });
    const rerender = () => { if (document.body.contains(el) && ctx.current() === pid) trends(el, ctx, pid); };
    const load = (method) => {
      t.busy = true; t.err = ''; rerender();
      ctx.api('/trends/' + encodeURIComponent(pid) + (method ? '' : '?auto=1'), method ? { method } : undefined)
        .then((x) => { t.data = x; }).catch((e) => { t.err = e.message; }).finally(() => { t.busy = false; rerender(); });
    };
    if (!t.data && !t.busy && !t.err) { load(); }
    const x = t.data || {};
    const tags = x.tags || [];
    const links = `<span class="muted" style="font-size:13px">Se også: ${tags.slice(0, 4).map((g) => `<a href="https://www.instagram.com/explore/tags/${encodeURIComponent(g)}/" target="_blank" rel="noopener">#${esc(g)}</a>`).join(' · ')}${tags.length ? ' · ' : ''}<a href="https://ads.tiktok.com/business/creativecenter/inspiration/popular/hashtag/pc/en?region=DK&period=7" target="_blank" rel="noopener">TikTok-trends i Danmark</a></span>`;
    const tagEditor = `<div class="panel stack" style="gap:8px"><label class="cap" for="sgTags">Hashtags at holde øje med (uden #, adskilt af komma, max 15)</label>
      <textarea id="sgTags" rows="2" style="width:100%">${esc(tags.join(', '))}</textarea>
      <div class="row"><button type="button" class="btn lime" id="sgTagSave">Gem hashtags</button><button type="button" class="btn" id="sgTagCancel">Annullér</button>
      <span class="muted" style="font-size:13px">Instagram tillader 30 forskellige hashtags pr. uge (delt mellem alle profiler). Brugt: ${x.usedThisWeek || 0}/30.</span></div></div>`;
    let body = '';
    if (t.busy && !x.posts) body = '<p class="muted">Henter trends …</p>';
    else if (x.setup) body = `<div class="panel stack" style="gap:6px"><b>Radaren mangler en Meta-nøgle</b>
      <p class="muted" style="margin:0">Når nøglen <code>IG_GRAPH_TOKEN</code> er lagt på portalen i Cloudflare, henter radaren de mest populære opslag lige nu på de hashtags, du vælger under "Vælg hashtags" – også fra profiler, du ikke følger. Indtil da kan du bruge linkene nedenfor.</p></div>`;
    else if (x.empty) body = '<p class="muted">Ingen trends hentet endnu. Tryk "Hent nu".</p>';
    else if (x.posts) {
      const list = x.posts.filter((p) => !t.filter || p.tags.includes(t.filter))
        .map((p) => ({ ...p, score: (p.likes || 0) + 3 * (p.comments || 0), hook: hookOf(p.caption) }))
        .sort((a, b) => b.score - a.score);
      const shown = t.all ? list.slice(0, 48) : list.slice(0, 10);
      body = `<div class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="sg-chip${t.filter ? '' : ' on'}" data-trf="" style="padding:4px 10px">Alle</button>${tags.map((g) => `<button type="button" class="sg-chip${t.filter === g ? ' on' : ''}" data-trf="${esc(g)}" style="padding:4px 10px">#${esc(g)}</button>`).join('')}</div>
        ${(x.errors || []).length ? `<p class="notice" style="margin:0">${x.errors.map(esc).join('<br>')}</p>` : ''}
        <div class="sg-trends">${shown.map((p) => `<article class="sg-tr">
          <a href="${esc(p.permalink)}" target="_blank" rel="noopener" class="sg-trimg">${p.img ? `<img loading="lazy" src="${esc(p.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span>${p.type === 'VIDEO' ? '▶ Reel' : p.type === 'CAROUSEL_ALBUM' ? 'Karrusel' : 'Billede'}</span></a>
          <div class="sg-trbody"><b>${p.hook ? `"${esc(p.hook)}"` : '<span class="muted">Uden tekst</span>'}</b>
          <small>${p.likes == null ? 'likes skjult' : fmt(p.likes) + ' likes'} · ${fmt(p.comments)} kommentarer · ${esc(ago(p.ts))} · ${p.tags.map((g) => '#' + esc(g)).join(' ')}</small>
          <span class="sg-tract">${p.hook ? `<button type="button" data-sgcopy="${esc(p.hook)}">Kopiér hook</button> · ` : ''}<a href="${esc(p.permalink)}" target="_blank" rel="noopener">Åbn ↗</a></span></div></article>`).join('') || '<p class="muted">Ingen opslag på dette hashtag.</p>'}</div>
        ${list.length > shown.length ? `<button type="button" class="btn" id="sgTrMore">Vis flere (${Math.min(list.length, 48) - shown.length})</button>` : ''}
        <span class="muted" style="font-size:13px">Hentet ${esc(new Date(x.at).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} via @${esc(x.searcher || '')}. Instagram viser ikke, hvem der har lavet opslaget, før du åbner det. Hashtags: ${x.usedThisWeek || 0}/30 brugt denne uge.</span>`;
    }
    el.innerHTML = `<div class="head"><div class="stack" style="gap:2px"><h2>Trender lige nu</h2><span class="muted" style="font-size:13px">Mest populære opslag på Instagram på dine hashtags – fra alle profiler, ikke kun dem du følger.</span></div>
      <div class="row"><button type="button" class="btn" id="sgTagEdit">Vælg hashtags</button>${x.setup ? '' : `<button type="button" class="btn lime" id="sgTrLoad">${t.busy ? 'Henter …' : 'Hent nu'}</button>`}</div></div>
      ${t.err ? `<p class="notice" style="margin:0">${esc(t.err)}</p>` : ''}${t.edit ? tagEditor : ''}${body}${links}`;
    const q = (s) => el.querySelector(s);
    q('#sgTagEdit').onclick = () => { t.edit = !t.edit; rerender(); };
    if (q('#sgTrLoad')) q('#sgTrLoad').onclick = () => { if (!t.busy) load('POST'); };
    if (q('#sgTagCancel')) q('#sgTagCancel').onclick = () => { t.edit = false; rerender(); };
    if (q('#sgTagSave')) q('#sgTagSave').onclick = async () => {
      try {
        const r = await ctx.api('/trends/' + encodeURIComponent(pid), { method: 'PATCH', body: { tags: q('#sgTags').value.split(/[,\s]+/) } });
        t.edit = false; t.filter = ''; t.data = { ...(t.data || {}), tags: r.tags }; ctx.toast('Hashtags gemt'); if (!t.data.setup) load('POST'); else rerender();
      } catch (e) { ctx.toast(e.message); }
    };
    if (q('#sgTrMore')) q('#sgTrMore').onclick = () => { t.all = true; rerender(); };
    el.querySelectorAll('[data-trf]').forEach((b) => { b.onclick = () => { t.filter = b.dataset.trf; rerender(); }; });
    el.querySelectorAll('[data-sgcopy]').forEach((b) => { b.onclick = () => copy(b.dataset.sgcopy, ctx); });
  }

  function storyIdea(x, a) {
    const s = a.brand
      ? ['Afstemning: "Hvilken kjole skal vi vise næste gang?"', 'Spørgeboks: "Hvilken fest skal du til?"', 'Bag om: pakning af dagens ordrer', 'Quiz: gæt designeren', 'Del dagens opslag + "nyt i appen"-klistermærke', 'Kundebillede (med tilladelse) + link', 'Nedtælling til næste prøvedag']
      : ['Afstemning: "Skal jeg vise mere af det her?"', 'Spørgeboks: "Spørg mig om alt om ' + x.theme.toLowerCase() + '"', 'Bag om billedet fra dagens opslag', 'Slider: hvor meget elsker du ' + x.theme.toLowerCase() + '?', 'Del dagens opslag med et personligt twist', 'Ugens højdepunkter i 3 slides', 'Nedtælling til del 2'];
    return s[(x.date.getDate() + st.seed) % s.length];
  }

  function aiBlock(ai) {
    return `<section class="stack" style="gap:12px"><div class="head"><h2>AI-plan <span class="muted" style="font-size:14px">· skrevet ${esc(new Date(ai.at).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span></h2></div>
      ${ai.summary ? `<p class="panel" style="margin:0">${esc(ai.summary)}</p>` : ''}
      <div class="sg-days">${(ai.plan || []).map((x) => `<article class="sg-day">
        <div class="sg-dh"><b>${esc(x.day)}</b><span>kl. ${esc(x.time)}</span></div>
        <div class="row" style="gap:6px"><span class="tag">${esc(x.format)}</span><span class="tag">${esc(x.theme)}</span><span class="tag">Mål: ${esc(x.goal)}</span></div>
        <p class="sg-hook">"${esc(x.hook)}"</p><p class="sg-idea">${esc(x.outline)}</p>
        ${x.caption ? `<p class="sg-idea" style="white-space:pre-line"><span class="cap">Caption</span> ${esc(x.caption)}</p>` : ''}
        <p class="sg-cta"><span class="cap">CTA</span> ${esc(x.cta)}</p>${x.why ? `<p class="sg-ref" style="pointer-events:none">${esc(x.why)}</p>` : ''}</article>`).join('')}</div>
      ${(ai.hooks || []).length ? `<div class="sg-bank">${ai.hooks.map((h) => `<button type="button" class="sg-chip" data-sgcopy="${esc(h.text)}"><span>${esc(h.text)}</span><small>${esc(h.based_on || '')}</small></button>`).join('')}</div>` : ''}</section>`;
  }

  async function runAi(v, d, ctx, pid) {
    if (st.aiBusy) return;
    st.aiBusy = true; st.aiErr = ''; view(v, d, ctx);
    try { st.ai[pid] = await ctx.api('/strategy/' + encodeURIComponent(pid) + '/ai', { method: 'POST', body: { brand: d.profile.kind === 'Brand' } }); }
    catch (e) { st.aiErr = e.message; }
    st.aiBusy = false;
    if (ctx.current() === pid) view(v, d, ctx);
  }

  function planText(a, b, ai) {
    const L = [`CONTENT STRATEGI – ${a.p.display_name || a.p.name || a.p.username} (@${a.p.username})`, ''];
    if (ai && ai.plan) {
      L.push('AI-PLAN');
      for (const x of ai.plan) L.push(`${x.day} kl. ${x.time} · ${x.format} · ${x.theme} · Mål: ${x.goal}`, `Hook: "${x.hook}"`, x.outline, x.caption ? 'Caption: ' + x.caption : '', 'CTA: ' + x.cta, '');
      L.push('');
    }
    L.push('7-DAGES PLAN');
    for (const x of b.plan) L.push(`${D(x.date)} kl. ${x.time} · ${x.format} · ${x.theme} · Mål: ${x.goal}`, `Hook: "${x.hook}"`, `Idé: ${x.idea}`, `CTA: ${x.cta}`, `Stories: ${storyIdea(x, a)}`, '');
    L.push('HOOK-BANK', ...b.bank.map((h) => '– ' + h.text));
    return L.filter((x, i, arr) => !(x === '' && arr[i - 1] === '')).join('\n');
  }
  async function copy(t, ctx) { try { await navigator.clipboard.writeText(t); ctx.toast('Kopieret'); } catch (_) { ctx.toast('Kunne ikke kopiere'); } }

  return { view, analyse, build };
})();
