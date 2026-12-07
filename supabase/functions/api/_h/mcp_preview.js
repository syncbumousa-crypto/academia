/* معاينةُ المساحة داخل المحادثة (امتداد MCP Apps — ROADMAP-MCP2 م٦).
   المضيفُ (Claude/ChatGPT) يعرض هذه الصفحةَ في إطاره المعزول، ويرسل لها نتيجةَ ‎space_preview‎ (الملفّات)،
   فتبنيها صفحةً واحدةً قائمةً بذاتها وتعرضها في إطارٍ داخليّ — ومزايا أكاديميا تُحاكى. */
export const RUNNER = 'https://syncbumousa-crypto.github.io/acdemia-space/';
export const PREVIEW_META = { ui: { prefersBorder: true, csp: {
  connectDomains: ['https://syncbumousa-crypto.github.io'],
  resourceDomains: ['https://syncbumousa-crypto.github.io', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com', 'https://unpkg.com', 'https://i.ytimg.com', 'https://img.youtube.com'],
  frameDomains: ['https://www.youtube-nocookie.com', 'https://www.youtube.com'] } } };
export const PREVIEW_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;font:13px system-ui,sans-serif}
#bar{display:flex;gap:8px;align-items:center;padding:6px 10px;color:#5d6b82}
#bar b{color:#14233f} #f{display:block;width:100%;height:560px;border:0;border-radius:10px;background:#fff}
#log{padding:4px 10px;color:#2c5e65;min-height:18px}
</style></head><body><div id="bar"><b>Academia</b> · <span id="nm">…</span></div><iframe id="f" sandbox="allow-scripts allow-popups allow-forms" title="space preview"></iframe><div id="log"></div>
<script>
(()=>{const R='${RUNNER}';let seq=0,files={},page='index.html',sdk='',ui='';
const host=(m,p,id)=>parent.postMessage(id==null?{jsonrpc:'2.0',method:m,params:p}:{jsonrpc:'2.0',id,method:m,params:p},'*');
const say=t=>{document.getElementById('log').textContent=t};
Promise.all([fetch(R+'academia.js').then(r=>r.text()).catch(()=>''),fetch(R+'academia-ui.js').then(r=>r.text()).catch(()=>'')]).then(([a,b])=>{sdk=a;ui=b;if(Object.keys(files).length)show(page)});
const MIME={css:'text/css',js:'text/javascript',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',woff2:'font/woff2',woff:'font/woff',json:'application/json'};
const ext=p=>(p.split('.').pop()||'').toLowerCase(),loc=u=>u&&!/^([a-z][a-z0-9+.-]*:|\\/\\/|#)/i.test(u);
const norm=(b,r)=>{const ps=(r.startsWith('/')?r.slice(1):(b.includes('/')?b.replace(/[^/]*$/,''):'')+r).split('/'),o=[];for(const s of ps){if(s==='..')o.pop();else if(s&&s!=='.')o.push(s)}return o.join('/')};
const b64=s=>{try{return btoa(unescape(encodeURIComponent(s)))}catch(e){return''}};
const url=p=>{const f=files[p];if(f==null)return null;const m=MIME[ext(p)]||'application/octet-stream';return typeof f==='object'?'data:'+m+';base64,'+f.b64:'data:'+m+';base64,'+b64(m==='text/css'?css(p,f):f)};
const css=(p,c)=>c.replace(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/g,(a,q,u)=>{if(!loc(u))return a;const d=url(norm(p,u));return d?'url("'+d+'")':a});
function build(p){const src=files[p];if(typeof src!=='string')return null;const d=new DOMParser().parseFromString(src,'text/html');
d.querySelectorAll('link[rel~="stylesheet"][href]').forEach(l=>{const h=l.getAttribute('href');if(!loc(h))return;const q=norm(p,h),c=files[q];if(typeof c!=='string')return;const s=d.createElement('style');s.textContent=css(q,c);l.replaceWith(s)});
d.querySelectorAll('script[src]').forEach(sc=>{const h=sc.getAttribute('src');if(!loc(h))return;const c=files[norm(p,h)];if(typeof c!=='string')return;const s=d.createElement('script');[...sc.attributes].forEach(a=>{if(a.name!=='src')s.setAttribute(a.name,a.value)});s.textContent=c;sc.replaceWith(s)});
d.querySelectorAll('[src],[poster]').forEach(el=>['src','poster'].forEach(a=>{const v=el.getAttribute(a);if(v&&loc(v)&&!/\\.html?$/i.test(v)){const u=url(norm(p,v));if(u)el.setAttribute(a,u)}}));
d.querySelectorAll('style').forEach(s=>{s.textContent=css(p,s.textContent)});
const hd=d.head,bt=d.createElement('script');bt.textContent='window.__AC__='+JSON.stringify({page:p,pages:Object.keys(files).filter(x=>/\\.html?$/i.test(x)),ctx:{theme:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light",lang:"ar"}}).replace(/</g,'\\\\u003c')+';\\n'+sdk+'\\n'+ui;hd.insertBefore(bt,hd.firstChild);
return '<!doctype html>\\n'+d.documentElement.outerHTML}
function show(p){const h=build(p);if(h==null){say('No page '+p);return}page=p;document.getElementById('f').srcdoc=h}
const sim={'bank.count':a=>Object.fromEntries((a||[]).map(k=>[k,'?'])),'progress.get':()=>({done:[]}),'source.list':()=>[]};
addEventListener('message',e=>{const d=e.data;if(!d||typeof d!=='object')return;const F=document.getElementById('f');
 if(e.source===F.contentWindow){if(d.t==='ac:nav'){const q=norm(page,String(d.page).split('#')[0]);if(files[q]!=null)show(q);return}
  if(d.t==='ac:call'){const f=sim[d.m];if(/^(source\\.open|bank\\.open|bank\\.quiz)$/.test(d.m))say('In Academia this opens: '+d.m+' '+JSON.stringify(d.a));F.contentWindow.postMessage({t:'ac:res',id:d.id,ok:true,data:f?f(d.a):null},'*')}return}
 if(d.jsonrpc&&(d.method==='ui/notifications/tool-result')){const s=(d.params&&d.params.structuredContent)||{};if(s.files){files=s.files;document.getElementById('nm').textContent=(s.course||'')+' · '+(s.commit||'');show(s.page||'index.html')}else if(s.error)say(s.error)}
 if(d.jsonrpc&&d.id!=null&&d.result&&d.result.hostContext&&d.result.hostContext.theme==='dark')document.body.style.color='#e7ecee'});
host('ui/initialize',{protocolVersion:'2026-01-26',appInfo:{name:'academia-space-preview',version:'1.0.0'},appCapabilities:{}},++seq);
setTimeout(()=>host('ui/notifications/initialized',{}),50);
const ro=new ResizeObserver(()=>host('ui/notifications/size-changed',{height:document.documentElement.scrollHeight}));ro.observe(document.body);
})();
</script></body></html>`;
