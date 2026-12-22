// Fixed examples only. Never interpolate request or repository data into this page.
export const playground = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Klados — Local memory for coding agents</title>
<meta name="description" content="Check which files changed since your last coding session and hand off a verified brief. Try the sample without connecting a repository.">
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f6ef;color:#102e27;font:16px/1.56 system-ui,sans-serif}main{max-width:1280px;padding:0 5%;margin:auto}header,nav,footer,.bar{display:flex;align-items:center;gap:24px;flex-wrap:wrap}header,footer,.bar{justify-content:space-between}header{padding:24px 0;border-bottom:1px solid #cbd7ce}b{font-size:24px;letter-spacing:-1px;display:flex;align-items:center;gap:9px}a{color:inherit;font-weight:600;text-decoration:none}a:hover{text-decoration:underline}section{display:grid;grid-template-columns:1fr 1.1fr;gap:5%;align-items:center;margin:8vh 0 10vh}h1{font-size:clamp(48px,5.4vw,82px);line-height:1.02;letter-spacing:-.065em;margin:24px 0}em{color:#247653;font-style:normal}p{color:#466459;max-width:43ch;font-size:18px}small{font:600 12px/1.5 monospace;letter-spacing:1px}button,.cta{font:600 14px system-ui;border:0;cursor:pointer;padding:13px 18px;border-radius:8px;color:#15382b;background:#9ceeb8}.cta{display:inline-block;background:#14513d;color:white;margin:10px 14px 0 0}article{background:#102f29;color:white;border-radius:22px;padding:clamp(18px,3vw,35px);box-shadow:0 18px 45px #13332618;min-width:0}article small{color:#9ceeb8}h2{font-size:28px;line-height:1.15;letter-spacing:-.04em;margin:22px 0 10px}article p{color:#c6d9cd;font-size:16px}select{background:#20453b;color:white;border:1px solid #587168;border-radius:7px;padding:10px;max-width:100%;font:inherit}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.7 monospace;background:#09231e;color:#e1f6e8;padding:18px;border-radius:10px}#before{color:#ffb29e}#after{color:#96edb4}#status{color:#ffd698}#status.ok{color:#98ecb2}.bar{gap:10px}summary{cursor:pointer}details{margin-top:18px}#start{border-top:1px solid #cad6cc;padding:32px 0;display:grid;grid-template-columns:1fr 1fr;gap:5%}#start pre{margin:auto 0}footer{border-top:1px solid #cad6cc;padding:22px 0;color:#466459;font-size:14px}button:hover{background:#d2ffda}svg{height:32px;width:32px}
@media(max-width:850px){section,#start{grid-template-columns:1fr;gap:26px}section{margin:40px 0}nav{gap:14px}header{gap:12px}p{font-size:16px}h1{font-size:clamp(43px,10vw,65px)}}
</style></head><body><main>
<header><b><svg viewBox="0 0 32 32" fill="none" stroke="#14764d" stroke-width="3"><path d="M7 5v22m0-9L23 6M13 14l11 12"/><circle cx="24" cy="6" r="3"/><circle cx="24" cy="26" r="3"/></svg>Klados</b><nav><a href="#start">Quickstart</a><a href="https://github.com/vvasa33/Klados#readme">Docs</a><a href="https://github.com/vvasa33/Klados">GitHub ↗</a></nav></header>
<section><div><small>LOCAL MEMORY FOR CODING AGENTS</small><h1>New session.<br><em>Same project.</em></h1><p>Carry decisions from Claude Code to Codex, Cursor or a teammate. See which files changed before the next agent acts on an old plan.</p>
<a class="cta" href="#start">Try locally ↓</a><a href="#sample">Explore sample →</a></div>
<article id="sample"><div class="bar"><small>HANDOFF / SAMPLE</small><select id="revision" aria-label="Sample revision"><option>Checkout changed</option><option>Docs changed</option><option>Original revision</option></select></div><h2>Prevent duplicate orders</h2><p>The previous session assumed every retry would use the original order key.</p>
<pre><span id="file"></span>
<span id="before"></span>
<span id="after"></span></pre>
<div role="status" id="status"></div><p id="next"></p><button id="copy">Copy handoff</button><details><summary>Preview Markdown</summary><pre id="brief"></pre></details>
</article></section>
<div id="start"><div><small>01 / TRY IT ON YOUR COMPUTER</small><h2>Run a disposable Git demo</h2><p>Use Node.js 24 and Git. Open the private URL printed in your terminal. No API key or account required.</p></div>
<pre>git clone https://github.com/vvasa33/Klados.git
cd Klados
npm run demo</pre>
<div><small>02 / CONNECT YOUR EDITOR</small><h2>Preview a local setup</h2><p>Install from the clone, then run init in a trusted Git project. Choose codex, claude or cursor. Add --write only after reviewing the preview.</p></div>
<pre>npm ci
npm run build
npm link
cd /path/to/your/project
klados init codex</pre></div>
<footer>Fictional sample · No repository upload<a href="https://github.com/vvasa33/Klados/issues">Report a problem ↗</a></footer></main>
<script>
const el=id=>document.getElementById(id)
function render(){
const i=el('revision').selectedIndex,changed=i===0
el('file').textContent=i===1?'README.md':'checkout.ts'
el('before').textContent=['− send(order, order.key)','− Setup','  send(order, order.key)'][i]
el('after').textContent=['+ send(order, newKey())','+ Local setup','  No changes'][i]
el('status').textContent=changed?'Recheck · checkout.ts changed':'Match · checkout.ts unchanged'
el('status').className=changed?'':'ok'
el('next').textContent=changed?'Trace key reuse before retrying. Two attempts should produce only one order.':'Verify the plan with a timeout test. Matching files alone cannot prove correctness.'
el('brief').textContent=['# Prevent duplicate orders','Decision: reuse the original key.',el('status').textContent,'Next: '+el('next').textContent].join('\\n')
el('copy').textContent='Copy handoff'
}
el('revision').onchange=render
el('copy').onclick=async()=>{try{await navigator.clipboard.writeText(el('brief').textContent);el('copy').textContent='Copied'}catch{document.querySelector('details').open=true;el('copy').textContent='Select the preview below'}}
render()
</script></body></html>`
