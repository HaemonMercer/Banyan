# 產生 Design System 的「UI 方案 A／B／C」預覽：同一個白板主畫面，三套樣式。
import os
ROOT=os.path.join(os.path.dirname(__file__),'..','project','components')
LOGO='/_blob/3a617f4857bd156be75a1d53332ac21e'
opts={
 'StyleA':dict(name='方案 A：榕葉',canvas='#f4f3f0',grid='linear-gradient(#e7e5e0 1px,transparent 1px) 0 0/28px 28px,linear-gradient(90deg,#e7e5e0 1px,transparent 1px) 0 0/28px 28px',
   panel='#ffffff',side='#ffffff',sideInk='#37352f',sideMuted='#9b9a97',sideLine='#ecebe8',text='#37352f',text2='#5f5e5b',muted='#9b9a97',line='#ecebe8',
   accent='#448361',accentSoft='rgba(68,131,97,.14)',hl='#448361',rBtn='8px',rCard='12px',rFloat='16px',
   shCard='0 1px 2px rgba(15,15,15,.04),0 4px 14px rgba(15,15,15,.06)',shFloat='0 6px 24px rgba(15,15,15,.10)',cardBorder='0',title='inherit',titleW='600',top='transparent'),
 'StyleB':dict(name='方案 B：紙本',canvas='#faf8f3',grid='linear-gradient(#ece8de 1px,transparent 1px) 0 0/28px 28px',
   panel='#fffdf8',side='#fffdf8',sideInk='#2b2a26',sideMuted='#8c887e',sideLine='#e4dfd3',text='#2b2a26',text2='#58554d',muted='#8c887e',line='#e4dfd3',
   accent='#2f5d45',accentSoft='rgba(47,93,69,.12)',hl='#2f5d45',rBtn='4px',rCard='4px',rFloat='8px',
   shCard='none',shFloat='0 1px 0 rgba(0,0,0,.04)',cardBorder='1px solid #e4dfd3',title='"Noto Serif TC",serif',titleW='700',top='transparent'),
 'StyleC':dict(name='方案 C：森林',canvas='#eef2ee',grid='radial-gradient(#c9d4cb 1.2px,transparent 1.4px) 0 0/22px 22px',
   panel='#ffffff',side='#1f3a2d',sideInk='#eef2ee',sideMuted='#9fb5a8',sideLine='#2e4d3e',text='#22302a',text2='#4c5d55',muted='#8a9a92',line='#dfe6e0',
   accent='#448361',accentSoft='rgba(68,131,97,.16)',hl='#d9730d',rBtn='10px',rCard='14px',rFloat='20px',
   shCard='0 2px 4px rgba(20,40,30,.06),0 10px 24px rgba(20,40,30,.10)',shFloat='0 10px 30px rgba(20,40,30,.18)',cardBorder='0',title='inherit',titleW='700',top='transparent'),
}
ICON=lambda d:f'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{d}</svg>'
tools=['<path d="M5 3l14 8-6 2-3 6z"/>','<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M8 10h8M8 14h5"/>','<path d="M6 6h12M12 6v13"/>','<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/>','<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 12 15.5 7M8.5 12l7 5"/>','<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M10 5v14"/>','<path d="M4 6h16M4 12h16M4 18h16"/>','<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/>','<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M9 21h6"/>']
def page(k,o):
    v=';'.join(f'--{a}:{b}' for a,b in [('canvas',o['canvas']),('panel',o['panel']),('side',o['side']),('sideInk',o['sideInk']),('sideMuted',o['sideMuted']),('sideLine',o['sideLine']),('text',o['text']),('text2',o['text2']),('muted',o['muted']),('line',o['line']),('accent',o['accent']),('accentSoft',o['accentSoft']),('hl',o['hl']),('rBtn',o['rBtn']),('rCard',o['rCard']),('rFloat',o['rFloat']),('shCard',o['shCard']),('shFloat',o['shFloat']),('cardBorder',o['cardBorder']),('title',o['title']),('titleW',o['titleW'])])
    tb=''.join(f'<button class="{"on" if i==1 else ""}">{ICON(t)}</button>' for i,t in enumerate(tools))
    lines=''.join(f'<i style="width:{w}%"></i>' for w in [96,100,92,98,88,100,94,60,0,97,100,90,85])
    return f'''<!-- @dsCard group="UI 方案" height=600 width=1000 subtitle="{o['name']}" -->
<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@700&display=swap"><style>
html,body{{margin:0;background:#fff}}
.app{{{v};width:1000px;height:600px;display:grid;grid-template-columns:1fr 290px;grid-template-rows:44px 1fr;font:13px/1.5 -apple-system,BlinkMacSystemFont,"Noto Sans TC","PingFang TC",sans-serif;color:var(--text);overflow:hidden}}
.top{{display:flex;align-items:center;gap:8px;padding:0 14px;background:var(--canvas);color:var(--text2);border-bottom:1px solid var(--line)}}
.top img{{width:20px;height:20px}}.top b{{color:var(--text);font-weight:600}}.top .sp{{flex:1}}
.canvas{{position:relative;background:var(--grid),var(--canvas);overflow:hidden}}
.side{{grid-row:1/3;grid-column:2;background:var(--side);color:var(--sideInk);border-left:1px solid var(--sideLine);padding:12px 14px;display:flex;flex-direction:column;gap:12px}}
.sh{{display:flex;align-items:center;gap:8px;font-weight:600;font-size:14px}}.sh .sp{{flex:1}}
.plus{{width:26px;height:26px;border-radius:var(--rBtn);background:var(--accent);color:#fff;display:grid;place-items:center;font-size:18px;line-height:1}}
.tabs{{display:flex;gap:14px;color:var(--sideMuted);border-bottom:1px solid var(--sideLine);padding-bottom:8px}}.tabs .on{{color:var(--sideInk);font-weight:600;box-shadow:0 10px 0 -8px var(--accent)}}
.lc{{background:var(--panel);color:var(--text);border-radius:var(--rCard);box-shadow:var(--shCard);border:var(--cardBorder);padding:12px 14px;min-height:96px;display:flex;flex-direction:column}}
.lc h4{{margin:0;font:var(--titleW) 14px/1.4 var(--title)}}.lc .sp{{flex:1}}.lc small{{color:var(--muted);font-size:12px}}
.lc .dot{{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--hl);margin-right:6px}}
.doc{{position:absolute;left:60px;top:70px;width:250px;height:330px;background:#fff;border:var(--cardBorder);box-shadow:var(--shCard);padding:22px 22px}}
.lab{{position:absolute;left:60px;top:44px;font:var(--titleW) 13px var(--title);color:var(--text)}}
.doc h5{{margin:0 0 10px;font:var(--titleW) 13px var(--title)}}.doc i{{display:block;height:5px;margin:6px 0;background:#d9d7d2;border-radius:3px}}
.card{{position:absolute;background:var(--panel);border-radius:var(--rCard);box-shadow:var(--shCard);border:var(--cardBorder);padding:12px 14px;width:220px}}
.card h4{{margin:0 0 6px;font:var(--titleW) 14px/1.4 var(--title)}}.card p{{margin:0;color:var(--text2)}}
.c1{{left:400px;top:60px;background:#fbf3db;border-color:#ecd9a2}}
.c2{{left:420px;top:250px;outline:2px solid var(--accent);box-shadow:0 0 0 5px var(--accentSoft),var(--shCard)}}
.h{{position:absolute;width:8px;height:8px;background:#fff;border:1.5px solid var(--accent);border-radius:2px}}
.bar{{position:absolute;left:18px;bottom:16px;display:flex;gap:2px;padding:5px;background:var(--panel);border-radius:var(--rFloat);box-shadow:var(--shFloat);border:var(--cardBorder)}}
.bar button,.zoom button{{all:unset;width:32px;height:32px;display:grid;place-items:center;border-radius:var(--rBtn);color:var(--text2)}}
.bar .on{{background:var(--accentSoft);color:var(--accent)}}
.zoom{{position:absolute;right:16px;bottom:16px;display:flex;align-items:center;gap:4px;padding:5px 8px;background:var(--panel);border-radius:var(--rFloat);box-shadow:var(--shFloat);border:var(--cardBorder);color:var(--text2)}}
svg.link{{position:absolute;left:0;top:0}}
</style></head><body><div class="app">
<div class="top"><img src="{LOGO}" alt=""><span>白板</span><span>/</span><b>我的白板</b><span class="sp"></span><span>⋯</span></div>
<div class="canvas">
<svg class="link" width="710" height="556"><path d="M310 230C360 230 370 300 418 300" fill="none" stroke="var(--muted)" stroke-width="1.5"/><circle cx="418" cy="300" r="3" fill="var(--muted)"/></svg>
<div class="lab">第三章 方法</div>
<div class="doc"><h5>第三章 方法</h5>{lines}</div>
<div class="card c1"><h4>下週三前交初稿</h4><p>先寫第三章，再補文獻回顧。</p></div>
<div class="card c2"><h4>離開家鄉的人為什麼又回來？</h4><p>訪談 12 位返鄉青年，整理出三種回來的理由。</p>
<span class="h" style="left:-5px;top:-5px"></span><span class="h" style="right:-5px;top:-5px"></span><span class="h" style="left:-5px;bottom:-5px"></span><span class="h" style="right:-5px;bottom:-5px"></span></div>
<div class="bar">{tb}</div>
<div class="zoom"><button>−</button><span>25%</span><button>+</button></div>
</div>
<div class="side"><div class="sh"><span>卡片庫</span><span class="sp"></span><span class="plus">+</span></div>
<div class="tabs"><span>清單</span><span class="on">卡片</span><span>篩選</span></div>
<div class="lc"><h4><span class="dot"></span>未命名卡片</h4><span class="sp"></span><small>我的白板・今天 09:53</small></div>
<div class="lc"><h4>下週三前交初稿</h4><span class="sp"></span><small>我的白板・今天 09:45</small></div>
<div class="lc"><h4>離開家鄉的人為什麼又回來？</h4><span class="sp"></span><small>我的白板・昨天 21:10</small></div>
</div></div></body></html>
'''
for k,o in opts.items():
    os.makedirs(os.path.join(ROOT,k),exist_ok=True)
    open(os.path.join(ROOT,k,'preview.html'),'w').write(page(k,o).replace('var(--grid)',o['grid']))
