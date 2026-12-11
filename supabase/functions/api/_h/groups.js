/* ============================================================
   ‎/api/groups‎ — مجموعاتُ المادّة (محادثاتٌ لكلّ مادّةٍ في كلّ مجتمع)
   ============================================================
     GET  /api/groups?code=…            ⇐ مجموعاتُ المادّة مع حالي في كلٍّ منها وعددِ ما لم أقرأ
     POST /api/groups                   ⇐ ينشئ {code, name, descr?, vis: pub|priv}
     POST /api/groups/join   {gid}      ⇐ العامّةُ عضويّةٌ فوريّة، والخاصّةُ طلبٌ ينتظر
     POST /api/groups/leave  {gid}
     POST /api/groups/approve {gid, uid, ok}  ⇐ للمنشئ: قبولُ طلبٍ أو ردُّه
     GET  /api/groups/msgs?gid=…&after=… ⇐ الرسائل (للأعضاء) + الطلبات المعلّقة للمنشئ
     POST /api/groups/msgs   {gid, txt, reply?}
     POST /api/groups/pin    {gid, mid|null}   ⇐ للمنشئ
   والمجتمعُ من النداء (‎com()‎) لا من المرسَل، والهويّةُ من الجلسة لا من المتن. */
import { db, com } from '../_db.js';
import { oops } from '../_err.js';

const J = (o, s = 200) => new Response(JSON.stringify(o), {
  status: s, headers: { 'content-type': 'application/json; charset=utf-8' },
});
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const now = () => Math.floor(Date.now() / 1000);
const ms = () => Date.now();
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const rid = p => p + crypto.randomUUID().replace(/-/g, '').slice(0, 18);
const MAX_TXT = 4000, MAX_NAME = 60, MAX_DESC = 300, ONLINE = 120000;
const clean = (s, n) => String(s == null ? '' : s).replace(/\s+$/,'').slice(0, n);

/* ============================================================
   WHICH LOGIN IS THIS REQUEST USING?
   ============================================================
   One website, one cookie jar, but two identities: the admin page acts as
   the site account, the main site acts as the reader who signed in. They
   used to share the cookie `sid`, so opening the admin page **signed the
   reader out of their own site** — every single time.

   So each identity gets its own cookie, and the request says which one it
   means. The admin page sends `x-as: site` and is read from `asid`;
   everyone else is read from `sid`. Neither can touch the other.

   `asid` is only ever issued by POST /api/auth/site, which needs the admin
   password lock — so claiming to be the site is not enough to become it.

   This block is copied byte-for-byte into every endpoint that resolves a
   login. A guard checks the copies still match. */
const SID = req => {
  /* The site and the API no longer share an origin, so the cookie cannot
     ride along. The caller sends the token it holds; which jar it came
     from is the caller's choice, exactly as `x-as` used to decide. */
  const a = req.headers.get('authorization') || '';
  if (a.slice(0, 7).toLowerCase() === 'bearer ') return a.slice(7).trim();
  return ((req.headers.get('cookie') || '').match(
    req.headers.get('x-as') === 'site' ? /(?:^|;\s*)asid=([^;]+)/ : /(?:^|;\s*)sid=([^;]+)/) || [])[1] || '';
};
async function session(db, req) {
  const m = [null, SID(req)];
  if (!m[1]) return null;
  return await db.prepare(
    `SELECT u.id uid, u.admin FROM sessions s JOIN users u ON u.id = s.uid
      WHERE s.th = ? AND s.expires > ?`).bind(await sha256(m[1]), now()).first();
}

async function body(req) { try { return await req.json(); } catch (e) { return {}; } }
async function member(gid, uid) {
  return await db.prepare('SELECT role FROM cgroup_members WHERE gid = ? AND uid = ?').bind(gid, uid).first();
}
async function group(gid) {
  return await db.prepare('SELECT * FROM cgroups WHERE id = ? AND com = ?').bind(gid, com()).first();
}

export async function onRequest({ request, params }) {
  const url = new URL(request.url);
  const m = request.method;
  const path = (Array.isArray(params.path) ? params.path : [params.path || '']).filter(Boolean).join('/');
  try {
    const me = await session(db, request);
    const uid = me ? me.uid : '';

    /* ---------- قائمةُ المجموعات ---------- */
    if (m === 'GET' && !path) {
      const code = (url.searchParams.get('code') || '').trim();
      if (!code) return J({ error: 'code' }, 400);
      const t = ms() - ONLINE;
      const rows = await db.prepare(
        `SELECT g.id, g.name, g.descr, g.vis, g.owner, g.ts, g.last_ts,
                (SELECT COUNT(*) FROM cgroup_members x WHERE x.gid = g.id AND x.role <> 'pending') n,
                (SELECT COUNT(*) FROM cgroup_members x WHERE x.gid = g.id AND x.role <> 'pending' AND x.seen > ?) online,
                mm.role my, mm.last_read,
                (SELECT COUNT(*) FROM cgroup_msgs c WHERE c.gid = g.id AND mm.role IN ('owner','member') AND c.ts > mm.last_read AND c.uid <> ?) unread,
                lm.txt last_txt, lm.ts last_at, lu.name last_name
           FROM cgroups g
           LEFT JOIN cgroup_members mm ON mm.gid = g.id AND mm.uid = ?
           LEFT JOIN LATERAL (SELECT c.txt, c.ts, c.uid FROM cgroup_msgs c WHERE c.gid = g.id ORDER BY c.ts DESC LIMIT 1) lm ON true
           LEFT JOIN users lu ON lu.id = lm.uid
          WHERE g.com = ? AND g.code = ?
          ORDER BY g.last_ts DESC LIMIT 200`).bind(t, uid, uid, com(), code).all();
      const list = (rows.results || []).map(r => {
        const inside = r.my === 'owner' || r.my === 'member';
        return {
          id: r.id, name: r.name, descr: r.descr, vis: r.vis, ts: r.ts, last_ts: r.last_ts,
          n: r.n, online: r.online, my: r.my || '', mine: r.owner === uid,
          unread: inside ? r.unread : 0,
          /* آخرُ رسالةٍ لا تُكشف لغير الأعضاء في الخاصّة */
          last: (inside || r.vis === 'pub') && r.last_at ? { name: r.last_name || '', txt: String(r.last_txt || '').slice(0, 120), ts: r.last_at } : null,
        };
      });
      return J({ groups: list, me: uid || null });
    }

    if (!uid) return J({ error: 'login' }, 401);

    /* ---------- إنشاء ---------- */
    if (m === 'POST' && !path) {
      const b = await body(request);
      const code = clean(b.code, 40).trim(), name = clean(b.name, MAX_NAME).trim();
      if (!code || !name) return J({ error: 'name' }, 400);
      const vis = b.vis === 'priv' ? 'priv' : 'pub';
      const cnt = await db.prepare('SELECT COUNT(*) n FROM cgroups WHERE owner = ? AND ts > ?').bind(uid, ms() - 86400000).first();
      if (cnt && cnt.n >= 10) return J({ error: 'rate' }, 429);
      const id = rid('g'), t = ms();
      await db.batch([
        db.prepare('INSERT INTO cgroups (id, com, code, name, descr, vis, owner, ts, last_ts) VALUES (?,?,?,?,?,?,?,?,?)')
          .bind(id, com(), code, name, clean(b.descr, MAX_DESC).trim(), vis, uid, t, t),
        db.prepare("INSERT INTO cgroup_members (gid, uid, role, joined, last_read, seen) VALUES (?,?,'owner',?,?,?)").bind(id, uid, t, t, t),
      ]);
      return J({ ok: true, id });
    }

    const b = m === 'POST' ? await body(request) : {};
    const gid = String((m === 'GET' ? url.searchParams.get('gid') : b.gid) || '');
    const g = gid ? await group(gid) : null;
    if (!g) return J({ error: 'gid' }, 404);
    const mine = await member(gid, uid);
    const inside = mine && (mine.role === 'owner' || mine.role === 'member');

    if (m === 'POST' && path === 'join') {
      if (mine) return J({ ok: true, role: mine.role });
      const role = g.vis === 'priv' ? 'pending' : 'member', t = ms();
      await db.prepare('INSERT INTO cgroup_members (gid, uid, role, joined, last_read, seen) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING')
        .bind(gid, uid, role, t, t, t).run();
      return J({ ok: true, role });
    }
    if (m === 'POST' && path === 'leave') {
      if (g.owner === uid) return J({ error: 'owner' }, 400);
      await db.prepare('DELETE FROM cgroup_members WHERE gid = ? AND uid = ?').bind(gid, uid).run();
      return J({ ok: true });
    }
    if (m === 'POST' && path === 'approve') {
      if (g.owner !== uid) return J({ error: 'forbidden' }, 403);
      const who = String(b.uid || '');
      if (b.ok) await db.prepare("UPDATE cgroup_members SET role = 'member', joined = ? WHERE gid = ? AND uid = ? AND role = 'pending'").bind(ms(), gid, who).run();
      else await db.prepare("DELETE FROM cgroup_members WHERE gid = ? AND uid = ? AND role = 'pending'").bind(gid, who).run();
      return J({ ok: true });
    }
    if (m === 'POST' && path === 'pin') {
      if (g.owner !== uid) return J({ error: 'forbidden' }, 403);
      await db.prepare('UPDATE cgroups SET pin = ? WHERE id = ?').bind(b.mid ? String(b.mid) : null, gid).run();
      return J({ ok: true });
    }

    /* ---------- الرسائل ---------- */
    if (path === 'msgs') {
      if (!inside) return J({ error: 'member', role: mine ? mine.role : '' }, 403);
      if (m === 'GET') {
        const after = Number(url.searchParams.get('after') || 0) || 0, t = ms();
        const rs = await db.prepare(
          `SELECT c.id, c.uid, c.txt, c.reply, c.ts, u.name, u.img FROM cgroup_msgs c LEFT JOIN users u ON u.id = c.uid
            WHERE c.gid = ? AND c.ts > ? ORDER BY c.ts DESC LIMIT 200`).bind(gid, after).all();
        const msgs = (rs.results || []).reverse();
        const last = msgs.length ? msgs[msgs.length - 1].ts : 0;
        await db.prepare('UPDATE cgroup_members SET seen = ?, last_read = GREATEST(last_read, ?) WHERE gid = ? AND uid = ?').bind(t, last, gid, uid).run();
        const info = await db.prepare(
          `SELECT (SELECT COUNT(*) FROM cgroup_members x WHERE x.gid = ? AND x.role <> 'pending') n,
                  (SELECT COUNT(*) FROM cgroup_members x WHERE x.gid = ? AND x.role <> 'pending' AND x.seen > ?) online`).bind(gid, gid, t - ONLINE).first();
        let pin = null;
        if (g.pin) pin = await db.prepare('SELECT c.id, c.txt, u.name FROM cgroup_msgs c LEFT JOIN users u ON u.id = c.uid WHERE c.id = ? AND c.gid = ?').bind(g.pin, gid).first();
        let pending = [];
        if (g.owner === uid) {
          const pr = await db.prepare("SELECT m.uid, u.name, u.img FROM cgroup_members m LEFT JOIN users u ON u.id = m.uid WHERE m.gid = ? AND m.role = 'pending' ORDER BY m.joined").bind(gid).all();
          pending = pr.results || [];
        }
        return J({ msgs, me: uid, owner: g.owner === uid, n: info.n, online: info.online, pin, pending,
          group: { id: g.id, name: g.name, descr: g.descr, vis: g.vis } });
      }
      if (m === 'POST') {
        const txt = clean(b.txt, MAX_TXT).trim();
        if (!txt) return J({ error: 'txt' }, 400);
        const recent = await db.prepare('SELECT COUNT(*) n FROM cgroup_msgs WHERE uid = ? AND ts > ?').bind(uid, ms() - 60000).first();
        if (recent && recent.n >= 30) return J({ error: 'rate' }, 429);
        const id = rid('m'), t = ms();
        await db.batch([
          db.prepare('INSERT INTO cgroup_msgs (id, gid, uid, txt, reply, ts) VALUES (?,?,?,?,?,?)').bind(id, gid, uid, txt, b.reply ? String(b.reply).slice(0, 40) : null, t),
          db.prepare('UPDATE cgroups SET last_ts = ? WHERE id = ?').bind(t, gid),
          db.prepare('UPDATE cgroup_members SET last_read = ?, seen = ? WHERE gid = ? AND uid = ?').bind(t, t, gid, uid),
        ]);
        return J({ ok: true, id, ts: t });
      }
    }
    return J({ error: 'not-found' }, 404);
  } catch (e) {
    return await oops('groups', e, m + ' ' + url.pathname);
  }
}
