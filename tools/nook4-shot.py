"""لقطاتُ الركن (ROADMAP-NOOK4 · المرحلة ١).
   python tools/nook4-shot.py <token> [out-dir]
   يفتح ‎localhost:8765/Almaslakh‎ بجلسةٍ تجريبيّة ومكتبةٍ فيها ‎ACCT 110‎، يدخل الركن، يفتح «الملخصات وبنوك الأسئلة»،
   ويلتقط: داكن/فاتح × 1440 · 1280 · 1024 · 390 — ويطبع مستطيلات ‎path.pk-blk‎ والمناطق للمقارنة."""
import json, sys, os
from playwright.sync_api import sync_playwright
TOK = sys.argv[1]; OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/nook4'
os.makedirs(OUT, exist_ok=True)
ST = {"terms": ["ترم تجريبي"], "libs": {"ترم تجريبي": [{"code": "ACCT 110"}]}, "termDates": {}, "lang": "ar"}
RECTS = """(() => {
  const R = e => { if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
  const post = document.querySelector('#nk-res-host .post, #cm-body .post');
  if (!post) return { post: null };
  const blk = {}; post.querySelectorAll(':scope > .pk-band path.pk-blk').forEach(p => { blk[p.dataset.k] = R(p); });
  return { post: R(post), band: R(post.querySelector(':scope > .pk-band')), blk,
    strip: R(post.querySelector('.pk-fstrip, .pk-fstrip-ph')), src: R(post.querySelector('.pk-src')), mid: R(post.querySelector('.pk-split > .kt-view')),
    bank: R(post.querySelector('.pk-bank')), xscroll: getComputedStyle(document.getElementById('xscroll') || document.body).display };
})()"""
def run(theme, w, h):
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(viewport={'width': w, 'height': h})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
        st = dict(ST, theme=theme)
        pg.add_init_script("try{if(!sessionStorage.getItem('nk4')){sessionStorage.setItem('nk4',1);localStorage.setItem('academia2:tok:user',%s);localStorage.setItem('academia2:v1',%s);localStorage.setItem('ac.theme',%s)}}catch(e){}"
                           % (json.dumps(TOK), json.dumps(json.dumps(st, ensure_ascii=False)), json.dumps(theme)))
        pg.goto('http://localhost:8765/Almaslakh/index.html'); pg.wait_for_timeout(4500)
        pg.evaluate(f"document.documentElement.setAttribute('data-theme','{theme}')")
        pg.evaluate("document.querySelector('.sidebar [data-tab=library], .m-bar [data-tab=library]')?.click()"); pg.wait_for_timeout(2500)
        pg.evaluate("document.querySelector('.nk-res__b[data-nkres=cards]')?.click()"); pg.wait_for_timeout(3500)
        pg.evaluate("document.querySelector('#cm-tabs [data-tab=cards] .cm-face--me')?.click()"); pg.wait_for_timeout(4500)   # مساهمتي: المساحاتُ الثلاث
        pg.evaluate("document.querySelector('#nk-res-host')?.scrollIntoView({block:'start'})"); pg.wait_for_timeout(800)
        name = f'{OUT}/nook-{theme}-{w}.png'; pg.screenshot(path=name)
        print(theme, w, json.dumps(pg.evaluate(RECTS)), 'errs:', errs)
        b.close()
MATRIX = [(t, w, h) for t in ('dark', 'light') for w, h in ((1440, 1000), (1280, 900), (1024, 800), (390, 844))]
if len(sys.argv) > 3: MATRIX = MATRIX[:int(sys.argv[3])]
for theme, w, h in MATRIX:
    if True:
        run(theme, w, h)
