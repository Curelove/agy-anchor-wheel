import fs from 'node:fs';
import path from 'node:path';
function findBrowserExe({ platform=process.platform, env=process.env, isExecutable=(file)=>{
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); }
  catch { return false; }
} }={}) {
  const explicitLinuxOptIn = env.AW_CI_BROWSER === '1' || Boolean(env.AW_TEST_BROWSER);
  const required = env.AW_CI_BROWSER === '1';
  if (platform !== 'win32' && !explicitLinuxOptIn) {
    return null;
  }
  const names = platform === 'win32' ? ['chrome.exe','msedge.exe','chromium.exe'] :
    ['google-chrome','google-chrome-stable','chromium','chromium-browser','microsoft-edge','microsoft-edge-stable'];
  const paths = String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  const common = platform === 'win32' ? [
    ...new Set([env.ProgramFiles,'C:/Program Files',env['ProgramFiles(x86)'],'C:/Program Files (x86)',env.LOCALAPPDATA].filter(Boolean)),
  ].flatMap(dir=>['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'].map(f=>path.win32.join(dir,f))) :
    platform === 'darwin' ? [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ] : ['/usr/bin','/usr/local/bin','/snap/bin'].flatMap(dir=>names.map(name=>path.posix.join(dir,name)));
  if(env.AW_TEST_BROWSER) {
    if(isExecutable(env.AW_TEST_BROWSER)) return env.AW_TEST_BROWSER;
    throw new Error('AW_TEST_BROWSER must point to an executable Chromium/Chrome/Edge browser');
  }
  const join=(platform==='win32' ? path.win32 : path.posix).join;
  const exe=[...common,...paths.flatMap(dir=>names.map(name=>join(dir,name)))].find(isExecutable);
  if (!exe && required) throw new Error('Install Chromium, Chrome or Edge before running the required browser tests (or set AW_TEST_BROWSER)');
  return exe || null;
}

function buildIsolatedBrowserArgs(exe, profileDir) {
  const defaultDir = path.join(profileDir, 'Default');
  fs.mkdirSync(defaultDir, { recursive: true });
  fs.writeFileSync(
    path.join(defaultDir, 'Preferences'),
    JSON.stringify({ signin: { allowed: false }, sync: { suppress_start: true } }),
    'utf8'
  );
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--disable-extensions',
    '--disable-component-extensions-with-background-pages',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-default-apps',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--window-size=1440,900',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
  ];
  if (/msedge/i.test(path.basename(exe))) {
    args.push(
      '--disable-features=msImplicitSignIn,msEdgeSignInFromWeb,msEdgeAccountConsistency,msEdgeSync,msEdgeOnRamp'
    );
  }
  args.push('about:blank');
  return args;
}

async function waitForPortFile(userDataDir, timeoutMs = 10000) {
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  const start = Date.now();
  while (Date.now() < start + timeoutMs) {
    if (fs.existsSync(portFile)) {
      const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/).filter(Boolean);
      const port = Number(lines[0]);
      if (lines.length >= 2 && Number.isInteger(port) && port > 0 && port <= 65535) {
        try {
          const probe = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
          if (probe.ok) return port;
        } catch {}
      }
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for headless Chromium DevToolsActivePort');
}

class MiniCdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 1;
    this.pending = new Map();
    this.errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        this.errors.push(d?.exception?.description || d?.text || 'Uncaught exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.errors.push(msg.params.args?.map((a) => a.value || a.description).join(' ') || 'console.error');
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evalJson(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval exception');
    }
    return res?.result?.value;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}


export {findBrowserExe, buildIsolatedBrowserArgs, waitForPortFile, MiniCdp};
