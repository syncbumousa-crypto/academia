/* ============================================================
   ‎/api/mcp‎ — موصّلُ Claude وChatGPT (ROADMAP-MCP)
   ============================================================
   بروتوكولُ MCP (Streamable HTTP، ردٌّ بـJSON بلا SSE) ودخولُه OAuth 2.1 بـPKCE.

     POST /api/mcp                                   ⇐ JSON-RPC (يلزمه رمزُ دخول)
     GET  /api/mcp/.well-known/oauth-protected-resource
     GET  /api/mcp/.well-known/oauth-authorization-server · openid-configuration
     POST /api/mcp/oauth/register                    ⇐ تسجيلُ عميلٍ (ChatGPT وغيرُه)
     GET  /api/mcp/oauth/authorize                   ⇐ يحوّل إلى صفحة الموافقة في الموقع
     GET  /api/mcp/oauth/client?client_id=           ⇐ اسمُ العميل لصفحة الموافقة
     POST /api/mcp/oauth/approve                     ⇐ (جلسةُ الموقع) يصنع رمزَ التفويض
     POST /api/mcp/oauth/token                       ⇐ رمزُ الدخول والتجديد
     GET  /api/mcp/oauth/links                       ⇐ (جلسةُ الموقع) ما رُبط بحسابي
     POST /api/mcp/oauth/revoke                      ⇐ (جلسةُ الموقع) إلغاءُ ربط
     GET  /api/mcp/inbox  · POST /api/mcp/inbox {done:[ids]} ⇐ (جلسةُ الموقع) ما كتبه المساعدُ ولم يُدمج

   ===== وما يكتبه المساعدُ لا يُكتب في المساهمة =====
   المتصفّحُ يعدّ نسختَه أصلًا ويدفعها كاملة، فيمحو ما كُتب في ‎posts‎ من غيره. فيُكتب في ‎mcp_inbox‎،
   والموقعُ يدمجه حين يُفتح — مسوّدةً يراجعها صاحبُها ثمّ ينشر. */
import { db } from '../_db.js';
import { oops } from '../_err.js';
import * as SP from './space.js';
import { GUIDE } from './mcp_guide.js';
import { PREVIEW_HTML, PREVIEW_META } from './mcp_preview.js';

const SITE = 'https://syncbumousa-crypto.github.io/academia/Almaslakh/';
const SITE_ROOT = 'https://acdemia.com/platform/';
const CONNECT = SITE + 'connect.html';
const ACCESS_TTL = 24 * 3600, REFRESH_TTL = 90 * 24 * 3600, CODE_TTL = 600;
const PROTO = '2025-06-18';

const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const now = () => Math.floor(Date.now() / 1000);
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const b64u = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = (n = 32) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const s256 = async v => b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(v))));

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization, mcp-protocol-version, mcp-session-id',
  'access-control-expose-headers': 'www-authenticate, mcp-session-id', 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS' };
const J = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), {
  status, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, CORS, extra) });

/* أساسُ العناوين كما يراه العالم (لا كما يراه الموجّهُ الداخليّ) */
const baseOf = req => {
  const u = new URL(req.url);
  return 'https://' + (req.headers.get('x-forwarded-host') || u.host) + '/functions/v1/api/mcp';
};

/* جلسةُ الموقع (لصفحة الموافقة والإعدادات) — نفسُ قراءة ‎posts.js‎ */
const SID = req => {
  const a = req.headers.get('authorization') || '';
  if (a.slice(0, 7).toLowerCase() === 'bearer ') return a.slice(7).trim();
  return ((req.headers.get('cookie') || '').match(/(?:^|;\s*)sid=([^;]+)/) || [])[1] || '';
};
async function session(req) {
  const t = SID(req); if (!t) return null;
  return await db.prepare('SELECT uid FROM sessions WHERE th = ? AND expires > ?').bind(await sha256(t), now()).first();
}
/* رمزُ الموصّل */
async function bearer(req) {
  const t = SID(req); if (!t) return null;
  const r = await db.prepare("SELECT uid, cid FROM mcp_tokens WHERE h = ? AND kind = 'access' AND exp > ?").bind(await sha256(t), now()).first();
  if (r) db.prepare('UPDATE mcp_tokens SET last = ? WHERE h = ?').bind(now(), await sha256(t)).run().catch(() => {});
  return r;
}

/* ===== العملاء ===== */
async function clientOf(cid) {
  if (!cid) return null;
  if (/^https:\/\//.test(cid)) {           /* رابطُ بيانات العميل (CIMD) */
    const c = await db.prepare('SELECT id, name, redirects FROM mcp_clients WHERE id = ?').bind(cid).first();
    if (c && c.redirects) return { id: c.id, name: c.name, redirects: JSON.parse(c.redirects) };
    try {
      const r = await fetch(cid, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
      if (!r.ok) return null;
      const m = await r.json();
      if (m.client_id !== cid || !Array.isArray(m.redirect_uris)) return null;
      const name = String(m.client_name || new URL(cid).host).slice(0, 80);
      await db.prepare('INSERT INTO mcp_clients (id, name, redirects, ts) VALUES (?,?,?,?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, redirects = excluded.redirects')
        .bind(cid, name, JSON.stringify(m.redirect_uris.slice(0, 20)), now()).run();
      return { id: cid, name, redirects: m.redirect_uris };
    } catch (e) { return null; }
  }
  const c = await db.prepare('SELECT id, name, redirects FROM mcp_clients WHERE id = ?').bind(cid).first();
  return c ? { id: c.id, name: c.name, redirects: JSON.parse(c.redirects || '[]') } : null;
}

/* ===== الأدوات ===== */
const TOOLS = [
  { name: 'find_course', title: 'Find a course',
    description: 'Search Almaslakh courses by code (e.g. "ACCT 301") or Arabic/English name. Returns matching course codes and names. Use the code with the other tools.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Course code or part of its name' } }, required: ['query'] },
    annotations: { readOnlyHint: true } },
  { name: 'my_contribution', title: 'Read my contribution',
    description: "Read the signed-in user's own contribution in a course: the summary folders and cards (deck) and the question bank (qb), plus any drafts this assistant already sent that the user has not opened yet. Read it before adding, so you do not repeat what exists.",
    inputSchema: { type: 'object', properties: { code: { type: 'string', description: 'Course code, e.g. "ACCT 301"' } }, required: ['code'] },
    annotations: { readOnlyHint: true } },
  { name: 'add_summary', title: 'Add summary cards',
    description: "Add a folder of summary cards to the user's contribution in a course. Each card has a short front (a term, concept or question) and a back (the explanation). Written as a DRAFT: it appears in the user's edit mode on Almaslakh, marked as coming from the assistant, and is published only when the user publishes it. Write in the language of the course material (usually Arabic).",
    inputSchema: { type: 'object', properties: {
      code: { type: 'string', description: 'Course code' },
      folder: { type: 'string', description: 'Folder title, e.g. "الفصل 3: المخزون"' },
      cards: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'object', properties: {
        front: { type: 'string' }, back: { type: 'string' } }, required: ['front', 'back'] } } },
      required: ['code', 'folder', 'cards'] },
    annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'add_questions', title: 'Add multiple-choice questions',
    description: "Add a folder of multiple-choice questions to the user's question bank in a course. Each question has 2-6 options and the index (0-based) of the correct one, and may have a short explanation. Written as a DRAFT the user reviews and publishes on Almaslakh.",
    inputSchema: { type: 'object', properties: {
      code: { type: 'string', description: 'Course code' },
      folder: { type: 'string', description: 'Folder title' },
      questions: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'object', properties: {
        question: { type: 'string' }, options: { type: 'array', minItems: 2, maxItems: 6, items: { type: 'string' } },
        answer: { type: 'integer', minimum: 0, description: '0-based index of the correct option' },
        explanation: { type: 'string' } }, required: ['question', 'options', 'answer'] } } },
      required: ['code', 'folder', 'questions'] },
    annotations: { readOnlyHint: false, destructiveHint: false } },
  /* ===== ROADMAP-MCP2: المساحةُ المبرمَجة — مشروعُ ملفّاتٍ بإيداعاتٍ كـGitHub ===== */
  { name: 'space_list', title: 'List the summary space files',
    description: "List the files of the user's programmed summary space in a course (a small website: index.html, css, js, assets), its mode (prog = programmed page, org = the old organized cards view), the current head commit and the last commits. Call this first; pass head as parent to space_commit. Read the resource academia://guide once per conversation before building.",
    inputSchema: { type: 'object', properties: { code: { type: 'string', description: 'Course code, e.g. "FIN 250"' } }, required: ['code'] },
    annotations: { readOnlyHint: true } },
  { name: 'space_read', title: 'Read a space file',
    description: 'Read one file of the summary space (at head, or at an older commit). Text comes back as is; long files can be read by line range.',
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, path: { type: 'string', description: 'e.g. "index.html"' },
      commit: { type: 'string', description: 'Optional older commit id' }, from_line: { type: 'integer', minimum: 1 }, to_line: { type: 'integer', minimum: 1 } }, required: ['code', 'path'] },
    annotations: { readOnlyHint: true } },
  { name: 'space_commit', title: 'Commit changes to the summary space',
    description: "Change the summary space in ONE atomic commit, like a git commit: write files, edit parts of files, delete or move files. The space is a full web page shown inside the summary area of Academia (isolated on its own site): any HTML/CSS/JS, any library or website, YouTube embeds, etc. Link it to Academia with data-ac-* marks and window.academia (see academia://guide). parent must be the current head from space_list (null for the first commit); a stale parent is rejected so you never overwrite newer work. The change shows live on Academia within seconds (draft until the user publishes). Switches the summary area to the programmed mode. Returns warnings from an automatic check — fix them with another commit.",
    inputSchema: { type: 'object', properties: {
      code: { type: 'string' }, parent: { type: 'string', description: 'Current head commit id from space_list, or empty string for the first commit' },
      message: { type: 'string', description: 'What changed and why, like a git commit message' },
      changes: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'object', properties: {
        path: { type: 'string' }, content: { type: 'string', description: 'Whole new text of the file' },
        b64: { type: 'string', description: 'Base64 bytes for images, fonts, audio, video' },
        edits: { type: 'array', items: { type: 'object', properties: { old: { type: 'string' }, new: { type: 'string' } }, required: ['old', 'new'] }, description: 'Replace exact unique text spans' },
        delete: { type: 'boolean' }, move_to: { type: 'string' } }, required: ['path'] } } },
      required: ['code', 'message', 'changes'] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false } },
  { name: 'space_import_url', title: 'Import files from public URLs',
    description: "Bring existing files into the space byte-for-byte from public https URLs (an HTML page you published, a raw GitHub file, an image), in one commit — use this instead of retyping large files or base64. If the file only exists in your sandbox or on the user's computer, ask the user to upload it on Academia instead: in the summary area, the programmed space toolbar has an Upload button (and History), which accepts HTML/CSS/JS/images.",
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, parent: { type: 'string', description: 'Current head from space_list, or empty for the first commit' },
      message: { type: 'string' }, files: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'object', properties: { url: { type: 'string' }, path: { type: 'string', description: 'Where to put it in the space, e.g. index.html' } }, required: ['url', 'path'] } } },
      required: ['code', 'files'] },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: 'space_upload_link', title: 'Get an upload link for files',
    description: "Get a temporary upload URL (valid 1 hour, many files) to put files into the space byte-for-byte from your code sandbox — e.g. a file the user attached in the chat, or a page you generated. Never retype a large file or base64. In your sandbox run, once per file: curl -sS -X PUT --data-binary @FILE 'URL&path=index.html&message=...' . Each upload becomes a commit on the current head and the response is JSON (commit id, warnings via space_check). If the request cannot reach the host, tell the user to allow the domain shown in 'host' for code execution network access in Claude settings, then retry.",
    inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
    annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'folders', title: 'Manage folders (summary or bank)',
    description: "Manage the REAL folders of the user's contribution exactly as a user can in Academia — in the summary strip (area: summary) or the question bank (area: bank). Operations: add (title, optional parent folder, position, color 0-7, icon slug, page), rename, icon (emoji icon slug from folder_icons, or null to clear), color (0-7), page (summary only: show this space page, e.g. \"index.html\", when the folder is selected; null = normal folder), move (to parent / position), merge (move everything from 'folders' into 'into', then remove them), delete (folder and its contents). Refer to folders by id (from my_contribution) or by the key you gave when adding. Never draw folders, tabs or Academia-like UI inside a page — use this. Applied within seconds if Academia is open.",
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, area: { type: 'string', enum: ['summary', 'bank'] },
      ops: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', properties: {
        op: { type: 'string', enum: ['add', 'rename', 'icon', 'color', 'page', 'move', 'merge', 'delete'] },
        folder: { type: 'string', description: 'Folder id or key (all ops except add/merge)' },
        key: { type: 'string', description: 'add: your stable key for the new folder' },
        title: { type: 'string' }, parent: { type: 'string', description: 'Parent folder id/key; empty = top level' },
        position: { type: 'integer', minimum: 0 }, color: { type: 'integer', minimum: 0, maximum: 7 },
        icon: { type: ['string', 'null'] }, page: { type: ['string', 'null'] },
        folders: { type: 'array', items: { type: 'string' }, description: 'merge: folders to merge' }, into: { type: 'string', description: 'merge: target folder' } },
        required: ['op'] } } },
      required: ['code', 'area', 'ops'] },
    annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: 'summary_cards', title: 'Write the cards of a summary folder',
    description: "Write the concept cards of a summary folder (front, back, minutes) — the same cards a user adds. For a folder that shows a space page, give each card the same key as the page part it stands for (data-ac-item=\"key\"): then the folder's count, completion ring and time come from these cards, the reader's tick in the page is Academia's own completion, and the Cards and Table views of that folder show them (the Canvas view shows your page). Same key updates the card.",
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, folder: { type: 'string', description: 'Folder id or key' },
      cards: { type: 'array', maxItems: 300, items: { type: 'object', properties: { key: { type: 'string' }, front: { type: 'string' }, back: { type: 'string' }, minutes: { type: 'number', minimum: 0, maximum: 99 } }, required: ['key', 'front'] } },
      delete_keys: { type: 'array', items: { type: 'string' } } }, required: ['code', 'folder'] },
    annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: 'folder_icons', title: 'Find folder icons',
    description: 'Search the icon set Academia offers for folders (the same picker users have). Returns slugs to pass as icon in folders.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'English words, e.g. "money", "book", "chart"' } }, required: ['query'] },
    annotations: { readOnlyHint: true } },
  { name: 'space_log', title: 'Space history',
    description: 'The commits of the summary space, newest first: id, parent, message, author, time, size.',
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, n: { type: 'integer', minimum: 1, maximum: 200 } }, required: ['code'] },
    annotations: { readOnlyHint: true } },
  { name: 'space_diff', title: 'Compare two versions',
    description: 'Which files differ between two commits (from → to; to defaults to head). Give path to get both versions of that file.',
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, path: { type: 'string' } }, required: ['code', 'from'] },
    annotations: { readOnlyHint: true } },
  { name: 'space_revert', title: 'Undo a commit',
    description: 'Make a new commit that undoes what one earlier commit changed (other later changes stay).',
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, commit: { type: 'string' } }, required: ['code', 'commit'] },
    annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: 'space_restore', title: 'Go back to a version',
    description: 'Make a new commit that brings the whole space back to how it was at one commit.',
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, commit: { type: 'string' } }, required: ['code', 'commit'] },
    annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: 'space_mode', title: 'Switch the summary area mode',
    description: 'prog: the summary area shows the programmed page. org: back to the organized cards view (files and history are kept).',
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, mode: { type: 'string', enum: ['prog', 'org'] } }, required: ['code', 'mode'] },
    annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'space_check', title: 'Check the space',
    description: 'Run the automatic check on the current space: missing files, broken data-ac-* marks, data-ac-q keys without questions, things that do not work inside the isolated frame.',
    inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
    annotations: { readOnlyHint: true } },
  { name: 'space_preview', title: 'Preview the space',
    description: 'Show the current space live inside the chat (interactive) so you and the user can see it before opening Academia. Academia features (source pages, bank, progress) are simulated in the preview.',
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, page: { type: 'string', description: 'Default index.html' } }, required: ['code'] },
    annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: 'ui://academia/space-preview' } } },
  { name: 'bank_write', title: 'Write questions to the question bank',
    description: "Add or update a folder of questions in the user's question bank, with any of the four Academia types: choice (multiple choice, 2-6 options), two_sided (front/back), cloze (text with {{answer}} or {{answer::hint}} blanks; each blank is a question), occlusion (an image URL plus rectangles to hide, as fractions 0-1 of the image). Give each question a stable key: writing the same key again updates it. links ties a question to parts of the summary page (the keys used in data-ac-item / data-ac-q), so the page shows the count and opens them. Applied as a draft the next time Academia is open (within seconds when it is).",
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, folder: { type: 'string' },
      questions: { type: 'array', minItems: 1, maxItems: 300, items: { type: 'object', properties: {
        key: { type: 'string' }, type: { type: 'string', enum: ['choice', 'two_sided', 'cloze', 'occlusion'] },
        question: { type: 'string', description: 'choice: the question · two_sided: the front' },
        options: { type: 'array', items: { type: 'string' } }, answer: { type: 'integer', minimum: 0, description: 'choice: 0-based index of the correct option' },
        back: { type: 'string', description: 'two_sided: the back' }, text: { type: 'string', description: 'cloze: text with {{blanks}}' },
        image: { type: 'string', description: 'occlusion: https image URL' },
        boxes: { type: 'array', items: { type: 'object', properties: { left: { type: 'number' }, top: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' } }, required: ['left', 'top', 'width', 'height'] } },
        explanation: { type: 'string' }, links: { type: 'array', items: { type: 'string' } } }, required: ['key', 'type'] } },
      delete_keys: { type: 'array', items: { type: 'string' }, description: 'Keys of questions to remove' } },
      required: ['code', 'folder', 'questions'] },
    annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: 'bank_read', title: 'Read the question bank',
    description: "The user's question bank in a course: folders and questions with their type, key and links.",
    inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
    annotations: { readOnlyHint: true } },
];
const GUIDE_URI = 'academia://guide';
/* شعارُ المسلخ (مواصفات MCP ‎2025-11-25‎ — ‎Implementation.icons‎): يعرضه من يدعمه من العملاء */
const MARK = 'https://acdemia.com/assets/icons/mark/';
const ICONS = [
  { src: MARK + 'mark-light.svg', mimeType: 'image/svg+xml', sizes: ['any'], theme: 'light' },
  { src: MARK + 'mark-light-512.png', mimeType: 'image/png', sizes: ['512x512'], theme: 'light' },
  { src: MARK + 'mark-light-192.png', mimeType: 'image/png', sizes: ['192x192'], theme: 'light' },
  { src: MARK + 'mark-white.svg', mimeType: 'image/svg+xml', sizes: ['any'], theme: 'dark' },
  { src: MARK + 'mark-white-512.png', mimeType: 'image/png', sizes: ['512x512'], theme: 'dark' },
];
/* قوالبُ جاهزة يختارها المستخدمُ من المساعد (م٧) */
const PROMPTS = [
  { name: 'chapter_map', title: 'خريطة شابتر', description: 'Build a chapter concept map in the summary space (FIN250 style) with linked questions',
    arguments: [{ name: 'course', description: 'Course code', required: true }, { name: 'chapter', description: 'Chapter name or number', required: true }],
    text: a => `Read academia://guide. In course ${a.course}, build (or extend) the summary space with a chapter map for "${a.chapter}": a root box, branches for the main topics, and children for each formula/idea. Use <ac-formula> with every symbol colored and its Arabic meaning under it, numbering like 1.1, 2.4, data-ac-folder for the chapter, data-ac-item with minutes for each part, and data-ac-q badges. Then write 2-4 questions per part with bank_write (mix the four types) linked to those keys. Commit in small steps, fix warnings, then space_preview.` },
  { name: 'interactive_explainer', title: 'شرح تفاعلي', description: 'Add an interactive explainer (calculator, simulation, chart) for a concept',
    arguments: [{ name: 'course', required: true }, { name: 'topic', required: true }],
    text: a => `Read academia://guide. In course ${a.course}, add an interactive explainer for "${a.topic}" to the summary space (a new page or a section): controls the reader can move, a live result, and a short Arabic explanation. Link it with data-ac-item, then preview.` },
  { name: 'video_summary', title: 'فيديو + ملخّص', description: 'Embed a YouTube video with a timestamped summary',
    arguments: [{ name: 'course', required: true }, { name: 'video', description: 'YouTube URL', required: true }],
    text: a => `Read academia://guide. In course ${a.course}, add <ac-youtube> for ${a.video} to the summary space with a timestamped Arabic summary beside it (each point a data-ac-item), and 5 questions with bank_write linked to those points.` },
  { name: 'chapter_quiz', title: 'اختبار شابتر', description: 'Write a full chapter quiz in the bank with all question types, linked to the page',
    arguments: [{ name: 'course', required: true }, { name: 'chapter', required: true }],
    text: a => `In course ${a.course}, read the summary space (space_list/space_read) for "${a.chapter}" and write 20 questions with bank_write: choice, two_sided, cloze and occlusion, each linked to the data-ac-item keys it tests.` },
];
const PREVIEW_URI = 'ui://academia/space-preview';

const T = s => String(s == null ? '' : s);
async function clientName(cid) { const c = await db.prepare('SELECT name FROM mcp_clients WHERE id = ?').bind(cid).first(); return c ? c.name : ''; }
const clip = (s, n) => T(s).slice(0, n);
async function courseOf(code) {
  const c = clip(code, 40).trim().toUpperCase().replace(/\s+/g, ' ');
  if (!c) return null;
  return await db.prepare('SELECT code, ar, "full" FROM courses WHERE UPPER(code) = ?').bind(c).first();
}
/* الشجرةُ مختصرةً للمساعد: مجلداتٌ وبطاقاتٌ بلا زخرف */
function brief(nodes, depth = 0) {
  return (nodes || []).slice(0, 400).map(n => n.t === 'f'
    ? Object.assign({ folder: T(n.name), id: n.id }, n.ak ? { key: n.ak } : {}, n.ci != null ? { color: n.ci % 8 } : {}, n.em ? { icon: n.em } : {}, n.sp ? { page: n.sp } : {}, { items: depth < 4 ? brief(n.ch, depth + 1) : [] })
    : n.t === 'q' ? { question: clip(strip(n.f), 400), options: opts(n.b), answer: n.ok }
    : { front: clip(strip(n.f), 400), back: clip(strip(n.b), 600) });
}
const strip = h => T(h).replace(/<li>/g, '\n- ').replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').trim();
const opts = h => [...T(h).matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => strip(m[1]));

async function callTool(name, a, who) {
  a = a || {}; const uid = who.uid;
  if (name === 'find_course') {
    const q = clip(a.query, 60).trim();
    if (!q) return { error: 'query is empty' };
    const like = '%' + q.replace(/[%_]/g, '') + '%';
    const rs = await db.prepare('SELECT code, ar, "full" FROM courses WHERE code ILIKE ? OR ar ILIKE ? OR "full" ILIKE ? ORDER BY code LIMIT 15')
      .bind(like, like, like).all();
    return { courses: (rs.results || []).map(r => ({ code: r.code, name: r.ar || r.full || '' })) };
  }
  if (name === 'folder_icons') {
    const q = clip(a.query, 60).toLowerCase().split(/[\s,]+/).filter(Boolean);
    const all = await emojiSlugs();
    const hit = all.filter(sl => q.some(w => sl.includes(w))).slice(0, 60);
    return { icons: hit, note: hit.length ? 'Pass one slug as icon.' : 'No match — try other English words (e.g. book, money, chart, building, lightbulb).' };
  }
  const c = await courseOf(a.code);
  if (!c) return { error: `No course with code "${clip(a.code, 40)}". Use find_course first.` };
  if (name === 'my_contribution') {
    const p = await db.prepare("SELECT data, st FROM posts WHERE uid = ? AND code = ? AND sec = 'cards'").bind(uid, c.code).first();
    let d = {}; try { d = p ? JSON.parse(p.data) : {}; } catch (e) {}
    const ib = await db.prepare('SELECT kind, payload, ts FROM mcp_inbox WHERE uid = ? AND code = ? AND done = 0 ORDER BY ts').bind(uid, c.code).all();
    return { course: { code: c.code, name: c.ar || c.full || '' }, exists: !!p, published: !!(p && p.st === 'pub'), title: T(d.title),
      summary: brief(d.deck), question_bank: brief(d.qb),
      pending_drafts: (ib.results || []).map(r => { let x = {}; try { x = JSON.parse(r.payload); } catch (e) {} return { kind: r.kind, folder: x.folder, area: x.area, count: (x.items || x.ops || x.cards || []).length }; }) };
  }
  if (name === 'add_summary' || name === 'add_questions') {
    const folder = clip(a.folder, 160).trim();
    if (!folder) return { error: 'folder is required' };
    let items;
    if (name === 'add_summary') {
      items = (Array.isArray(a.cards) ? a.cards : []).slice(0, 200).map(x => ({ f: clip(x && x.front, 2000), b: clip(x && x.back, 6000) })).filter(x => x.f.trim() || x.b.trim());
    } else {
      items = (Array.isArray(a.questions) ? a.questions : []).slice(0, 200).map(x => {
        const o = (Array.isArray(x && x.options) ? x.options : []).slice(0, 6).map(v => clip(v, 600));
        return { q: clip(x && x.question, 2000), o, ok: Math.max(0, Math.min(o.length - 1, x && x.answer | 0)), ex: clip(x && x.explanation, 3000) };
      }).filter(x => x.q.trim() && x.o.length >= 2);
    }
    if (!items.length) return { error: 'nothing to add' };
    const busy = await db.prepare('SELECT COUNT(*) n FROM mcp_inbox WHERE uid = ? AND ts > ?').bind(uid, now() - 3600).first();
    if (busy && (busy.n | 0) >= 60) return { error: 'Too many additions in the last hour. Try again later.' };
    const id = 'mi' + rand(9);
    await db.prepare('INSERT INTO mcp_inbox (id, uid, code, kind, payload, ts, done) VALUES (?,?,?,?,?,?,0)')
      .bind(id, uid, c.code, name === 'add_summary' ? 'deck' : 'qb', JSON.stringify({ folder, items, by: await clientName(who.cid) }), now()).run();
    return { ok: true, course: c.code, folder, added: items.length,
      note: `Saved as a draft in the user's contribution in ${c.code}. It appears the next time they open the course on Almaslakh (${SITE}), where they can review and publish it.` };
  }
  /* ===== ROADMAP-MCP2 — المساحة ===== */
  if (name.startsWith('space_')) {
    const code = c.code, h = await SP.headOf(uid, code), head = h && h.head || null;
    const view = `${SITE_ROOT}#space=${encodeURIComponent(code)}`;
    if (name === 'space_list') {
      const cm = head ? await SP.commitOf(head) : null, files = cm ? cm.tree : {};
      const sizes = {}; if (cm) { const rs = await db.prepare('SELECT h, n FROM space_blobs WHERE h IN (' + (Object.values(files).map(() => '?').join(',') || "''") + ')').bind(...Object.values(files)).all(); (rs.results || []).forEach(r => { sizes[r.h] = r.n | 0; }); }
      return { course: code, mode: (h && h.mode) || 'org', head, published: (h && h.pub) || null,
        files: Object.keys(files).sort().map(p => ({ path: p, bytes: sizes[files[p]] || 0 })),
        recent: (await SP.log(uid, code, 5)).map(x => ({ commit: x.id, message: x.msg, author: x.author, ts: x.ts })),
        note: head ? 'Pass head as parent to space_commit.' : 'Empty space. Make the first commit with parent null (start with index.html). Read academia://guide first.' };
    }
    if (name === 'space_read') {
      const cm = await SP.commitOf(a.commit ? T(a.commit) : head); if (!cm || cm.uid !== uid) return { error: 'No such version. Use space_list.' };
      const p = SP.normPath(a.path); if (!(p in cm.tree)) return { error: `No file "${p}". Files: ${Object.keys(cm.tree).slice(0, 60).join(', ')}` };
      const f = (await SP.filesOf(cm.tree, [p]))[p];
      if (typeof f !== 'string') return { path: p, binary: true, bytes: Math.round((f.b64 || '').length * 0.75) };
      const lines = f.split('\n'), a0 = Math.max(1, a.from_line | 0 || 1), b0 = Math.min(lines.length, a.to_line | 0 || lines.length);
      const part = lines.slice(a0 - 1, b0).join('\n');
      if (part.length > 200000) return { path: p, lines: lines.length, error: 'Too long to return at once; read a line range with from_line/to_line.' };
      return { path: p, commit: cm.id, lines: lines.length, from_line: a0, to_line: b0, content: part };
    }
    if (name === 'space_commit') {
      const r = await SP.commit(uid, code, a.parent ? T(a.parent) : null, T(a.message), (await clientName(who.cid)) || 'Assistant', a.changes);
      if (r.error) return r;
      if (!h || h.mode !== 'prog') await SP.setMode(uid, code, 'prog');
      const cm = await SP.commitOf(r.commit), files = await SP.filesOf(cm.tree);
      return Object.assign(r, { mode: 'prog', warnings: SP.check(files, await bankKeys(uid, code)), view,
        note: 'Live on Academia in the summary area (draft). The user publishes it with the contribution.' });
    }
    if (name === 'space_upload_link') {
      const tk = await SP.uploadToken(uid, code, (await clientName(who.cid)) || 'Assistant');
      if (!tk) return { error: 'Uploads are not configured on the server.' };
      const host = new URL(who.base || 'https://cyuufavrbqyqywhftbjw.supabase.co').host, url = `https://${host}/functions/v1/api/space/put/${tk}?`;
      return { url, host, expires_in_seconds: 3600,
        how: `curl -sS -X PUT --data-binary @page.html '${url}path=index.html&message=Import%20page'`,
        note: 'Upload each file with its path. Text files keep their exact bytes; images/fonts are stored as binary. Then call space_list / space_check.' };
    }
    if (name === 'space_import_url') {
      const changes = [], bad = [];
      for (const f of (Array.isArray(a.files) ? a.files : []).slice(0, 30)) {
        const got = await SP.fetchPublic(f && f.url);
        if (got.error) { bad.push(`${T(f && f.url).slice(0, 120)}: ${got.error}`); continue; }
        changes.push(got.text != null ? { path: T(f.path), content: got.text } : { path: T(f.path), b64: got.b64 });
      }
      if (!changes.length) return { error: 'Nothing imported.', problems: bad };
      const r = await SP.commit(uid, code, a.parent ? T(a.parent) : (a.parent === undefined ? head : null), T(a.message) || 'Import files', (await clientName(who.cid)) || 'Assistant', changes);
      if (r.error) return Object.assign(r, { problems: bad });
      if (!h || h.mode !== 'prog') await SP.setMode(uid, code, 'prog');
      return Object.assign(r, { problems: bad, view });
    }
    if (name === 'space_log') return { head, commits: (await SP.log(uid, code, a.n || 30)).map(x => ({ commit: x.id, parent: x.parent, message: x.msg, author: x.author, ts: x.ts, bytes: x.n | 0 })) };
    if (name === 'space_diff') {
      const A = await SP.commitOf(T(a.from)), B = await SP.commitOf(a.to ? T(a.to) : head);
      if (!A || !B || A.uid !== uid || B.uid !== uid) return { error: 'No such version.' };
      const out = { from: A.id, to: B.id, files: SP.treeDiff(A.tree, B.tree) };
      if (a.path) { const p = SP.normPath(a.path); const fa = await SP.filesOf(A.tree, [p]), fb = await SP.filesOf(B.tree, [p]); out.path = p; out.before = fa[p] == null ? null : fa[p]; out.after = fb[p] == null ? null : fb[p]; }
      return out;
    }
    if (name === 'space_revert') return await SP.revert(uid, code, T(a.commit), (await clientName(who.cid)) || 'Assistant');
    if (name === 'space_restore') return await SP.restore(uid, code, T(a.commit), (await clientName(who.cid)) || 'Assistant');
    if (name === 'space_mode') return await SP.setMode(uid, code, a.mode);
    if (name === 'space_check' || name === 'space_preview') {
      if (!head) return { error: 'Empty space.' };
      const cm = await SP.commitOf(head), files = await SP.filesOf(cm.tree);
      if (name === 'space_check') return { commit: head, warnings: SP.check(files, await bankKeys(uid, code)) };
      const page = a.page && (SP.normPath(a.page) in files) ? SP.normPath(a.page) : 'index.html';
      return { course: code, commit: head, page, files, view, note: 'Preview shown in the chat. Academia features are simulated here.' };
    }
  }
  /* ===== المجلداتُ الحقيقيّة — بعمليّات المستخدم نفسِها (إضافة · تسمية · أيقونة · لون · صفحة · نقل · دمج · حذف) ===== */
  if (name === 'folders') {
    const area = a.area === 'bank' ? 'bank' : 'summary', OPS = new Set(['add', 'rename', 'icon', 'color', 'page', 'move', 'merge', 'delete']);
    const ops = [], bad = [];
    (Array.isArray(a.ops) ? a.ops : []).slice(0, 100).forEach((o, i) => {
      if (!o || !OPS.has(o.op)) return bad.push(`#${i + 1}: unknown op`);
      const x = { op: o.op };
      ['folder', 'key', 'title', 'parent', 'into'].forEach(k => { if (o[k] != null) x[k] = clip(o[k], 160); });
      if (Number.isInteger(o.position)) x.position = Math.max(0, o.position);
      if (Number.isInteger(o.color)) x.color = Math.max(0, Math.min(7, o.color));
      if (o.icon !== undefined) x.icon = o.icon == null ? null : clip(o.icon, 60).replace(/[^a-z0-9-]/gi, '').toLowerCase();
      if (o.page !== undefined) x.page = o.page == null || o.page === '' ? null : SP.normPath(o.page);
      if (Array.isArray(o.folders)) x.folders = o.folders.slice(0, 50).map(v => clip(v, 160));
      if (x.op === 'add' && !x.title) return bad.push(`#${i + 1}: add needs title`);
      if (x.op !== 'add' && x.op !== 'merge' && !x.folder) return bad.push(`#${i + 1}: ${x.op} needs folder`);
      if (x.op === 'merge' && (!x.into || !(x.folders || []).length)) return bad.push(`#${i + 1}: merge needs folders and into`);
      if (x.op === 'page' && area !== 'summary') return bad.push(`#${i + 1}: page is for summary folders`);
      ops.push(x);
    });
    if (!ops.length) return { error: 'nothing to do', problems: bad };
    await db.prepare('INSERT INTO mcp_inbox (id, uid, code, kind, payload, ts, done) VALUES (?,?,?,?,?,?,0)')
      .bind('mi' + rand(9), uid, c.code, 'fold2', JSON.stringify({ area, ops, by: await clientName(who.cid) }), now()).run();
    return { ok: true, area, ops: ops.length, problems: bad, note: 'Applied in seconds if Academia is open (otherwise next time). Read my_contribution afterwards to see ids.' };
  }
  if (name === 'summary_cards') {
    const folder = clip(a.folder, 160).trim(); if (!folder) return { error: 'folder is required (id or key)' };
    const cards = (Array.isArray(a.cards) ? a.cards : []).slice(0, 300).map(x => ({ key: clip(x && x.key, 120).trim(), front: clip(x && x.front, 2000), back: clip(x && x.back, 6000), minutes: x && x.minutes != null ? Math.max(0, Math.min(99, +x.minutes || 0)) : undefined })).filter(x => x.key);
    const del = (Array.isArray(a.delete_keys) ? a.delete_keys : []).slice(0, 300).map(v => clip(v, 120)).filter(Boolean);
    if (!cards.length && !del.length) return { error: 'nothing to write' };
    await db.prepare('INSERT INTO mcp_inbox (id, uid, code, kind, payload, ts, done) VALUES (?,?,?,?,?,?,0)')
      .bind('mi' + rand(9), uid, c.code, 'cards2', JSON.stringify({ folder, cards, del, by: await clientName(who.cid) }), now()).run();
    return { ok: true, folder, written: cards.length, deleted: del.length, note: 'Applied in seconds if Academia is open.' };
  }
  /* ===== البنك بالأنواع الأربعة — يدخل الواردَ والموقعُ يدمجه بالمفاتيح ===== */
  if (name === 'bank_write') {
    const folder = clip(a.folder, 160).trim(); if (!folder) return { error: 'folder is required' };
    const items = [], bad = [];
    (Array.isArray(a.questions) ? a.questions : []).slice(0, 300).forEach((x, i) => {
      const key = clip(x && x.key, 120).trim(), type = T(x && x.type), lk = (Array.isArray(x && x.links) ? x.links : []).slice(0, 20).map(v => clip(v, 120)).filter(Boolean);
      const ex = clip(x && x.explanation, 3000);
      if (!key) return bad.push(`#${i + 1}: key is required`);
      if (type === 'choice') {
        const o = (Array.isArray(x.options) ? x.options : []).slice(0, 6).map(v => clip(v, 600));
        if (!clip(x.question, 2000).trim() || o.length < 2) return bad.push(`${key}: choice needs question and 2-6 options`);
        items.push({ key, type, q: clip(x.question, 2000), o, ok: Math.max(0, Math.min(o.length - 1, x.answer | 0)), ex, lk });
      } else if (type === 'two_sided') {
        if (!clip(x.question, 2000).trim()) return bad.push(`${key}: two_sided needs question (front) and back`);
        items.push({ key, type, q: clip(x.question, 2000), b: clip(x.back, 6000), ex, lk });
      } else if (type === 'cloze') {
        const t = clip(x.text, 6000); if (!/\{\{[^}]+\}\}/.test(t)) return bad.push(`${key}: cloze text needs at least one {{blank}}`);
        items.push({ key, type, t, ex, lk });
      } else if (type === 'occlusion') {
        const img = clip(x.image, 2000), bx = (Array.isArray(x.boxes) ? x.boxes : []).slice(0, 30).map(r => ({ l: +r.left, t: +r.top, w: +r.width, h: +r.height })).filter(r => [r.l, r.t, r.w, r.h].every(v => isFinite(v) && v >= 0 && v <= 1));
        if (!/^https:\/\//.test(img) || !bx.length) return bad.push(`${key}: occlusion needs an https image and boxes (fractions 0-1)`);
        items.push({ key, type, img, bx, ex, lk });
      } else bad.push(`${key}: unknown type "${type}"`);
    });
    const del = (Array.isArray(a.delete_keys) ? a.delete_keys : []).slice(0, 300).map(v => clip(v, 120)).filter(Boolean);
    if (!items.length && !del.length) return { error: 'nothing to write', problems: bad };
    const busy = await db.prepare('SELECT COUNT(*) n FROM mcp_inbox WHERE uid = ? AND ts > ?').bind(uid, now() - 3600).first();
    if (busy && (busy.n | 0) >= 120) return { error: 'Too many writes in the last hour. Try again later.' };
    await db.prepare('INSERT INTO mcp_inbox (id, uid, code, kind, payload, ts, done) VALUES (?,?,?,?,?,?,0)')
      .bind('mi' + rand(9), uid, c.code, 'qb2', JSON.stringify({ folder, items, del, by: await clientName(who.cid) }), now()).run();
    return { ok: true, course: c.code, folder, written: items.length, deleted: del.length, problems: bad,
      note: 'Applied to the question bank as a draft the next time Academia is open (within seconds if it is open now).' };
  }
  if (name === 'bank_read') {
    const p = await db.prepare("SELECT data FROM posts WHERE uid = ? AND code = ? AND sec = 'cards'").bind(uid, c.code).first();
    let d = {}; try { d = p ? JSON.parse(p.data) : {}; } catch (e) {}
    const walk = (ns, dep = 0) => (ns || []).slice(0, 600).map(n => n.t === 'f' ? { folder: T(n.name), items: dep < 4 ? walk(n.ch, dep + 1) : [] }
      : Object.assign({ key: n.ak || n.id, type: n.t === 'q' ? 'choice' : n.ctype === 'cloze' ? 'cloze' : n.ctype === 'io' ? 'occlusion' : 'two_sided',
          question: clip(strip(n.f), 400) }, n.t === 'q' ? { options: opts(n.b), answer: n.ok } : n.ctype === 'basic' ? { back: clip(strip(n.b), 600) } : {}, n.lk ? { links: n.lk } : {}));
    return { course: c.code, bank: walk(d.qb) };
  }
  return { error: 'unknown tool' };
}
/* أيقوناتُ المجلدات = منتقي الموقع نفسُه (‎platform/emoji.js‎) — تُقرأ مرّةً وتُحفظ */
let EMO = null;
async function emojiSlugs() {
  if (EMO) return EMO;
  try { const t = await (await fetch('https://acdemia.com/platform/emoji.js')).text(); EMO = [...new Set([...t.matchAll(/["']\d{4}_([a-z0-9-]+)_[0-9a-f-]+["']/g)].map(m => m[1]))]; }
  catch (e) { EMO = []; }
  return EMO;
}
/* مفاتيحُ أسئلة البنك المربوطة (لفحص ‎data-ac-q‎): ما في المساهمة وما ينتظر في الوارد */
async function bankKeys(uid, code) {
  const ks = new Set();
  const p = await db.prepare("SELECT data FROM posts WHERE uid = ? AND code = ? AND sec = 'cards'").bind(uid, code).first();
  let d = {}; try { d = p ? JSON.parse(p.data) : {}; } catch (e) {}
  const walk = ns => (ns || []).forEach(n => { if (n.t === 'f') walk(n.ch); else (n.lk || []).forEach(k => ks.add(k)); }); walk(d.qb);
  const ib = await db.prepare("SELECT payload FROM mcp_inbox WHERE uid = ? AND code = ? AND kind = 'qb2' AND done = 0").bind(uid, code).all();
  (ib.results || []).forEach(r => { try { (JSON.parse(r.payload).items || []).forEach(x => (x.lk || []).forEach(k => ks.add(k))); } catch (e) {} });
  return ks;
}

async function rpc(msg, who) {
  const { id, method, params } = msg || {};
  const ok = result => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (method === 'initialize') return ok({ protocolVersion: (params && params.protocolVersion) || PROTO,
    capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false }, extensions: { 'io.modelcontextprotocol/ui': {} } },
    serverInfo: { name: 'almaslakh', title: 'Almaslakh', version: '2.0.0', websiteUrl: 'https://acdemia.com/Almaslakh/', icons: ICONS },
    instructions: 'Almaslakh (المسلخ / Academia) is a study site. find_course gives a course code. The summary area of the user\'s contribution can be a programmed space: a small website you build with space_list / space_read / space_commit (git-like commits, full freedom: any HTML/CSS/JS, YouTube, libraries; isolated so it cannot break the site) linked to Academia features through data-ac-* marks. Read the resource academia://guide before building. bank_write writes questions of all four types (choice, two_sided, cloze, occlusion) linked to parts of the page. Everything is a draft until the user publishes. Write in the language of the material (Arabic first by default).' });
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: TOOLS });
  if (method === 'resources/list') return ok({ resources: [
    { uri: GUIDE_URI, name: 'guide', title: 'Academia space guide', description: 'How to build the programmed summary space: workflow, components, data-ac-* marks, bridge API, questions.', mimeType: 'text/markdown' },
    { uri: PREVIEW_URI, name: 'space-preview', title: 'Space preview', mimeType: 'text/html;profile=mcp-app', _meta: PREVIEW_META }] });
  if (method === 'resources/read') {
    const uri = params && params.uri;
    if (uri === GUIDE_URI) return ok({ contents: [{ uri, mimeType: 'text/markdown', text: GUIDE }] });
    if (uri === PREVIEW_URI) return ok({ contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: PREVIEW_HTML, _meta: PREVIEW_META }] });
    return err(-32602, 'Unknown resource');
  }
  if (method === 'resources/templates/list') return ok({ resourceTemplates: [] });
  if (method === 'prompts/list') return ok({ prompts: PROMPTS.map(({ name, title, description, arguments: args }) => ({ name, title, description, arguments: args })) });
  if (method === 'prompts/get') {
    const p = PROMPTS.find(x => x.name === (params && params.name)); if (!p) return err(-32602, 'Unknown prompt');
    return ok({ description: p.description, messages: [{ role: 'user', content: { type: 'text', text: p.text((params && params.arguments) || {}) } }] });
  }
  if (method === 'tools/call') {
    const name = params && params.name;
    if (!TOOLS.find(t => t.name === name)) return err(-32602, 'Unknown tool: ' + name);
    let out;
    try { out = await callTool(name, params.arguments, who); } catch (e) { console.error('mcp tool', name, e && e.message); out = { error: 'server error' }; }
    return ok({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, isError: !!out.error });
  }
  if (method && method.startsWith('notifications/')) return null;
  return err(-32601, 'Method not found');
}

/* ===== OAuth ===== */
function asMeta(base) {
  return { issuer: base, authorization_endpoint: base + '/oauth/authorize', token_endpoint: base + '/oauth/token',
    registration_endpoint: base + '/oauth/register', revocation_endpoint: base + '/oauth/revoke',
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['maslakh'], client_id_metadata_document_supported: true, subject_types_supported: ['public'] };
}
const form = async req => {
  const ct = req.headers.get('content-type') || '';
  if (ct.includes('json')) { try { return await req.json(); } catch (e) { return {}; } }
  const t = await req.text(); return Object.fromEntries(new URLSearchParams(t));
};
const OE = (e, d, s = 400) => J({ error: e, error_description: d }, s);

async function issue(uid, cid) {
  const at = 'mka_' + rand(), rt = 'mkr_' + rand(), t = now();
  await db.batch([
    db.prepare('INSERT INTO mcp_tokens (h, uid, cid, kind, exp, ts, last) VALUES (?,?,?,?,?,?,?)').bind(await sha256(at), uid, cid, 'access', t + ACCESS_TTL, t, t),
    db.prepare('INSERT INTO mcp_tokens (h, uid, cid, kind, exp, ts, last) VALUES (?,?,?,?,?,?,?)').bind(await sha256(rt), uid, cid, 'refresh', t + REFRESH_TTL, t, t),
  ]);
  return { access_token: at, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: rt, scope: 'maslakh' };
}

export async function onRequest({ request, params }) {
  const m = request.method, path = (params.path || []).join('/'), base = baseOf(request);
  if (m === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    /* ---------- الاكتشاف ---------- */
    if (path === '.well-known/oauth-protected-resource' || path === '.well-known/oauth-protected-resource/mcp')
      return J({ resource: base, authorization_servers: [base], scopes_supported: ['maslakh'], bearer_methods_supported: ['header'], resource_name: 'Almaslakh' });
    if (path === '.well-known/oauth-authorization-server' || path === '.well-known/openid-configuration') return J(asMeta(base));

    /* ---------- OAuth ---------- */
    if (path === 'oauth/register' && m === 'POST') {
      const b = await form(request);
      const ru = (Array.isArray(b.redirect_uris) ? b.redirect_uris : []).map(String).filter(u => /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u)).slice(0, 10);
      if (!ru.length) return OE('invalid_redirect_uri', 'redirect_uris required');
      const id = 'mc_' + rand(12), name = clip(b.client_name || 'MCP client', 80);
      await db.prepare('INSERT INTO mcp_clients (id, name, redirects, ts) VALUES (?,?,?,?)').bind(id, name, JSON.stringify(ru), now()).run();
      return J({ client_id: id, client_name: name, redirect_uris: ru, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
        token_endpoint_auth_method: 'none', client_id_issued_at: now() }, 201);
    }
    if (path === 'oauth/authorize' && m === 'GET') {
      const q = new URL(request.url).searchParams, c = await clientOf(q.get('client_id'));
      const ru = q.get('redirect_uri') || (c && c.redirects.length === 1 ? c.redirects[0] : '');
      if (!c || !c.redirects.includes(ru)) return OE('invalid_request', 'unknown client or redirect_uri');
      const back = (e, d) => { const u = new URL(ru); u.searchParams.set('error', e); if (d) u.searchParams.set('error_description', d); if (q.get('state')) u.searchParams.set('state', q.get('state')); return Response.redirect(u.toString(), 302); };
      if (q.get('response_type') !== 'code') return back('unsupported_response_type');
      if (!q.get('code_challenge') || (q.get('code_challenge_method') || 'plain') !== 'S256') return back('invalid_request', 'PKCE S256 required');
      const u = new URL(CONNECT);
      ['client_id', 'state', 'code_challenge', 'scope', 'resource'].forEach(k => { if (q.get(k)) u.searchParams.set(k, q.get(k)); });
      u.searchParams.set('redirect_uri', ru);
      return Response.redirect(u.toString(), 302);
    }
    if (path === 'oauth/client' && m === 'GET') {
      const c = await clientOf(new URL(request.url).searchParams.get('client_id'));
      return c ? J({ name: c.name, hosts: [...new Set(c.redirects.map(r => { try { return new URL(r).host; } catch (e) { return ''; } }))] }) : J({ error: 'client' }, 404);
    }
    if (path === 'oauth/approve' && m === 'POST') {
      const s = await session(request); if (!s) return J({ error: 'auth' }, 401);
      const b = await form(request), c = await clientOf(b.client_id);
      if (!c || !c.redirects.includes(b.redirect_uri)) return J({ error: 'client' }, 400);
      const u = new URL(b.redirect_uri);
      if (b.state) u.searchParams.set('state', b.state);
      u.searchParams.set('iss', base);
      if (b.deny) { u.searchParams.set('error', 'access_denied'); return J({ redirect: u.toString() }); }
      if (!b.code_challenge) return J({ error: 'pkce' }, 400);
      const code = 'mko_' + rand();
      await db.prepare('INSERT INTO mcp_codes (h, cid, uid, redirect, chal, exp) VALUES (?,?,?,?,?,?)')
        .bind(await sha256(code), c.id, s.uid, b.redirect_uri, clip(b.code_challenge, 200), now() + CODE_TTL).run();
      u.searchParams.set('code', code);
      return J({ redirect: u.toString() });
    }
    if (path === 'oauth/token' && m === 'POST') {
      const b = await form(request);
      if (b.grant_type === 'authorization_code') {
        const h = await sha256(T(b.code));
        const r = await db.prepare('DELETE FROM mcp_codes WHERE h = ? RETURNING cid, uid, redirect, chal, exp').bind(h).first();
        if (!r || r.exp < now()) return OE('invalid_grant', 'code expired or used');
        if (b.client_id && b.client_id !== r.cid) return OE('invalid_grant', 'client mismatch');
        if (b.redirect_uri && b.redirect_uri !== r.redirect) return OE('invalid_grant', 'redirect mismatch');
        if (!b.code_verifier || await s256(b.code_verifier) !== r.chal) return OE('invalid_grant', 'PKCE failed');
        return J(await issue(r.uid, r.cid));
      }
      if (b.grant_type === 'refresh_token') {
        const r = await db.prepare("DELETE FROM mcp_tokens WHERE h = ? AND kind = 'refresh' RETURNING uid, cid, exp").bind(await sha256(T(b.refresh_token))).first();
        if (!r || r.exp < now()) return OE('invalid_grant', 'refresh token expired');
        return J(await issue(r.uid, r.cid));
      }
      return OE('unsupported_grant_type', '');
    }
    if (path === 'oauth/links' && m === 'GET') {
      const s = await session(request); if (!s) return J({ error: 'auth' }, 401);
      const rs = await db.prepare(`SELECT t.cid, c.name, MIN(t.ts) ts, MAX(t.last) last FROM mcp_tokens t LEFT JOIN mcp_clients c ON c.id = t.cid
        WHERE t.uid = ? AND t.exp > ? GROUP BY t.cid, c.name ORDER BY last DESC`).bind(s.uid, now()).all();
      return J({ links: (rs.results || []).map(r => ({ cid: r.cid, name: r.name || '', ts: r.ts | 0, last: r.last | 0 })) });
    }
    if (path === 'oauth/revoke' && m === 'POST') {
      const b = await form(request);
      if (b.token) { await db.prepare('DELETE FROM mcp_tokens WHERE h = ?').bind(await sha256(T(b.token))).run(); return J({ ok: true }); }
      const s = await session(request); if (!s) return J({ error: 'auth' }, 401);
      if (b.cid) await db.prepare('DELETE FROM mcp_tokens WHERE uid = ? AND cid = ?').bind(s.uid, T(b.cid)).run();
      else await db.prepare('DELETE FROM mcp_tokens WHERE uid = ?').bind(s.uid).run();
      return J({ ok: true });
    }

    /* ---------- صندوقُ الوارد للموقع ---------- */
    if (path === 'inbox') {
      const s = await session(request); if (!s) return J({ error: 'auth' }, 401);
      if (m === 'GET') {
        const rs = await db.prepare('SELECT id, code, kind, payload, ts FROM mcp_inbox WHERE uid = ? AND done = 0 ORDER BY ts LIMIT 100').bind(s.uid).all();
        return J({ items: (rs.results || []).map(r => { let p = {}; try { p = JSON.parse(r.payload); } catch (e) {} /* الحمولةُ كلُّها (كانت تُعاد من حقولٍ ثابتة فتسقط ‎ops/area‎ لأداة المجلدات و‎cards‎ لبطائق الملخص: تصل فارغةً وتُعلَّم منجزة) */
          return Object.assign({}, p, { id: r.id, code: r.code, kind: r.kind, ts: r.ts, folder: p.folder, items: p.items || [], del: p.del || [], by: p.by || '' }); }) });
      }
      if (m === 'POST') {
        const b = await form(request), ids = (Array.isArray(b.done) ? b.done : []).map(String).slice(0, 100);
        for (const id of ids) await db.prepare('UPDATE mcp_inbox SET done = 1 WHERE id = ? AND uid = ?').bind(id, s.uid).run();
        return J({ ok: true, done: ids.length });
      }
    }

    /* ---------- MCP ---------- */
    if (path === '') {
      if (m === 'GET' || m === 'DELETE') return J({ error: 'method' }, 405, { allow: 'POST' });
      const who = await bearer(request); if (who) who.base = base;
      if (!who) return J({ error: 'invalid_token' }, 401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="maslakh"` });
      let body; try { body = await request.json(); } catch (e) { return J({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
      if (Array.isArray(body)) {
        const out = (await Promise.all(body.map(x => rpc(x, who)))).filter(Boolean);
        return out.length ? J(out) : new Response(null, { status: 202, headers: CORS });
      }
      const out = await rpc(body, who);
      return out ? J(out) : new Response(null, { status: 202, headers: CORS });
    }
    return J({ error: 'not-found' }, 404);
  } catch (e) {
    return oops('mcp', e, path);
  }
}
