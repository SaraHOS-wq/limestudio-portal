// Limestudio Portal – Cloudflare Worker
// Henter Instagram-tal via Windsor.ai, gemmer dem i SQLite (Durable Object) og
// serverer admin-portalen (kun med login) samt offentlige brand-links (/b/<token>).
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import FILES from './files.generated.js';
import PLANS from './plans.js';
import { moneyOf, applyPay } from './money.js';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import Anthropic from '@anthropic-ai/sdk';

const serve = (file) => {
  const f = FILES[file];
  if (!f) return new Response('Ikke fundet', { status: 404 });
  const body = f[2] === 'b64' ? Uint8Array.from(atob(f[0]), (c) => c.charCodeAt(0)) : f[0];
  return new Response(body, { headers: { 'content-type': f[1], 'cache-control': file.startsWith('/static/') ? 'public, max-age=300' : 'no-store',
    'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' } });
};

const WINDSOR = 'https://connectors.windsor.ai/instagram';
const COOKIE = 'ls_session';
const SESSION_DAYS = 90; // fornyes automatisk, hver gang portalen åbnes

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
    // Priser pr. deling (NULL = mediekittets priser) og content-aftale (hvad brandet køber, pris, valuta, status)
    try { this.sql.exec('ALTER TABLE shares ADD COLUMN rates TEXT'); } catch (_) { /* findes allerede */ }
    try { this.sql.exec("ALTER TABLE shares ADD COLUMN deal TEXT DEFAULT '{}'"); } catch (_) { /* findes allerede */ }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT, profiles TEXT DEFAULT '[]', sections TEXT DEFAULT '["dashboard","profile"]',
      pass_hash TEXT, pass_salt TEXT, invite TEXT, invite_expires TEXT, active INTEGER DEFAULT 1, created TEXT, last_login TEXT)`);
    // Brand-ønsker: creatoren foreslår brands, Limestudio rækker ud og styrer forløbet
    this.sql.exec(`CREATE TABLE IF NOT EXISTS wishes (
      id TEXT PRIMARY KEY, profile TEXT, brand TEXT, why TEXT, contact TEXT, status TEXT DEFAULT 'ny', owner TEXT, next_step TEXT,
      due TEXT, note TEXT, reply TEXT, priority INTEGER DEFAULT 0, source TEXT, created_by TEXT, created TEXT, updated TEXT, log TEXT DEFAULT '[]')`);
    // Kontaktsektion pr. brand (kun Limestudio): navn, titel, telefoner, mail, adresse, web, Instagram
    try { this.sql.exec("ALTER TABLE wishes ADD COLUMN details TEXT DEFAULT '{}'"); } catch (_) { /* findes allerede */ }
    // Samarbejder, som admin selv opretter (kind 'own'), og rettelser til samarbejderne i plans.js (kind 'edit', kun de felter der er ændret)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS collabs (
      profile TEXT, key TEXT, kind TEXT, data TEXT, created TEXT, updated TEXT, deleted INTEGER DEFAULT 0, PRIMARY KEY (profile, key))`);
  }
  q(sql, ...b) { return this.sql.exec(sql, ...b.map((v) => (v === undefined ? null : v))).toArray(); }

  setMeta(key, value) { this.q('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, JSON.stringify(value)); }
  // Afkrydsning af opgaver i en samarbejdsplan
  setDone(profile, key, done) {
    const list = new Set(this.getMeta('done:' + profile) || []);
    if (done) list.add(key); else list.delete(key);
    this.setMeta('done:' + profile, [...list]);
    return [...list];
  }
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

  profileRates(id) { const p = this.q('SELECT rates FROM profiles WHERE id = ?', id)[0]; return p ? JSON.parse(p.rates || '[]') : null; }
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
    this.q('INSERT INTO shares (token, profile, brand, level, media_ids, show_rates, expires, created, lang, rates, deal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      s.token, s.profile, s.brand, s.level, JSON.stringify(s.media_ids || []), s.show_rates ? 1 : 0, s.expires, new Date().toISOString(), s.lang === 'en' ? 'en' : 'da',
      s.rates ? JSON.stringify(s.rates) : null, JSON.stringify(s.deal || {}));
  }
  updateShare(token, s) {
    if (!this.q('SELECT token FROM shares WHERE token = ?', token)[0]) return false;
    this.q('UPDATE shares SET brand = ?, level = ?, media_ids = ?, show_rates = ?, lang = ?, rates = ?, deal = ? WHERE token = ?',
      s.brand, s.level, JSON.stringify(s.media_ids || []), s.show_rates ? 1 : 0, s.lang === 'en' ? 'en' : 'da', s.rates ? JSON.stringify(s.rates) : null, JSON.stringify(s.deal || {}), token);
    if (s.expires !== undefined) this.q('UPDATE shares SET expires = ? WHERE token = ?', s.expires, token);
    return true;
  }
  listShares(profile) {
    const rows = profile ? this.q('SELECT * FROM shares WHERE profile = ? ORDER BY created DESC', profile) : this.q('SELECT * FROM shares ORDER BY created DESC');
    return rows.map((r) => ({ ...r, media_ids: JSON.parse(r.media_ids || '[]'), rates: r.rates ? JSON.parse(r.rates) : null, deal: JSON.parse(r.deal || '{}') }));
  }
  deleteShare(token) { this.q('DELETE FROM shares WHERE token = ?', token); }
  // ---- brugere (læseadgang for klienter, fx Sarah)
  publicUser(u) {
    if (!u) return null;
    return { id: u.id, email: u.email, name: u.name, profiles: JSON.parse(u.profiles || '[]'), sections: JSON.parse(u.sections || '[]'),
      active: !!u.active, hasPassword: !!u.pass_hash, invitePending: !!u.invite && !u.pass_hash, created: u.created, last_login: u.last_login };
  }
  listUsers() { return this.q('SELECT * FROM users ORDER BY created').map((u) => this.publicUser(u)); }
  getUser(id) { return this.publicUser(this.q('SELECT * FROM users WHERE id = ?', id)[0]); }
  userForLogin(email) { return this.q('SELECT * FROM users WHERE email = ? AND active = 1', String(email).trim().toLowerCase())[0] || null; }
  createUser(u) {
    if (this.q('SELECT id FROM users WHERE email = ?', u.email)[0]) return { error: 'Der findes allerede en bruger med den mail.' };
    this.q(`INSERT INTO users (id, email, name, profiles, sections, invite, invite_expires, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      u.id, u.email, u.name, JSON.stringify(u.profiles), JSON.stringify(u.sections), u.invite, u.invite_expires, new Date().toISOString());
    return { ok: true };
  }
  updateUser(id, f) {
    if (f.profiles) this.q('UPDATE users SET profiles = ? WHERE id = ?', JSON.stringify(f.profiles), id);
    if (f.sections) this.q('UPDATE users SET sections = ? WHERE id = ?', JSON.stringify(f.sections), id);
    if (f.name !== undefined) this.q('UPDATE users SET name = ? WHERE id = ?', f.name, id);
    if (f.active !== undefined) this.q('UPDATE users SET active = ? WHERE id = ?', f.active ? 1 : 0, id);
    if (f.invite) this.q('UPDATE users SET invite = ?, invite_expires = ? WHERE id = ?', f.invite, f.invite_expires, id);
  }
  deleteUser(id) { this.q('DELETE FROM users WHERE id = ?', id); }
  inviteUser(token) {
    const u = this.q('SELECT * FROM users WHERE invite = ? AND active = 1', token)[0];
    if (!u || (u.invite_expires && u.invite_expires < new Date().toISOString())) return null;
    return { id: u.id, email: u.email, name: u.name };
  }
  setPassword(token, hash, salt) {
    const u = this.inviteUser(token);
    if (!u) return false;
    this.q('UPDATE users SET pass_hash = ?, pass_salt = ?, invite = NULL, invite_expires = NULL WHERE id = ?', hash, salt, u.id);
    return true;
  }
  touchLogin(id) { this.q('UPDATE users SET last_login = ? WHERE id = ?', new Date().toISOString(), id); }

  // ---- brand-ønsker
  listWishes(profiles) {
    const rows = profiles ? this.q(`SELECT * FROM wishes WHERE profile IN (${profiles.map(() => '?').join(',') || "''"}) ORDER BY created DESC`, ...profiles)
      : this.q('SELECT * FROM wishes ORDER BY created DESC');
    return rows.map((w) => ({ ...w, log: JSON.parse(w.log || '[]'), details: JSON.parse(w.details || '{}') }));
  }
  getWish(id) { const w = this.q('SELECT * FROM wishes WHERE id = ?', id)[0]; return w ? { ...w, log: JSON.parse(w.log || '[]'), details: JSON.parse(w.details || '{}') } : null; }
  saveWish(w) {
    this.q(`INSERT OR REPLACE INTO wishes (id, profile, brand, why, contact, status, owner, next_step, due, note, reply, priority, source, created_by, created, updated, log, details)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      w.id, w.profile, w.brand, w.why, w.contact, w.status, w.owner, w.next_step, w.due, w.note, w.reply, w.priority ? 1 : 0, w.source, w.created_by, w.created, w.updated, JSON.stringify(w.log || []), JSON.stringify(w.details || {}));
    return this.getWish(w.id);
  }
  deleteWish(id) { this.q('DELETE FROM wishes WHERE id = ?', id); }

  // ---- samarbejder oprettet/rettet i portalen
  listCollabs(profile) { return this.q('SELECT key, kind, data FROM collabs WHERE profile = ? AND deleted = 0 ORDER BY created, key', profile).map((r) => ({ ...r, data: JSON.parse(r.data) })); }
  collabProfiles() { return this.q("SELECT DISTINCT profile FROM collabs WHERE kind = 'own' AND deleted = 0").map((r) => r.profile); }
  saveCollab(profile, key, kind, data) {
    const now = new Date().toISOString();
    this.q(`INSERT INTO collabs (profile, key, kind, data, created, updated) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(profile, key) DO UPDATE SET data = excluded.data, updated = excluded.updated`, profile, key, kind, JSON.stringify(data), now, now);
  }
  // Slettes ikke rigtigt, kun skjult for alle, så content og svar kan findes igen
  hideCollab(profile, key) { this.q("UPDATE collabs SET deleted = 1, updated = ? WHERE profile = ? AND key = ? AND kind = 'own'", new Date().toISOString(), profile, key); }

  openShare(token) {
    const s = this.q('SELECT * FROM shares WHERE token = ?', token)[0];
    if (!s) return null;
    if (s.expires && s.expires < new Date().toISOString()) return { expired: true, lang: s.lang };
    this.q('UPDATE shares SET views = views + 1 WHERE token = ?', token);
    return { ...s, media_ids: JSON.parse(s.media_ids || '[]'), rates: s.rates ? JSON.parse(s.rates) : null, deal: JSON.parse(s.deal || '{}') };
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
async function makeSession(env, uid = 'admin') {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  return `${exp}.${uid}.${await hmac(env.SESSION_SECRET, uid + '.' + exp)}`;
}
// Returnerer { role: 'admin' } eller { role: 'viewer', user } – eller null, hvis ikke logget ind.
async function getSession(request, env) {
  if (!env.SESSION_SECRET) return null;
  const c = (request.headers.get('cookie') || '').split(/;\s*/).find((x) => x.startsWith(COOKIE + '='));
  if (!c) return null;
  const parts = c.slice(COOKIE.length + 1).split('.');
  const [exp, uid, sig] = parts.length === 2 ? [parts[0], 'admin', parts[1]] : parts;
  if (!exp || !sig || Number(exp) < Date.now()) return null;
  if (!safeEqual(sig, await hmac(env.SESSION_SECRET, uid + '.' + exp))) return null;
  if (uid === 'admin') return { role: 'admin' };
  const user = await store(env).getUser(uid);
  if (!user || !user.active) return null;
  return { role: 'viewer', user };
}
// Adgangskoder for klienter gemmes som PBKDF2-hash (aldrig i klartekst)
async function hashPassword(password, saltB64) {
  const salt = saltB64 ? Uint8Array.from(atob(saltB64), (ch) => ch.charCodeAt(0)) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return { hash: b64url(bits), salt: btoa(String.fromCharCode(...salt)) };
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
    const rows = await windsor(env, ['date', 'account_id', 'reach', 'follower_count'], 'last_30dT');
    await db.upsertDaily(rows.filter((r) => r.account_id && r.date).map((r) => ({ profile: String(r.account_id), date: r.date, reach: num(r.reach), new_followers: num(r.follower_count) })));
  });
  await step('dagstal (visninger, interaktioner)', async () => {
    const rows = await windsor(env, ['date', 'account_id', 'views', 'total_interactions'], 'last_30dT');
    await db.upsertDaily(rows.filter((r) => r.account_id && r.date).map((r) => ({ profile: String(r.account_id), date: r.date, views: num(r.views), interactions: num(r.total_interactions) })));
  });
  await step('opslag og reels', async () => {
    const rows = await windsor(env, ['account_id', 'media_id', 'date', 'timestamp', 'media_type', 'media_product_type', 'media_caption',
      'media_permalink', 'media_url', 'media_thumbnail_url', 'media_reach', 'media_views', 'media_engagement', 'media_like_count',
      'media_comments_count', 'media_saved', 'media_shares', 'media_reel_avg_watch_time', 'media_reel_skip_rate'], 'last_90dT');
    await db.upsertMedia(rows.filter((r) => r.media_id && r.account_id).map((r) => ({
      id: String(r.media_id), profile: String(r.account_id), date: r.date, ts: r.timestamp, type: r.media_type, product: r.media_product_type,
      caption: un(r.media_caption), permalink: un(r.media_permalink), url: un(r.media_url), thumb: un(r.media_thumbnail_url),
      reach: num(r.media_reach), views: num(r.media_views), engagement: num(r.media_engagement), likes: num(r.media_like_count),
      comments: num(r.media_comments_count), saved: num(r.media_saved), shares: num(r.media_shares),
      avg_watch: num(r.media_reel_avg_watch_time), skip_rate: num(r.media_reel_skip_rate), updated: now })));
  });
  await step('stories', async () => {
    const rows = await windsor(env, ['account_id', 'story_id', 'story_timestamp', 'story_reach', 'story_views', 'story_replies',
      'story_shares', 'story_interactions', 'story_thumbnail_url', 'story_permalink'], 'last_3dT');
    await db.upsertStories(rows.filter((r) => r.story_id && r.account_id).map((r) => ({
      id: String(r.story_id), profile: String(r.account_id), ts: r.story_timestamp, reach: num(r.story_reach), views: num(r.story_views),
      replies: num(r.story_replies), shares: num(r.story_shares), exits: null, interactions: num(r.story_interactions),
      thumb: un(r.story_thumbnail_url), permalink: un(r.story_permalink), updated: now })));
  });
  await step('stories (navigation)', async () => {
    const rows = await windsor(env, ['account_id', 'story_id', 'story_exits'], 'last_3dT');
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
/* Del med brand: felter fra admin-formularen                          */
/* ------------------------------------------------------------------ */
const cleanRates = (a) => (Array.isArray(a) ? a.slice(0, 20).map((r) => ({ label: String(r.label || '').trim().slice(0, 60), price: String(r.price || '').trim().slice(0, 40) })).filter((r) => r.label) : null);
const DEAL_STATUS = ['udkast', 'sendt', 'forhandling', 'accepteret', 'afvist'];
function cleanDeal(d) {
  if (!d || typeof d !== 'object') return {};
  const num = (v) => { const n = Number(String(v ?? '').replace(/[^\d.,-]/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? Math.round(n * 100) / 100 : null; };
  const lines = (Array.isArray(d.lines) ? d.lines : []).slice(0, 30).map((l) => ({ type: String(l.type || '').trim().slice(0, 80), qty: Math.max(1, Math.min(999, Math.round(Number(l.qty) || 1))), price: num(l.price) })).filter((l) => l.type);
  return { lines, currency: d.currency === 'EUR' ? 'EUR' : 'DKK', package: num(d.package),
    disc_kind: ['none', 'pct', 'amt', 'pkg'].includes(d.disc_kind) ? d.disc_kind : 'none', disc_value: typeof d.disc_value === 'number' ? d.disc_value : num(d.disc_value), status: DEAL_STATUS.includes(d.status) ? d.status : 'udkast',
    note: String(d.note || '').slice(0, 3000), terms: String(d.terms || '').slice(0, 600), show: !!d.show, updated: new Date().toISOString() };
}
async function shareFields(db, body) {
  const level = ['kampagne', 'profil', 'mediekit'].includes(body.level) ? body.level : 'kampagne';
  const days = Number(body.expires_days) || 0;
  let rates = cleanRates(body.rates);
  // Er priserne de samme som i mediekittet, gemmes ingen kopi – så følger linket med, når mediekittet rettes
  if (rates) { const pr = await db.profileRates(String(body.profile)); if (pr && JSON.stringify(cleanRates(pr)) === JSON.stringify(rates)) rates = null; }
  return { profile: String(body.profile), brand: String(body.brand || '').slice(0, 80), level,
    media_ids: Array.isArray(body.media_ids) ? body.media_ids.map(String) : [], show_rates: !!body.show_rates, lang: body.lang, rates, deal: cleanDeal(body.deal),
    expires: days > 0 ? new Date(Date.now() + days * 864e5).toISOString() : null };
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
  // Content-tilbud vises kun for brandet, hvis Sara har slået "Vis på brand-linket" til (interne noter/status sendes aldrig)
  const d = share.deal || {};
  if (d.show && Array.isArray(d.lines) && d.lines.length) base.offer = { currency: d.currency, lines: d.lines, package: d.package, pct: d.disc_kind === 'pct' ? d.disc_value : null, terms: d.terms || '' };
  if (share.level === 'kampagne') {
    const ids = new Set(share.media_ids);
    return json({ ...base, media: data.media.filter((m) => ids.has(m.id)), stories: data.stories.filter((s) => ids.has(s.id)) });
  }
  if (share.level === 'mediekit') {
    // Valgte opslag (media_ids) bliver "Udvalgt indhold"; ellers vælger brand-siden selv de 6 med størst rækkevidde
    const pick = new Set(share.media_ids || []);
    const media = pick.size ? [...data.media.filter((m) => pick.has(m.id)), ...data.media.filter((m) => !pick.has(m.id))].slice(0, 60) : data.media.slice(0, 60);
    return json({ ...base, daily: data.daily, media, featured: [...pick], audience: data.audience, rates: share.show_rates ? (share.rates || p.rates) : [] });
  }
  return json({ ...base, daily: data.daily, media: data.media, stories: data.stories, audience: data.audience });
}

/* ------------------------------------------------------------------ */
/* Kursustilmeldinger fra hjemmesiden (Netlify Forms)                  */
/* ------------------------------------------------------------------ */
// Tilmeldinger gemmes ikke i portalen: de hentes direkte fra Netlify, hver gang fanen åbnes.
const MONTH_NO = { jan: 1, feb: 2, mar: 3, apr: 4, maj: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, nov: 11, dec: 12 };
// Kurser hvor datoen ikke står i formularens værdi (se Kursus.html på hjemmesiden)
const KNOWN_DATES = { 'Dybdegående workshop · 2 dage': '3. dec & 7. jan', 'Sæt dit personlige præg · 2 dage': '10. feb & 3. mar' };

// "Dagskursus · København · 8. dec · Venteliste" → { course, place, dateText, date, waitlist }
function parseKursus(value, submittedAt) {
  const raw = String(value || '').trim() || 'Ukendt kursus';
  let parts = raw.split(/\s*·\s*/);
  const waitlist = /^venteliste$/i.test(parts[parts.length - 1]);
  if (waitlist) parts = parts.slice(0, -1);
  const key = parts.join(' · ');
  let dateText = KNOWN_DATES[key] || null;
  if (!dateText && parts.length > 1 && /\d{1,2}\.\s*[a-zæøå]{3}/i.test(parts[parts.length - 1])) dateText = parts.pop();
  else if (KNOWN_DATES[key]) parts = parts.filter((x) => !/^\d+ dage$/.test(x));
  const course = parts[0], place = parts.slice(1).join(' · ') || null;
  // Første og sidste dato i teksten. Året står sjældent med, så det gættes ud fra tilmeldingsdatoen:
  // ligger måneden mere end 2 måneder før tilmeldingen, er det næste år.
  const sub = new Date(submittedAt || Date.now()), ym = dateText && dateText.match(/\b(20\d\d)\b/);
  const iso = (dd, mm) => { const mon = MONTH_NO[mm.toLowerCase()]; if (!mon) return null;
    let year = ym ? Number(ym[1]) : sub.getUTCFullYear();
    if (!ym && mon < sub.getUTCMonth() + 1 - 2) year += 1;
    return `${year}-${String(mon).padStart(2, '0')}-${String(dd).padStart(2, '0')}`; };
  const all = dateText ? [...dateText.matchAll(/(\d{1,2})\.\s*([a-zæøå]{3})/gi)].map((m) => iso(m[1], m[2])).filter(Boolean) : [];
  const date = all[0] || null, end = all[all.length - 1] || null;
  return { key, course, place, dateText, date, end, waitlist };
}

// Formularen "workshop-tilmelding" på limestudio.dk (ikke hemmelig). Kan overskrives med NETLIFY_FORM_ID.
const NETLIFY_FORM_ID = '6ac9157e4698390008cfb358';

async function netlifySignups(env) {
  if (!env.NETLIFY_TOKEN) return { configured: false, signups: [] };
  const formId = env.NETLIFY_FORM_ID || NETLIFY_FORM_ID;
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const r = await fetch(`https://api.netlify.com/api/v1/forms/${encodeURIComponent(formId)}/submissions?per_page=100&page=${page}`,
      { headers: { authorization: `Bearer ${env.NETLIFY_TOKEN}`, 'user-agent': 'limestudio-portal' } });
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Netlify afviste nøglen (NETLIFY_TOKEN)' : `Netlify svarede ${r.status}`);
    const rows = await r.json();
    for (const x of rows) {
      const d = x.data || {};
      out.push({ id: x.id, at: x.created_at, navn: String(d.navn || x.name || ''), email: String(d.email || x.email || ''), telefon: String(d.telefon || ''),
        virksomhed: String(d.virksomhed || x.company || ''), besked: String(d.besked || ''), kursus: String(d.kursus || ''), ...parseKursus(d.kursus, x.created_at) });
    }
    if (rows.length < 100) break;
  }
  return { configured: true, signups: out };
}

/* ------------------------------------------------------------------ */
/* Admin-API                                                           */
/* ------------------------------------------------------------------ */
async function planDone(b, db, id, env, isAdmin, who) {
  const key = String(b.key || '');
  if (!/^[a-z0-9-]{3,40}$/.test(key) || !(await planSource(db, id))) return json({ error: 'Ugyldig' }, 400);
  const was = ((await db.getMeta('done:' + id)) || []).includes(key);
  const done = await db.setDone(id, key, !!b.done);
  // Den anden part får besked, når en opgave bliver krydset af (Sara 19-12-2026)
  if (b.done && !was) await notifyTask(env, db, id, key, isAdmin, who, 'udfoert', 'har krydset af:').catch((e) => console.error('notif', e));
  // Sara 21-12-2026: Limestudio får besked om alt, hvad creatoren gør – også når et flueben fjernes
  if (!b.done && was && !isAdmin) await notifyTask(env, db, id, key, false, who, 'fjernet', 'har fjernet fluebenet ved').catch((e) => console.error('notif', e));
  return json({ done });
}


/* Synlighed pr. samarbejde: nye samarbejder er kun synlige for admin, til admin slår "Synlig for creator" til */
const collabKey = (c) => String(c.brand || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + (c.from || '');
// Sara 16-12-2026: Valais-turen (11.–15. marts 2027) skal kunne ses af Sarah
const ONCE_VIS = [{ id: '40831955249751371', key: 'valais-2027-03-11', flag: 'once:vis:valais-2027-03-11' }];
// Hver opgave og milepæl har en fast nøgle, så flueben, filer og svar bliver hængende, når planen rettes.
// Samarbejder i plans.js bruger de oprindelige nøgler ("YYYY-MM-i" og "ms-YYYY-MM-DD"); nye opgaver får en tilfældig.
const withKeys = (c) => ({ ...c, rules: c.rules || [],
  months: (c.months || []).map((m) => ({ ...m, tasks: m.tasks || [], keys: (m.tasks || []).map((_, i) => (m.keys && m.keys[i]) || `${m.month}-${i}`) })),
  milestones: (c.milestones || []).map((x) => ({ ...x, key: x.key || 'ms-' + x.date })) });
// Alle samarbejder på en profil: plans.js med admins rettelser oveni + dem, admin selv har oprettet
async function planSource(db, id) {
  const base = PLANS[id], rows = await db.listCollabs(id);
  const own = rows.filter((r) => r.kind === 'own');
  if (!base && !own.length) return null;
  const fixed = ((base && base.collabs) || []).map((c) => { const key = collabKey(c), e = rows.find((r) => r.kind === 'edit' && r.key === key); return withKeys({ ...c, ...(e ? e.data : {}), key }); });
  return { ...(base || {}), collabs: [...fixed, ...own.map((r) => withKeys({ ...r.data, key: r.key, own: true }))] };
}
async function planFor(db, id, isAdmin) {
  const p = await planSource(db, id);
  if (!p) return null;
  const vis = (await db.getMeta('vis:' + id)) || {};
  // Engangs-synliggørelse, som Sara selv har bedt om (kan slås fra igen bagefter med admin-knappen)
  for (const o of ONCE_VIS.filter((o) => o.id === id)) {
    if (await db.getMeta(o.flag)) continue;
    vis[o.key] = true; await db.setMeta('vis:' + id, vis); await db.setMeta(o.flag, true);
  }
  const pays = (await db.getMeta('pay:' + id)) || {}, answers = (await db.getMeta('gift:' + id)) || {};
  const collabs = p.collabs.map((c) => ({ ...c, money: moneyOf(c, pays[c.key], answers[c.key]), visible: c.key in vis ? !!vis[c.key] : c.creator === true }));
  return { ...p, collabs: isAdmin ? collabs : collabs.filter((c) => c.visible) };
}

/* Betaling til creatoren: admin registrerer, hvor langt den er, og hvad der er udbetalt (meta pay:<profil>) */
async function payApi(db, env, id, body) {
  const plan = await planFor(db, id, true), c = plan && plan.collabs.find((x) => x.key === body.key);
  if (!c || !c.money) return json({ error: 'Samarbejdet har ikke et honorar' }, 400);
  const pays = (await db.getMeta('pay:' + id)) || {}, before = c.money;
  try { pays[c.key] = applyPay(pays[c.key], body, randomToken(10)); } catch (e) { if (!e.status) throw e; return json({ error: e.message }, e.status); }
  await db.setMeta('pay:' + id, pays);
  const next = await planFor(db, id, true), kr = (n) => n.toLocaleString('da-DK', { maximumFractionDigits: 2 }) + ' kr.';
  const text = body.action === 'add' ? `Der er udbetalt ${kr(pays[c.key].payouts.at(-1).amount)} til dig for samarbejdet med ${c.brand}`
    : body.action !== 'stage' || before.stage === body.stage ? '' : body.stage === 'faktureret' ? `Limestudio har sendt fakturaen til ${c.brand}` : body.stage === 'klar' ? `${c.brand} har betalt, og dit honorar er klar til udbetaling` : '';
  if (text && c.visible) await notify(db, id, { kind: 'betaling', collab: c.key, brand: c.brand || '', who: 'Limestudio', to: ['creator'], text }, env);
  return json({ ok: true, plan: next });
}

/* Admin opretter og retter selv samarbejder (Sara 24-12-2026) --------- */
const MAX_COVER = 900000; // tegn i data-URL'en; browseren skalerer billedet ned før upload
const htmlEsc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ruleText = (r) => un(String(r).replace(/<[^>]+>/g, ''));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const adText = (brand) => ['REKLAME FOR ' + brand.toUpperCase(), 'ANNONCE FOR ' + brand.toUpperCase()];
const arr = (v, n) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object').slice(0, n);
// Laver formularens indhold om til et samarbejde. cur = samarbejdet, som det ser ud nu (null ved nyt)
function cleanCollab(b, cur) {
  const old = cur || { rules: [], months: [], milestones: [] };
  const bad = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
  const brand = cut(b.brand, 80), from = String(b.from || ''), to = String(b.to || '');
  if (!brand) bad('Skriv hvilket brand det er');
  if (!isDate(from) || !isDate(to)) bad('Vælg start- og slutdato');
  if (to < from) bad('Slutdatoen skal ligge efter startdatoen');
  // Kun nøgler, samarbejdet allerede har, må genbruges
  const known = new Set([...old.months.flatMap((m) => m.keys), ...old.milestones.map((x) => x.key)]);
  const keyOf = (k) => (known.has(k) ? k : 't-' + randomToken(14));
  const out = { brand, from, to, title: cut(b.title, 160), summary: cut(b.summary, 2000), deliver: cut(b.deliver, 200), tag: cut(b.tag, 80) };
  if (out.tag && !/^[@#]/.test(out.tag)) out.tag = '@' + out.tag;
  if (b.cover === null) out.cover = '';
  else if (b.cover !== undefined) {
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.cover) || b.cover.length > MAX_COVER) bad('Billedet kunne ikke bruges. Prøv et andet.');
    out.cover = b.cover;
  }
  if (!b.ad) out.disclosure = out.disclosureAlt = '';
  else if (!old.disclosure || old.disclosure === adText(old.brand)[0]) [out.disclosure, out.disclosureAlt] = adText(brand);
  // Uændrede linjer beholder deres formatering (fed skrift i de oprindelige aftaler)
  out.rules = (Array.isArray(b.rules) ? b.rules : []).map((r) => cut(r, 600)).filter(Boolean).slice(0, 40)
    .map((r) => old.rules.find((o) => ruleText(o).trim() === r) || htmlEsc(r));
  const op = old.pay, steps = arr(b.steps, 20).map((x) => ({ when: cut(x.when, 80), text: cut(x.text, 300) })).filter((x) => x.when || x.text);
  const amount = cut(b.amount, 80), note = cut(b.note, 600);
  out.pay = amount || note || steps.length || (op && (op.rows || []).length) ? { ...(op || {}), amount, note, steps } : null;
  out.milestones = arr(b.milestones, 60).map((x) => ({ date: String(x.date || ''), text: cut(x.text, 200), key: keyOf(x.key) })).filter((x) => x.text || x.date);
  if (out.milestones.some((x) => !x.text || !isDate(x.date))) bad('Alle datoer skal have både en dato og en tekst');
  out.milestones.sort((x, y) => x.date.localeCompare(y.date));
  out.months = [];
  for (const m of arr(b.months, 60)) {
    const month = String(m.month || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || out.months.some((x) => x.month === month)) bad('Ugyldig måned');
    const tasks = arr(m.tasks, 60).map((t) => ({ text: cut(t.text, 200), key: keyOf(t.key) })).filter((t) => t.text);
    const theme = cut(m.theme, 120), desc = cut(m.desc, 600);
    if (tasks.length || theme || desc) out.months.push({ month, theme, desc, tasks: tasks.map((t) => t.text), keys: tasks.map((t) => t.key) });
  }
  out.months.sort((x, y) => x.month.localeCompare(y.month));
  return out;
}
const slug = (t) => String(t).toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
// Sammenligning uden hensyn til tomme felter og rækkefølge af egenskaber, så kun reelle ændringer gemmes
const norm = (v) => JSON.stringify(v ?? '', (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== undefined && x[k] !== '' && !(Array.isArray(x[k]) && !x[k].length)).map((k) => [k, x[k]])) : x));
async function collabsApi(db, env, method, id, key, body) {
  if (!(await db.listProfiles()).some((p) => p.id === id)) return json({ error: 'Ukendt profil' }, 404);
  const src = await planSource(db, id), cur = key ? ((src && src.collabs) || []).find((c) => c.key === key) : null;
  if (key && !cur) return json({ error: 'Samarbejdet findes ikke længere' }, 404);
  if (method === 'DELETE' && cur) {
    if (!cur.own) return json({ error: 'Dette samarbejde kan ikke slettes her. Skjul det for creatoren i stedet.' }, 400);
    await db.hideCollab(id, key);
    return json({ ok: true, plan: await planFor(db, id, true) });
  }
  if (method !== 'POST') return json({ error: 'Ukendt' }, 404);
  let next; try { next = cleanCollab(body || {}, cur); } catch (e) { if (!e.status) throw e; return json({ error: e.message }, e.status); }
  if (!cur) {
    // Altid skjult for creatoren, indtil admin selv slår synlighed til
    const k = `${slug(next.brand) || 'samarbejde'}-${next.from}-${randomToken(4)}`;
    await db.saveCollab(id, k, 'own', next);
    return json({ ok: true, key: k, plan: await planFor(db, id, true) });
  }
  const now = { ...cur, milestones: [...cur.milestones].sort((x, y) => x.date.localeCompare(y.date)), months: [...cur.months].sort((x, y) => x.month.localeCompare(y.month)) };
  const changed = Object.keys(next).filter((f) => norm(next[f]) !== norm(now[f]));
  if (!changed.length) return json({ ok: true, key, same: true, plan: await planFor(db, id, true) });
  const row = (await db.listCollabs(id)).find((r) => r.key === key && r.kind === (cur.own ? 'own' : 'edit'));
  await db.saveCollab(id, key, cur.own ? 'own' : 'edit', { ...(row ? row.data : {}), ...Object.fromEntries(changed.map((f) => [f, next[f]])) });
  const plan = await planFor(db, id, true);
  if (plan.collabs.find((c) => c.key === key).visible) await notify(db, id, { merge: true, kind: 'samarbejde-rettet', collab: key, brand: next.brand, who: 'Limestudio', to: ['creator'],
    text: `Limestudio har opdateret samarbejdet med ${next.brand}` }, env);
  return json({ ok: true, key, plan });
}
/* Brand-ønsker ------------------------------------------------------ */
const WISH_STATUS = ['ny', 'kontaktet', 'dialog', 'aftale', 'afvist'];
const cut = (v, n) => String(v ?? '').trim().slice(0, n);
const DETAIL_FIELDS = [['name', 100], ['title', 200], ['phone', 40], ['phone_main', 40], ['email', 160], ['address', 300], ['web', 300], ['instagram', 300],
  ['category', 40], ['stage', 40], ['notion', 300]];
const cleanDetails = (d) => Object.fromEntries(DETAIL_FIELDS.map(([k, n]) => [k, cut((d || {})[k], n)]).filter(([, v]) => v));
// Engangs-indlæsning af kontakter, Sara har bedt om (kører én gang, når admin åbner Reach out)
const SEED_LEADS = [{ key: 'seed:lead:cecilie-bahnsen', brand: 'Cecilie Bahnsen', contact: '',
  details: { name: 'Mie Marie Ejdrup', title: 'CEO', phone: '+45 5077 5191', phone_main: '+45 5353 3087', email: 'me@ceciliebahnsen.com',
    address: 'Vermundsgade 38C, 2100 København Ø, Danmark', web: 'https://ceciliebahnsen.com', instagram: 'https://instagram.com/ceciliebahnsen' } }];
// Engangs-import fra R2 (import/<navn>.json), fx Sarahs partnerskaber fra Notion. Data ligger ikke i git.
const LEAD_IMPORTS = [{ key: 'import/notion-partnerskaber-sarah.json', profile: '40831955249751371', by: 'Import fra Notion' }];
async function importLeads(env, db) {
  if (!env.FILES) return;
  for (const x of LEAD_IMPORTS) {
    if (await db.getMeta('done:' + x.key)) continue;
    const obj = await env.FILES.get(x.key);
    if (!obj) continue;
    const rows = await obj.json().catch(() => []);
    const now = new Date().toISOString();
    for (const r of rows) {
      await db.saveWish({ id: 'w_n' + String(r.nid || randomToken(10)).slice(0, 32), profile: x.profile, brand: cut(r.brand, 80), why: '', contact: '', status: WISH_STATUS.includes(r.status) ? r.status : 'ny',
        owner: '', next_step: cut(r.next_step, 200), due: r.due || null, note: cut(r.note, 4000), reply: '', priority: !!r.priority, source: 'limestudio', created_by: x.by,
        created: r.created || now, updated: now, log: [{ at: now, who: x.by, act: 'oprettet' }], details: cleanDetails(r.details) });
    }
    await db.setMeta('done:' + x.key, { at: now, n: rows.length });
  }  // Engangs-opdateringer af eksisterende leads (fx svar fra et brand). Ligger i R2 under import/updates/, aldrig i git.
  const ls = await env.FILES.list({ prefix: 'import/updates/' }).catch(() => ({ objects: [] }));
  for (const o of ls.objects || []) {
    if (await db.getMeta('done:' + o.key)) continue;
    const obj = await env.FILES.get(o.key);
    const rows = obj ? await obj.json().catch(() => []) : [];
    const now = new Date().toISOString();
    let n = 0;
    for (const r of rows) {
      let w = r.id && await db.getWish(r.id);
      if (!w && r.create && r.brand) w = { id: cut(r.id, 40), profile: cut(r.profile, 40), brand: cut(r.brand, 80), why: '', contact: '', status: 'ny', owner: '', next_step: '', due: null, note: '', reply: '',
        priority: false, source: 'limestudio', created_by: cut(r.by || 'Limestudio', 60), created: now, log: [], details: {} };
      if (!w) continue;
      if (WISH_STATUS.includes(r.status)) w.status = r.status;
      if (r.next_step !== undefined) w.next_step = cut(r.next_step, 200);
      if (r.due !== undefined) w.due = r.due || null;
      if (r.note_add) w.note = cut(((w.note || '') + (w.note ? '\n\n' : '') + r.note_add), 4000);
      if (r.details) w.details = { ...(w.details || {}), ...cleanDetails(r.details) };
      w.updated = now;
      w.log = [...(w.log || []), { at: now, who: cut(r.by || 'Limestudio', 60), act: cut(r.act || 'opdateret', 200) }];
      await db.saveWish(w); n++;
    }
    await db.setMeta('done:' + o.key, { at: now, n });
  }
}
async function seedLeads(db) {
  for (const x of SEED_LEADS) {
    if (await db.getMeta(x.key)) continue;
    const now = new Date().toISOString();
    await db.saveWish({ id: 'w_' + randomToken(10), profile: '', brand: x.brand, why: '', contact: x.contact, status: 'ny', owner: '', next_step: '', due: null, note: '', reply: '',
      priority: false, source: 'limestudio', created_by: 'Limestudio', created: now, updated: now, log: [{ at: now, who: 'Limestudio', act: 'oprettet' }], details: x.details });
    await db.setMeta(x.key, now);
  }
}
// Det creatoren ser: ingen interne noter
const wishForViewer = (w) => ({ id: w.id, profile: w.profile, brand: w.brand, why: w.why, contact: w.contact, status: w.status, reply: w.reply,
  created: w.created, updated: w.updated, mine: w.source === 'creator' });
async function wishesApi(request, env, path, who) {
  // who: { admin: true } eller { user }
  const db = store(env), method = request.method;
  const allowed = who.admin ? null : who.user.profiles;
  const ok = (profile) => who.admin || allowed.includes(profile);
  const out = (w) => (who.admin ? w : wishForViewer(w));
  const by = who.admin ? 'Limestudio' : (who.user.name || who.user.email);
  const now = new Date().toISOString();
  // Creatoren ser kun de ønsker, hun selv har sendt (ikke Limestudios egne leads)
  if (path === '/wishes' && method === 'GET' && who.admin) { await seedLeads(db); await importLeads(env, db); }
  if (path === '/wishes' && method === 'GET') return json((await db.listWishes(allowed)).filter((w) => who.admin || w.source === 'creator').map(out));
  if (path === '/wishes' && method === 'POST') {
    const b = await request.json().catch(() => ({}));
    const profile = String(b.profile || '');
    if (who.admin ? false : (!profile || !ok(profile))) return json({ error: 'Ikke tilladt' }, 403);
    const brand = cut(b.brand, 80);
    if (!brand) return json({ error: 'Skriv navnet på brandet' }, 400);
    if (!who.admin && (await db.listWishes([profile])).filter((w) => w.created_by === by && w.created > new Date(Date.now() - 864e5).toISOString()).length >= 30) return json({ error: 'Du har sendt mange ønsker i dag – prøv igen i morgen' }, 429);
    const w = { id: 'w_' + randomToken(10), profile, brand, why: cut(b.why, 1500), contact: cut(b.contact, 300), status: 'ny', owner: who.admin ? cut(b.owner, 60) : '',
      next_step: who.admin ? cut(b.next_step, 200) : '', due: who.admin && /^\d{4}-\d{2}-\d{2}$/.test(b.due || '') ? b.due : null, note: who.admin ? cut(b.note, 4000) : '', reply: '',
      priority: !!b.priority, source: who.admin ? 'limestudio' : 'creator', created_by: by, created: now, updated: now, log: [{ at: now, who: by, act: 'oprettet' }],
      details: who.admin ? cleanDetails(b.details) : {} };
    const saved = await db.saveWish(w);
    if (!who.admin) await notify(db, profile, { kind: 'oenske', collab: '', brand, who: by, to: ['admin'], text: `${by} har sendt et brand-ønske: ${brand}` }, env).catch((e) => console.error('notif', e));
    return json(out(saved));
  }
  const m = path.match(/^\/wishes\/([^/]+)$/);
  if (!m) return null;
  const w = await db.getWish(decodeURIComponent(m[1]));
  if (!w || !ok(w.profile) || (!who.admin && w.source !== 'creator')) return json({ error: 'Ikke fundet' }, 404);
  if (method === 'DELETE') {
    // Creatoren kan trække sit eget ønske tilbage, så længe Limestudio ikke er gået i gang
    if (!who.admin && !(w.source === 'creator' && w.created_by === by && w.status === 'ny')) return json({ error: 'Ønsket er allerede i gang – skriv til Limestudio' }, 403);
    await db.deleteWish(w.id);
    if (!who.admin) await notify(db, w.profile, { kind: 'oenske', collab: '', brand: w.brand, who: by, to: ['admin'], text: `${by} har trukket brand-ønsket tilbage: ${w.brand}` }, env).catch((e) => console.error('notif', e));
    return json({ ok: true });
  }
  if (method !== 'PATCH') return json({ error: 'Ikke tilladt' }, 405);
  const b = await request.json().catch(() => ({}));
  if (!who.admin) {
    if (!(w.source === 'creator' && w.created_by === by && w.status === 'ny')) return json({ error: 'Ønsket er allerede i gang – skriv til Limestudio' }, 403);
    if (b.brand !== undefined) w.brand = cut(b.brand, 80) || w.brand;
    if (b.why !== undefined) w.why = cut(b.why, 1500);
    if (b.contact !== undefined) w.contact = cut(b.contact, 300);
  } else {
    for (const [k, n] of [['brand', 80], ['why', 1500], ['contact', 300], ['owner', 60], ['next_step', 200], ['note', 4000], ['reply', 1000]]) if (b[k] !== undefined) w[k] = cut(b[k], n);
    if (!w.brand) return json({ error: 'Brandet skal have et navn' }, 400);
    if (b.due !== undefined) w.due = /^\d{4}-\d{2}-\d{2}$/.test(b.due || '') ? b.due : null;
    if (b.priority !== undefined) w.priority = !!b.priority;
    if (b.details !== undefined) w.details = cleanDetails(b.details);
    if (b.profile !== undefined) w.profile = String(b.profile || '');
    if (b.status !== undefined && WISH_STATUS.includes(b.status) && b.status !== w.status) { w.log = [...w.log, { at: now, who: by, act: b.status }].slice(-40); w.status = b.status; }
  }
  w.updated = now;
  const saved = await db.saveWish(w);
  if (!who.admin) await notify(db, w.profile, { kind: 'oenske-rettet', merge: true, collab: '', brand: w.brand, who: by, to: ['admin'], text: `${by} har rettet brand-ønsket: ${w.brand}` }, env).catch((e) => console.error('notif', e));
  return json(out(saved));
}

async function viewerApi(request, env, url, user) {
  const db = store(env);
  const path = url.pathname.replace(/^\/api/, '');
  const allowed = new Set(user.profiles);
  // Brand-ønsker: kræver adgang til "Samarbejder"
  if (path.startsWith('/wishes')) {
    if (!user.sections.includes('plan')) return json({ error: 'Ikke tilladt' }, 403);
    return (await wishesApi(request, env, path, { user })) || json({ error: 'Ukendt' }, 404);
  }
  // Ellers er det eneste en bruger må ændre: krydse egne opgaver af i "Samarbejder"
  const dm = path.match(/^\/plan\/([^/]+)\/done$/);
  if (dm && request.method === 'POST' && allowed.has(decodeURIComponent(dm[1])) && user.sections.includes('plan')) return planDone(await request.json().catch(() => ({})), db, decodeURIComponent(dm[1]), env, false, user.name || user.email);
  if (request.method !== 'GET') return json({ error: 'Ikke tilladt' }, 403);
  if (path === '/me') return json({ role: 'viewer', name: user.name, email: user.email, sections: user.sections, profiles: user.profiles });
  if (path === '/status') return json({ windsor: true, lastSync: await db.getMeta('lastSync') });
  if (path === '/profiles') return json((await db.listProfiles()).filter((p) => allowed.has(p.id)).map((p) => ({ ...p, shares: 0 })));
  const m = path.match(/^\/profiles\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (!allowed.has(id)) return json({ error: 'Ikke tilladt' }, 403);
    const d = await db.profileData(id);
    if (d && user.sections.includes('plan')) { d.plan = await planFor(db, id, false); d.done = (await db.getMeta('done:' + id)) || []; }
    return d ? json(d) : json({ error: 'Ikke fundet' }, 404);
  }
  return json({ error: 'Ikke tilladt' }, 403);
}

/* ------------------------------------------------------------------ */
/* Filer: kontrakter og content-uploads (Cloudflare R2, binding FILES)  */
/* ------------------------------------------------------------------ */
const MAX_UPLOAD = 100 * 1024 * 1024; // Workers tager imod op til 100 MB pr. request
const safeName = (n) => String(n || 'fil').normalize('NFC').replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'fil';
// Underskrevet kopi: den originale PDF + en side med underskriftsbevis
const DK = (iso) => new Date(iso).toLocaleString('da-DK', { timeZone: 'Europe/Copenhagen', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const winAnsi = (t) => String(t).replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u20AC]/g, '?');
async function signedPdf(bytes, title, sigs) {
  const pdf = await PDFDocument.load(bytes);
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pg = pdf.addPage([595.28, 841.89]);
  let y = 780;
  const line = (t, o = {}) => { pg.drawText(winAnsi(t), { x: 56, y, size: o.size || 10, font: o.bold ? bold : font, color: o.grey ? rgb(0.4, 0.4, 0.4) : rgb(0, 0, 0) }); y -= o.gap || 16; };
  line('LIMESTUDIO', { size: 9, bold: true, gap: 30 });
  line('Underskriftsbevis', { size: 20, bold: true, gap: 26 });
  line(title, { size: 12, gap: 30 });
  for (const s of sigs) {
    line(s.role === 'Limestudio' ? 'Limestudio / House of Share ApS' : 'Talent', { size: 9, bold: true, grey: true, gap: 16 });
    line(`Underskrevet af: ${s.name}`, { bold: true });
    line(`Login: ${s.email}`);
    line(`Tidspunkt: ${DK(s.at)} (dansk tid)`);
    line(`IP-adresse: ${s.ip || 'ukendt'}`);
    line(`Enhed: ${s.ua.slice(0, 90)}`, { size: 8, grey: true, gap: 26 });
  }
  line('Dokumentets fingeraftryk (SHA-256 af den underskrevne PDF, uden denne side):', { size: 9, grey: true, gap: 13 });
  line(sigs[0].sha256, { size: 8, gap: 26 });
  line('Underskrevet elektronisk i Limestudio-portalen efter login. Hver part har skrevet sit fulde navn', { size: 9, grey: true, gap: 13 });
  line('og bekræftet, at de har læst og accepterer aftalen.', { size: 9, grey: true });
  return pdf.save();
}

/* ------------------------------------------------------------------ */
/* Content til godkendelse: video i fuld kvalitet, kundelink og        */
/* notifikationer (Sara 17-12-2026)                                     */
/* ------------------------------------------------------------------ */
const INLINE_CT = /^(application\/pdf|image\/(jpeg|png|webp|gif|heic|heif|avif)|video\/(mp4|quicktime|webm|x-m4v))$/;
const MPU_PART = 40 * 1024 * 1024; // del-størrelse ved store uploads (R2 kræver ens dele, undtagen den sidste)
const MAX_BIG = 5 * 1024 * 1024 * 1024; // max 5 GB pr. fil (store videoer i original kvalitet)
const REVIEW_FORMATS = ['ig', 'linkedin', 'story'];
const KINDS_X = ['Karrusel', 'Reel', 'Stories', 'LinkedIn', 'Opslag'];
// Henter en fil fra R2 – med Range-understøttelse, så videoer kan afspilles og spoles i browseren (også Safari)
async function r2Get(env, request, key) {
  if (request.headers.get('range')) { try { return await env.FILES.get(key, { range: request.headers }); } catch (_) { /* ugyldig range – hent hele filen */ } }
  return env.FILES.get(key);
}
// Små udgaver af billeder til visning (originalen røres ikke og kan altid hentes). Laves én gang med Cloudflare Images og gemmes i R2 under p/<profil>/t/<bredde>/…
const THUMB_W = [400, 1080];
async function thumbObj(env, id, task, f, w) {
  if (!THUMB_W.includes(w)) return null;
  const tkey = `p/${id}/t/${w}/${task}/${f}.webp`;
  const t = await env.FILES.get(tkey);
  if (t) return t;
  if (!env.IMAGES) return null;
  const o = await env.FILES.get(`p/${id}/c/${task}/${f}`);
  if (!o) return null;
  const ct = (o.httpMetadata && o.httpMetadata.contentType) || '';
  if (!/^image\//.test(ct) || o.size > 70 * 1048576) { await o.body.cancel(); return null; }
  try {
    const out = await env.IMAGES.input(o.body).transform({ width: w, fit: 'scale-down' }).output({ format: 'image/webp', quality: 82 });
    const buf = await out.response().arrayBuffer();
    await env.FILES.put(tkey, buf, { httpMetadata: { contentType: 'image/webp' }, customMetadata: { name: (o.customMetadata && o.customMetadata.name) || f } });
    return env.FILES.get(tkey);
  } catch (e) { console.error('thumb', e && e.message); return null; }
}
async function fileOrThumb(env, request, url, id, task, f) {
  const w = Number(url.searchParams.get('w') || 0);
  if (w && !request.headers.get('range')) { const t = await thumbObj(env, id, task, f, w); if (t) return t; }
  return r2Get(env, request, `p/${id}/c/${task}/${f}`);
}
function sendObj(request, obj, name, inline) {
  if (!obj) return new Response('Ikke fundet', { status: 404 });
  // Filnavne er unikke og ændres aldrig, så browseren må gemme dem – ellers hentes alle billeder igen ved hver visning
  const h = new Headers({ 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', 'accept-ranges': 'bytes' });
  obj.writeHttpMetadata(h);
  const show = inline && INLINE_CT.test(h.get('content-type') || '');
  h.set('content-disposition', `${show ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`);
  if (request.headers.get('range') && obj.range && obj.body) {
    const size = obj.size, r = obj.range;
    let off = r.offset || 0, len = r.length;
    if (r.suffix !== undefined) { off = Math.max(0, size - r.suffix); len = size - off; }
    if (len === undefined) len = size - off;
    h.set('content-range', `bytes ${off}-${off + len - 1}/${size}`);
    h.set('content-length', String(len));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set('content-length', String(obj.size));
  return new Response(obj.body, { headers: h });
}
async function listTaskFiles(env, id, task) {
  const out = [];
  let cursor;
  do {
    const l = await env.FILES.list({ prefix: `p/${id}/c/${task}/`, cursor, include: ['customMetadata', 'httpMetadata'] });
    for (const o of l.objects) out.push({ f: o.key.split('/').pop(), name: (o.customMetadata && o.customMetadata.name) || o.key.split('/').pop(), size: o.size,
      type: (o.httpMetadata && o.httpMetadata.contentType) || '', at: o.uploaded });
    cursor = l.truncated ? l.cursor : null;
  } while (cursor);
  return out.sort((a, b) => a.f.localeCompare(b.f));
}
// Titel + format på et content-punkt: opgave fra samarbejdsplanen (nøgle "YYYY-MM-i") eller ekstra content ("x-…")
function reviewItemInfo(plan, extras, collabKey, task) {
  if (extras[task]) return { title: extras[task].title, kind: extras[task].kind, collab: extras[task].collab };
  for (const c of plan.collabs || []) {
    if (collabKey && c.key !== collabKey) continue;
    for (const m of c.months || []) {
      const i = (m.keys || []).indexOf(task);
      if (i >= 0) { const t = m.tasks[i]; return { title: t, kind: /karrusel/i.test(t) ? 'Karrusel' : /reel|video|tiktok/i.test(t) ? 'Reel' : /stor(y|ies)/i.test(t) ? 'Stories' : /linkedin/i.test(t) ? 'LinkedIn' : 'Opslag', collab: c.key }; }
    }
  }
  return { title: 'Content', kind: 'Opslag', collab: collabKey || '' };
}
// Notifikationer i portalen (meta notif:<profil>): to = hvem der skal se den (admin og/eller creator), seen = hvem der har set den.
// Sendes også som push-besked til telefoner/computere, der har slået notifikationer til (Sara 19-12-2026).
// Med merge: flere ens hændelser lige efter hinanden (fx 8 billeder uploadet) bliver til én notifikation.
async function notify(db, id, n, env) {
  const all = (await db.getMeta('notif:' + id)) || [];
  const text = String(n.text || '').slice(0, 300), now = Date.now(), last = all[0];
  if (n.merge && last && last.kind === n.kind && last.task === n.task && last.collab === n.collab && last.who === n.who && String(last.to) === String(n.to || []) && !(last.seen || []).length && now - Date.parse(last.at) < 15 * 60000) {
    Object.assign(last, { at: new Date().toISOString(), text });
    await db.setMeta('notif:' + id, all);
    return;
  }
  const { merge, ...rest } = n;
  const item = { id: randomToken(10), at: new Date().toISOString(), seen: [], ...rest, text };
  all.unshift(item);
  await db.setMeta('notif:' + id, all.slice(0, 300));
  if (env) await pushNotif(env, db, id, item).catch((e) => console.error('push', e));
}
const notifsFor = (all, role, visibleKeys) => all.filter((n) => (n.to || []).includes(role) && (role === 'admin' || visibleKeys.has(n.collab)));
const whoOf = (isAdmin, session) => (isAdmin ? 'Limestudio' : (session.user.name || session.user.email));
// Titel + samarbejde for en opgave ("YYYY-MM-i", "ms-YYYY-MM-DD" eller ekstra content "x-…")
async function taskInfo(db, id, task) {
  const plan = await planFor(db, id, true);
  if (!plan) return { title: 'Opgave', collab: '', brand: '' };
  for (const c of plan.collabs || []) { const m = (c.milestones || []).find((x) => x.key === task); if (m) return { title: m.text, collab: c.key, brand: c.brand || '' }; }
  const info = reviewItemInfo(plan, (await db.getMeta('rvx:' + id)) || {}, null, task);
  const c = (plan.collabs || []).find((x) => x.key === info.collab);
  return { title: info.title, collab: info.collab, brand: (c && c.brand) || '' };
}
// Notifikation om en opgave til "den anden part": creatoren handler → Limestudio får besked, og omvendt
async function notifyTask(env, db, id, task, isAdmin, who, kind, verb, merge) {
  const t = await taskInfo(db, id, task);
  await notify(db, id, { merge, kind, collab: t.collab, brand: t.brand, task, title: t.title, who, to: [isAdmin ? 'creator' : 'admin'],
    text: `${who} ${verb} “${t.title}”${t.brand ? ' · ' + t.brand : ''}` }, env);
}

/* Web Push (iPhone-hjemmeskærm, Android, Mac/PC) ------------------------------------------------ */
// Nøgler (VAPID) laves automatisk første gang og gemmes i databasen – der skal ikke sættes nogen secret.
const b64u = (buf) => { let s = ''; for (const x of new Uint8Array(buf)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const ub64u = (s) => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - (s.length % 4)) % 4); return Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)); };
const cat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of a) { out.set(x, o); o += x.length; } return out; };
const te = new TextEncoder();
async function vapidKeys(db) {
  let v = await db.getMeta('vapid');
  if (!v) {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    v = { jwk: await crypto.subtle.exportKey('jwk', k.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)) };
    await db.setMeta('vapid', v);
  }
  return v;
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
// Krypterer beskeden efter RFC 8291 (aes128gcm) og sender den med VAPID-login (RFC 8292)
async function webPush(v, sub, payload) {
  const ep = new URL(sub.endpoint);
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))), body = b64u(te.encode(JSON.stringify({ aud: ep.origin, exp: now + 12 * 3600, sub: 'mailto:sd@limestudio.dk' })));
  const sk = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, sk, te.encode(head + '.' + body));
  const jwt = `${head}.${body}.${b64u(sig)}`;
  const uaPub = ub64u(sub.keys.p256dh), auth = ub64u(sub.keys.auth);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, cat(te.encode(JSON.stringify(payload)), new Uint8Array([2]))));
  const hdr = new Uint8Array(21); hdr.set(salt, 0); new DataView(hdr.buffer).setUint32(16, 4096); hdr[20] = 65;
  return fetch(sub.endpoint, { method: 'POST', body: cat(hdr, asPub, ct), headers: { authorization: `vapid t=${jwt}, k=${v.pub}`,
    'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high', topic: String(payload.tag || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'limestudio' } });
}
// Sender en notifikation som push til de rigtige modtagere. Creatoren får kun push om samarbejder, hun kan se.
async function pushNotif(env, db, id, n) {
  const subs = (await db.getMeta('pushsubs')) || [];
  if (!subs.length) return;
  let creatorOk = false;
  if ((n.to || []).includes('creator')) { const vp = await planFor(db, id, false); creatorOk = (vp.collabs || []).some((c) => c.key === n.collab); }
  const targets = subs.filter((s) => (s.role === 'admin' && (n.to || []).includes('admin')) || (s.role === 'creator' && creatorOk && (s.profiles || []).includes(id)));
  if (!targets.length) return;
  const v = await vapidKeys(db);
  const payload = { title: n.brand ? `${n.brand} · Limestudio` : 'Limestudio', body: n.text || n.title || 'Der er nyt i portalen', tag: n.id, url: '/?n=' + encodeURIComponent(id) };
  // Tal på app-ikonet for Limestudio: ulæste på alle profiler
  let adminUnread = 0;
  if (targets.some((s) => s.role === 'admin')) for (const pid of Object.keys(PLANS)) adminUnread += notifsFor((await db.getMeta('notif:' + pid)) || [], 'admin', new Set()).filter((x) => !(x.seen || []).includes('admin')).length;
  const gone = new Set(), log = [];
  await Promise.allSettled(targets.map(async (s) => {
    let st = 0, err = '';
    // Tilmeldt fra HOS Studio (hosstudio.dk/lime): klik åbner Samarbejder i HOS Studio
    const pl = { ...payload, ...(s.role === 'admin' ? { badge: adminUnread } : {}), ...(s.app === 'hos' ? { url: '/lime#/creators/samarbejder' } : {}) };
    try { const r = await webPush(v, s.sub, pl); st = r.status; if (!r.ok) err = (await r.text()).slice(0, 160); }
    catch (e) { err = String(e && e.message || e).slice(0, 160); }
    if (st === 404 || st === 410) gone.add(s.sub.endpoint);
    log.push({ at: new Date().toISOString(), role: s.role, app: s.app || 'portal', who: s.who, host: new URL(s.sub.endpoint).host, status: st, err, kind: n.kind });
  }));
  // De seneste push-forsøg gemmes, så Limestudio kan se om beskederne når frem
  await db.setMeta('pushlog', [...log, ...((await db.getMeta('pushlog')) || [])].slice(0, 30));
  if (gone.size) await db.setMeta('pushsubs', ((await db.getMeta('pushsubs')) || []).filter((s) => !gone.has(s.sub.endpoint)));
}
async function pushApi(request, env, url, session) {
  const db = store(env), method = request.method, p = url.pathname.replace(/^\/api\/push/, '');
  const isAdmin = session.role === 'admin';
  if (p === '/key' && method === 'GET') return json({ key: (await vapidKeys(db)).pub });
  // Hvor mange enheder får push (kun tal – vises for Limestudio, så man kan se om det virker)
  if (p === '/status' && method === 'GET') {
    if (!isAdmin) return json({ error: 'Kun Limestudio' }, 403);
    const subs = (await db.getMeta('pushsubs')) || [];
    return json({ log: ((await db.getMeta('pushlog')) || []).slice(0, 15), admin: subs.filter((x) => x.role === 'admin').length, creator: subs.filter((x) => x.role === 'creator').map((x) => x.who).filter((w, i, a) => a.indexOf(w) === i), creatorN: subs.filter((x) => x.role === 'creator').length });
  }
  if (method !== 'POST') return json({ error: 'Ukendt' }, 404);
  const b = await request.json().catch(() => ({}));
  const sub = b.sub || {}, ep = String(sub.endpoint || '');
  if (p === '/sub') {
    if (!/^https:\/\//.test(ep) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return json({ error: 'Ugyldig' }, 400);
    if (!isAdmin && !session.user.sections.includes('plan')) return json({ error: 'Ikke tilladt' }, 403);
    const all = ((await db.getMeta('pushsubs')) || []).filter((s) => s.sub.endpoint !== ep);
    all.push({ app: b.app === 'hos' && isAdmin ? 'hos' : 'portal', role: isAdmin ? 'admin' : 'creator', uid: isAdmin ? 'admin' : session.user.id, who: whoOf(isAdmin, session), profiles: isAdmin ? [] : session.user.profiles,
      sub: { endpoint: ep.slice(0, 800), keys: { p256dh: String(sub.keys.p256dh).slice(0, 200), auth: String(sub.keys.auth).slice(0, 100) } }, ua: (request.headers.get('user-agent') || '').slice(0, 160), at: new Date().toISOString() });
    await db.setMeta('pushsubs', all.slice(-50));
    return json({ ok: true });
  }
  if (p === '/unsub') { await db.setMeta('pushsubs', ((await db.getMeta('pushsubs')) || []).filter((s) => s.sub.endpoint !== ep)); return json({ ok: true }); }
  if (p === '/test') {
    const s = ((await db.getMeta('pushsubs')) || []).find((x) => x.sub.endpoint === ep);
    if (!s) return json({ error: 'Denne enhed er ikke tilmeldt' }, 404);
    const r = await webPush(await vapidKeys(db), s.sub, { title: 'Limestudio', body: 'Notifikationer virker på denne enhed ✓', tag: 'test', url: '/' });
    return r.ok ? json({ ok: true }) : json({ error: `Push fejlede (${r.status})` }, 502);
  }
  return json({ error: 'Ukendt' }, 404);
}
// Fallback uden AI: LinkedIn-tekst og storyline bygges af opslagsteksten
function genFallback(caption, nFiles) {
  const txt = String(caption || '').trim();
  const tags = (txt.match(/#[\p{L}\p{N}_]+/gu) || []).slice(0, 5);
  const body = txt.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const sents = body.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const linkedin = [sents[0] || '', '', sents.slice(1).join(' '), '', tags.join(' ')].join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const frames = Math.max(1, Math.min(8, nFiles || Math.min(4, sents.length) || 1));
  const per = Math.ceil(sents.length / frames) || 1;
  const story = Array.from({ length: frames }, (_, i) => ({ text: sents.slice(i * per, i * per + per).join(' ').slice(0, 140), media: nFiles ? i : null }));
  return { linkedin, story };
}
const GEN_SCHEMA = { type: 'object', additionalProperties: false, required: ['linkedin', 'story'], properties: {
  linkedin: { type: 'string' },
  story: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'media'], properties: { text: { type: 'string' }, media: { type: ['integer', 'null'] } } } } } };
async function genPost(env, { caption, title, brand, creator, files }) {
  if (!env.ANTHROPIC_API_KEY) return { ...genFallback(caption, files.length), ai: false };
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const res = await client.beta.messages.create({
    model: 'claude-opus-5-5', max_tokens: 4000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: GEN_SCHEMA } },
    system: 'Du er tekstforfatter hos bureauet Limestudio. Du skriver altid på dansk, medmindre opslagsteksten er på et andet sprog – så bruger du det sprog. Opfind aldrig fakta, priser eller tilbud, der ikke står i materialet.',
    messages: [{ role: 'user', content: `Content til godkendelse hos ${brand || 'brandet'}${creator ? ` (creator: ${creator})` : ''}. Opgave: ${title}.
Opslagstekst fra creatoren:
"""${String(caption || '').slice(0, 2200)}"""
Filer (i rækkefølge): ${files.map((f, i) => `${i}: ${f.name} (${f.type || 'fil'})`).join(', ') || 'ingen'}.
Lav 1) "linkedin": samme budskab som et LinkedIn-opslag (stærk første linje, korte afsnit, max 1.300 tegn, max 3 hashtags til sidst) og 2) "story": en storyline på 3-8 story-skærme med kort tekst på hver (max 120 tegn) og "media" = nummeret på den fil, der passer til skærmen (eller null).` }],
  });
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { const o = JSON.parse(text); return { linkedin: String(o.linkedin || '').slice(0, 3000), story: (o.story || []).slice(0, 10).map((s) => ({ text: String(s.text || '').slice(0, 200), media: Number.isInteger(s.media) && s.media >= 0 && s.media < files.length ? s.media : null })), ai: true }; }
  catch (_) { return { ...genFallback(caption, files.length), ai: false }; }
}
const clientItem = (rv) => ({ format: rv.format || 'ig', caption: rv.caption || '', gen: rv.gen || null, drive: rv.drive || [], comments: (rv.comments || []).map((c) => ({ role: c.role, who: c.who, text: c.text, at: c.at })), cstatus: rv.cstatus || null });
// Kundelink /g/<token>: kunden ser KUN det content, Limestudio har sat "Del med kunden" på i dette samarbejde
async function publicApv(request, env, url) {
  const m = url.pathname.match(/^\/api\/public\/apv\/([a-z0-9]{12,40})(\/.*)?$/);
  if (!m) return json({ error: 'Ikke fundet' }, 404);
  const db = store(env), a = await db.getMeta('apv:' + m[1]);
  if (!a || a.off || !env.FILES || !(await planSource(db, a.id))) return json({ error: 'Linket er ikke aktivt længere. Kontakt Limestudio. / This link is no longer active. Please contact Limestudio.' }, 404);
  const EN = a.lang === 'en', T = (da, en) => (EN ? en : da);
  const id = a.id, rest = m[2] || '/', method = request.method;
  const plan = await planFor(db, id, true), c = (plan.collabs || []).find((x) => x.key === a.collab);
  if (!c) return json({ error: T('Linket er ikke aktivt længere. Kontakt Limestudio.', 'This link is no longer active. Please contact Limestudio.') }, 404);
  const extras = (await db.getMeta('rvx:' + id)) || {};
  const shared = (all) => Object.entries(all).filter(([task, rv]) => rv && rv.client && rv.clientCollab === a.collab && reviewItemInfo(plan, extras, a.collab, task).collab === a.collab);
  let r;
  if (rest === '/' && method === 'GET') {
    const all = (await db.getMeta('reviews:' + id)) || {};
    const items = [];
    for (const [task, rv] of shared(all)) { const info = reviewItemInfo(plan, extras, a.collab, task);
      items.push({ task, title: info.title, kind: info.kind, ...clientItem(rv), files: (await listTaskFiles(env, id, task)).map(({ f, name, size, type }) => ({ f, name, size, type })), sharedAt: rv.sharedAt || '' }); }
    items.sort((x, y) => String(x.sharedAt).localeCompare(String(y.sharedAt)) || x.task.localeCompare(y.task));
    return json({ brand: c.brand, title: c.title, creator: a.creator || '', handle: a.handle || '', lang: EN ? 'en' : 'da', items });
  }
  if ((r = rest.match(/^\/f\/([a-z0-9-]{3,40})\/([^/]+)$/)) && method === 'GET') {
    const task = r[1], f = decodeURIComponent(r[2]);
    const all = (await db.getMeta('reviews:' + id)) || {};
    if (f.includes('/') || !shared(all).some(([t]) => t === task)) return new Response('Ikke fundet', { status: 404 });
    const o = url.searchParams.has('dl') ? await r2Get(env, request, `p/${id}/c/${task}/${f}`) : await fileOrThumb(env, request, url, id, task, f);
    return sendObj(request, o, (o && o.customMetadata && o.customMetadata.name) || f, !url.searchParams.has('dl'));
  }
  if ((r = rest.match(/^\/c\/([a-z0-9-]{3,40})$/)) && method === 'POST') {
    const task = r[1], b = await request.json().catch(() => ({}));
    const all = (await db.getMeta('reviews:' + id)) || {};
    if (!shared(all).some(([t]) => t === task)) return json({ error: 'Ikke fundet' }, 404);
    const name = cut(b.name, 80).replace(/\s+/g, ' '), text = cut(b.text, 2000), act = ['kommentar', 'godkend', 'ret'].includes(b.act) ? b.act : 'kommentar';
    if (name.length < 2) return json({ error: T('Skriv dit navn', 'Please enter your name') }, 400);
    if (act !== 'godkend' && !text) return json({ error: T('Skriv en kommentar', 'Please write a comment') }, 400);
    const cur = all[task], at = new Date().toISOString();
    if ((cur.comments || []).length >= 300) return json({ error: T('Der er for mange kommentarer på dette content', 'There are too many comments on this content') }, 400);
    if (text || act !== 'kommentar') cur.comments = [...(cur.comments || []), { id: randomToken(8), role: 'Kunde', who: name, text: text || (act === 'godkend' ? T('Godkendt', 'Approved') : ''), at, act }];
    if (act !== 'kommentar') cur.cstatus = { status: act === 'godkend' ? 'godkendt' : 'rettelser', who: name, at };
    // Kunden ønsker rettelser: punktet går tilbage til creatoren, som kan rette og sende igen
    if (act === 'ret') { cur.status = 'rettelser'; cur.note = `${c.brand}: ${text}`.slice(0, 1000); }
    all[task] = cur;
    await db.setMeta('reviews:' + id, all);
    const info = reviewItemInfo(plan, extras, a.collab, task);
    await notify(db, id, { kind: act === 'godkend' ? 'kunde-godkendt' : act === 'ret' ? 'kunde-rettelser' : 'kunde-kommentar', collab: a.collab, brand: c.brand, task, title: info.title, who: name,
      text: act === 'godkend' ? `${name} fra ${c.brand} har godkendt “${info.title}”${text ? ': ' + text : ''}` : `${name} fra ${c.brand}${act === 'ret' ? ' ønsker rettelser' : ' har kommenteret'}: ${text}`, to: ['admin', 'creator'] }, env);
    return json({ ok: true, item: { task, ...clientItem(cur) } });
  }
  return json({ error: 'Ukendt' }, 404);
}

/* ------------------------------------------------------------------ */
/* Godkendelse: alt content til godkendelse samlet ét sted (Sara 24-12-2026)
   Admin ser alle profiler; en creator ser sine egne profiler (kun synlige samarbejder).
   Hvert punkt får et trin, så man kan se, hvem der skal gøre noget. */
/* ------------------------------------------------------------------ */
function approvalStage(rv, nfiles) {
  const cs = rv.cstatus && rv.cstatus.status;
  if (cs === 'godkendt') return 'faerdig';
  if (rv.status === 'afventer') return 'lime';
  if (rv.status === 'rettelser') return 'creator';
  if (rv.status === 'godkendt') return rv.client ? 'kunde' : 'klar';
  return nfiles || String(rv.caption || '').trim() ? 'creator' : null;
}
async function approvalsApi(request, env, url, session) {
  const isAdmin = session.role === 'admin', db = store(env), role = isAdmin ? 'admin' : 'creator';
  if (!env.FILES) return json({ items: [] });
  const ids = isAdmin ? [...new Set([...Object.keys(PLANS), ...(await db.collabProfiles())])]
    : (session.user.sections.includes('plan') ? session.user.profiles : []);
  const profs = Object.fromEntries((await db.listProfiles()).map((p) => [p.id, p]));
  const items = [];
  for (const id of ids) {
    if (!(await planSource(db, id))) continue;
    const plan = await planFor(db, id, isAdmin), keys = new Set((plan.collabs || []).map((c) => c.key));
    const all = (await db.getMeta('reviews:' + id)) || {}, extras = (await db.getMeta('rvx:' + id)) || {};
    const apvs = isAdmin ? ((await db.getMeta('apvs:' + id)) || {}) : {};
    const unread = notifsFor((await db.getMeta('notif:' + id)) || [], role, keys).filter((n) => !(n.seen || []).includes(role));
    // Filer pr. opgave (én liste pr. profil)
    const files = {}; let cursor;
    do {
      const l = await env.FILES.list({ prefix: `p/${id}/c/`, cursor, include: ['customMetadata', 'httpMetadata'] });
      for (const o of l.objects) { const parts = o.key.split('/'); if (parts.length !== 5) continue;
        (files[parts[3]] = files[parts[3]] || []).push({ f: parts[4], name: (o.customMetadata && o.customMetadata.name) || parts[4], type: (o.httpMetadata && o.httpMetadata.contentType) || '', at: o.uploaded }); }
      cursor = l.truncated ? l.cursor : null;
    } while (cursor);
    const tasks = new Set([...Object.keys(all), ...Object.keys(files).filter((t) => !t.startsWith('ms-'))]);
    for (const task of tasks) {
      const rv = all[task] || {}, fs = (files[task] || []).sort((a, b) => a.f.localeCompare(b.f));
      const info = reviewItemInfo(plan, extras, rv.clientCollab || '', task);
      if (!keys.has(info.collab)) continue;
      // Kun content-punkter (karrusel, reel, stories, LinkedIn, ekstra content) – ikke almindelige filer på andre opgaver
      if (!all[task] && !extras[task] && info.kind === 'Opslag') continue;
      const stage = approvalStage(rv, fs.length);
      if (!stage) continue;
      const c = (plan.collabs || []).find((x) => x.key === info.collab) || {};
      const com = (rv.comments || []).slice(-1)[0] || null;
      const news = unread.filter((n) => n.task === task);
      const p = profs[id] || {};
      items.push({ profile: id, profileName: p.display_name || p.name || p.username || '', handle: p.username || '', collab: info.collab, brand: c.brand || '', task, title: info.title, kind: info.kind,
        stage, status: rv.status || 'kladde', note: rv.note || '', client: !!rv.client, cstatus: rv.cstatus || null, caption: String(rv.caption || '').slice(0, 300),
        files: fs.slice(0, 4).map(({ f, name, type }) => ({ f, name, type })), nfiles: fs.length, comment: com && { role: com.role, who: com.who, text: String(com.text || '').slice(0, 240), at: com.at },
        news: news.map((n) => n.id), newsKunde: news.some((n) => /^kunde-/.test(n.kind)), link: isAdmin && apvs[info.collab] ? `${url.origin}/g/${apvs[info.collab]}` : '',
        at: rv.at || (fs.length ? fs[fs.length - 1].at : '') || '' });
    }
  }
  items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return json({ role, items });
}

async function filesApi(request, env, url, session) {
  const m = url.pathname.match(/^\/api\/files\/([^/]+)(\/.*)?$/);
  const id = decodeURIComponent(m[1]), rest = m[2] || '/';
  const isAdmin = session.role === 'admin';
  if (!isAdmin && !(session.user.profiles.includes(id) && session.user.sections.includes('plan'))) return json({ error: 'Ikke tilladt' }, 403);
  const db = store(env), method = request.method, source = await planSource(db, id);
  if (!source) return json({ error: 'Ukendt profil' }, 404);
  if (!env.FILES) return json({ error: 'Fil-lageret er ikke sat op endnu' }, 503);
  const taskOk = (k) => /^[a-z0-9-]{3,40}$/.test(k);
  const stream = (obj, name, inline) => {
    if (!obj) return new Response('Ikke fundet', { status: 404 });
    const h = new Headers({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' });
    obj.writeHttpMetadata(h);
    const ct = h.get('content-type') || '';
    const show = inline && /^(application\/pdf|image\/(jpeg|png|webp|gif|heic)|video\/(mp4|quicktime|webm))$/.test(ct);
    h.set('content-disposition', `${show ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`);
    return new Response(obj.body, { headers: h });
  };
  let r;
  // Kontrakter (lægges ind af Limestudio, kan kun læses – og evt. underskrives)
  const vplan = await planFor(db, id, isAdmin);
  const docOf = (file) => (vplan.collabs || []).flatMap((c) => c.docs || []).find((d) => d.file === file);
  if ((r = rest.match(/^\/doc\/([^/]+)$/)) && method === 'GET') {
    const file = decodeURIComponent(r[1]);
    if (!docOf(file)) return json({ error: 'Ikke fundet' }, 404);
    if (url.searchParams.has('underskrevet')) { const o = await env.FILES.get(`p/${id}/docs/signed/${file}`); if (o) return stream(o, file.replace(/\.pdf$/i, '') + '-underskrevet.pdf', true); }
    return stream(await env.FILES.get(`p/${id}/docs/${file}`), file, true);
  }
  if (rest === '/signatures' && method === 'GET') {
    const out = {};
    for (const d of source.collabs.flatMap((c) => c.docs || []).filter((d) => d.sign)) {
      // Engangsoprydning (7. dec. 2026): fjern Saras testunderskrift "Test test"
      if (!(await db.getMeta(`cleanup:testsig1:${id}:${d.file}`))) {
        const all = (await db.getMeta(`sig:${id}:${d.file}`)) || [], keep = all.filter((x) => !/^test\s+test$/i.test(x.name || ''));
        if (keep.length !== all.length) {
          await db.setMeta(`sig:${id}:${d.file}`, keep);
          if (!keep.length) await env.FILES.delete(`p/${id}/docs/signed/${d.file}`);
          else { const o = await env.FILES.get(`p/${id}/docs/${d.file}`); if (o) await env.FILES.put(`p/${id}/docs/signed/${d.file}`, await signedPdf(new Uint8Array(await o.arrayBuffer()), d.name, keep), { httpMetadata: { contentType: 'application/pdf' } }); }
        }
        await db.setMeta(`cleanup:testsig1:${id}:${d.file}`, true);
      }
      out[d.file] = (await db.getMeta(`sig:${id}:${d.file}`)) || [];
    }
    return json(out);
  }
  if ((r = rest.match(/^\/sign\/([^/]+)$/)) && method === 'POST') {
    const file = decodeURIComponent(r[1]), d = docOf(file);
    if (!d || !d.sign) return json({ error: 'Dokumentet kan ikke underskrives her' }, 400);
    const b = await request.json().catch(() => ({}));
    const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (name.length < 4 || !b.accept) return json({ error: 'Skriv dit fulde navn og sæt flueben' }, 400);
    const role = isAdmin ? 'Limestudio' : 'Talent';
    const sigs = (await db.getMeta(`sig:${id}:${file}`)) || [];
    if (sigs.some((x) => x.role === role)) return json({ error: 'Du har allerede underskrevet' }, 409);
    const orig = await env.FILES.get(`p/${id}/docs/${file}`);
    if (!orig) return json({ error: 'Dokumentet mangler' }, 404);
    const bytes = new Uint8Array(await orig.arrayBuffer());
    const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
    if (sigs.length && sigs[0].sha256 !== sha) return json({ error: 'Dokumentet er ændret siden første underskrift – kontakt Limestudio' }, 409);
    sigs.push({ role, name, email: isAdmin ? String(env.ADMIN_EMAIL || '') : session.user.email, at: new Date().toISOString(),
      ip: request.headers.get('cf-connecting-ip') || '', ua: (request.headers.get('user-agent') || '').slice(0, 200), sha256: sha });
    await env.FILES.put(`p/${id}/docs/signed/${file}`, await signedPdf(bytes, d.name, sigs), { httpMetadata: { contentType: 'application/pdf' } });
    await db.setMeta(`sig:${id}:${file}`, sigs);
    const sc = (vplan.collabs || []).find((c) => (c.docs || []).some((x) => x.file === file));
    await notify(db, id, { kind: 'underskrevet', collab: sc ? sc.key : '', brand: (sc && sc.brand) || '', who: name, to: [isAdmin ? 'creator' : 'admin'],
      text: `${name} har underskrevet “${d.name || file}”` }, env);
    return json({ ok: true, signatures: sigs });
  }
  // Liste over uploads + links pr. opgave
  if (rest === '/uploads' && method === 'GET') {
    const out = [];
    let cursor;
    do {
      const l = await env.FILES.list({ prefix: `p/${id}/c/`, cursor, include: ['customMetadata', 'httpMetadata'] });
      for (const o of l.objects) { const [, , , task, f] = o.key.split('/'); out.push({ task, f, name: (o.customMetadata && o.customMetadata.name) || f, size: o.size, at: o.uploaded, by: o.customMetadata && o.customMetadata.by, type: (o.httpMetadata && o.httpMetadata.contentType) || '' }); }
      cursor = l.truncated ? l.cursor : null;
    } while (cursor);
    return json({ files: out, links: (await db.getMeta('links:' + id)) || {} });
  }
  // Upload af én fil (rå body) til en opgave – opgaven krydses af
  if ((r = rest.match(/^\/c\/([^/]+)$/)) && method === 'POST') {
    const task = decodeURIComponent(r[1]);
    if (!taskOk(task)) return json({ error: 'Ugyldig opgave' }, 400);
    const len = Number(request.headers.get('content-length') || 0);
    if (!len) return json({ error: 'Tom fil' }, 400);
    if (len > MAX_UPLOAD) return json({ error: 'Filen er for stor (max 100 MB). Del den som link i stedet.' }, 413);
    const name = safeName(url.searchParams.get('name'));
    const f = `${Date.now().toString(36)}-${randomToken(4)}-${name}`;
    await env.FILES.put(`p/${id}/c/${task}/${f}`, request.body, { httpMetadata: { contentType: request.headers.get('content-type') || 'application/octet-stream' },
      customMetadata: { name, by: isAdmin ? 'Limestudio' : (session.user.name || session.user.email) } });
    // Karrusel-billeder til godkendelse krydser ikke opgaven af – det sker først, når opslaget er postet
    const done = url.searchParams.has('kladde') ? (await db.getMeta('done:' + id)) || [] : await db.setDone(id, task, true);
    if (!url.searchParams.has('kladde')) await notifyTask(env, db, id, task, isAdmin, whoOf(isAdmin, session), 'upload', 'har uploadet content til', true);
    else if (!isAdmin) await notifyTask(env, db, id, task, false, whoOf(false, session), 'kladde', 'har uploadet billeder (kladde) til', true);
    return json({ ok: true, f, done });
  }
  if ((r = rest.match(/^\/c\/([^/]+)\/([^/]+)$/))) {
    const task = decodeURIComponent(r[1]), f = decodeURIComponent(r[2]);
    if (!taskOk(task) || f.includes('/')) return json({ error: 'Ugyldig' }, 400);
    const key = `p/${id}/c/${task}/${f}`;
    if (method === 'GET') { const o = await fileOrThumb(env, request, url, id, task, f); return sendObj(request, o, (o && o.customMetadata && o.customMetadata.name) || f, url.searchParams.has('vis')); }
    if (method === 'DELETE') { await env.FILES.delete(key); await env.FILES.delete(THUMB_W.map((w) => `p/${id}/t/${w}/${task}/${f}.webp`));
      if (!isAdmin) await notifyTask(env, db, id, task, false, whoOf(false, session), 'slettet', 'har slettet en fil fra', true).catch((e) => console.error('notif', e));
      return json({ ok: true }); }
  }
  // Store filer (fx video i original kvalitet): upload i dele direkte til R2 – ingen komprimering
  if ((r = rest.match(/^\/mpu\/([^/]+)$/)) && method === 'POST') {
    const task = decodeURIComponent(r[1]);
    if (!taskOk(task)) return json({ error: 'Ugyldig opgave' }, 400);
    const size = Number(url.searchParams.get('size') || 0);
    if (size > MAX_BIG) return json({ error: 'Filen er for stor (max 5 GB). Del den som Google Drive-link i stedet.' }, 413);
    const name = safeName(url.searchParams.get('name'));
    const f = `${Date.now().toString(36)}-${randomToken(4)}-${name}`;
    const up = await env.FILES.createMultipartUpload(`p/${id}/c/${task}/${f}`, { httpMetadata: { contentType: String(url.searchParams.get('type') || 'application/octet-stream').slice(0, 100) },
      customMetadata: { name, by: isAdmin ? 'Limestudio' : (session.user.name || session.user.email) } });
    return json({ f, upload: up.uploadId, part: MPU_PART });
  }
  if ((r = rest.match(/^\/mpu\/([^/]+)\/([^/]+)$/))) {
    const task = decodeURIComponent(r[1]), f = decodeURIComponent(r[2]), uid = String(url.searchParams.get('u') || '');
    if (!taskOk(task) || f.includes('/') || !uid) return json({ error: 'Ugyldig' }, 400);
    const up = env.FILES.resumeMultipartUpload(`p/${id}/c/${task}/${f}`, uid);
    if (method === 'PUT') {
      const n = Number(url.searchParams.get('n'));
      if (!(n >= 1 && n <= 10000)) return json({ error: 'Ugyldig del' }, 400);
      const part = await up.uploadPart(n, request.body);
      return json({ n: part.partNumber, etag: part.etag });
    }
    if (method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const parts = (b.parts || []).map((p) => ({ partNumber: Number(p.n), etag: String(p.etag) })).sort((a, c) => a.partNumber - c.partNumber);
      await up.complete(parts);
      const done = url.searchParams.has('kladde') ? (await db.getMeta('done:' + id)) || [] : await db.setDone(id, task, true);
      if (!url.searchParams.has('kladde')) await notifyTask(env, db, id, task, isAdmin, whoOf(isAdmin, session), 'upload', 'har uploadet content til', true);
      else if (!isAdmin) await notifyTask(env, db, id, task, false, whoOf(false, session), 'kladde', 'har uploadet billeder (kladde) til', true);
      return json({ ok: true, f, done });
    }
    if (method === 'DELETE') { await up.abort().catch(() => {}); return json({ ok: true }); }
  }
  // Ekstra content til godkendelse (fx LinkedIn-opslag eller en video), som ikke står i samarbejdsplanen (meta rvx:<profil>)
  if (rest === '/extras' && method === 'GET') return json((await db.getMeta('rvx:' + id)) || {});
  if (rest === '/extra' && method === 'POST') {
    const b = await request.json().catch(() => ({}));
    if (!(vplan.collabs || []).some((c) => c.key === b.collab)) return json({ error: 'Ukendt samarbejde' }, 400);
    const title = cut(b.title, 120);
    if (!title) return json({ error: 'Giv det en titel' }, 400);
    const all = (await db.getMeta('rvx:' + id)) || {}, key = 'x-' + randomToken(10);
    all[key] = { collab: b.collab, title, kind: KINDS_X.includes(b.kind) ? b.kind : 'Opslag', at: new Date().toISOString(), by: isAdmin ? 'Limestudio' : (session.user.name || session.user.email) };
    await db.setMeta('rvx:' + id, all);
    await notifyTask(env, db, id, key, isAdmin, whoOf(isAdmin, session), 'ekstra', 'har tilføjet nyt content:');
    return json({ extras: all, key });
  }
  if ((r = rest.match(/^\/extra\/([^/]+)$/)) && method === 'DELETE') {
    if (!isAdmin) return json({ error: 'Kun Limestudio kan slette' }, 403);
    const key = decodeURIComponent(r[1]), all = (await db.getMeta('rvx:' + id)) || {};
    delete all[key]; await db.setMeta('rvx:' + id, all);
    const revs = (await db.getMeta('reviews:' + id)) || {}; delete revs[key]; await db.setMeta('reviews:' + id, revs);
    return json({ extras: all });
  }
  // Kundelink pr. samarbejde (kun admin opretter/lukker)
  if (rest === '/apv' && method === 'GET') {
    if (!isAdmin) return json({});
    const map = (await db.getMeta('apvs:' + id)) || {};
    const out = {};
    for (const [k, t] of Object.entries(map)) out[k] = { token: t, url: `${url.origin}/g/${t}`, lang: ((await db.getMeta('apv:' + t)) || {}).lang || 'da' };
    return json(out);
  }
  if (rest === '/apv' && method === 'POST') {
    if (!isAdmin) return json({ error: 'Kun Limestudio kan dele med kunden' }, 403);
    const b = await request.json().catch(() => ({}));
    if (!(vplan.collabs || []).some((c) => c.key === b.collab)) return json({ error: 'Ukendt samarbejde' }, 400);
    const map = (await db.getMeta('apvs:' + id)) || {};
    if (!map[b.collab]) { map[b.collab] = randomToken(20); await db.setMeta('apvs:' + id, map); }
    const prev = (await db.getMeta('apv:' + map[b.collab])) || {};
    const lang = b.lang === 'en' || b.lang === 'da' ? b.lang : (prev.lang || 'da');
    await db.setMeta('apv:' + map[b.collab], { id, collab: b.collab, creator: cut(b.creator, 80) || prev.creator || '', handle: cut(b.handle, 60) || prev.handle || '', lang, at: prev.at || new Date().toISOString() });
    return json({ token: map[b.collab], url: `${url.origin}/g/${map[b.collab]}`, lang });
  }
  if ((r = rest.match(/^\/apv\/([^/]+)$/)) && method === 'DELETE') {
    if (!isAdmin) return json({ error: 'Kun Limestudio' }, 403);
    const key = decodeURIComponent(r[1]), map = (await db.getMeta('apvs:' + id)) || {};
    if (map[key]) { const a = (await db.getMeta('apv:' + map[key])) || {}; await db.setMeta('apv:' + map[key], { ...a, off: true }); delete map[key]; await db.setMeta('apvs:' + id, map); }
    return json({ ok: true });
  }
  // Notifikationer (kommentarer fra kunden, sendt til godkendelse, godkendt …)
  if (rest === '/notifs' && method === 'GET') {
    const role = isAdmin ? 'admin' : 'creator', keys = new Set((vplan.collabs || []).map((c) => c.key));
    return json(notifsFor((await db.getMeta('notif:' + id)) || [], role, keys).slice(0, 100).map((n) => ({ ...n, unread: !(n.seen || []).includes(role) })));
  }
  if (rest === '/notifs/seen' && method === 'POST') {
    const role = isAdmin ? 'admin' : 'creator', b = await request.json().catch(() => ({}));
    const ids = Array.isArray(b.ids) ? new Set(b.ids.map(String)) : null;
    const all = (await db.getMeta('notif:' + id)) || [];
    for (const n of all) if ((!ids || ids.has(n.id)) && (!b.collab || n.collab === b.collab) && !(n.seen || []).includes(role)) n.seen = [...(n.seen || []), role];
    await db.setMeta('notif:' + id, all);
    return json({ ok: true });
  }
  // Godkendelse af karruseller: Sarah sender billeder + tekst, Limestudio godkender eller beder om rettelser
  if (rest === '/reviews' && method === 'GET') {
    // Engangsoprydning (8. dec. 2026): Saras test af Karrusel 1 fjernes, så Sarah starter på en ren kladde
    if (id === '40831955249751371' && !(await db.getMeta('cleanup:testrev1'))) {
      const all = (await db.getMeta('reviews:' + id)) || {}; delete all['2026-12-2']; await db.setMeta('reviews:' + id, all);
      await db.setMeta('cleanup:testrev1', true);
    }
    return json((await db.getMeta('reviews:' + id)) || {});
  }
  if ((r = rest.match(/^\/review\/([^/]+)$/)) && method === 'POST') {
    const task = decodeURIComponent(r[1]);
    if (!taskOk(task)) return json({ error: 'Ugyldig opgave' }, 400);
    const b = await request.json().catch(() => ({}));
    const all = (await db.getMeta('reviews:' + id)) || {};
    const cur = all[task] || { status: 'kladde', caption: '', log: [] };
    const who = isAdmin ? 'Limestudio' : (session.user.name || session.user.email), at = new Date().toISOString();
    const act = String(b.action || '');
    const extras = (await db.getMeta('rvx:' + id)) || {}, info = reviewItemInfo(vplan, extras, b.collab || '', task);
    const coll = (vplan.collabs || []).find((c) => c.key === info.collab) || {};
    let note = null;
    if (act === 'gem' || act === 'send') {
      if (isAdmin && act === 'send') return json({ error: 'Kun talentet sender til godkendelse' }, 400);
      const before = cur.caption;
      if (b.caption !== undefined) cur.caption = String(b.caption || '').slice(0, 2200);
      if (!isAdmin && act === 'gem' && cur.caption !== before) note = { kind: 'tekst', merge: true, text: `${who} har gemt opslagstekst til “${info.title}”`, to: ['admin'] };
      if (act === 'send') { if (!cur.caption.trim()) return json({ error: 'Skriv opslagsteksten først' }, 400); cur.status = 'afventer'; cur.note = '';
        // Ny version efter kundens rettelser: kunden ser den først, når Limestudio har godkendt den igen
        if (cur.cstatus && cur.cstatus.status === 'rettelser') { cur.client = false; cur.cstatus = null; }
        note = { kind: 'sendt', text: `${who} har sendt “${info.title}” til godkendelse`, to: ['admin'] }; }
    } else if (act === 'godkend' || act === 'ret') {
      if (!isAdmin) return json({ error: 'Kun Limestudio kan godkende' }, 403);
      cur.status = act === 'godkend' ? 'godkendt' : 'rettelser';
      cur.note = String(b.note || '').slice(0, 1000);
      note = { kind: act === 'godkend' ? 'godkendt' : 'rettelser', text: act === 'godkend' ? `Limestudio har godkendt “${info.title}”` : `Limestudio beder om rettelser til “${info.title}”: ${cur.note}`, to: ['creator'] };
    } else if (act === 'tilkunde') {
      // Ét tryk: godkend, del med kunden og sørg for at samarbejdet har et kundelink
      if (!isAdmin) return json({ error: 'Kun Limestudio kan dele med kunden' }, 403);
      const was = cur.status;
      cur.status = 'godkendt'; cur.note = ''; cur.client = true; cur.clientCollab = info.collab; cur.sharedAt = at; cur.cstatus = null;
      const map = (await db.getMeta('apvs:' + id)) || {};
      if (!map[info.collab]) {
        map[info.collab] = randomToken(20); await db.setMeta('apvs:' + id, map);
        const pr = (await db.listProfiles()).find((x) => x.id === id) || {};
        await db.setMeta('apv:' + map[info.collab], { id, collab: info.collab, creator: cut(b.creator, 80) || pr.display_name || pr.username || '', handle: cut(b.handle, 60) || pr.username || '', lang: b.lang === 'en' ? 'en' : 'da', at });
      } else { const a = (await db.getMeta('apv:' + map[info.collab])) || {}; if (a.off) await db.setMeta('apv:' + map[info.collab], { ...a, off: false }); }
      if (was !== 'godkendt') note = { kind: 'godkendt', text: `Limestudio har godkendt “${info.title}” og sendt det til ${coll.brand || 'kunden'}`, to: ['creator'] };
    } else if (act === 'share') {
      if (!isAdmin) return json({ error: 'Kun Limestudio kan dele med kunden' }, 403);
      cur.client = !!b.on; cur.clientCollab = info.collab; if (cur.client) cur.sharedAt = at;
    } else if (act === 'format') {
      if (!REVIEW_FORMATS.includes(b.format)) return json({ error: 'Ukendt format' }, 400);
      cur.format = b.format;
      if (!isAdmin) note = { kind: 'tekst', merge: true, text: `${who} har rettet i opslaget “${info.title}”`, to: ['admin'] };
    } else if (act === 'gen') {
      const locked = !isAdmin && (cur.status === 'afventer' || cur.status === 'godkendt');
      if (b.caption !== undefined && !locked) cur.caption = String(b.caption || '').slice(0, 2200);
      const files = (await listTaskFiles(env, id, task)).map(({ name, type }) => ({ name, type }));
      try { cur.gen = { ...(await genPost(env, { caption: cur.caption, title: info.title, brand: coll.brand, creator: cut(b.creator, 80), files })), at }; }
      catch (e) { console.error('gen', e); cur.gen = { ...genFallback(cur.caption, files.length), ai: false, at }; }
      if (REVIEW_FORMATS.includes(b.format)) cur.format = b.format;
      if (!isAdmin) note = { kind: 'tekst', merge: true, text: `${who} har rettet i opslaget “${info.title}”`, to: ['admin'] };
    } else if (act === 'gentekst') {
      const g = cur.gen || { linkedin: '', story: [] };
      if (b.linkedin !== undefined) g.linkedin = String(b.linkedin || '').slice(0, 3000);
      if (Array.isArray(b.story)) g.story = b.story.slice(0, 10).map((s) => ({ text: String(s.text || '').slice(0, 200), media: Number.isInteger(s.media) ? s.media : null }));
      cur.gen = { ...g, at };
      if (!isAdmin) note = { kind: 'tekst', merge: true, text: `${who} har rettet i opslaget “${info.title}”`, to: ['admin'] };
    } else if (act === 'kommentar') {
      const text = cut(b.text, 2000);
      if (!text) return json({ error: 'Skriv en kommentar' }, 400);
      cur.comments = [...(cur.comments || []), { id: randomToken(8), role: isAdmin ? 'Limestudio' : 'Talent', who, text, at }].slice(-300);
      note = { kind: 'kommentar', text: `${who}: ${text}`, to: [isAdmin ? 'creator' : 'admin'] };
    } else if (act === 'drive' || act === 'drivedel') {
      const list = cur.drive || [];
      if (act === 'drive') {
        let u; try { u = new URL(String(b.url || '').trim()); } catch { return json({ error: 'Ugyldigt link' }, 400); }
        if (u.protocol !== 'https:' || !/(^|\.)google\.com$/.test(u.hostname)) return json({ error: 'Indsæt et link fra Google Drive' }, 400);
        list.push({ url: u.toString().slice(0, 500), name: cut(b.name, 120) || 'Fil fra Google Drive', by: who, at });
      } else list.splice(Number(b.i), 1);
      cur.drive = list.slice(0, 30);
      if (!isAdmin) note = { kind: act, merge: true, text: act === 'drive' ? `${who} har tilføjet et Google Drive-link til “${info.title}”` : `${who} har fjernet et Google Drive-link fra “${info.title}”`, to: ['admin'] };
    } else return json({ error: 'Ukendt handling' }, 400);
    cur.log = [...(cur.log || []), { act, who, at }].slice(-30);
    cur.at = at;
    all[task] = cur;
    await db.setMeta('reviews:' + id, all);
    if (note) await notify(db, id, { ...note, collab: info.collab, brand: coll.brand || '', task, title: info.title, who }, env);
    return json(all);
  }
  // Gaver uden forpligtelser: creatoren svarer ja/nej og vælger farve + størrelse (meta gift:<profil> = { [samarbejde]: svar })
  if (rest === '/gifts' && method === 'GET') return json((await db.getMeta('gift:' + id)) || {});
  if ((r = rest.match(/^\/gift\/([^/]+)$/)) && method === 'POST') {
    const key = decodeURIComponent(r[1]);
    const c = (vplan.collabs || []).find((x) => x.key === key && x.gift);
    if (!c) return json({ error: 'Ikke fundet' }, 404);
    const b = await request.json().catch(() => ({}));
    const want = b.want === 'ja' || b.want === 'nej' ? b.want : null;
    if (!want) return json({ error: 'Vælg om du ønsker den' }, 400);
    const who = isAdmin ? 'Limestudio' : (session.user.name || session.user.email), at = new Date().toISOString();
    const ans = { want, note: String(b.note || '').trim().slice(0, 500), who, at };
    if (want === 'ja' && (c.gift.options || []).length) {
      const i = Number(b.option), o = (c.gift.options || [])[i];
      if (!o) return json({ error: 'Vælg en farve' }, 400);
      if (!(o.sizes || []).includes(b.size)) return json({ error: 'Vælg en størrelse' }, 400);
      Object.assign(ans, { option: i, model: o.model, color: o.color, size: b.size });
    }
    const all = (await db.getMeta('gift:' + id)) || {};
    ans.log = [...((all[key] || {}).log || []), { want, color: ans.color || '', size: ans.size || '', who, at }].slice(-20);
    all[key] = ans;
    await db.setMeta('gift:' + id, all);
    if (c.gift.task) await db.setDone(id, c.gift.task, true);
    // Sara får besked, når creatoren svarer (fx på en invitation)
    if (!isAdmin) await notify(db, id, { kind: 'svar', collab: key, brand: c.brand || '', who, to: ['admin'],
      text: c.gift.kind === 'rsvp' ? `${who}: ${want === 'ja' ? 'deltager' : 'deltager ikke'}${ans.note ? ' · “' + ans.note + '”' : ''}` : `${who} har svaret ${want === 'ja' ? 'ja tak' : 'nej tak'}` }, env);
    return json({ gifts: all, done: (await db.getMeta('done:' + id)) || [] });
  }
  // Link til det færdige opslag (fx Instagram) – opgaven krydses af
  if ((r = rest.match(/^\/link\/([^/]+)$/)) && (method === 'POST' || method === 'DELETE')) {
    const task = decodeURIComponent(r[1]);
    if (!taskOk(task)) return json({ error: 'Ugyldig opgave' }, 400);
    const links = (await db.getMeta('links:' + id)) || {};
    if (method === 'DELETE') delete links[task];
    else {
      const b = await request.json().catch(() => ({}));
      let u; try { u = new URL(String(b.url || '').trim()); } catch { return json({ error: 'Ugyldigt link' }, 400); }
      if (!/^https?:$/.test(u.protocol)) return json({ error: 'Ugyldigt link' }, 400);
      links[task] = u.toString().slice(0, 500);
      await db.setDone(id, task, true);
    }
    await db.setMeta('links:' + id, links);
    if (method === 'POST') await notifyTask(env, db, id, task, isAdmin, whoOf(isAdmin, session), 'link', 'har tilføjet link til', true);
    else if (!isAdmin) await notifyTask(env, db, id, task, false, whoOf(false, session), 'link-fjernet', 'har fjernet linket fra', true);
    return json({ links, done: (await db.getMeta('done:' + id)) || [] });
  }
  return json({ error: 'Ukendt' }, 404);
}

async function adminApi(request, env, url) {
  const db = store(env);
  const path = url.pathname.replace(/^\/api/, '');
  const method = request.method;
  if (path.startsWith('/wishes')) { const r = await wishesApi(request, env, path, { admin: true }); if (r) return r; }
  const body = method === 'POST' || method === 'PATCH' ? await request.json().catch(() => ({})) : null;
  let m;
  if ((m = path.match(/^\/plan\/([^/]+)\/done$/)) && method === 'POST') return planDone(body, db, decodeURIComponent(m[1]), env, true, 'Limestudio');
  if (path === '/notifs' && method === 'GET') {
    const out = {}; let total = 0; const items = [];
    const names = Object.fromEntries((await db.listProfiles()).map((p) => [p.id, p.display_name || p.name || p.username]));
    for (const id of new Set([...Object.keys(PLANS), ...(await db.collabProfiles())])) {
      const mine = notifsFor((await db.getMeta('notif:' + id)) || [], 'admin', new Set()), unread = mine.filter((x) => !(x.seen || []).includes('admin'));
      out[id] = unread.length; total += unread.length;
      // ?items=1: de seneste notifikationer til HOS Studios "I dag" (ulæste først)
      if (url.searchParams.has('items')) for (const x of mine.slice(0, 30)) items.push({ id: x.id, profile: id, profileName: names[id] || '', at: x.at, kind: x.kind, brand: x.brand || '', text: x.text || x.title || '', collab: x.collab || '', task: x.task || '', unread: !(x.seen || []).includes('admin') });
    }
    items.sort((a, b) => (b.unread - a.unread) || String(b.at).localeCompare(String(a.at)));
    return json({ total, profiles: out, ...(url.searchParams.has('items') ? { items: items.slice(0, 30) } : {}) });
  }
  if (path === '/me') return json({ role: 'admin', name: 'Admin', sections: ['overview', 'leads', 'signups', 'dashboard', 'strategy', 'profile', 'plan', 'kit', 'share', 'users'] });
  // Brugere (fx Sarah): admin bestemmer, hvilke profiler og dele de kan se
  const SECTIONS = ['dashboard', 'profile', 'plan', 'kit'];
  const cleanUser = (b) => ({ profiles: Array.isArray(b.profiles) ? b.profiles.map(String) : undefined,
    sections: Array.isArray(b.sections) ? b.sections.filter((s) => SECTIONS.includes(s)) : undefined });
  if (path === '/users' && method === 'GET') return json(await db.listUsers());
  if (path === '/users' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Ugyldig mail' }, 400);
    if (env.ADMIN_EMAIL && email === String(env.ADMIN_EMAIL).trim().toLowerCase()) return json({ error: 'Den mail bruges til admin.' }, 400);
    const invite = randomToken(24);
    const c = cleanUser(body);
    const r = await db.createUser({ id: 'u_' + randomToken(10), email, name: String(body.name || '').slice(0, 80), profiles: c.profiles || [],
      sections: c.sections && c.sections.length ? c.sections : ['dashboard', 'profile'], invite, invite_expires: new Date(Date.now() + 14 * 864e5).toISOString() });
    if (r.error) return json(r, 400);
    return json({ ok: true, invite: `${url.origin}/invite/${invite}` });
  }
  if ((m = path.match(/^\/users\/([^/]+)$/))) {
    const id = decodeURIComponent(m[1]);
    if (method === 'PATCH') { const c = cleanUser(body); await db.updateUser(id, { ...c, active: body.active, name: body.name }); return json({ ok: true }); }
    if (method === 'DELETE') { await db.deleteUser(id); return json({ ok: true }); }
  }
  if ((m = path.match(/^\/users\/([^/]+)\/invite$/)) && method === 'POST') {
    const invite = randomToken(24);
    await db.updateUser(decodeURIComponent(m[1]), { invite, invite_expires: new Date(Date.now() + 14 * 864e5).toISOString() });
    return json({ invite: `${url.origin}/invite/${invite}` });
  }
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
  // Kun admin: kursustilmeldinger (persondata) vises aldrig for andre brugere
  if (path === '/signups' && method === 'GET') {
    try { return json(await netlifySignups(env)); } catch (e) { return json({ error: e.message }, 502); }
  }
  if (path === '/status') return json({ windsor: !!env.WINDSOR_API_KEY, lastSync: await db.getMeta('lastSync') });
  if (path === '/sync' && method === 'POST') {
    try { return json(await runSync(env)); } catch (e) { return json({ error: e.message }, 500); }
  }
  if (path === '/profiles' && method === 'GET') return json(await db.listProfiles());
  if ((m = path.match(/^\/plan-visible\/([^/]+)$/)) && method === 'POST') {
    const id = decodeURIComponent(m[1]);
    const src = await planSource(db, id), vc = src && src.collabs.find((c) => c.key === body.key);
    if (!vc) return json({ error: 'Ukendt samarbejde' }, 400);
    const vis = (await db.getMeta('vis:' + id)) || {}; const was = !!vis[body.key]; vis[body.key] = !!body.on; await db.setMeta('vis:' + id, vis);
    // Creatoren får besked, når Sara selv gør et samarbejde synligt
    if (body.on && !was) await notify(db, id, { kind: 'nyt-samarbejde', collab: body.key, brand: vc.brand || '', who: 'Limestudio', to: ['creator'],
      text: `Nyt samarbejde i portalen: ${vc.brand || ''}${vc.title ? ' – ' + vc.title : ''}` }, env);
    return json({ ok: true, plan: await planFor(db, id, true) });
  }
  if ((m = path.match(/^\/pay\/([^/]+)$/)) && method === 'POST') return payApi(db, env, decodeURIComponent(m[1]), body);
  if ((m = path.match(/^\/collabs\/([^/]+)(?:\/([^/]+))?$/))) return collabsApi(db, env, method, decodeURIComponent(m[1]), m[2] ? decodeURIComponent(m[2]) : null, body);
  if ((m = path.match(/^\/profiles\/([^/]+)$/))) {
    if (method === 'GET') { const id = decodeURIComponent(m[1]); const d = await db.profileData(id); if (d) { d.plan = await planFor(db, id, true); d.done = (await db.getMeta('done:' + id)) || []; } return d ? json(d) : json({ error: 'Ikke fundet' }, 404); }
    if (method === 'PATCH') { await db.updateProfile(decodeURIComponent(m[1]), body); return json({ ok: true }); }
  }
  // Hashtag-radar (kun admin)
  if ((m = path.match(/^\/trends\/([^/]+)$/))) {
    const id = decodeURIComponent(m[1]);
    const tags = await trendTags(db, id);
    if (method === 'PATCH') {
      const list = [...new Set((Array.isArray(body.tags) ? body.tags : []).map(cleanTag).filter(Boolean))].slice(0, 15);
      await db.setMeta('trend-tags:' + id, list);
      return json({ ok: true, tags: list });
    }
    if (!env.IG_GRAPH_TOKEN) return json({ setup: true, tags, usedThisWeek: new Set((await trendsUsage(db)).map((u) => u.tag)).size });
    const cached = await db.getMeta('trends:' + id);
    const stale = !cached || Date.now() - Date.parse(cached.at) > 12 * 3600e3 || JSON.stringify(cached.tags) !== JSON.stringify(tags);
    if (method === 'POST' || (method === 'GET' && stale && url.searchParams.has('auto'))) {
      try { return json(await runTrends(env, db, id)); } catch (e) { return json({ error: e.message, tags }, e.status || 500); }
    }
    return json(cached ? { ...cached, tags, stale } : { tags, empty: true, usedThisWeek: new Set((await trendsUsage(db)).map((u) => u.tag)).size });
  }
  // Content strategi (kun admin): seneste AI-plan pr. profil, og POST skriver en ny
  if ((m = path.match(/^\/strategy\/([^/]+)\/ai$/))) {
    const id = decodeURIComponent(m[1]);
    if (method === 'GET') return json((await db.getMeta('strategy-ai:' + id)) || { ai: !!env.ANTHROPIC_API_KEY });
    if (method === 'POST') { try { return json(await strategyAi(env, db, id)); } catch (e) { return json({ error: e.message || 'Fejl' }, e.status || 500); } }
  }
  if (path === '/shares' && method === 'GET') return json(await db.listShares(url.searchParams.get('profile')));
  if (path === '/shares' && method === 'POST') {
    const token = randomToken(12);
    await db.createShare({ token, ...(await shareFields(db, body)) });
    return json({ token, url: `${url.origin}/b/${token}` });
  }
  if ((m = path.match(/^\/shares\/([^/]+)$/)) && method === 'PATCH') {
    const f = await shareFields(db, body);
    if (!body.expires_days && body.expires_days !== 0) delete f.expires;
    if (!(await db.updateShare(m[1], f))) return json({ error: 'Linket findes ikke' }, 404);
    return json({ ok: true });
  }
  if ((m = path.match(/^\/shares\/([^/]+)$/)) && method === 'DELETE') { await db.deleteShare(m[1]); return json({ ok: true }); }
  return json({ error: 'Ukendt' }, 404);
}

/* ------------------------------------------------------------------ */
/* Content strategi med AI (kun admin, kun hvis ANTHROPIC_API_KEY er sat) */
/* ------------------------------------------------------------------ */
const STRAT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary', 'plan', 'hooks'],
  properties: {
    summary: { type: 'string' },
    plan: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['day', 'time', 'format', 'theme', 'goal', 'hook', 'outline', 'caption', 'cta', 'why'],
      properties: { day: { type: 'string' }, time: { type: 'string' }, format: { type: 'string' }, theme: { type: 'string' }, goal: { type: 'string' },
        hook: { type: 'string' }, outline: { type: 'string' }, caption: { type: 'string' }, cta: { type: 'string' }, why: { type: 'string' } } } },
    hooks: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'based_on'],
      properties: { text: { type: 'string' }, based_on: { type: 'string' } } } },
  },
};
const DK_DAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
async function strategyAi(env, db, id) {
  if (!env.ANTHROPIC_API_KEY) throw Object.assign(new Error('AI er ikke slået til endnu. Tilføj hemmeligheden ANTHROPIC_API_KEY på limestudio-portal i Cloudflare (Settings → Variables and Secrets). Den automatiske plan nedenfor virker uden.'), { status: 400 });
  const d = await db.profileData(id, 90);
  if (!d) throw Object.assign(new Error('Profilen findes ikke'), { status: 404 });
  const p = d.profile;
  const score = (m) => { const r = m.reach || m.views || 0; return r ? ((m.likes || 0) + 2 * (m.comments || 0) + 3 * (m.saved || 0) + 4 * (m.shares || 0)) / r : 0; };
  const posts = d.media.filter((m) => m.reach || m.views).map((m) => ({ date: (m.ts || m.date || '').slice(0, 16), format: m.product === 'REELS' ? 'Reel' : m.type === 'CAROUSEL_ALBUM' ? 'Karrusel' : 'Billede',
    caption: un(m.caption || '').slice(0, 400), reach: m.reach, saved: m.saved, shares: m.shares, likes: m.likes, comments: m.comments,
    avg_watch_sek: m.avg_watch ? Math.round(m.avg_watch / 100) / 10 : null, skip_rate: m.skip_rate, engagement_score: Math.round(score(m) * 1000) / 1000 }));
  const top = [...posts].sort((a, b) => b.reach * (1 + 10 * b.engagement_score) - a.reach * (1 + 10 * a.engagement_score));
  const aud = { lande: d.audience.filter((a) => a.dim === 'country').slice(0, 8), byer: d.audience.filter((a) => a.dim === 'city').slice(0, 8), køn_alder: d.audience.filter((a) => a.dim === 'gender_age').slice(0, 10) };
  const start = new Date(Date.now() + 864e5);
  const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(start.getTime() + i * 864e5); return `${DK_DAYS[x.getUTCDay()]} ${x.getUTCDate()}/${x.getUTCMonth() + 1}`; });
  const brand = p.kind === 'Brand';
  const system = `Du er en skarp dansk Instagram-strateg for Limestudio / House of Share. Du skriver altid på dansk.
Du laver datadrevne 7-dages content-planer, der får kontoen til at vokse med fokus på DANSKE følgere. Brug kun de tal, du får – opfind aldrig data.
Hooks skal være korte (max ca. 12 ord), konkrete, skrevet til at stå som tekst i første sekund af en reel eller på første slide, og bygge på mønstrene i kontoens bedst performende opslag (tema, tone, format, gem og delinger vejer tungest).
${brand ? 'Kontoen er et brand: House of Share udlejer designerkjoler via app og showroom i København. Målet er nye danske følgere og flere lejere.' : 'Kontoen er en creator. Hold hendes egen tone og æstetik, men gør indholdet mere relevant for danske følgere (fx dansk tekst på skærmen, danske steder, dansk hverdag og sæson).'}
Tider skal være dansk tid (HH:MM). Svar kun med JSON efter skemaet.`;
  const user = `Konto: ${p.display_name || p.name || p.username} (@${p.username}), ${p.followers} følgere, type: ${p.kind}.
Publikum (Instagram, følgere): ${JSON.stringify(aud)}
Opslag og reels de seneste 90 dage, bedste først (dato i UTC):
${JSON.stringify(top.slice(0, 25))}
Lav en plan for disse 7 dage: ${days.join(', ')}. Brug "day" som fx "${days[0]}".
For hver dag: format (Reel/Karrusel/Billede/Stories), tema, mål (Rækkevidde/Gem/Delinger/Nye følgere/Engagement), hook, outline (hvad der skal optages/vises, 1-3 sætninger), caption (kort, dansk), cta og why (én sætning om hvilke data/opslag det bygger på).
Giv også 15 ekstra hooks i "hooks", hver med based_on = hvilket af de bedste opslag eller hvilket mønster den bygger på.
"summary": 3-4 sætninger om hvad dataene viser og den vigtigste ændring for at vokse blandt danske følgere.`;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const res = await client.beta.messages.create({
    model: 'claude-opus-5-5', max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: STRAT_SCHEMA } },
    system, messages: [{ role: 'user', content: user }],
  });
  if (res.stop_reason === 'refusal') throw Object.assign(new Error('AI afviste at lave planen. Prøv igen.'), { status: 502 });
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let out; try { out = JSON.parse(text); } catch (_) { throw Object.assign(new Error('AI svarede ikke i det rigtige format. Prøv igen.'), { status: 502 }); }
  const saved = { ...out, at: new Date().toISOString(), model: res.model };
  await db.setMeta('strategy-ai:' + id, saved);
  return saved;
}

/* ------------------------------------------------------------------ */
/* Hashtag-radar (kun admin): top-opslag på hashtags via Metas officielle    */
/* Instagram Graph API (Hashtag Search). Kræver secret IG_GRAPH_TOKEN.       */
/* Instagram tillader max 30 forskellige hashtags pr. 7 dage pr. konto.      */
/* ------------------------------------------------------------------ */
const GRAPH = 'https://graph.facebook.com/v23.0';
const TAG_DEFAULTS = { Brand: ['outfitinspo', 'festkjole', 'nytårsoutfit', 'julefrokost', 'cphfashion', 'danishfashion'], Creator: ['løb', 'vandring', 'outdoorlife', 'københavn', 'hiking', 'runnersofinstagram'] };
const cleanTag = (t) => String(t || '').toLowerCase().replace(/^#/, '').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 60);
async function graph(env, path, params = {}) {
  const u = new URL((env.IG_GRAPH_BASE || GRAPH) + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('access_token', env.IG_GRAPH_TOKEN);
  const r = await fetch(u);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw Object.assign(new Error((j.error && j.error.message) || `Meta ${r.status}`), { status: 502, meta: j.error });
  return j;
}
// Den Instagram-konto, der laver søgningen (House of Share eller Sarah) – findes via de sider, nøglen har adgang til
async function igSearcher(env, db) {
  const cached = await db.getMeta('trend-iguser');
  if (cached && cached.id) return cached;
  const pages = await graph(env, '/me/accounts', { fields: 'instagram_business_account{id,username}', limit: '50' });
  const accts = (pages.data || []).map((p) => p.instagram_business_account).filter(Boolean);
  const pick = accts.find((a) => /houseofshare/i.test(a.username)) || accts[0];
  if (!pick) throw Object.assign(new Error('Nøglen har ikke adgang til en Instagram-konto. Tjek at Instagram-kontoen er koblet til en Facebook-side, og at nøglen har instagram_basic og pages_show_list.'), { status: 400 });
  await db.setMeta('trend-iguser', pick);
  return pick;
}
async function trendTags(db, id) {
  const saved = await db.getMeta('trend-tags:' + id);
  if (saved) return saved;
  const p = (await db.listProfiles()).find((x) => x.id === id);
  return TAG_DEFAULTS[p && (p.kind === 'Brand' || /houseofshare/i.test(p.username || '')) ? 'Brand' : 'Creator'];
}
async function trendsUsage(db) {
  const used = ((await db.getMeta('trend-used')) || []).filter((u) => Date.now() - Date.parse(u.at) < 7 * 864e5);
  return used;
}
async function runTrends(env, db, id) {
  const me = await igSearcher(env, db);
  const tags = await trendTags(db, id);
  let used = await trendsUsage(db);
  const ids = (await db.getMeta('trend-tagids')) || {};
  const posts = [], errors = [];
  for (const tag of tags) {
    try {
      if (!ids[tag]) {
        const fresh = !used.some((u) => u.tag === tag);
        if (fresh && new Set(used.map((u) => u.tag)).size >= 30) { errors.push(`#${tag}: Instagram tillader kun 30 nye hashtags pr. uge – prøv igen senere`); continue; }
        const r = await graph(env, '/ig_hashtag_search', { user_id: me.id, q: tag });
        if (!r.data || !r.data[0]) { errors.push(`#${tag}: findes ikke`); continue; }
        ids[tag] = r.data[0].id;
      }
      if (!used.some((u) => u.tag === tag)) used.push({ tag, at: new Date().toISOString() });
      const r = await graph(env, `/${ids[tag]}/top_media`, { user_id: me.id, fields: 'id,caption,comments_count,like_count,media_type,media_url,permalink,timestamp,children{media_url,media_type}', limit: '50' });
      for (const m of r.data || []) {
        const img = m.media_type === 'IMAGE' ? m.media_url : m.media_type === 'CAROUSEL_ALBUM' ? ((m.children && m.children.data || []).find((c) => c.media_type === 'IMAGE') || {}).media_url : null;
        posts.push({ id: m.id, tag, caption: String(m.caption || '').slice(0, 600), likes: m.like_count ?? null, comments: m.comments_count || 0, type: m.media_type,
          video: m.media_type === 'VIDEO' ? m.media_url : null, img: img || null, permalink: m.permalink, ts: m.timestamp });
      }
    } catch (e) { errors.push(`#${tag}: ${e.message}`); }
  }
  await db.setMeta('trend-tagids', ids);
  await db.setMeta('trend-used', used);
  // Samme opslag kan ligge under flere hashtags
  const byId = new Map();
  for (const p of posts) { const x = byId.get(p.id); if (x) x.tags.push(p.tag); else byId.set(p.id, { ...p, tags: [p.tag] }); }
  const out = { at: new Date().toISOString(), tags, posts: [...byId.values()], errors, usedThisWeek: new Set(used.map((u) => u.tag)).size, searcher: me.username };
  await db.setMeta('trends:' + id, out);
  return out;
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */
const page = (_env, _request, file) => serve(file);

export { parseKursus };

// Automatisk admin-login fra HOS Studio. Kun tilgængelig via service binding
// (hos-intern: LSPORTAL_SSO, entrypoint "HosSSO"), aldrig fra internettet.
// HOS Studio kalder den kun for brugere der er Lime Studio-admin i HOS Studio.
export class HosSSO extends WorkerEntrypoint {
  async adminSession() {
    if (!this.env.SESSION_SECRET) return null;
    return makeSession(this.env, 'admin');
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    // Login
    if (p === '/login' && request.method === 'POST') {
      const f = await request.formData();
      const email = String(f.get('email') || '').trim().toLowerCase(), password = String(f.get('password') || '');
      let uid = null;
      if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD && env.SESSION_SECRET && safeEqual(email, String(env.ADMIN_EMAIL).trim().toLowerCase()) && safeEqual(password, env.ADMIN_PASSWORD)) uid = 'admin';
      else if (env.SESSION_SECRET) {
        const u = await store(env).userForLogin(email);
        if (u && u.pass_hash && safeEqual((await hashPassword(password, u.pass_salt)).hash, u.pass_hash)) { uid = u.id; await store(env).touchLogin(u.id); }
      }
      if (!uid) return Response.redirect(`${url.origin}/login?fejl=1`, 303);
      return new Response(null, { status: 303, headers: { location: '/',
        'set-cookie': `${COOKIE}=${await makeSession(env, uid)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}` } });
    }
    // Invitation: brugeren vælger selv sin adgangskode
    if (p.startsWith('/invite/')) {
      const token = p.split('/').pop();
      const u = await store(env).inviteUser(token);
      if (request.method === 'POST') {
        const f = await request.formData();
        const pw = String(f.get('password') || ''), pw2 = String(f.get('password2') || '');
        if (!u) return Response.redirect(`${url.origin}${p}`, 303);
        if (pw.length < 10 || pw !== pw2) return Response.redirect(`${url.origin}${p}?fejl=1`, 303);
        const { hash, salt } = await hashPassword(pw);
        await store(env).setPassword(token, hash, salt);
        return Response.redirect(`${url.origin}/login?klar=1`, 303);
      }
      return page(env, request, u ? '/invite.html' : '/invite-expired.html');
    }
    if (p === '/login') return page(env, request, '/login.html');
    if (p === '/logout') return new Response(null, { status: 303, headers: { location: '/login', 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } });

    // Offentlige brand-links
    if (p.startsWith('/api/public/share/')) return publicShare(env, p.split('/').pop());
    if (p.startsWith('/b/')) return page(env, request, '/brand.html');
    if (p.startsWith('/api/public/apv/')) return publicApv(request, env, url);
    if (p.startsWith('/g/')) return page(env, request, '/approve.html');
    if (p.startsWith('/static/')) return serve(p);
    if (p === '/sw.js') { const r = serve('/static/sw.js'); r.headers.set('service-worker-allowed', '/'); r.headers.set('cache-control', 'no-cache'); return r; }
    if (p === '/favicon.ico') return new Response(null, { status: 204 });

    // Alt andet kræver login
    const session = await getSession(request, env);
    if (!session) {
      if (p.startsWith('/api/')) return json({ error: 'Log ind' }, 401);
      return Response.redirect(`${url.origin}/login`, 302);
    }
    if (p.startsWith('/api/push/')) return pushApi(request, env, url, session);
    if (p === '/api/approvals') return approvalsApi(request, env, url, session);
    if (p.startsWith('/api/files/')) return filesApi(request, env, url, session);
    if (p.startsWith('/api/')) return session.role === 'admin' ? adminApi(request, env, url) : viewerApi(request, env, url, session.user);
    // Hold brugeren logget ind: hver gang portalen åbnes, forlænges login med 90 dage
    const res = await page(env, request, '/index.html');
    const fresh = new Response(res.body, res);
    fresh.headers.append('set-cookie', `${COOKIE}=${await makeSession(env, session.role === 'admin' ? 'admin' : session.user.id)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
    return fresh;
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runSync(env).catch((e) => console.error('sync', e)));
  },
};
