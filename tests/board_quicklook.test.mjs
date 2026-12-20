import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { findBrowserExe, buildIsolatedBrowserArgs, waitForPortFile, MiniCdp } from './headless_browser_fixture.mjs';

const shared = fileURLToPath(new URL('../sidecars/anchor_wheel/shared/', import.meta.url));
const assets = ['review_annot_core.js','doc_viewer.js','html_inspector.js','image_board.js','review_styles.css'];
const mountId = 'b'.repeat(32);
const htmlPath = '/api/html/mount/'+mountId+'/view.html';

// An isolated browser exercises the shipping widgets. Only sidecar data and the
// composer are fixtures: never access an active conversation or a user's files.
async function exerciseBoard(mountId, htmlPath) {
  const check = (ok, label) => { if (!ok) throw Error(label); };
  const until = async (fn,label) => {
    const end = performance.now()+6500;
    while (!fn()) { if(performance.now()>end) throw Error(label); await new Promise(r=>setTimeout(r,35)); }
  };
  const names = [['hero.png','image'],['script.js','code'],['view.html','html'],['song.mp3','audio'],
    ['notes.md','markdown'],['files','directory'],['sample.pdf','pdf'],['movie.mp4','video']];
  const bitmap = document.createElement('canvas'); bitmap.width=48; bitmap.height=32;
  const cx = bitmap.getContext('2d');cx.fillStyle='#618977';cx.fillRect(0,0,48,32);
  const px = bitmap.toDataURL('image/png');
  function item(p) {
    const name=p.split('/').pop(), kind=names.find(x=>x[0]===name)?.[1]||'file';
    return {key:p,path:p,name,itemKind:kind,isDirectory:kind==='directory',rawUrl:kind==='image'?px:''};
  }
  let sent='',capture='', result=undefined, throwOnce=false;
  const c=AnchorWheelImageBoard.mountImageBoard(document.querySelector('main'),{
    renderer:'canvas2d',initialData:{ok:true,sourcePath:'aw-board://test',sourceType:'board',items:[]},
    onResolveItem:async p=>({ok:true,items:[item(p)]}),
    onCardPreview:async p=>({ok:true,title:item(p).name,summary:'文件预览',peaks:[0,.3,.6,1,.7],
      dataUrl:item(p).itemKind==='video'?px:'',lines:['本地文件'],entries:[item('/work/script.js')]}),
    onReadFile:async p=>p.endsWith('.html')?{ok:true,text:'<!doctype html>\n<p id="source-only">Local source</p>'}:{ok:true,text:'line 1\nline 2'},
    onPrepareHtml:async()=>({ok:true,mountId,channelNonce:'a'.repeat(32),entryRelPath:'view.html',mountUrl:location.origin+htmlPath}),
    onRenderDoc:async p=>({format:'markdown',path:p,title:'工作记录',sections:[{title:'正文',text:'实测文稿'}]}),
    onSearchConversationFiles:async()=>({items:[item('/work/script.js')]}),
    onSaveCapture:async p=>{capture=p.imageBase64;return{ok:true,capturePath:'qa/capture.png'};},
    onSendToAi:async t=>{sent=t;if(throwOnce)throw Error('fixture failure');return result;},
  });
  try {
    check(await c.ready && c.getState().itemCount===0,'empty board');
    await c.dropPathsAt(names.map(([n])=>'/work/'+n));
    await until(()=>c.getState().loadedFullCount===8,'all eight textures loaded');
    const app=document.querySelector('main'),stage=app.querySelector('.aw-bd-stage');
    c.runCommand('fit');
    await new Promise(r=>setTimeout(r,420));
    const k='/work/script.js', b=c.getItemRect(k), pos=c.getState(), stageRect=stage.getBoundingClientRect();
    const x=stageRect.left+pos.panX+(b.x+b.w/2)*pos.zoom, y=stageRect.top+pos.panY+(b.y+b.h/2)*pos.zoom;
    stage.dispatchEvent(new MouseEvent('dblclick',{clientX:x,clientY:y,bubbles:true}));
    await until(()=>app.querySelectorAll('.aw-bd-file-lines li').length===2,'double-click opens numbered code');
    const esc=()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    esc();check(!c.getState().quickLookPath && pos.zoom===c.getState().zoom,'escape preserves camera');
    c.selectKeys(['/work/notes.md']);
    for(const type of ['keydown','keyup'])app.dispatchEvent(new KeyboardEvent(type,{key:' ',code:'Space',bubbles:true}));
    await until(()=>!!app.querySelector('.aw-bd-quick .aw-doc-viewer'),'Space opens real document viewer');
    esc();await c.openQuickLook('/work/view.html');
    await until(()=>!!app.querySelector('.aw-bd-quick .aw-html-inspector iframe')?.src,'real HTML inspector');
    const docFrame=app.querySelector('.aw-bd-quick .aw-html-inspector iframe');
    app.querySelector('[data-aw-html-act="raw"]').click();
    const sourceSelector='[data-bd-role="quick-source"]';
    await until(()=>app.querySelectorAll(sourceSelector+' li').length===2,'HTML source displayed with line numbers');
    check(app.querySelector(sourceSelector).textContent.includes('<p id="source-only">Local source</p>')&&!app.querySelector('#source-only'),'HTML source shown as plain text');
    [...app.querySelectorAll('.aw-bd-quick-bar button')].find(b=>b.textContent==='返回网页预览').click();
    await until(()=>app.querySelector(sourceSelector).hidden&&app.querySelector('.aw-bd-quick .aw-html-inspector iframe')===docFrame,'return to the same live preview');
    app.querySelector('[data-aw-html-act="raw"]').click();
    await until(()=>!app.querySelector(sourceSelector).hidden,'reopen source');
    esc();check(!c.getState().quickLookPath&&pos.zoom===c.getState().zoom&&pos.panX===c.getState().panX&&pos.panY===c.getState().panY,'Esc from source preserves board view');
    c.selectKeys(['/work/view.html']);await c.toggleLiveCard('/work/view.html');
    const iframe=app.querySelector('.aw-bd-live iframe');
    check(iframe?.sandbox.contains('allow-scripts')&&!iframe.sandbox.contains('allow-same-origin'),'live frame is opaque');
    await c.toggleLiveCard('/work/view.html');
    c.openCommandPalette({prefill:'script',search:true,center:true});
    await until(()=>app.querySelector('.aw-bd-cmd-row')?.textContent.includes('script.js'),'dialog file results');
    c.closeCommandPalette();c.selectKeys([k]);
    c.addDraftShape({id:'one',type:'rect',x1:b.x+8,y1:b.y+8,x2:b.x+b.w-8,y2:b.y+b.h-8,color:'#e15447'});
    c.setAnnotMode(true);
    const note=app.querySelector('.aw-bd-note-input');note.value='请核对这一段';
    for (const denied of [undefined,false,{},{ok:false},{ok:1}]) {
      result=denied;
      check((await c.sendPendingToAi()).ok===false,'invalid ack did not send');
      const state=c.getState();
      check(state.pendingCount===1 && state.sentCount===0 && state.annotSendStatus==='failed','held pending as retry');
      check(!app.querySelector('[data-bd-role="annot-send-status"]').hidden && app.querySelector('[data-bd-role="send-label"]').textContent.includes('重试发送'),'visible retry');
    }
    throwOnce=true;
    check((await c.sendPendingToAi()).ok===false && c.getState().pendingCount===1,'thrown ack failure');
    throwOnce=false;result={ok:true,mode:'clipboard'};
    check((await c.sendPendingToAi()).ok===true,'confirmed fallback delivered');
    check(app.querySelector('[data-bd-role="annot-send-status"]').hidden && c.getState().annotSendStatus==='idle','retry cleared');
    check(/^data:image\/\w+;base64,/.test(capture),'composite capture');
    check(sent.includes('涉及文件')&&sent.includes('script.js')&&sent.includes('qa/capture.png')&&sent.includes('请核对这一段'),'typed file feedback and capture path');
    return {cards:c.getState().itemCount,sent:c.getState().sentCount};
  }finally{c.destroy();}
}

test('Universal board: mixed card textures, double-click/Space QuickLook, live HTML, conversation search and capture', {timeout:45000}, async t=>{
  const exe=findBrowserExe();
  if(!exe){t.skip('No Chromium installed');return;}
  const server=http.createServer((req,res)=>{
    const name=(req.url||'').slice(1);
    if(!name){res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><meta charset=utf-8><link rel=stylesheet href=/review_styles.css><style>html,body,main{height:100%;margin:0}</style><main></main>'+assets.filter(x=>x.endsWith('.js')).map(x=>'<script src="/'+x+'"></script>').join(''));}
    else if(assets.includes(name)){res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':'text/css');res.end(fs.readFileSync(path.join(shared,name)));}
    else if(req.url===htmlPath){res.setHeader('Content-Type','text/html');res.end('<title>Local page</title><button>Read</button>');}
    else {res.statusCode=204;res.end();}
  });
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'aw-board-look-'));
  let browser,cdp;
  try{
    await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
    const base='http://127.0.0.1:'+server.address().port;
    browser=spawn(exe,buildIsolatedBrowserArgs(exe,profile),{windowsHide:true,stdio:'ignore'});
    const port=await waitForPortFile(profile);
    const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);
    await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});cdp=new MiniCdp(ws);
    await cdp.send('Page.enable');await cdp.send('Runtime.enable');await cdp.send('Page.navigate',{url:base});
    const end=Date.now()+6000;
    while(!await cdp.evalJson('typeof window.AnchorWheelImageBoard==="object"')){assert.ok(Date.now()<end,'board module loaded');await new Promise(r=>setTimeout(r,40));}
    const result=await cdp.evalJson('('+exerciseBoard.toString()+')('+JSON.stringify(mountId)+','+JSON.stringify(htmlPath)+')');
    assert.deepEqual(result,{cards:8,sent:1});assert.deepEqual(cdp.errors,[]);
  }finally{
    cdp?.close();if(browser && browser.exitCode===null){const stopped=once(browser,'exit').catch(()=>{});browser.kill();await stopped;}
    await new Promise(r=>server.close(r));
    // Only remove the unique profile created by this test.
    const actual=fs.realpathSync(profile);
    if(path.dirname(actual)===fs.realpathSync(os.tmpdir())&&path.basename(actual).startsWith('aw-board-look-'))fs.rmSync(actual,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
