// Limestudio Portal – Cloudflare Worker
// Henter Instagram-tal via Windsor.ai, gemmer dem i SQLite (Durable Object) og
// serverer admin-portalen (kun med login) samt offentlige brand-links (/b/<token>).
import { DurableObject } from 'cloudflare:workers';
import FILES from './files.generated.js';

const serve = (file) => {
  const f = FILES[file];
  if (!f) return new Response('Ikke fundet', { status: 404 });
  return new Response(f[0], { headers: { 'content-type': f[1], 'cache-control': file.startsWith('/static/') ? 'public, max-age=300' : 'no-store',
    'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' } });
};

const WINDSOR = 'https://connectors.windsor.ai/instagram';
const COOKIE = 'ls_session';
const SESSION_DAYS = 30;

/* ------------------------------------------------------------------ */
/* Database                                                            */
/* ------------------------------------------------------------------ */
export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY, username TEXT, name TEXT, display_name TEXT,
        kind TEXT DEFAULT 'Creator', bio TEXT, website TEXT, followers INTEGER,
        follows INTEGER, media_count INTEGER, rates TEXT DEFAULT '[]',
        hidden INTEGER DEFAULT 0, updated TEXT);
      CREATE TABLE IF NOT EXISTS daily (
        profile TEXT, date TEXT, reach INTEGER, views INTEGER, new_followers INTEGER,
        interactions INTEGER, followers INTEGER, PRIMARY KEY (profile, date));
      CREATE TABLE IF NOT EXISTS media (
        id TEXT PRIMARY KEY, profile TEXT, date TEXT, ts TEXT, type TEXT, product TEXT,
        caption TEXT, permalink TEXT, url TEXT, thumb TEXT, reach INTEGER, views INTEGER,
        engagement INTEGER, likes INTEGER, comments INTEGER, saved INTEGER, shares INTEGER,
        avg_watch INTEGER, skip_rate REAL, updated TEXT);
      CREATE TABLE IF NOT EXISTS stories (
        id TEXT PRIMARY KEY, profile TEXT, ts TEXT, reach INTEGER, views INTEGER,
        replies INTEGER, shares INTEGER, exits INTEGER, interactions INTEGER,
        thumb TEXT, permalink TEXT, updated TEXT);
      CREATE TABLE IF NOT EXISTS audience (
        profile TEXT, dim TEXT, name TEXT, size INTEGER, PRIMARY KEY (profile, dim, name));
      CREATE TABLE IF NOT EXISTS shares (
        token TEXT PRIMARY KEY, profile TEXT, brand TEXT, level TEXT, media_ids TEXT,
        show_rates INTEGER DEFAULT 0, expires TEXT, created TEXT, views INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    `);
    try { this.sql.exec("ALTER TABLE shares ADD COLUMN lang TEXT DEFAULT 'da'"); } catch (_) { /* findes allerede */ }
  }
  q(sql, ...b) { return this.sql.exec(sql, ...b.map((v) => (v === undefined ? null : v))).toArray(); }

  setMeta(key, value) { this.q('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, JSON.stringify(value)); }
  getMeta(key) { const r = this.q('SELECT value FROM meta WHERE key = ?', key)[0]; return r ? JSON.parse(r.value) : null; }

  upsertProfile(p) {
    this.q(`INSERT INTO profiles (id, username, name, bio, website, followers, follows, media_count, updated)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET username=excluded.username, name=excluded.name, bio=excluded.bio,
            website=excluded.website, followers=excluded.followers, follows=excluded.follows,
            media_count=excluded.media_count, updated=excluded.updated`,
      p.id, p.username, p.name, p.bio, p.website, p.followers, p.follows, p.media_count, p.updated);
  }
  updateProfile(id, f) {
    if (f.display_name !== undefined) this.q('UPDATE profiles SET display_name = ? WHERE id = ?', f.display_name || null, id);
    if (f.kind !== undefined) this.q('UPDATE profiles SET kind = ? WHERE id = ?', f.kind, id);
    if (f.rates !== undefined) this.q('UPDATE profiles SET rates = ? WHERE id = ?', JSON.stringify(f.rates), id);
    if (f.hidden !== undefined) this.q('UPDATE profiles SET hidden = ? WHERE id = ?', f.hidden ? 1 : 0, id);
  }
  upsertDaily(rows) {
    for (const r of rows) {
      this.q(`INSERT INTO daily (profile, date, reach, views, new_followers, interactions, followers)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(profile, date) DO UPDATE SET
                reach = COALESCE(excluded.reach, daily.reach), views = COALESCE(excluded.views, daily.views),
                new_followers = COALESCE(excluded.new_followers, daily.new_followers),
                interactions = COALESCE(excluded.interactions, daily.interactions),
                followers = COALESCE(excluded.followers, daily.followers)`,
        r.profile, r.date, r.reach ?? null, r.views ?? null, r.new_followers ?? null, r.interactions ?? null, r.followers ?? null);
    }
  }
  upsertMedia(rows) {
    for (const m of rows) {
      this.q(`INSERT OR REPLACE INTO media (id, profile, date, ts, type, product, caption, permalink, url, thumb, reach, views,
              engagement, likes, comments, saved, shares, avg_watch, skip_rate, updated)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.id, m.profile, m.date, m.ts, m.type, m.product, m.caption, m.permalink, m.url, m.thumb, m.reach, m.views,
        m.engagement, m.likes, m.comments, m.saved, m.shares, m.avg_watch, m.skip_rate, m.updated);
    }
  }
  upsertStories(rows) {
    for (const s of rows) {
      // Behold de højeste tal, vi har set, så en story ikke "taber" tal efter 24 timer.
      this.q(`INSERT INTO stories (id, profile, ts, reach, views, replies, shares, exits, interactions, thumb, permalink, updated)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                reach = MAX(COALESCE(excluded.reach,0), COALESCE(stories.reach,0)),
                views = MAX(COALESCE(excluded.views,0), COALESCE(stories.views,0)),
                replies = MAX(COALESCE(excluded.replies,0), COALESCE(stories.replies,0)),
                shares = MAX(COALESCE(excluded.shares,0), COALESCE(stories.shares,0)),
                exits = MAX(COALESCE(excluded.exits,0), COALESCE(stories.exits,0)),
                interactions = MAX(COALESCE(excluded.interactions,0), COALESCE(stories.interactions,0)),
                thumb = COALESCE(excluded.thumb, stories.thumb), permalink = COALESCE(excluded.permalink, stories.permalink),
                updated = excluded.updated`,
        s.id, s.profile, s.ts, s.reach, s.views, s.replies, s.shares, s.exits, s.interactions, s.thumb, s.permalink, s.updated);
    }
  }
  replaceAudience(profile, dim, rows) {
    if (!rows.length) return;
    this.q('DELETE FROM audience WHERE profile = ? AND dim = ?', profile, dim);
    for (const r of rows) this.q('INSERT OR REPLACE INTO audience (profile, dim, name, size) VALUES (?, ?, ?, ?)', profile, dim, r.name, r.size);
  }

  listProfiles() {
    const ps = this.q('SELECT * FROM profiles WHERE hidden = 0 ORDER BY COALESCE(display_name, name, username)');
    const since = isoDay(-30);
    return ps.map((p) => {
      const g = this.q('SELECT COALESCE(SUM(new_followers),0) AS n FROM daily WHERE profile = ? AND date >= ?', p.id, since)[0];
      const er = this.q('SELECT AVG(CAST(engagement AS REAL) / NULLIF(reach,0)) AS er FROM media WHERE profile = ? AND date >= ? AND reach > 0', p.id, since)[0];
      const sh = this.q('SELECT COUNT(*) AS n FROM shares WHERE profile = ? AND (expires IS NULL OR expires > ?)', p.id, new Date().toISOString())[0];
      return { ...p, rates: JSON.parse(p.rates || '[]'), growth30: g.n, er30: er.er, shares: sh.n };
    });
  }

  profileData(id, days = 30) {
    const p = this.q('SELECT * FROM profiles WHERE id = ?', id)[0];
    if (!p) return null;
    p.rates = JSON.parse(p.rates || '[]');
    const daily = this.q('SELECT * FROM daily WHERE profile = ? ORDER BY date', id);
    const media = this.q('SELECT * FROM media WHERE profile = ? ORDER BY COALESCE(ts, date) DESC', id);
    const stories = this.q('SELECT * FROM stories WHERE profile = ? ORDER BY ts DESC', id);
    const audience = this.q('SELECT dim, name, size FROM audience WHERE profile = ? ORDER BY size DESC', id);
    return { profile: p, daily, media, stories, audience, days, lastSync: this.getMeta('lastSync') };
  }

  createShare(s) {
    this.q('INSERT INTO shares (token, profile, brand, level, media_ids, show_rates, expires, created, lang) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      s.token, s.profile, s.brand, s.level, JSON.stringify(s.media_ids || []), s.show_rates ? 1 : 0, s.expires, new Date().toISOString(), s.lang === 'en' ? 'en' : 'da');
  }
  listShares(profile) {
    const rows = profile ? this.q('SELECT * FROM shares WHERE profile = ? ORDER BY created DESC', profile) : this.q('SELECT * FROM shares ORDER BY created DESC');
    return rows.map((r) => ({ ...r, media_ids: JSON.parse(r.media_ids || '[]') }));
  }
  deleteShare(token) { this.q('DELETE FROM shares WHERE token = ?', token); }
  openShare(token) {
    const s = this.q('SELECT * FROM shares WHERE token = ?', token)[0];
    if (!s) return null;
    if (s.expires && s.expires < new Date().toISOString()) return { expired: true, lang: s.lang };
    this.q('UPDATE shares SET views = views + 1 WHERE token = ?', token);
    return { ...s, media_ids: JSON.parse(s.media_ids || '[]') };
  }
}

/* ------------------------------------------------------------------ */
/* Hjælpere                                                            */
/* ------------------------------------------------------------------ */
function isoDay(offset = 0) { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); }
// Windsor sender HTML-escapede tekster og links (&amp;), så de rulles tilbage her
const un = (v) => (v === null || v === undefined ? null : String(v).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const store = (env) => env.STORE.get(env.STORE.idFromName('main'));
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a)), y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
async function makeSession(env) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  return `${exp}.${await hmac(env.SESSION_SECRET, 'admin.' + exp)}`;
}
async function isAuthed(request, env) {
  if (!env.SESSION_SECRET) return false;
  const c = (request.headers.get('cookie') || '').split(/;\s*/).find((x) => x.startsWith(COOKIE + '='));
  if (!c) return false;
  const [exp, sig] = c.slice(COOKIE.length + 1).split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return safeEqual(sig, await hmac(env.SESSION_SECRET, 'admin.' + exp));
}
function randomToken(len = 10) {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(b, (x) => a[x % a.length]).join('');
}

/* ------------------------------------------------------------------ */
/* Windsor-synkronisering                                              */
/* ------------------------------------------------------------------ */
// SPÆRRE: Portalen må aldrig hente beskeder (DM'er), kommentartekster eller hvem der har kommenteret.
// Den må kun læse statistik. Alle felter tjekkes her, før noget hentes – også hvis koden ændres senere.
const FORBIDDEN_FIELD = /message|conversation|comment_(text|username|id|parent|timestamp|like|reply)/i;
const ALLOWED_FIELD = /^[a-z0-9_]+$/;

async function windsor(env, fields, preset) {
  for (const f of fields) {
    if (!ALLOWED_FIELD.test(f) || FORBIDDEN_FIELD.test(f)) throw new Error(`Feltet "${f}" er spærret i portalen`);
  }
  const u = new URL(WINDSOR);
  u.searchParams.set('api_key', env.WINDSOR_API_KEY);
  u.searchParams.set('fields', fields.join(','));
  if (preset) u.searchParams.set('date_preset', preset);
  const r = await fetch(u, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`Windsor ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return Array.isArray(j) ? j : (j.data || []);
}

async function runSync(env) {
  if (!env.WINDSOR_API_KEY) throw new Error('WINDSOR_API_KEY mangler');
  const db = store(env);
  const now = new Date().toISOString();
  const today = isoDay(0);
  const errors = [];
  const step = async (name, fn) => { try { await fn(); } catch (e) { errors.push(`${name}: ${e.message}`); } };

  await step('profil', async () => {
    const rows = await windsor(env, ['account_id', 'username', 'name', 'followers_count', 'follows_count', 'media_count', 'biography', 'website']);
    for (const r of rows) {
      if (!r.account_id) continue;
      await db.upsertProfile({ id: String(r.account_id), username: r.username, name: un(r.name), bio: un(r.biography), website: un(r.website),
        followers: num(r.followers_count), follows: num(r.follows_count), media_count: num(r.media_count), updated: now });
      await db.upsertDaily([{ profile: String(r.account_id), date: today, followers: num(r.followers_count) }]);
    }
  });
  await step('dagstal (rækkevidde, følgere)', async () => {
    const rows = await windsor(env, ['date', 'account_id', 'reach', 'follower_count'], 'last_30d');
    await db.upsertDaily(rows.filter((r) => r.account_id && r.date).map((r) => ({ profile: String(r.account_id), date: r.date, reach: num(r.reach), new_followers: num(r.follower_count) })));
  });
  await step('dagstal (visninger, interaktioner)', async () => {
    const rows = await windsor(env, ['date', 'account_id', 'views', 'total_interactions'], 'last_30d');
    await db.upsertDaily(rows.filter((r) => r.account_id && r.date).map((r) => ({ profile: String(r.account_id), date: r.date, views: num(r.views), interactions: num(r.total_interactions) })));
  });
  await step('opslag og reels', async () => {
    const rows = await windsor(env, ['account_id', 'media_id', 'date', 'timestamp', 'media_type', 'media_product_type', 'media_caption',
      'media_permalink', 'media_url', 'media_thumbnail_url', 'media_reach', 'media_views', 'media_engagement', 'media_like_count',
      'media_comments_count', 'media_saved', 'media_shares', 'media_reel_avg_watch_time', 'media_reel_skip_rate'], 'last_90d');
    await db.upsertMedia(rows.filter((r) => r.media_id && r.account_id).map((r) => ({
      id: String(r.media_id), profile: String(r.account_id), date: r.date, ts: r.timestamp, type: r.media_type, product: r.media_product_type,
      caption: un(r.media_caption), permalink: un(r.media_permalink), url: un(r.media_url), thumb: un(r.media_thumbnail_url),
      reach: num(r.media_reach), views: num(r.media_views), engagement: num(r.media_engagement), likes: num(r.media_like_count),
      comments: num(r.media_comments_count), saved: num(r.media_saved), shares: num(r.media_shares),
      avg_watch: num(r.media_reel_avg_watch_time), skip_rate: num(r.media_reel_skip_rate), updated: now })));
  });
  await step('stories', async () => {
    const rows = await windsor(env, ['account_id', 'story_id', 'story_timestamp', 'story_reach', 'story_views', 'story_replies',
      'story_shares', 'story_interactions', 'story_thumbnail_url', 'story_permalink'], 'last_3d');
    await db.upsertStories(rows.filter((r) => r.story_id && r.account_id).map((r) => ({
      id: String(r.story_id), profile: String(r.account_id), ts: r.story_timestamp, reach: num(r.story_reach), views: num(r.story_views),
      replies: num(r.story_replies), shares: num(r.story_shares), exits: null, interactions: num(r.story_interactions),
      thumb: un(r.story_thumbnail_url), permalink: un(r.story_permalink), updated: now })));
  });
  await step('stories (navigation)', async () => {
    const rows = await windsor(env, ['account_id', 'story_id', 'story_exits'], 'last_3d');
    await db.upsertStories(rows.filter((r) => r.story_id && r.account_id).map((r) => ({ id: String(r.story_id), profile: String(r.account_id), exits: num(r.story_exits), updated: now })));
  });
  const audience = async (dim, fields, nameKey, sizeKey) => step(`publikum (${dim})`, async () => {
    const rows = await windsor(env, ['account_id', ...fields]);
    const by = {};
    for (const r of rows) if (r.account_id && r[nameKey]) (by[r.account_id] ||= []).push({ name: String(r[nameKey]), size: num(r[sizeKey]) || 0 });
    for (const [pid, list] of Object.entries(by)) await db.replaceAudience(String(pid), dim, list);
  });
  await audience('gender_age', ['audience_gender_age_name', 'audience_gender_age_size'], 'audience_gender_age_name', 'audience_gender_age_size');
  await audience('city', ['city', 'audience_city_size'], 'city', 'audience_city_size');
  await audience('country', ['audience_country_name', 'audience_country_size'], 'audience_country_name', 'audience_country_size');

  const result = { at: now, errors };
  await db.setMeta('lastSync', result);
  return result;
}

/* ------------------------------------------------------------------ */
/* Offentligt brand-link: kun de data, adgangsniveauet tillader        */
/* ------------------------------------------------------------------ */
async function publicShare(env, token) {
  const db = store(env);
  const share = await db.openShare(token);
  if (!share) return json({ error: 'Linket findes ikke.' }, 404);
  if (share.expired) return json({ error: 'Linket er udløbet.', lang: share.lang }, 410);
  const data = await db.profileData(share.profile, 90);
  if (!data) return json({ error: 'Profilen findes ikke længere.' }, 404);
  const p = data.profile;
  const base = { level: share.level, brand: share.brand, lang: share.lang || 'da',
    profile: { name: p.display_name || p.name || p.username, username: p.username, kind: p.kind, followers: p.followers, media_count: p.media_count, bio: p.bio, website: p.website } };
  if (share.level === 'kampagne') {
    const ids = new Set(share.media_ids);
    return json({ ...base, media: data.media.filter((m) => ids.has(m.id)), stories: data.stories.filter((s) => ids.has(s.id)) });
  }
  if (share.level === 'mediekit') {
    return json({ ...base, daily: data.daily, media: data.media.slice(0, 60), audience: data.audience, rates: share.show_rates ? p.rates : [] });
  }
  return json({ ...base, daily: data.daily, media: data.media, stories: data.stories, audience: data.audience });
}

/* ------------------------------------------------------------------ */
/* Admin-API                                                           */
/* ------------------------------------------------------------------ */
async function adminApi(request, env, url) {
  const db = store(env);
  const path = url.pathname.replace(/^\/api/, '');
  const method = request.method;
  const body = method === 'POST' || method === 'PATCH' ? await request.json().catch(() => ({})) : null;
  let m;
  // Kun til lokal test (DEV_SEED sættes aldrig i den rigtige portal)
  if (path === '/dev/seed' && method === 'POST' && env.DEV_SEED === '1') {
    for (const p of body.profiles || []) await db.upsertProfile(p);
    await db.upsertDaily(body.daily || []);
    await db.upsertMedia(body.media || []);
    await db.upsertStories(body.stories || []);
    for (const a of body.audience || []) await db.replaceAudience(a.profile, a.dim, a.rows);
    await db.setMeta('lastSync', { at: new Date().toISOString(), errors: [] });
    return json({ ok: true });
  }
  if (path === '/status') return json({ windsor: !!env.WINDSOR_API_KEY, lastSync: await db.getMeta('lastSync') });
  if (path === '/sync' && method === 'POST') {
    try { return json(await runSync(env)); } catch (e) { return json({ error: e.message }, 500); }
  }
  if (path === '/profiles' && method === 'GET') return json(await db.listProfiles());
  if ((m = path.match(/^\/profiles\/([^/]+)$/))) {
    if (method === 'GET') { const d = await db.profileData(decodeURIComponent(m[1])); return d ? json(d) : json({ error: 'Ikke fundet' }, 404); }
    if (method === 'PATCH') { await db.updateProfile(decodeURIComponent(m[1]), body); return json({ ok: true }); }
  }
  if (path === '/shares' && method === 'GET') return json(await db.listShares(url.searchParams.get('profile')));
  if (path === '/shares' && method === 'POST') {
    const level = ['kampagne', 'profil', 'mediekit'].includes(body.level) ? body.level : 'kampagne';
    const days = Number(body.expires_days) || 0;
    const token = randomToken(12);
    await db.createShare({ token, profile: String(body.profile), brand: String(body.brand || '').slice(0, 80), level,
      media_ids: Array.isArray(body.media_ids) ? body.media_ids.map(String) : [], show_rates: !!body.show_rates, lang: body.lang,
      expires: days > 0 ? new Date(Date.now() + days * 864e5).toISOString() : null });
    return json({ token, url: `${url.origin}/b/${token}` });
  }
  if ((m = path.match(/^\/shares\/([^/]+)$/)) && method === 'DELETE') { await db.deleteShare(m[1]); return json({ ok: true }); }
  return json({ error: 'Ukendt' }, 404);
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */
const page = (_env, _request, file) => serve(file);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    // Login
    if (p === '/login' && request.method === 'POST') {
      const f = await request.formData();
      const ok = env.ADMIN_EMAIL && env.ADMIN_PASSWORD && env.SESSION_SECRET &&
        safeEqual(String(f.get('email') || '').trim().toLowerCase(), String(env.ADMIN_EMAIL).trim().toLowerCase()) &&
        safeEqual(String(f.get('password') || ''), env.ADMIN_PASSWORD);
      if (!ok) return Response.redirect(`${url.origin}/login?fejl=1`, 303);
      return new Response(null, { status: 303, headers: { location: '/',
        'set-cookie': `${COOKIE}=${await makeSession(env)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}` } });
    }
    if (p === '/login') return page(env, request, '/login.html');
    if (p === '/logout') return new Response(null, { status: 303, headers: { location: '/login', 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } });

    // Offentlige brand-links
    if (p.startsWith('/api/public/share/')) return publicShare(env, p.split('/').pop());
    if (p.startsWith('/b/')) return page(env, request, '/brand.html');
    if (p.startsWith('/static/')) return serve(p);
    if (p === '/favicon.ico') return new Response(null, { status: 204 });

    // Alt andet kræver login
    if (!(await isAuthed(request, env))) {
      if (p.startsWith('/api/')) return json({ error: 'Log ind' }, 401);
      return Response.redirect(`${url.origin}/login`, 302);
    }
    if (p.startsWith('/api/')) return adminApi(request, env, url);
    return page(env, request, '/index.html');
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runSync(env).catch((e) => console.error('sync', e)));
  },
};
