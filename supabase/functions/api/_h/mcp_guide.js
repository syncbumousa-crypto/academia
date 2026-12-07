/* دليلُ المساعد (مورد ‎academia://guide‎) — يُقرأ مرّةً قبل بناء مساحة (ROADMAP-MCP2 م٧) */
export const GUIDE = `# Academia summary space — guide for assistants

The summary area of a contribution can be a **programmed space**: a small website (index.html + any files) that you write with space_commit, like commits to a git repo. It runs isolated on its own site inside Academia, so anything works: any HTML/CSS/JS, libraries from CDNs, fetch to any API, YouTube (https://www.youtube-nocookie.com/embed/ID), maps, simulations, multi-page sites. Nothing you write can break Academia, and Academia cannot be reached from it except through the bridge below.

## Workflow
1. find_course → space_list (get head) → read this guide once.
2. space_commit with parent = head (null for the first commit). Prefer many small, clear commits with good messages.
3. Fix the warnings returned by the commit. space_preview to look at it. bank_write for questions.
4. Edits: space_read the file, then space_commit with edits [{old, new}] (old must be unique and exact).
5. Mistakes are cheap: space_revert / space_restore. The user publishes with the contribution.

## Bringing in an existing file (do NOT retype big files)
- Never rewrite a large existing file or base64 by hand — one wrong character breaks it.
- A file the user attached in the chat, or one in your sandbox: space_upload_link, then in your code sandbox: curl -sS -X PUT --data-binary @FILE 'URL&path=index.html'. One request per file; each is a commit. If the host is not reachable, ask the user to allow that domain for code execution in Claude settings (Capabilities), then retry.
- A file at a public https URL: space_import_url.
- After that, change it with space_commit edits [{old,new}] — small exact replacements.

## Folders (important)
- Folders are Academia's own (the strip above the summary area, and the bank's folders). Manage them only with the folders tool — the same actions a user has: add, rename, icon (folder_icons), color, page, move, merge, delete.
- A summary folder with page set shows that space page (index.html, ch2.html…) when selected; the strip, completion ring, count and time stay Academia's.
- Never draw folder tabs, chapter pickers or any Academia-like UI inside your page.

## Cards, count, completion and views
- For a folder that shows a page, write its concept cards with summary_cards (one per page part; key = the part's data-ac-item). Academia counts them, shows the completion ring and time on the folder, and the reader's ✓ in your page (data-ac-done) is Academia's own completion.
- The view switcher (Canvas · Cards · Table) stays Academia's: Canvas shows your page; Cards and Table show those cards. academia.view() / onView tell you the view; academia.onZoom(z) lets you handle the footer zoom buttons (otherwise the page body is zoomed).

## How it is shown
- The page fills the summary area (width changes when the user opens/closes the sources and bank areas — make it responsive). It scrolls inside itself.
- The reader sees everything at a glance. Do not hide content behind "click to start" buttons.
- Dark mode: <html data-theme="dark"> is set for you; style [data-theme="dark"] too. Language: Arabic first (dir="rtl"), English terms in small type where useful.
- Fonts: "IBM Plex Sans Arabic" is a good default (load it from Google Fonts with &display=swap).

## Speed (the page must stay light — readers open it next to the book and the bank)
- Pan/zoom boards: use <ac-canvas>. If you must write your own: move one layer with transform (will-change: transform), batch input in requestAnimationFrame, never change background-size/background-position or layout on every wheel/pointer event, and on resize keep the reader's view — do not refit/reset.
- No backdrop-filter; keep box-shadow and gradients modest on repeated elements (dozens of shadowed boxes repaint on every move).
- Load at most one web font (with &display=swap); no large libraries unless the page truly needs them; images as files (space_upload_link), not huge data: URLs inside the HTML.
- Do not run timers or animations that never stop.

## Ready-made components (academia-ui.js — loaded automatically)
- <ac-formula> — symbols colored with their Arabic meaning under each:  <ac-formula>CY = {C|الكوبون السنوي|green} / {B0|سعر السند اليوم|gold} × 100</ac-formula>  — {symbol|meaning|color}; colors: blue green red gold purple ink; a/b fractions with (( a )/( b )); x^n powers.
- <ac-steps> — numbered solution steps: one <li> per step inside.
- <ac-tree> — a branching map: nested <ul><li> lists drawn as boxes joined by lines (root at top).
- <ac-card front="…">back text</ac-card> — flip card.
- <ac-youtube id="VIDEO_ID" start="90"></ac-youtube> — thumbnail first, player when near.
- <ac-q key="bond.cy"></ac-q> — question-count badge that opens those bank questions.
- <ac-page src="book" page="45">ص 45</ac-page> — opens the sources area at that page.
- <ac-canvas width="3600"> … </ac-canvas> — a board the reader drags and zooms (wheel, trackpad pinch, touch, double-click the background to fit, Academia's footer zoom). Put a wide layout (maps, chapter boards) inside it; width is the sheet width in px. Use it instead of writing your own pan/zoom: it stays smooth with many boxes and keeps the reader's place when the area is resized.

## Bridge to Academia (no code needed — just marks)
- (Folders: use space_folders, not marks.) data-ac-folder on a section only groups its data-ac-item parts for completion counting.
- data-ac-item="bond.cy" data-ac-min="4" — a part that counts toward completion and time (minutes).
- <input type="checkbox" data-ac-done="bond.cy"> — the reader marks it done (saved per reader).
- data-ac-q="bond.cy" — question badge (same as <ac-q>).  data-ac-page="book:45" — open a source page.
- Links: relative .html links switch pages of the space; other links open a new tab.

## Bridge API (window.academia, all calls return promises)
academia.folders.set([{key,title}]) · academia.progress.items(folder,[{key,min}]) · academia.progress.done(key,bool) · academia.progress.get() · academia.onProgress(cb)
academia.source.list() · academia.source.open(src,page) · academia.bank.count(keys) · academia.bank.open(keys) · academia.bank.quiz(keys)
academia.store.get(k) · academia.store.set(k,v) (per reader) · academia.theme() · academia.onTheme(cb) · academia.lang() · academia.go("ch7.html")
Not available (blocked by isolation): reading Academia, alert dialogs (shown as an in-page note), navigating the Academia page.

## Questions (bank_write)
Four types: choice, two_sided, cloze ({{answer}} / {{answer::hint}}), occlusion (image + boxes as 0-1 fractions). Give each a stable key and links to the page parts (the data-ac-item / data-ac-q keys) so the page shows counts and opens them. Writing the same key again updates the question.

## Example (smallest useful page)
<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><link rel="stylesheet" href="style.css"></head>
<body><section data-ac-folder="ch6" data-ac-title="الشابتر 6: السندات">
  <h1>السندات</h1>
  <div data-ac-item="bond.cy" data-ac-min="3"><ac-formula>CY = (( {C|الكوبون|green} )/( {B0|السعر اليوم|gold} )) × 100</ac-formula>
    <ac-q key="bond.cy"></ac-q> <ac-page src="book" page="45">ص 45</ac-page> <input type="checkbox" data-ac-done="bond.cy"></div>
  <ac-youtube id="dQw4w9WgXcQ"></ac-youtube>
</section></body></html>
`;
