// Pakker portalens sider (public/) ind i workeren som tekst, så der ikke skal uploades separate filer.
import { readFileSync, writeFileSync } from 'node:fs';

const files = {
  '/index.html': ['public/index.html', 'text/html; charset=utf-8'],
  '/login.html': ['public/login.html', 'text/html; charset=utf-8'],
  '/brand.html': ['public/brand.html', 'text/html; charset=utf-8'],
  '/approve.html': ['public/approve.html', 'text/html; charset=utf-8'],
  '/invite.html': ['public/invite.html', 'text/html; charset=utf-8'],
  '/invite-expired.html': ['public/invite-expired.html', 'text/html; charset=utf-8'],
  '/static/styles.css': ['public/static/styles.css', 'text/css; charset=utf-8'],
  '/static/common.js': ['public/static/common.js', 'text/javascript; charset=utf-8'],
  '/static/app.js': ['public/static/app.js', 'text/javascript; charset=utf-8'],
  '/static/earn.js': ['public/static/earn.js', 'text/javascript; charset=utf-8'],
  '/static/approvals.js': ['public/static/approvals.js', 'text/javascript; charset=utf-8'],
  '/static/strategy.js': ['public/static/strategy.js', 'text/javascript; charset=utf-8'],
  '/static/brand.js': ['public/static/brand.js', 'text/javascript; charset=utf-8'],
  '/static/approve.js': ['public/static/approve.js', 'text/javascript; charset=utf-8'],
  '/static/sw.js': ['public/static/sw.js', 'text/javascript; charset=utf-8'],
  '/static/manifest.webmanifest': ['public/static/manifest.webmanifest', 'application/manifest+json'],
  '/static/icon-180.png': ['public/static/icon-180.png', 'image/png', 'b64'],
  '/static/icon-512.png': ['public/static/icon-512.png', 'image/png', 'b64'],
};
const out = Object.fromEntries(Object.entries(files).map(([k, [path, type, enc]]) => [k, enc ? [readFileSync(path).toString('base64'), type, enc] : [readFileSync(path, 'utf8'), type]]));
writeFileSync('src/files.generated.js', '// Genereres af scripts/embed.mjs – rediger filerne i public/ i stedet.\nexport default ' + JSON.stringify(out) + ';\n');
console.log('Pakkede', Object.keys(out).length, 'filer ind');
