import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { resolveSafeReadPath, resolveSafeDirPath, isSensitiveFilePath, normalizeFilePath } from './security.mjs';
import { decodeBuffer } from './encoding.mjs';

// Mount IDs are bearer capabilities, deliberately unrelated to the privileged API token.
// Only an authenticated prepare route may call prepareHtmlPreview, with roots from host state.
const PREFIX = '/api/html/mount/';
const MAX_HTML = 8 * 1024 * 1024;
const htmlExt = new Set(['.html','.htm','.xhtml']);
const types = new Map(Object.entries({
  html:'text/html', htm:'text/html', xhtml:'application/xhtml+xml', css:'text/css', js:'text/javascript',
  mjs:'text/javascript', json:'application/json', svg:'image/svg+xml', png:'image/png', jpg:'image/jpeg',
  jpeg:'image/jpeg', webp:'image/webp', avif:'image/avif', gif:'image/gif', ico:'image/x-icon', bmp:'image/bmp',
  woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf', otf:'font/otf', mp4:'video/mp4', webm:'video/webm',
  mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', m4a:'audio/mp4', flac:'audio/flac', vtt:'text/vtt'
}));
const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::[1-9]\d{0,4})?$/i;
function trustedOrigin(origin) {
  return origin === undefined || origin === 'null' ||
    /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[1-9]\d{0,4})?$/i.test(origin) ||
    /^(?:vscode-file:\/\/vscode-app(?::\d+)?|(?:vscode-webview|antigravity(?:-ide)?|app):\/\/[a-z0-9._:-]+)$/i.test(origin);
}
function inside(root, target) {
  const rel = path.relative(root,target);
  return rel !== '..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel);
}
// Mounts make local assets available to the inspected document. Deny conventional
// secret-bearing names even if the stem has an environment or project qualifier
// and the extension itself (for example .json or .js) is normally safe to serve.
// An ordinary config filename is not on this list; no file contents are inspected.
const MOUNT_CREDENTIAL_STEM =
  /(?:^|[._ -])(?:credentials?|secrets?|tokens?|cookies?|(?:api|private|master|signing)[._ -]?keys?|privkeys?|private[._ -]?vault|client[._ -]?secrets?|service[._ -]?accounts?(?:[._ -]?keys?)?|firebase[._ -]adminsdk|kubeconfig)(?=[._ -]|$)/i;
function unsafeSegment(seg) {
  // Win32 ADS, device names, aliasing dots/spaces, hidden config folders, encoded
  // separators and ambiguous second URL decoding are not static asset names.
  return !seg || /^[.]/.test(seg) || /[\\/:?#\x00-\x1f\x7f]/.test(seg) || /[. ]$/.test(seg) ||
    /%[0-9a-f]{2}/i.test(seg) || /^(?:con|nul|aux|prn|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(seg) ||
    /^(?:auth|oauth|appsettings)(?:\.|$)/i.test(seg) || MOUNT_CREDENTIAL_STEM.test(seg) ||
    isSensitiveFilePath(seg);
}
function dirIsNarrow(dir) {
  return ![path.parse(dir).root,os.homedir(),os.tmpdir()].some(broad=>!path.relative(broad,dir));
}
function validRelative(root, target) {
  return inside(root,target) && path.relative(root,target).split(path.sep).every(s=>!unsafeSegment(s));
}
function openVerified(filePath, believed) {
  const fd = fs.openSync(filePath,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    const st=fs.fstatSync(fd);
    if (!st.isFile() || st.dev!==believed.dev || st.ino!==believed.ino || st.size!==believed.size)
      throw Error('文件已变化，请刷新。');
    return fd;
  } catch (err) { fs.closeSync(fd); throw err; }
}
function readHtmlFd(fd,size) {
  if (size>MAX_HTML) throw Error('网页超过 8 MiB，请选择更小的文件。');
  // Bound the read even if a writer appends after fstat.
  const buf=Buffer.alloc(size);
  let offset=0, n;
  while (offset<size && (n=fs.readSync(fd,buf,offset,size-offset,offset))) offset+=n;
  const data=buf.subarray(0,offset);
  try { return new TextDecoder('utf-8',{fatal:true}).decode(data); }
  catch { return decodeBuffer(data).text; }
}
function titleOf(text, filePath) {
  const head=text.slice(0,256*1024),start=/<title(?=[\s>])[^<>]*>/i.exec(head);
  const after=start?head.slice(start.index+start[0].length):'';
  const end=/<\/title\s*>/i.exec(after);
  const t=end?after.slice(0,Math.min(end.index,2048)):'';
  return (t||path.basename(filePath)).replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot|apos);/g,m=>({
    '&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"
  })[m]).replace(/\s+/g,' ').trim().slice(0,240);
}
export function htmlFileSummary(filePath,stat) {
  const fd=openVerified(filePath,stat);
  try {
    const text=readHtmlFd(fd,stat.size);
    let lineCount=1;
    for(let i=0;i<text.length;i++) if(text[i]==='\n' || (text[i]==='\r'&&text[i+1]!=='\n')) lineCount++;
    return {title:titleOf(text,filePath),lineCount};
  } finally {fs.closeSync(fd);}
}
function badgeHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Cross-Origin-Resource-Policy','cross-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()');
  res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
}
function fail(res,status,head=false) {
  res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8'});
  res.end(head?undefined:({400:'请求无效',403:'不允许访问',404:'未找到预览文件',405:'预览仅支持读取',413:'网页太大',416:'范围无效'})[status]||'读取失败');
}
export class HtmlPreviewService {
  #mounts = new Map();
  #last(id, m) {this.#mounts.delete(id); this.#mounts.set(id,m);}
  lookupMount(id) {const m=this.#mounts.get(id);return m?{...m}:null;}
  prepareHtmlPreview(rawPath, {workspaceRoots=[], mediaBaseUrl=''}={}) {
    if (typeof rawPath!=='string' || rawPath.length>8192 || /[\0-\x1f]/.test(rawPath) ||
        /^(?:file:\/+)?[\\/]{2}[?.][\\/]/i.test(rawPath)) return {ok:false,error:'请选择本地网页文件。'};
    const selected=normalizeFilePath(rawPath);
    if (unsafeSegment(path.basename(selected))) return {ok:false,error:'请选择普通网页文件。'};
    const safe=resolveSafeReadPath(rawPath);
    if (!safe.ok || !htmlExt.has(path.extname(safe.filePath).toLowerCase()) || safe.stat.size>MAX_HTML)
      return {ok:false,error:'请选择可读取的本地 HTML 网页（不超过 8 MiB）。'};
    const file=safe.filePath;
    const known=(Array.isArray(workspaceRoots)?workspaceRoots:[]).filter(s=>typeof s==='string').slice(0,128);
    // A link selected inside a project must not silently widen this mount to another
    // directory or to the target file's siblings outside that user-selected project.
    const rootChoices=[];
    for(const rawRoot of known) {
      const r=resolveSafeDirPath(rawRoot);
      if(!r.ok||!dirIsNarrow(r.dirPath))continue;
      if(inside(normalizeFilePath(rawRoot),selected)&&!inside(r.dirPath,file))
        return {ok:false,error:'网页的位置超出了当前项目文件夹。'};
      if(inside(r.dirPath,file))rootChoices.push(r.dirPath);
    }
    const localDir=resolveSafeDirPath(path.dirname(selected));
    const rootDir=rootChoices.sort((a,b)=>b.length-a.length)[0]||(localDir.ok?localDir.dirPath:'');
    if(!rootDir || !dirIsNarrow(rootDir) || !validRelative(rootDir,file)) return {ok:false,error:'请将网页放在普通项目文件夹内。'};
    let base='';
    if (mediaBaseUrl) {
      try {
        const u=new URL(mediaBaseUrl);
        if ((u.protocol!=='http:' && u.protocol!=='https:')||!localHost.test(u.host)||u.username||u.password) throw Error();
        base=u.origin;
      } catch {return {ok:false,error:'预览服务必须使用本机地址。'};}
    }
    let title;
    try {title=htmlFileSummary(file,safe.stat).title;} catch {return {ok:false,error:'无法读取网页，请刷新。'};}
    let m;
    for(const rec of this.#mounts.values()) if(rec.filePath===file&&rec.rootDir===rootDir) {m=rec;break;}
    if(!m) {
      const mountId=randomBytes(16).toString('hex');
      m={mountId,channelNonce:randomBytes(16).toString('hex'), rootDir,filePath:file,
        entryRelPath:path.relative(rootDir,file).split(path.sep).join('/')};
    }
    this.#last(m.mountId,m);
    while(this.#mounts.size>64) this.#mounts.delete(this.#mounts.keys().next().value);
    const relMountUrl=PREFIX+m.mountId+'/'+m.entryRelPath.split('/').map(encodeURIComponent).join('/');
    return {ok:true,...m,relMountUrl,mountUrl:base+relMountUrl,title};
  }
  handleMount(req,res) {
    const raw=(req.url||'').split('?')[0];
    if(!raw.startsWith(PREFIX)) return false;
    badgeHeaders(res);
    const head=req.method==='HEAD';
    const peer=req.socket?.remoteAddress;
    if((peer&&!/^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/i.test(peer)) ||
        !localHost.test(req.headers.host||'') || Number(/\]?:([0-9]+)$/.exec(req.headers.host||'')?.[1]||0)>65535 ||
        !trustedOrigin(req.headers.origin)) {fail(res,403,head);return true;}
    if(req.headers['service-worker']) {fail(res,403,head);return true;}
    if(!head&&req.method!=='GET'){res.setHeader('Allow','GET, HEAD');fail(res,405);return true;}
    const [id,...encoded]=raw.slice(PREFIX.length).split('/');
    const m=this.#mounts.get(id);
    if(!m){fail(res,404,head);return true;}
    let parts;
    try {parts=encoded.map(decodeURIComponent);} catch {fail(res,400,head);return true;}
    if(parts.length>128 || raw.length>8192 || parts.some(unsafeSegment)){fail(res,403,head);return true;}
    const abs=path.join(m.rootDir,...parts), ext=path.extname(abs).toLowerCase();
    const mime=types.get(ext.slice(1));
    if(!mime || !validRelative(m.rootDir,abs)){fail(res,403,head);return true;}
    const safe=resolveSafeReadPath(abs);
    if(!safe.ok || !validRelative(m.rootDir,safe.filePath) || path.extname(safe.filePath).toLowerCase()!==ext ||
       !inside(m.rootDir,normalizeFilePath(abs))) {fail(res,403,head);return true;}
    if(req.headers['sec-fetch-dest']==='document'){fail(res,403,head);return true;}
    this.#last(id,m);
    let fd;
    try {
      fd=openVerified(safe.filePath,safe.stat);
      if(htmlExt.has(ext)) {
        if(safe.stat.size>MAX_HTML){fail(res,413,head);return true;}
        const scope='http'+(req.socket?.encrypted?'s':'')+'://'+req.headers.host+PREFIX+id+'/';
        res.setHeader('Content-Security-Policy',[
          "sandbox allow-scripts allow-forms allow-modals allow-downloads allow-popups", "default-src 'none'",
          "object-src 'none'", "worker-src 'none'","frame-src 'none'",
          'base-uri '+scope,'form-action '+scope,"script-src 'unsafe-inline' "+scope,
          "style-src 'unsafe-inline' "+scope,'font-src data: '+scope,'media-src blob: '+scope,
          'img-src data: blob: '+scope,'connect-src '+scope
        ].join('; '));
        const html=inject(readHtmlFd(fd,safe.stat.size),m.channelNonce,parts.join('/'),ext==='.xhtml');
        res.writeHead(200,{'Content-Type':mime+'; charset=utf-8','Content-Length':Buffer.byteLength(html)});
        res.end(head?undefined:html);
      } else {
        let start=0,end=safe.stat.size-1,status=200;
        if(req.headers.range) {
          const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
          if(!match || !Number.isSafeInteger(start=Number(match[1])) ||
              !Number.isSafeInteger(end=match[2]?Math.min(Number(match[2]),end):end) || start>end) {
            res.setHeader('Content-Range','bytes */'+safe.stat.size);fail(res,416,head);return true;
          }
          res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+safe.stat.size);status=206;
        }
        res.writeHead(status,{'Content-Type':mime,'Accept-Ranges':'bytes','Content-Length':end-start+1});
        if(head||end<start) res.end();
        else {
          const stream=fs.createReadStream(null,{fd,start,end,autoClose:true});
          fd=undefined;
          stream.once('error',()=>res.destroy());
          res.once('close',()=>stream.destroy());
          stream.pipe(res);
        }
      }
    } catch {
      if(!res.headersSent) fail(res,404,head); else res.destroy();
    } finally { if(fd!==undefined) fs.closeSync(fd); }
    return true;
  }
}

// Deliberately self-contained: this function is serialized into each sandboxed document.
// Its inputs are JSON string literals, never markup assembled from a picked element.
function inspectorBridge(nonce,pageSubPath) {
  'use strict';
  const source='anchor-wheel-html';
  if(parent===window) return;
  const sensitive='input,textarea,select,option,[contenteditable]:not([contenteditable="false"]),[type="password"],[autocomplete^="cc-"]';
  const styles=['display','position','fontSize','color','backgroundColor','padding','margin','borderRadius','overflow','zIndex','opacity'];
  const clamp=(v,low,high)=>Math.max(low,Math.min(high,v));
  const small=(v,max)=>typeof v==='string'?v.replace(/[\x00-\x1f]/g,' ').trim().slice(0,max):'';
  const create=t=>document.createElementNS('http://www.w3.org/1999/xhtml',t);
  function fallbackStorage() {
    const map=new Map();
    const api=Object.assign(Object.create(null),{
      key:n=>[...map.keys()][n]??null, setItem(k,v){map.set(String(k),String(v));},
      getItem:k=>map.get(String(k))??null, removeItem(k){map.delete(String(k));}, clear(){map.clear();}
    });
    return new Proxy(api,{
      get:(obj,k)=>k==='length'?map.size:Object.hasOwn(obj,k)?obj[k]:map.get(k),
      set:(_,k,v)=>{if(typeof k==='string')map.set(k,String(v));return true;},
      deleteProperty:(_,k)=>{map.delete(k);return true;},
      ownKeys:()=>[...map.keys()],
      getOwnPropertyDescriptor:(_,k)=>map.has(k)?{enumerable:true,configurable:true,value:map.get(k)}:undefined
    });
  }
  for(const name of ['localStorage','sessionStorage']) {
    try {void window[name].length;} catch {
      try {Object.defineProperty(window,name,{value:fallbackStorage(),configurable:true});} catch {}
    }
  }
  let port=null, mode='interact', color='#f55352', host,shadow,outline,label,region,pinsLayer,freezeStyle;
  const logPrefix=crypto.getRandomValues(new Uint32Array(2)).join('-');
  let drag=null, raf=0, hovered=null, numbering=[], focusId='', auditCount=0;
  const diagnostics=[];
  function post(type,payload) {
    if(!port)return;
    try {port.postMessage({source,channelNonce:nonce,type,payload});} catch {}
  }
  function logIssue(kind,text) {
    if(auditCount>=30) return;
    // Do not stringify objects, stacks, URLs/query strings or input values. Log only an
    // already printable message, with recognisable secret fields and mount capabilities redacted.
    let message=small(text,600).replace(/(?:https?|file):\/\/\S+/gi,'[地址]')
      .replace(/(?:token|bearer|password|secret|api[-_]?key|authorization|cookie)(?:\s*[:=]\s*|\s+)\S+/gi,'[已隐藏]')
      .replace(/[a-f0-9]{32,}|sk-[\w-]{8,}/gi,'[已隐藏]');
    for(const field of Array.from(document.querySelectorAll('input:not([type="button"]),textarea,select,[contenteditable="true"]')).slice(0,100)) {
      const val=field.isContentEditable?field.textContent:field.value;
      if(typeof val==='string'&&val.length>0&&message.includes(val)) message=message.split(val).join('[已隐藏]');
    }
    if(!message)message='页面报告了错误';
    const issue={id:logPrefix+'-'+(++auditCount),kind,message,pageSubPath};
    diagnostics.push(issue);post('error',issue);
  }
  addEventListener('error',e=>logIssue('error',e.message||'页面资源未能加载'),true);
  addEventListener('unhandledrejection',e=>logIssue('unhandledrejection',typeof e.reason==='string'?e.reason:e.reason instanceof Error?e.reason.message:'异步操作失败'));
  try {
    const original=console.error.bind(console);
    console.error=(...args)=>{try {logIssue('console.error',args.find(v=>typeof v==='string')||'控制台报告了错误');}finally{original(...args);}};
  } catch {}
  function isEditable(el){return !!el?.closest?.(sensitive);}
  function safelyQuery(s){if(!s||s.length>768)return null;try{return document.querySelector(s);}catch{return null;}}
  function unique(s,el){try {const q=document.querySelectorAll(s);return q.length===1&&q[0]===el;}catch{return false;}}
  const esc=s=>CSS.escape(String(s));
  function selector(el) {
    if(!el?.tagName)return '';
    const parts=[];let node=el;
    for(let i=0;node&&i<15;i++,node=node.parentElement) {
      let piece=node.localName;
      const tid=node.getAttribute('data-testid');
      if(node.id&&node.id.length<120&&unique('#'+esc(node.id),node)) {
        parts.unshift('#'+esc(node.id));break;
      }
      if(tid&&tid.length<120&&unique('[data-testid='+esc(tid)+']',node)) {
        parts.unshift('[data-testid='+esc(tid)+']');break;
      }
      const classes=Array.from(node.classList||[]).filter(x=>x.length<=60&&!/[\da-f]{12,}/i.test(x)).slice(0,2);
      const semantic=piece+classes.map(x=>'.'+esc(x)).join('');
      if(classes.length&&unique(semantic,node)){parts.unshift(semantic);break;}
      const p=node.parentElement;
      if(!p){parts.unshift(piece);break;}
      if(classes.length && [...p.children].filter(c=>c.matches(semantic)).length===1)piece=semantic;
      else {
        let n=1;for(let prev=node.previousElementSibling;prev;prev=prev.previousElementSibling)if(prev.localName===node.localName)n++;
        piece+=':nth-of-type('+n+')';
      }
      parts.unshift(piece);
    }
    return small(parts.join(' > '),768);
  }
  function geom(b) {
    const round=v=>Math.round(v*100)/100;
    const vr={x:round(b.x),y:round(b.y),width:round(b.width),height:round(b.height)};
    return {pageSubPath,viewportRect:vr,rect:{...vr,x:round(b.x+scrollX),y:round(b.y+scrollY)},
      ratioRect:{x:b.x/Math.max(1,innerWidth),y:b.y/Math.max(1,innerHeight),width:b.width/Math.max(1,innerWidth),height:b.height/Math.max(1,innerHeight)},
      viewport:{width:innerWidth,height:innerHeight},scroll:{x:scrollX,y:scrollY}};
  }
  function snap(el) {
    const tag=el.localName, privateText=isEditable(el)||el.querySelector(sensitive)||['script','style','template'].includes(tag);
    const textSnippet=privateText?'':small(el.innerText??el.textContent,120);
    const cid=small(el.id,120),classList=[...el.classList].slice(0,16).map(x=>small(x,100));
    const ariaLabel=isEditable(el)?'':small(el.getAttribute('aria-label'),120);
    const role=small(el.getAttribute('role'),64),testId=small(el.getAttribute('data-testid'),120);
    const escMarkup=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
    const attrs=[['id',cid],['class',classList.join(' ')],['role',role],['aria-label',ariaLabel],['data-testid',testId]];
    const outerSnippet=('<'+tag+attrs.filter(a=>a[1]).map(a=>' '+a[0]+'="'+escMarkup(a[1])+'"').join('')+'>'+escMarkup(textSnippet)).slice(0,200);
    const cs=getComputedStyle(el),computedStyle={};
    for(const key of styles)computedStyle[key]=small(cs[key],100);
    return {boxKind:'element',selector:selector(el),tagName:tag,elementId:cid,id:cid,classList,ariaLabel,role,testId,
      textSnippet,outerSnippet,computedStyle,...geom(el.getBoundingClientRect())};
  }
  function overlay() {
    if(host?.isConnected) return;
    host=create('div');host.setAttribute('data-aw-inspector-overlay','');
    host.setAttribute('aria-hidden','true');
    host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;display:block!important;pointer-events:none!important;z-index:2147483647!important;contain:strict!important';
    shadow=host.attachShadow({mode:'closed'});
    const css=create('style');
    css.textContent='*{box-sizing:border-box;pointer-events:none} .box,.tag,.pin,.pin-box{position:absolute}.box{border:2px solid var(--color,#ef5252);box-shadow:0 0 0 1px #151515}.pin-box{border:1.5px solid var(--color,#ef5252);border-radius:3px;background:color-mix(in srgb,var(--color,#ef5252) 10%,transparent)}.region{background:rgba(232,65,55,.12)}.tag,.pin{font:600 11px/16px system-ui,sans-serif;color:#fff;background:#1e2126;border:1px solid rgba(255,255,255,.88);border-radius:4px;padding:1px 5px;box-shadow:0 2px 6px rgba(0,0,0,.28)}.pin{border-left:3.5px solid var(--color,#ef5252)}.pulse{outline:3px solid #ffd96e;box-shadow:0 0 0 6px #70410088}';
    shadow.append(css);
    const add=(cls)=>{const n=create('div');n.className=cls;shadow.append(n);return n;};
    outline=add('box');region=add('box region');label=add('tag');pinsLayer=add('pins');
    css.textContent+='@keyframes aw-pin-focus{50%{box-shadow:0 0 0 10px #ffbd4c77}}.pulse{animation:aw-pin-focus .7s ease-in-out 2}';
    outline.hidden=label.hidden=region.hidden=true;
    document.documentElement.append(host);draw();
  }
  function box(node,rect) {
    node.style.left=rect.x+'px';node.style.top=rect.y+'px';node.style.width=rect.width+'px';node.style.height=rect.height+'px';
  }
  function draw(){
    if(!shadow)return;
    const target=mode==='inspect_pick'&&hovered?.isConnected?hovered:null;
    outline.hidden=label.hidden=!target;
    if(target){
      const r=target.getBoundingClientRect();
      box(outline,r);outline.style.setProperty('--color',color);
      label.textContent='<'+target.localName+'>'+ (target.id?'#'+small(target.id,35):'')+
        [...target.classList].slice(0,2).map(x=>'.'+small(x,25)).join('')+' · '+Math.round(r.width)+'×'+Math.round(r.height);
      label.style.left=clamp(r.x,0,Math.max(0,innerWidth-180))+'px';label.style.top=clamp(r.y>25?r.y-24:r.y+2,0,Math.max(0,innerHeight-23))+'px';
    }
    region.hidden=!drag;
    if(drag){box(region,dragRect());region.style.setProperty('--color',color);}
    const fragment=document.createDocumentFragment();
    for(const p of numbering){
      const a=p.anchor||p;
      if(a.pageSubPath && a.pageSubPath!==pageSubPath)continue;
      const el=a.boxKind==='region'?null:safelyQuery(a.selector);
      const r=el?.getBoundingClientRect() || (a.rect?{x:a.rect.x-scrollX,y:a.rect.y-scrollY,width:a.rect.width,height:a.rect.height}:null);
      if(!r||!Number.isFinite(r.x)||!Number.isFinite(r.y)||r.x>innerWidth||r.y>innerHeight||r.x+r.width<0||r.y+r.height<0)continue;
      const pBox=create('div');pBox.className='pin-box';
      box(pBox,{x:clamp(r.x,0,innerWidth),y:clamp(r.y,0,innerHeight),width:Math.max(4,Math.min(r.width,innerWidth-Math.max(0,r.x))),height:Math.max(4,Math.min(r.height,innerHeight-Math.max(0,r.y)))});
      const pin=create('div');pin.className='pin'+(p.id===focusId?' pulse':'');
      pin.textContent='#'+Math.max(1,Math.min(100000,Number(p.seq)||1));
      const pinTop=r.y>=20?r.y-18:r.y+2;
      pin.style.left=clamp(r.x,2,Math.max(2,innerWidth-36))+'px';pin.style.top=clamp(pinTop,2,Math.max(2,innerHeight-20))+'px';
      if(/^#[0-9a-f]{3,8}$/i.test(p.color)){pin.style.setProperty('--color',p.color);pBox.style.setProperty('--color',p.color);}
      fragment.append(pBox,pin);
    }
    pinsLayer.replaceChildren(fragment);
  }
  function schedule(){if(!raf)raf=requestAnimationFrame(()=>{raf=0;draw();});}
  function dragRect(){
    const [x1,y1,x2,y2]=drag;
    return {x:Math.min(x1,x2),y:Math.min(y1,y2),width:Math.abs(x2-x1),height:Math.abs(y2-y1)};
  }
  function neighbors(b){
    const hit=[],seen=new Set();
    const walker=document.createTreeWalker(document.body||document.documentElement,NodeFilter.SHOW_ELEMENT);
    let el,budget=10000;
    while((el=walker.nextNode())&&budget-->0&&hit.length<8) {
      if(el===host||['style','script','link','meta','template'].includes(el.localName)||isEditable(el))continue;
      const r=el.getBoundingClientRect();
      if(!r.width||!r.height||r.right<=b.x||r.left>=b.x+b.width||r.bottom<=b.y||r.top>=b.y+b.height)continue;
      const s=selector(el); if(s&&!seen.has(s)){hit.push(s);seen.add(s);}
    }
    return hit;
  }
  function eat(e){if(e.cancelable)e.preventDefault();e.stopImmediatePropagation();}
  function targetOf(e){const el=e.composedPath()[0];return el instanceof Element && el.getRootNode()===document?el:e.target instanceof Element?e.target:null;}
  addEventListener('pointermove',e=>{
    if(mode==='interact')return;
    if(mode==='inspect_pick')hovered=targetOf(e);
    if(drag){drag[2]=clamp(e.clientX,0,innerWidth);drag[3]=clamp(e.clientY,0,innerHeight);}
    eat(e);schedule();
  },true);
  addEventListener('pointerdown',e=>{
    if(mode==='interact')return;eat(e);
    if(mode==='inspect_region'&&e.button===0){drag=[e.clientX,e.clientY,e.clientX,e.clientY];schedule();}
  },true);
  addEventListener('pointerup',e=>{
    if(mode==='interact')return;eat(e);
    if(mode==='inspect_region'&&drag){
      drag[2]=clamp(e.clientX,0,innerWidth);drag[3]=clamp(e.clientY,0,innerHeight);
      const r=dragRect();drag=null;
      if(r.width>=2&&r.height>=2)post('region',{boxKind:'region',overlappedSelectors:neighbors(r),...geom(r)});
      schedule();
    }
  },true);
  addEventListener('pointercancel',()=>{drag=null;schedule();},true);
  addEventListener('pointerout',e=>{if(!e.relatedTarget){hovered=null;schedule();}},true);
  for(const t of ['mousedown','mouseup','dblclick','contextmenu','auxclick'])addEventListener(t,e=>{if(mode!=='interact')eat(e);},true);
  addEventListener('click',e=>{
    if(mode==='interact')return;eat(e);
    const el=targetOf(e);
    if(mode==='inspect_pick'&&el&&el!==host)post('pick',snap(el));
  },true);
  addEventListener('keydown',e=>{
    if(e.isTrusted&&e.key==='Escape'&&!isEditable(e.target)){if(drag){drag=null;schedule();}else post('escape',{});return;}
    if(e.isTrusted&&!e.repeat&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&e.key.toLowerCase()==='a'&&!isEditable(e.target)){
      eat(e);post('toggle_inspection',{});
    }
  },true);
  addEventListener('scroll',schedule,true);addEventListener('resize',schedule);
  function command(e){
    const m=e.data;
    if(!m||m.source!==source||m.channelNonce!==nonce)return;
    const p=m.payload||{};
    if(m.type==='set_mode'){
      mode=['inspect_pick','inspect_region'].includes(p.mode)?p.mode:'interact';
      if(/^#[0-9a-f]{3,8}$/i.test(p.color))color=p.color;
      drag=hovered=null;
    } else if(m.type==='freeze_anim'){
      if(p.enabled&&!freezeStyle) {
        freezeStyle=create('style');freezeStyle.textContent='*,*::before,*::after{animation-play-state:paused!important;transition:none!important}';
        (document.head||document.documentElement).append(freezeStyle);
      }else if(!p.enabled&&freezeStyle){freezeStyle.remove();freezeStyle=null;}
    }else if(m.type==='set_pins') {
      numbering=Array.isArray(p.pins)?p.pins.filter(x=>x&&typeof x==='object').slice(0,200):[];
    }else if(m.type==='focus_pin'){
      const pin=numbering.find(x=>x.id===p.id),a=pin?.anchor||pin;
      if(!a||(a.pageSubPath&&a.pageSubPath!==pageSubPath))return;
      const el=a.boxKind==='region'?null:safelyQuery(a.selector);
      if(el)el.scrollIntoView({behavior:'smooth',block:'center',inline:'nearest'});
      else if(a.rect)scrollTo({top:Math.max(0,a.rect.y-innerHeight/3),left:Math.max(0,a.rect.x-innerWidth/3),behavior:'smooth'});
      focusId=p.id;setTimeout(()=>{if(focusId===p.id){focusId='';schedule();}},1600);
    }
    schedule();
  }
  function connect(){
    const c=new MessageChannel();
    port?.close();port=c.port1;port.onmessage=command;
    parent.postMessage({source,channelNonce:nonce,type:'ready',payload:{pageSubPath}},'*',[c.port2]);
    for(const issue of diagnostics)post('error',issue);
  }
  addEventListener('message',e=>{if(e.source===parent&&e.data?.type==='aw-html-hello')connect();});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',overlay,{once:true});else overlay();
  connect();
}
function inject(text,nonce,pageSubPath,xml){
  const literal=v=>JSON.stringify(v).replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  const js='('+inspectorBridge.toString()+')('+literal(nonce)+','+literal(pageSubPath)+');';
  const script=xml?'<script xmlns="http://www.w3.org/1999/xhtml"><![CDATA['+js.replace(/]]>/g,']]]]><![CDATA[>')+']]></script>':'<script>'+js+'</script>';
  // Only consider the prologue. A later comment, quoted attribute or demo code
  // block containing the characters "<head>" is not the document head.
  const skipTrivia=(start)=>{
    let i=start;
    while(i<text.length){
      if(/\s/.test(text[i])){i++;continue;}
      if(text.startsWith('<!--',i)){const end=text.indexOf('-->',i+4);if(end<0)break;i=end+3;continue;}
      if(text.slice(i,i+5).toLowerCase()==='<?xml'){const end=text.indexOf('?>',i+5);if(end<0)break;i=end+2;continue;}
      if(text.slice(i,i+9).toLowerCase()==='<!doctype'){
        let end=i+9,quote='',depth=0;
        for(;end<text.length;end++){
          const ch=text[end];
          if(quote){if(ch===quote)quote='';continue;}
          if(ch==='"'||ch==="'"){quote=ch;continue;}
          if(ch==='[')depth++;else if(ch===']'&&depth)depth--;else if(ch==='>'&&!depth)break;
        }
        if(end===text.length)break;i=end+1;continue;
      }
      break;
    }
    return i;
  };
  const atTag=(name,i)=>{
    const re=new RegExp('<'+name+'(?=[\\s>])(?:"[^"]*"|\'[^\']*\'|[^\x22\x27>])*>','iy');
    re.lastIndex=i;return re.exec(text);
  };
  let at=skipTrivia(0);
  const root=atTag('html',at);
  if(root)at=skipTrivia(at+root[0].length);
  const head=atTag('head',at);
  let insertion=script;
  if(head&&!head[0].endsWith('/>'))at+=head[0].length;
  else if(root)insertion='<head>'+script+'</head>';
  return text.slice(0,at)+insertion+text.slice(at);
}
