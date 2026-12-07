/* ============================================================
   ‎/api/space‎ — مساحةُ الملخّص المبرمَجة (ROADMAP-MCP2)
   ============================================================
   المساحةُ مشروعُ ملفّات (‎index.html‎ وأخواتُه) يبرمجه Claude أو ChatGPT عبر
   الموصّل بنظام **الإيداعات** كـGitHub: كلُّ تغييرٍ إيداعٌ له أبٌ ورسالةٌ وكاتب،
   والسجلُّ محفوظ، وأيُّ إيداعٍ يُتراجع عنه.

     GET  /api/space/meta?code=&uid=            ⇐ الوضعُ والرأسُ (والمنشورُ للجميع)
     GET  /api/space/bundle?code=&uid=&v=draft|pub ⇐ ملفّاتُ نسخةٍ كاملةً (المسوّدةُ لصاحبها فقط)
     GET  /api/space/log?code=                  ⇐ (صاحبُها) السجلّ
     POST /api/space/publish  {code}            ⇐ (صاحبُها) المنشورُ = الرأس
     POST /api/space/mode     {code, mode}      ⇐ (صاحبُها) ‎org‎ (المنظَّم) | ‎prog‎ (المبرمَج)
     POST /api/space/revert   {code, commit}    ⇐ (صاحبُها) إيداعٌ جديدٌ يلغي إيداعًا
     POST /api/space/restore  {code, commit}    ⇐ (صاحبُها) إيداعٌ جديدٌ يعيد نسخةً

   ===== التخزين =====
   الملفُّ بِتاتٌ بمفتاح محتواه (‎space_blobs.h = sha256‎) — يُخزَّن مرّةً مهما تكرّر.
   والإيداعُ شجرةٌ (‎{path: h}‎) فالنسخُ رخيصة: لا يُنسخ إلّا ما تغيّر.
   ===== والأمان =====
   الخادمُ لا ينفّذ شيئًا من هذه الملفّات ولا يقدّمها صفحاتٍ: تُعطى JSON للموقع،
   والموقعُ يرسلها للمشغّل على نطاقٍ منفصل (‎github.io‎) يعرضها معزولة. */
import { db, com } from '../_db.js';
import { oops } from '../_err.js';

const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const now = () => Math.floor(Date.now() / 1000);
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const T = v => (v == null ? '' : String(v));
const rid = () => 'sc' + hex(crypto.getRandomValues(new Uint8Array(8)));
const J = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/* ===== الحدود — على تخزيننا فقط؛ ما تجلبه الصفحةُ من الإنترنت لا حدَّ له ===== */
export const LIM = { file: 2 * 1024 * 1024, space: 20 * 1024 * 1024, files: 500, path: 200, msg: 500, perHour: 300 };
const PATH_OK = /^(?!\/)(?!.*\.\.)(?!.*\/\/)[\w\-. \/؀-ۿ]+$/;
export const normPath = p => T(p).trim().replace(/^\.?\/+/, '').replace(/\\/g, '/');
const TEXT_EXT = /\.(html?|css|m?js|json|svg|txt|md|csv|xml)$/i;
const BIN_EXT = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp3|wav|ogg|mp4|webm)$/i;

/* ===== الرأس والإيداعات ===== */
export async function headOf(uid, code) {
  return await db.prepare('SELECT head, pub, mode, ts FROM space_heads WHERE com = ? AND uid = ? AND code = ?').bind(com(), uid, code).first();
}
export async function commitOf(id) {
  if (!id) return null;
  const c = await db.prepare('SELECT id, uid, code, parent, tree, msg, author, ts, n FROM space_commits WHERE id = ? AND com = ?').bind(id, com()).first();
  if (!c) return null;
  try { c.tree = JSON.parse(c.tree); } catch (e) { c.tree = {}; }
  return c;
}
async function blobs(hs) {
  const out = {}; const list = [...new Set(hs)].filter(Boolean);
  for (let i = 0; i < list.length; i += 100) {
    const part = list.slice(i, i + 100), ph = part.map(() => '?').join(',');
    const rs = await db.prepare(`SELECT h, body FROM space_blobs WHERE h IN (${ph})`).bind(...part).all();
    (rs.results || []).forEach(r => { out[r.h] = r.body; });
  }
  return out;
}
/* المحتوى المخزَّن: نصٌّ كما هو، والبِتاتُ ‎b64:‎ ثمّ base64 */
const decode = body => body.startsWith('b64:') ? { b64: body.slice(4) } : body;
export async function filesOf(tree, only) {
  const paths = Object.keys(tree || {}).filter(p => !only || only.includes(p));
  const b = await blobs(paths.map(p => tree[p]));
  const out = {}; paths.forEach(p => { if (b[tree[p]] != null) out[p] = decode(b[tree[p]]); }); return out;
}

/* ===== الإيداع: يُطبَّق كلُّه أو لا شيء =====
   ‏‎changes‎: ‎{path, content}‎ كتابةٌ كاملة · ‎{path, b64}‎ ملفٌّ ثنائيّ · ‎{path, edits:[{old,new}]}‎ استبدال ·
   ‎{path, delete:true}‎ حذف · ‎{path, move_to}‎ نقل */
export async function commit(uid, code, parent, msg, author, changes) {
  const h = await headOf(uid, code), head = h && h.head || null;
  if ((parent || null) !== head) return { error: 'conflict', head, hint: 'The space changed since you read it. Call space_list (or space_log) to get the current head, re-read what you change, then commit again with parent set to that head.' };
  if (!Array.isArray(changes) || !changes.length) return { error: 'changes is empty' };
  if (changes.length > 200) return { error: 'Too many changes in one commit (max 200).' };
  const busy = await db.prepare('SELECT COUNT(*) n FROM space_commits WHERE uid = ? AND ts > ?').bind(uid, now() - 3600).first();
  if (busy && (busy.n | 0) >= LIM.perHour) return { error: 'Too many commits in the last hour. Try again later.' };
  const base = head ? (await commitOf(head)).tree : {};
  const tree = Object.assign({}, base), put = {}, touched = [];
  const cur = async p => { if (put[tree[p]] != null) return put[tree[p]]; const b = await blobs([tree[p]]); return b[tree[p]]; };
  for (const ch of changes) {
    const p = normPath(ch && ch.path);
    if (!p || p.length > LIM.path || !PATH_OK.test(p)) return { error: `Bad path "${T(ch && ch.path).slice(0, 80)}". Use relative paths like "index.html" or "assets/logo.png".` };
    if (ch.delete) { if (!(p in tree)) return { error: `Cannot delete "${p}": no such file.` }; delete tree[p]; touched.push(p); continue; }
    if (ch.move_to != null) {
      const q = normPath(ch.move_to); if (!q || !PATH_OK.test(q)) return { error: `Bad move_to "${T(ch.move_to).slice(0, 80)}".` };
      if (!(p in tree)) return { error: `Cannot move "${p}": no such file.` };
      tree[q] = tree[p]; delete tree[p]; touched.push(p, q); continue;
    }
    let body;
    if (typeof ch.b64 === 'string') {
      if (!BIN_EXT.test(p)) return { error: `"${p}": b64 is for images, fonts, audio and video only.` };
      if (!/^[A-Za-z0-9+/=\s]*$/.test(ch.b64)) return { error: `"${p}": b64 is not valid base64.` };
      body = 'b64:' + ch.b64.replace(/\s+/g, '');
    } else if (Array.isArray(ch.edits)) {
      if (!(p in tree)) return { error: `Cannot edit "${p}": no such file. Write it with content first.` };
      let text = await cur(p); if (text == null || text.startsWith('b64:')) return { error: `Cannot edit "${p}": not a text file.` };
      for (const [i, e] of ch.edits.entries()) {
        const o = T(e && e.old), n = T(e && e.new);
        if (!o) return { error: `"${p}" edit ${i + 1}: old is empty.` };
        const at = text.indexOf(o);
        if (at < 0) return { error: `"${p}" edit ${i + 1}: old text not found. Re-read the file with space_read and copy the exact text.` };
        if (text.indexOf(o, at + 1) >= 0) return { error: `"${p}" edit ${i + 1}: old text occurs more than once. Include more surrounding text so it is unique.` };
        text = text.slice(0, at) + n + text.slice(at + o.length);
      }
      body = text;
    } else if (ch.content != null) {
      if (!TEXT_EXT.test(p)) return { error: `"${p}": content is for text files (html, css, js, json, svg, txt, md, csv). Send images and fonts as b64.` };
      body = T(ch.content);
    } else return { error: `"${p}": nothing to do. Give content, b64, edits, delete or move_to.` };
    if (enc.encode(body).length > LIM.file) return { error: `"${p}" is larger than ${LIM.file / 1048576} MB.` };
    const k = await sha256(body); put[k] = body; tree[p] = k; touched.push(p);
  }
  const paths = Object.keys(tree);
  if (paths.length > LIM.files) return { error: `A space can hold at most ${LIM.files} files.` };
  /* الحجمُ الكلّيّ: ما لم يُكتب الآن يُقرأ حجمُه من التخزين */
  const old = paths.map(p => tree[p]).filter(k => put[k] == null);
  let total = Object.keys(put).filter(k => paths.some(p => tree[p] === k)).reduce((s, k) => s + enc.encode(put[k]).length, 0);
  if (old.length) for (let i = 0; i < old.length; i += 100) {
    const part = [...new Set(old.slice(i, i + 100))], ph = part.map(() => '?').join(',');
    const r = await db.prepare(`SELECT COALESCE(SUM(n),0) s FROM space_blobs WHERE h IN (${ph})`).bind(...part).first();
    total += +(r && r.s) || 0;
  }
  if (total > LIM.space) return { error: `The space would be ${(total / 1048576).toFixed(1)} MB; the limit is ${LIM.space / 1048576} MB.` };
  const t = now(), id = rid();
  for (const k of Object.keys(put)) await db.prepare('INSERT INTO space_blobs (h, body, n, ts) VALUES (?,?,?,?) ON CONFLICT (h) DO NOTHING').bind(k, put[k], enc.encode(put[k]).length, t).run();
  await db.prepare('INSERT INTO space_commits (id, com, uid, code, parent, tree, msg, author, ts, n) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id, com(), uid, code, head, JSON.stringify(tree), T(msg).slice(0, LIM.msg), T(author).slice(0, 60), t, total).run();
  /* الرأسُ يتقدّم فقط إن لم يتقدّم غيرُنا في اللحظة نفسِها */
  const up = h
    ? await db.prepare('UPDATE space_heads SET head = ?, ts = ? WHERE com = ? AND uid = ? AND code = ? AND COALESCE(head, \'\') = ? RETURNING head').bind(id, t, com(), uid, code, head || '').first()
    : await db.prepare("INSERT INTO space_heads (com, uid, code, head, pub, mode, ts) VALUES (?,?,?,?,NULL,'prog',?) ON CONFLICT (com, uid, code) DO NOTHING RETURNING head").bind(com(), uid, code, id, t).first();
  if (!up) { await db.prepare('DELETE FROM space_commits WHERE id = ?').bind(id).run(); return { error: 'conflict', hint: 'Another commit landed at the same moment. Read the space again and retry.' }; }
  return { ok: true, commit: id, parent: head, changed: [...new Set(touched)], files: paths.length, bytes: total };
}

export async function log(uid, code, n = 30) {
  const rs = await db.prepare('SELECT id, parent, msg, author, ts, n FROM space_commits WHERE com = ? AND uid = ? AND code = ? ORDER BY ts DESC, id DESC LIMIT ?')
    .bind(com(), uid, code, Math.max(1, Math.min(200, n | 0))).all();
  return rs.results || [];
}
export function treeDiff(a, b) {
  const out = []; const ks = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  ks.forEach(p => { if (!(p in (a || {}))) out.push({ path: p, change: 'added' }); else if (!(p in (b || {}))) out.push({ path: p, change: 'deleted' }); else if (a[p] !== b[p]) out.push({ path: p, change: 'modified' }); });
  return out.sort((x, y) => x.path.localeCompare(y.path));
}
/* التراجعُ عن إيداع: ما غيّره يعود كما كان قبله، وما سواه يبقى */
export async function revert(uid, code, cid, author) {
  const c = await commitOf(cid); if (!c || c.uid !== uid || c.code !== code) return { error: 'No such commit in this space.' };
  const p = c.parent ? await commitOf(c.parent) : { tree: {} }, h = await headOf(uid, code), cur = (await commitOf(h.head)).tree;
  const changes = treeDiff(p.tree, c.tree).map(d => d.path).map(path => path in p.tree ? { path, h: p.tree[path] } : { path, delete: true });
  return await rewrite(uid, code, h.head, cur, changes, `Revert "${T(c.msg).slice(0, 120)}"`, author);
}
export async function restore(uid, code, cid, author) {
  const c = await commitOf(cid); if (!c || c.uid !== uid || c.code !== code) return { error: 'No such commit in this space.' };
  const h = await headOf(uid, code), cur = (await commitOf(h.head)).tree;
  const changes = treeDiff(cur, c.tree).map(d => d.path in c.tree ? { path: d.path, h: c.tree[d.path] } : { path: d.path, delete: true });
  return await rewrite(uid, code, h.head, cur, changes, `Restore version ${cid} (${new Date(c.ts * 1000).toISOString().slice(0, 16).replace('T', ' ')})`, author);
}
/* إيداعٌ بمفاتيح محتوًى موجودة (للتراجع والاستعادة) */
async function rewrite(uid, code, head, cur, changes, msg, author) {
  if (!changes.length) return { ok: true, commit: head, changed: [], note: 'Nothing to change.' };
  const tree = Object.assign({}, cur);
  changes.forEach(c => { if (c.delete) delete tree[c.path]; else tree[c.path] = c.h; });
  const t = now(), id = rid();
  const r = await db.prepare('SELECT COALESCE(SUM(n),0) s FROM space_blobs WHERE h IN (' + (Object.values(tree).map(() => '?').join(',') || "''") + ')').bind(...Object.values(tree)).first();
  await db.prepare('INSERT INTO space_commits (id, com, uid, code, parent, tree, msg, author, ts, n) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id, com(), uid, code, head, JSON.stringify(tree), msg.slice(0, LIM.msg), T(author).slice(0, 60), t, +(r && r.s) || 0).run();
  const up = await db.prepare('UPDATE space_heads SET head = ?, ts = ? WHERE com = ? AND uid = ? AND code = ? AND COALESCE(head, \'\') = ? RETURNING head').bind(id, t, com(), uid, code, head || '').first();
  if (!up) { await db.prepare('DELETE FROM space_commits WHERE id = ?').bind(id).run(); return { error: 'conflict' }; }
  return { ok: true, commit: id, parent: head, changed: changes.map(c => c.path) };
}
export async function setMode(uid, code, mode) {
  const m = mode === 'prog' ? 'prog' : 'org', t = now();
  await db.prepare('INSERT INTO space_heads (com, uid, code, head, pub, mode, ts) VALUES (?,?,?,NULL,NULL,?,?) ON CONFLICT (com, uid, code) DO UPDATE SET mode = EXCLUDED.mode, ts = EXCLUDED.ts')
    .bind(com(), uid, code, m, t).run();
  return { ok: true, mode: m };
}
export async function publish(uid, code) {
  const r = await db.prepare('UPDATE space_heads SET pub = head, ts = ? WHERE com = ? AND uid = ? AND code = ? RETURNING pub').bind(now(), com(), uid, code).first();
  return r ? { ok: true, pub: r.pub } : { error: 'No programmed space in this course yet.' };
}

/* ===== رابطُ رفعٍ مؤقّت (ROADMAP-MCP2): المساعدُ يرسل ملفَّ المستخدم كما هو من بيئته (‎curl‎) =====
   الرابطُ موقَّعٌ (HMAC بسرٍّ من بيئة الخادم) لا يُخزَّن: صاحبُه ومادّتُه وانتهاؤه داخله. صالحٌ ساعةً لعدّة ملفّات،
   وكلُّ ملفٍّ يُرفع إيداعٌ على الرأس الحاليّ — فلا يُعاد كتابةُ ملفٍّ حرفًا حرفًا ولا يمرّ عبر الموقع */
const SECRET = () => Deno.env.get('SPACE_UPLOAD_SECRET') || Deno.env.get('DATABASE_URL') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const b64u = s => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ub64u = s => atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
async function hmac(msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(SECRET()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode('space-upload|' + msg))).slice(0, 40);
}
export async function uploadToken(uid, code, author, ttl = 3600) {
  if (!SECRET()) return null;
  const body = b64u(unescape(encodeURIComponent(JSON.stringify({ u: uid, c: code, a: T(author).slice(0, 60), x: now() + ttl, com: com() }))));
  return body + '.' + await hmac(body);
}
async function readToken(t) {
  const [body, sig] = T(t).split('.'); if (!body || !sig || sig !== await hmac(body)) return null;
  let o; try { o = JSON.parse(decodeURIComponent(escape(ub64u(body)))); } catch (e) { return null; }
  return o && o.x > now() && o.com === com() ? o : null;
}

/* ===== استيرادُ ملفٍّ من رابطٍ عامّ (للمساعد: صفحةٌ كبيرةٌ لا يُعاد كتابتُها حرفًا حرفًا) ===== */
export async function fetchPublic(url) {
  let u; try { u = new URL(T(url)); } catch (e) { return { error: 'Bad URL.' }; }
  if (u.protocol !== 'https:') return { error: 'Only https URLs.' };
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[|0\.)/.test(u.hostname) || /\.(internal|local)$/.test(u.hostname) || /supabase\.(co|in)$/.test(u.hostname)) return { error: 'That host is not allowed.' };
  const r = await fetch(u.toString(), { redirect: 'follow', headers: { 'user-agent': 'AcademiaSpaceImport/1' } }).catch(() => null);
  if (!r || !r.ok) return { error: `Could not fetch (${r ? r.status : 'network'}).` };
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.length > LIM.file) return { error: `The file is larger than ${LIM.file / 1048576} MB.` };
  const ct = r.headers.get('content-type') || '';
  if (/^(text\/|application\/(json|javascript|xml)|image\/svg)/.test(ct) || !/^(image|font|audio|video)\//.test(ct)) return { text: new TextDecoder().decode(buf), type: ct };
  let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { b64: btoa(bin), type: ct };
}

/* ===== المراجعةُ الآليّة — تنبيهاتٌ تساعد ولا تمنع ===== */
export function check(files, bankKeys) {
  const warn = [], idx = files['index.html'];
  if (idx == null) warn.push('No index.html — the space opens index.html first.');
  const pages = Object.keys(files).filter(p => /\.html?$/i.test(p));
  for (const p of pages) {
    const s = typeof files[p] === 'string' ? files[p] : '';
    if (/\balert\s*\(|\bconfirm\s*\(|\bprompt\s*\(/.test(s)) warn.push(`${p}: alert/confirm/prompt show as an in-page note (browser dialogs are blocked). Prefer your own UI.`);
    if (/top\.location|window\.top\.|parent\.location/.test(s)) warn.push(`${p}: the space cannot navigate or read the Academia page (top/parent). Use links (they open a new tab) or academia.go(page).`);
    if (/document\.cookie/.test(s)) warn.push(`${p}: cookies are per-space only; use academia.store for per-reader data that follows them.`);
    for (const m of s.matchAll(/data-ac-page="([^"]*)"/g)) if (!/^[\w\-]+:\d+$/.test(m[1])) warn.push(`${p}: data-ac-page="${m[1]}" should look like "book:45" (source key : page).`);
    if (bankKeys) for (const m of s.matchAll(/data-ac-q="([^"]*)"/g)) if (!bankKeys.has(m[1])) warn.push(`${p}: data-ac-q="${m[1]}" has no questions in the bank yet (bank_write with links:["${m[1]}"]).`);
    for (const m of s.matchAll(/(?:src|href)="([^"#?:]+\.(?:css|js|png|jpe?g|svg|webp|gif|html?))"/gi)) { const r = normPath(m[1]); if (!/^(\/\/)/.test(m[1]) && !(r in files) && !Object.keys(files).some(f => f.endsWith('/' + r))) warn.push(`${p}: "${m[1]}" is not a file in this space.`); }
    /* الخفّة (قيس على صفحة لوحٍ حقيقيّة: السحبُ كان يعيد رسمَ الصفحة كلّها مع كلّ حدث عجلة) */
    if (/addEventListener\(\s*['"]wheel['"]/.test(s) && !/<ac-canvas/i.test(s)) warn.push(`${p}: your own wheel pan/zoom — prefer <ac-canvas width="…"> (smooth with many boxes, keeps the reader's place on resize). If you keep yours: move one layer with transform + will-change, batch in requestAnimationFrame, never change background-size/position per event, do not refit on resize.`);
    if (/backgroundSize|background-size['"]?\s*\]?\s*=|style\.backgroundPosition/.test(s)) warn.push(`${p}: changing background-size/position from script repaints the whole page each time — draw the grid on a <canvas> or use <ac-canvas>.`);
    if (/backdrop-filter/.test(s)) warn.push(`${p}: backdrop-filter is expensive inside a moving page — use a plain semi-opaque background.`);
    { const n = (s.match(/box-shadow\s*:/g) || []).length + (s.match(/gradient\(/g) || []).length; if (n > 40) warn.push(`${p}: ${n} shadows/gradients — keep them for a few key boxes; plain borders are much lighter when the page moves.`); }
    if (s.length > 300000) warn.push(`${p}: ${Math.round(s.length / 1024)}KB in one page — split chapters into pages (ch1.html, ch2.html …) and put big scripts/images in their own files.`);
    for (const m of s.matchAll(/youtube\.com\/(?:watch\?v=|embed\/)([\w-]{6,})/g)) if (!/youtube-nocookie\.com\/embed/.test(m[0])) { warn.push(`${p}: prefer https://www.youtube-nocookie.com/embed/${m[1]} for YouTube embeds.`); break; }
  }
  return warn;
}

/* ===== جلسةُ الموقع ===== */
const SID = req => { const a = req.headers.get('authorization') || ''; if (a.slice(0, 7).toLowerCase() === 'bearer ') return a.slice(7).trim();
  return ((req.headers.get('cookie') || '').match(/(?:^|;\s*)sid=([^;]+)/) || [])[1] || ''; };
async function session(req) { const t = SID(req); if (!t) return null;
  return await db.prepare('SELECT uid FROM sessions WHERE th = ? AND expires > ?').bind(await sha256(t), now()).first(); }
const cleanCode = c => T(c).trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 40);

export async function onRequest({ request, params }) {
  const m = request.method, path = (params.path || []).join('/'), u = new URL(request.url), q = u.searchParams;
  try {
    const s = await session(request);
    if (m === 'GET' && (path === 'meta' || path === 'bundle')) {
      const code = cleanCode(q.get('code')), uid = T(q.get('uid')) || (s && s.uid) || '';
      if (!code || !uid) return J({ error: 'code and uid' }, 400);
      const h = await headOf(uid, code), mine = !!(s && s.uid === uid);
      if (!h) return J({ mode: 'org', head: null, pub: null });
      /* المنشورُ للقارئ: ما ثُبّت، وإلّا فآخرُ نسخةٍ ما دامت المساهمةُ نفسُها منشورة (لا زرَّ نشرٍ منفصل — قرارُ صاحب الموقع) */
      let pub = h.pub;
      if (!pub && h.head) { const p = await db.prepare("SELECT st FROM posts WHERE uid = ? AND code = ? AND sec = 'cards'").bind(uid, code).first(); if (p && p.st === 'pub') pub = h.head; }
      if (path === 'meta') return J({ mode: h.mode, head: mine ? h.head : null, pub, ts: h.ts | 0, mine });
      const v = q.get('v') === 'draft' && mine ? h.head : pub;
      if (!v) return J({ error: 'none' }, 404);
      const c = await commitOf(v);
      return J({ commit: v, mode: h.mode, files: await filesOf(c.tree) });
    }
    /* ‏PUT/POST /api/space/put/<رمز>?path=index.html&message=… — المتنُ بِتاتُ الملفّ كما هي */
    if (path.startsWith('put/') && (m === 'PUT' || m === 'POST')) {
      const tk = await readToken(path.slice(4)); if (!tk) return J({ error: 'This upload link is invalid or expired. Ask the assistant for a new one (space_upload_link).' }, 403);
      const p = normPath(q.get('path') || 'index.html');
      const buf = new Uint8Array(await request.arrayBuffer());
      if (!buf.length) return J({ error: 'Empty body. Send the file bytes as the request body (curl --data-binary @file).' }, 400);
      if (buf.length > LIM.file) return J({ error: `File is larger than ${LIM.file / 1048576} MB.` }, 413);
      let ch;
      if (TEXT_EXT.test(p)) ch = { path: p, content: new TextDecoder().decode(buf) };
      else if (BIN_EXT.test(p)) { let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000)); ch = { path: p, b64: btoa(bin) }; }
      else return J({ error: `Unsupported file type for "${p}".` }, 415);
      const h = await headOf(tk.u, tk.c);
      const r = await commit(tk.u, tk.c, (h && h.head) || null, T(q.get('message')) || ('Upload ' + p), tk.a || 'Assistant', [ch]);
      if (r.ok && (!h || h.mode !== 'prog')) await setMode(tk.u, tk.c, 'prog');
      return J(Object.assign(r, { path: p, bytes_received: buf.length }), r.ok ? 200 : 409);
    }
    if (!s) return J({ error: 'auth' }, 401);
    if (m === 'GET' && path === 'log') {
      const code = cleanCode(q.get('code')); return J({ commits: await log(s.uid, code, +q.get('n') || 50), head: ((await headOf(s.uid, code)) || {}).head || null });
    }
    if (m === 'POST') {
      let b = {}; try { b = await request.json(); } catch (e) {}
      const code = cleanCode(b.code); if (!code) return J({ error: 'code' }, 400);
      if (path === 'publish') return J(await publish(s.uid, code));
      if (path === 'mode') return J(await setMode(s.uid, code, b.mode));
      if (path === 'revert') return J(await revert(s.uid, code, T(b.commit), 'Owner'));
      if (path === 'restore') return J(await restore(s.uid, code, T(b.commit), 'Owner'));

    }
    return J({ error: 'not-found' }, 404);
  } catch (e) {
    return oops('space', e, path);
  }
}
