import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {startServer,attachCorsAndMediaMiddleware} from '../sidecars/anchor_wheel/main.mjs';
import {CdpBridge} from '../sidecars/anchor_wheel/backend/cdp_bridge.mjs';
import {MiniCdp,findBrowserExe,buildIsolatedBrowserArgs,waitForPortFile} from './headless_browser_fixture.mjs';

async function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aw-html-suite-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:170}));
  const work=path.join(root,'project'),pages=path.join(work,'pages'),assets=path.join(work,'assets');
  fs.mkdirSync(pages,{recursive:true});fs.mkdirSync(assets);
  const file=path.join(pages,'demo.html');
  fs.writeFileSync(file,'<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Fixture</title><link rel="stylesheet" href="../assets/demo.css"></head><body><button id="tap">Begin</button><img src="../assets/dot.svg"><script type="module" src="../assets/demo.mjs"></script></body></html>');
  fs.writeFileSync(path.join(assets,'demo.css'),'#tap{position:absolute;left:40px;top:40px;width:220px;height:90px;color:rgb(40,65,90)}');
  fs.writeFileSync(path.join(assets,'dot.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="green"/></svg>');
  fs.writeFileSync(path.join(assets,'words.json'),'{"label":"Changed"}');
  for(const name of ['credentials.production.json','private-key_dev.js','clientSecret-staging.json','config.production.json'])
    fs.writeFileSync(path.join(assets,name),'{"synthetic":true}');
  fs.writeFileSync(path.join(assets,'demo.mjs'),"const words=await (await fetch('../assets/words.json')).json();const img=document.querySelector('img');await img.decode();document.querySelector('#tap').onclick=e=>{e.target.textContent=words.label+' '+img.naturalWidth;console.error('fixture-warning');};parent.postMessage({anchorWheelFixture:'loaded'},'*');");
  const inst=await startServer({port:0,standalone:true,noCdp:true,noUpdateCheck:true,workspaceRoots:[work],dataDir:path.join(root,'data'),brainDir:path.join(root,'synthetic-brain')});
  const base='http://127.0.0.1:'+inst.port;
  const post=async(route,payload)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-Sidecar-Token':inst.authToken},body:JSON.stringify(payload)});
  const bridge=new CdpBridge({...inst,getMediaBaseUrl:()=>base});
  return {root,file,inst,post,base,bridge,work};
}

test('Browser fixture respects Linux CI opt-in gate and requires Chromium when AW_CI_BROWSER=1',()=>{
  const options={platform:'linux',isExecutable:file=>file==='/usr/bin/chromium'};
  assert.equal(findBrowserExe({...options,env:{}}),null);
  assert.equal(findBrowserExe({...options,env:{CI:'true'}}),null);
  assert.equal(findBrowserExe({...options,env:{AW_CI_BROWSER:'1'}}),'/usr/bin/chromium');
  assert.throws(()=>findBrowserExe({...options,env:{AW_CI_BROWSER:'1'},isExecutable:()=>false}),/Install Chromium/);
});

test('HTML mount HTTP / sidecar middleware and isolated RPC: two read paths, one protected prepare',async t=>{
  const {file,inst,post,base,bridge}=await fixture(t);
  try {
    const m=await (await post('/api/html/prepare',{path:file})).json();
    assert.ok(m.ok,JSON.stringify(m));assert.match(m.mountId,/^[a-f0-9]{32}$/i);assert.ok(m.channelNonce);
    const rpc=await bridge._handleRpc({action:'prepareHtmlPreview',path:file});assert.equal(rpc.mountId,m.mountId);
    assert.equal(rpc.mountUrl,base+m.relMountUrl);
    const same=await fetch(rpc.mountUrl,{headers:{Origin:'null'}});assert.equal(same.status,200);
    assert.equal(same.headers.get('access-control-allow-origin'),'*');
    assert.match(same.headers.get('content-security-policy'),/sandbox allow-scripts/);
    assert.doesNotMatch(same.headers.get('content-security-policy'),/allow-same-origin/);
    const m1=http.createServer((_req,res)=>{res.writeHead(404);res.end()});
    attachCorsAndMediaMiddleware(m1,inst.videoService,()=>m1.address().port,null,inst.htmlPreviewService);
    await new Promise(r=>m1.listen(0,'127.0.0.1',r));
    try {
      for(const url of [base,'http://127.0.0.1:'+m1.address().port]){
        const result=await fetch(url+m.relMountUrl,{method:'HEAD',headers:{Origin:'null'}});
        assert.equal(result.status,200);assert.equal(await result.text(),'');assert.equal(result.headers.get('x-content-type-options'),'nosniff');
        assert.equal((await fetch(url+m.relMountUrl,{headers:{Origin:'https://example.invalid'}})).status,403);
        const forbiddenHost=await new Promise((resolve,reject)=>{http.get(url+m.relMountUrl,{headers:{Host:'example.invalid'}},res=>{res.resume();resolve(res.statusCode)}).on('error',reject)});
        assert.equal(forbiddenHost,403);
      }
    } finally {await new Promise(r=>m1.close(r))}
    const assetBase=base+m.relMountUrl.slice(0,m.relMountUrl.lastIndexOf('/pages/')+1)+'assets/';
    assert.equal((await fetch(assetBase+'config.production.json')).status,200);
    for(const fileName of ['credentials.production.json','private-key_dev.js','clientSecret-staging.json'])
      assert.equal((await fetch(assetBase+fileName)).status,403,fileName);
    const unauth=await fetch(base+'/api/html/prepare',{method:'POST',headers:{Origin:'null','Content-Type':'application/json'},body:JSON.stringify({path:file})});assert.equal(unauth.status,403);
    assert.deepEqual(await (await post('/api/html/capture',{path:file})).json(),{ok:false,fallback:true});
    assert.deepEqual(await bridge._handleRpc({action:'captureHtmlViewport',mountId:m.mountId,clip:{x:0,y:0,width:100,height:100}}),{ok:false,fallback:true});
    const card=await (await post('/api/board/card-preview',{path:file})).json();assert.equal(card.itemKind,'html');assert.equal(card.title,'Fixture');
    const board=await (await post('/api/board/resolve',{sourceType:'board'})).json();assert.ok(board.ok);assert.equal(board.items.length,0);
    const nativeBoard=await bridge._handleRpc({action:'getImageBoard',sourceType:'board'});assert.equal(nativeBoard.sourcePath,board.sourcePath);
  } finally {await inst.stop()}
});

test('Real Chromium: HTML interaction, relative module/fetch/image, scaled element and region notes, capture, delivery and persistent history',{timeout:75000},async t=>{
  const exe=findBrowserExe();if(!exe)return t.skip('Chromium not installed');
  const {root,file,inst,base,bridge}=await fixture(t);
  const profile=path.join(root,'browser');
  const child=spawn(exe,buildIsolatedBrowserArgs(exe,profile),{stdio:'ignore',windowsHide:true});
  let cd;
  try {
    const port=await waitForPortFile(profile), targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    const ws=new WebSocket(targets.find(x=>x.type==='page').webSocketDebuggerUrl);await once(ws,'open');
    cd=new MiniCdp(ws);const ev=s=>cd.evalJson(s);
    const wait=async(s)=>{for(let i=0;i<100;i++){if(await ev(s))return;await new Promise(r=>setTimeout(r,50))}throw Error('Timeout: '+s)};
    await cd.send('Page.enable');await cd.send('Page.navigate',{url:base+'/?conversationId=synthetic-preview'});
    await wait('!!window.AnchorWheelHtmlInspector && !!window.sidecar');
    const setup=async()=>ev('('+((file)=>{
      let pane=document.querySelector('#aw-fixture-pane');
      if(!pane){pane=document.createElement('div');pane.id='aw-fixture-pane';pane.style.cssText='position:fixed;left:4px;top:4px;width:420px;height:700px;z-index:999999';document.body.append(pane)}
      if(!window.fixturePageListener){
        window.fixturePageLoads=0;window.fixturePageListener=true;
        window.addEventListener('message',e=>{
          const frame=document.querySelector('#aw-fixture-pane iframe[data-aw-html-frame]');
          if(e.source===frame?.contentWindow && e.origin==='null' && e.data?.anchorWheelFixture==='loaded')window.fixturePageLoads++;
        });
      }
      window.ctl?.destroy();const post=async(url,data)=>(await window.sidecar.fetch(url,{method:'POST',body:JSON.stringify(data)})).json();
      window.act=k=>pane.querySelector('[data-aw-html-act="'+k+'"]').click();
      window.note=s=>{const n=pane.querySelector('[data-aw-html-note]');n.value=s;n.dispatchEvent(new Event('input'));n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))};
      window.ctl=AnchorWheelDocViewer.mountDocumentViewer(pane,{path:file,format:'html',isHtmlDoc:true},{onPrepareHtml:path=>post('/api/html/prepare',{path}),onLoadAnnotations:(path,mediaKind)=>post('/api/media/annotations/load',{path,mediaKind}),onSaveAnnotations:p=>post('/api/media/annotations/save',p),onCaptureHtml:async p=>{window.clipReq=p;return {ok:false,fallback:true}},onSendToAi:async s=>{window.fixturePrompt=s;return {ok:true,mode:'composer'}}});
    }).toString()+')('+JSON.stringify(file)+')');
    await setup();await wait("fixturePageLoads===1 && document.querySelector('.aw-html-inspector')?.dataset.awHtmlReady === '1'");
    const xy=(x,y)=>ev('(()=>{const f=document.querySelector("[data-aw-html-frame]"),r=f.getBoundingClientRect(),z=r.width/f.clientWidth;return {x:r.left+'+x+'*z,y:r.top+'+y+'*z}})()');
    const mouse=async(type,x,y,held=0)=>cd.send('Input.dispatchMouseEvent',{type,...await xy(x,y),button:type==='mouseMoved'?'none':'left',buttons:held,clickCount:type==='mouseMoved'?0:1});
    const click=async()=>{await mouse('mouseMoved',90,70);await mouse('mousePressed',90,70,1);await mouse('mouseReleased',90,70)};
    await click();await wait('window.ctl.getState().errorCount===1');
    await ev(`act('inspect');const sel=document.querySelector('[data-aw-html-viewport]');sel.value='1440';sel.dispatchEvent(new Event('change'))`);
    await wait("document.querySelector('iframe[data-aw-html-frame]').clientWidth===1440");await new Promise(r=>setTimeout(r,200));await click();
    await wait("!!document.querySelector('[data-aw-html-note]')");await ev("note('Button alignment');act('region')");
    await new Promise(r=>setTimeout(r,100));await mouse('mousePressed',25,25,1);await mouse('mouseMoved',180,150,1);await mouse('mouseReleased',180,150);
    await wait("!!document.querySelector('[data-aw-html-note]')");await ev("note('Region spacing');act('undo')");await wait("ctl.getState().pendingCount===1");
    await ev(`act('redo');window.fixtureReloaded=false;
      document.querySelector('#aw-fixture-pane iframe[data-aw-html-frame]').addEventListener('load',()=>window.fixtureReloaded=true,{once:true});
      act('refresh')`);
    await wait("fixtureReloaded && fixturePageLoads>=2 && ctl.getState().ready && ctl.getState().pendingCount===2");
    // The parent, not the iframe, is scrolled. The capture sender must still use viewport pixels.
    const scrolling=await ev(`(() => {
      document.documentElement.style.cssText+=';height:auto;overflow:auto';
      document.body.style.cssText+=';height:auto;min-height:2000px;overflow:visible';
      window.scrollTo(0,318);return window.scrollY;
    })()`);
    assert.ok(scrolling>100,'test must exercise a scrolled parent document');
    await ev("act('send')");await wait("!!window.clipReq && !!window.fixturePrompt && ctl.getState().sentCount===2");
    const out=await ev('({prompt:fixturePrompt,req:clipReq})');assert.match(out.prompt,/Button alignment/);assert.match(out.prompt,/#tap/);assert.match(out.prompt,/Changed 2/);assert.match(out.prompt,/rgb\(40, 65, 90\)/);assert.match(out.prompt,/Region spacing/);
    assert.ok(out.req.clip.width>250&&out.req.clip.width<=421);
    const tree=await cd.send('Page.getFrameTree');const {executionContextId}=await cd.send('Page.createIsolatedWorld',{frameId:tree.frameTree.frame.id,worldName:'fixture-clip-check'});
    assert.ok(out.req.clip.y<100,'sender uses viewport CSS coordinates before parent scroll is applied');
    let screenshotClip=null;
    const session={send:(method,params)=>{
      if(method==='Page.captureScreenshot') screenshotClip=params.clip;
      return cd.send(method,params);
    }};
    const caller={entry:{session,authorized:true,authorizedContextIds:new Set([executionContextId]),docGeneration:1,authGeneration:1},callCtxId:executionContextId,callDocGen:1,callAuthGen:1};
    const shot=await bridge._handleRpc({action:'captureHtmlViewport',...out.req},caller);assert.ok(shot.ok,JSON.stringify(shot));assert.ok(fs.statSync(shot.capturePath).size>100);assert.ok(shot.width<=421);
    assert.equal(screenshotClip.y,Math.ceil(out.req.clip.y)+scrolling,'CDP capture applies the same document scroll exactly once');
    // A second visible preview is mounted to the same URL. Only the frame at the requested clip may be chosen.
    const secondClip=await ev(`(() => {
      const frame=document.querySelector('#aw-fixture-pane iframe[data-aw-html-frame]').cloneNode();
      frame.id='fixture-second-preview';
      frame.style.cssText='position:fixed;left:480px;top:28px;width:240px;height:190px;border:0;z-index:1000000';
      document.body.append(frame);
      const r=frame.getBoundingClientRect();
      return {x:r.left,y:r.top,width:r.width,height:r.height};
    })()`);
    await wait("document.elementFromPoint(600,100)?.id==='fixture-second-preview'");
    const callCapture=clip=>bridge._handleRpc({action:'captureHtmlViewport',...out.req,clip},caller);
    screenshotClip=null;
    const secondShot=await callCapture(secondClip);
    assert.ok(secondShot.ok,JSON.stringify(secondShot));
    assert.equal(screenshotClip.x,secondClip.x);
    assert.equal(secondShot.width,secondClip.width);

    await ev(`(() => {
      const f=document.getElementById('fixture-second-preview');
      f.style.left='26px';
      f.style.top='51px';
    })()`);
    screenshotClip=null;
    assert.deepEqual(await callCapture(out.req.clip),{ok:false,fallback:true},'overlapping matching frames must not be guessed');
    assert.equal(screenshotClip,null,'no screenshot when registered previews overlap');
    await ev(`(() => {
      document.getElementById('fixture-second-preview').remove();
      const layer=document.createElement('div');
      layer.id='fixture-covered-clip';
      layer.style.cssText='position:fixed;left:145px;top:170px;width:180px;height:440px;background:white;z-index:1000001';
      document.body.append(layer);
    })()`);
    assert.deepEqual(await callCapture(out.req.clip),{ok:false,fallback:true},'do not capture a different overlay on top');
    assert.equal(screenshotClip,null,'no screenshot when sampling detects another overlay');
    await ev("document.getElementById('fixture-covered-clip').remove();ctl.flush()");
    await setup();await wait('ctl.getState().sentCount===2');
    const rows=inst.annotationStore.loadForFile(file,{mediaKind:'html'}).record.annotations;
    assert.equal(rows[0].anchors[0].selector,'#tap');
    assert.equal(rows[0].anchors[0].rect.width,220);
    assert.equal(rows[0].anchors[0].viewport.width,1440);
    assert.equal(rows[1].anchors[0].boxKind,'region');
    assert.ok(rows[1].anchors[0].overlappedSelectors.includes('#tap'));
    assert.ok(Math.abs(rows[1].anchors[0].rect.x-25)<6);
    await ev("ctl.destroy();document.getElementById('aw-fixture-pane').remove();document.getElementById('aw-btn-board').click()");
    await wait("document.querySelector('#aw-reader .aw-bd-root')?.dataset.bdItems === '0'");
    await cd.send('Page.navigate',{url:base+'/?conversationId=file-entry&file='+encodeURIComponent(file)});
    await wait("document.querySelector('#aw-reader .aw-html-inspector')?.dataset.awHtmlReady === '1'");
    await ev(`document.querySelector('#aw-reader [data-aw-html-act=raw]').click()`);
    await wait(`!document.querySelector('#aw-reader .aw-html-inspector') && document.querySelector('#aw-reader').textContent.includes('<title>Fixture')`);
  } finally {
    cd?.close(); if(child.exitCode===null){const closed=once(child,'close');child.kill();await closed}
    await inst.stop();
  }
});
