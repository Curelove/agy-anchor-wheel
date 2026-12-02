import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  UpdateService,
  compareSemver,
  computeUpdateNotificationState,
  evaluateCompatibility,
  extractTarGzSafe,
  extractTargetAgyFromNotes,
  isTrustedReleaseAssetUrl,
  parseGithubRepo,
  parseReleasesAtom,
  parseSha256Text,
} from '../sidecars/anchor_wheel/backend/update_service.mjs';

test('parseGithubRepo and compareSemver handle GitHub URLs and tags cleanly', () => {
  assert.deepEqual(parseGithubRepo('https://github.com/Curelove/agy-anchor-wheel'), {
    owner: 'Curelove',
    repo: 'agy-anchor-wheel',
  });
  assert.deepEqual(parseGithubRepo('git@github.com:Curelove/agy-anchor-wheel.git'), {
    owner: 'Curelove',
    repo: 'agy-anchor-wheel',
  });

  assert.equal(compareSemver('0.5.0', '0.4.0'), 1);
  assert.equal(compareSemver('v0.5.0', '0.5.0'), 0);
  assert.equal(compareSemver('0.4.9', '0.5.0'), -1);
  assert.equal(compareSemver('0.5.0', '0.5.0-beta.1'), 1);
});

test('extractTargetAgyFromNotes and evaluateCompatibility classify Antigravity versions', () => {
  const body = '<!-- aw-compat: agy=2.34.x -->\n### 更新说明\n- 修复问题';
  assert.equal(extractTargetAgyFromNotes(body), '2.34.x');
  assert.equal(extractTargetAgyFromNotes('适配 Antigravity：2.35.0\n其他内容'), '2.35.0');

  const manifestCompat = { testedAntigravityVersions: ['2.34.0'], testedRange: 'Antigravity 2.34.x' };
  assert.equal(evaluateCompatibility('2.34.0', manifestCompat).compatLevel, 'verified');
  assert.equal(evaluateCompatibility('2.34.2', manifestCompat).compatLevel, 'verified');
  assert.equal(evaluateCompatibility('2.36.0', manifestCompat).compatLevel, 'same_major');
  assert.equal(evaluateCompatibility('3.0.0', manifestCompat).compatLevel, 'untested');
  assert.equal(evaluateCompatibility('', manifestCompat).compatLevel, 'unknown');
});

test('UpdateService checks latest GitHub release, caches result, and handles offline errors gracefully', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-upd-'));
  const fakePluginRoot = path.join(tmpDir, 'plugin');
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(fakePluginRoot, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  fs.writeFileSync(
    path.join(fakePluginRoot, 'plugin.json'),
    JSON.stringify({
      name: 'agy-anchor-wheel',
      version: '0.4.0',
      repository: { url: 'https://github.com/Curelove/agy-anchor-wheel' },
      compatibility: { testedAntigravityVersions: ['2.34.0'], testedRange: 'Antigravity 2.34.x' },
    }),
    'utf8'
  );

  let fetchCalls = 0;
  try {
    const svc = new UpdateService({
      dataDir,
      pluginRoot: fakePluginRoot,
      detectAgyImpl: () => '2.34.0',
      detectProxyImpl: () => 'http://127.0.0.1:7897',
      fetchJsonImpl: async (url, opts) => {
        fetchCalls++;
        assert.equal(opts.proxyUrl, 'http://127.0.0.1:7897');
        assert.ok(url.includes('/repos/Curelove/agy-anchor-wheel/releases/latest'));
        return {
          tag_name: 'v0.5.0',
          name: 'AnchorWheel v0.5.0',
          html_url: 'https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.5.0',
          published_at: '2026-11-24T03:00:00Z',
          body: '<!-- aw-compat: agy=2.34.x -->\n- 修复预览残留',
          assets: [
            {
              name: 'agy-anchor-wheel-v0.5.0.zip',
              size: 123456,
              browser_download_url: 'https://github.com/Curelove/agy-anchor-wheel/releases/download/v0.5.0/agy-anchor-wheel-v0.5.0.zip',
            },
          ],
        };
      },
    });

    const first = await svc.checkForUpdates({ force: false });
    assert.equal(first.ok, true);
    assert.equal(first.latestVersion, '0.5.0');
    assert.equal(first.currentVersion, '0.4.0');
    assert.equal(first.updateAvailable, true);
    assert.equal(first.targetAntigravity, '2.34.x');
    assert.equal(first.localAntigravity.compatLevel, 'verified');
    assert.equal(first.assets.length, 1);
    assert.equal(fetchCalls, 1);

    // Within 6h TTL, should hit cache
    const second = await svc.checkForUpdates({ force: false });
    assert.equal(second.fromCache, true);
    assert.equal(fetchCalls, 1);

    // Force refresh ignores cache
    const third = await svc.checkForUpdates({ force: true });
    assert.equal(third.fromCache, false);
    assert.equal(fetchCalls, 2);

    // Graceful failure on network error when both API and Atom fail
    const errSvc = new UpdateService({
      dataDir,
      pluginRoot: fakePluginRoot,
      detectAgyImpl: () => '2.34.0',
      detectProxyImpl: () => '',
      fetchJsonImpl: async () => {
        throw new Error('connect ETIMEDOUT');
      },
      fetchTextImpl: async () => {
        throw new Error('connect ETIMEDOUT');
      },
    });
    const failed = await errSvc.checkForUpdates({ force: true });
    assert.equal(failed.ok, false);
    assert.ok(failed.error.includes('ETIMEDOUT'));

    // Fallback to releases.atom when api.github.com returns HTTP 403 rate limit (including double-encoded HTML entities!)
    const sampleAtom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from agy-anchor-wheel</title>
  <entry>
    <id>tag:github.com,2008:Repository/12345/v0.5.0</id>
    <updated>2026-11-24T03:05:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.5.0"/>
    <title>v0.5.0 — 修复悬停预览卡死 &amp;amp; 适配 Node.js &amp;gt;= 22</title>
    <content type="html">&lt;!-- aw-compat: agy=2.34.x --&gt;&lt;p&gt;修复预览残留，适配 Antigravity 2.34.0（本地需 Node.js &amp;gt;= 22 &amp;amp; &amp;quot;Zero-ASAR&amp;quot;）&lt;/p&gt;</content>
  </entry>
</feed>`;
    const parsedAtom = parseReleasesAtom(sampleAtom, 'https://github.com/Curelove/agy-anchor-wheel');
    assert.equal(parsedAtom?.tag_name, 'v0.5.0');
    assert.equal(parsedAtom?.targetAntigravity, '2.34.x');
    assert.equal(parsedAtom?.name.includes('&gt;'), false);
    assert.equal(parsedAtom?.name.includes('>= 22'), true);
    assert.equal(parsedAtom?.body.includes('&gt;'), false);
    assert.equal(parsedAtom?.body.includes('&amp;'), false);
    assert.equal(parsedAtom?.body.includes('Node.js >= 22 & "Zero-ASAR"'), true);

    // Also verify verbose parenthetical notes in zh-compat line without aw-compat comment get decoded & trimmed
    const sampleAtomNoComment = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Repository/12345/v0.6.0</id>
    <updated>2026-11-24T06:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.6.0"/>
    <title>v0.6.0</title>
    <content type="html">&lt;p&gt;适配 Antigravity：2.34.0（2.34.x 已实测，本地需 Node.js &amp;gt;= 22）&lt;/p&gt;</content>
  </entry>
</feed>`;
    const parsedAtom2 = parseReleasesAtom(sampleAtomNoComment, 'https://github.com/Curelove/agy-anchor-wheel');
    assert.equal(parsedAtom2?.targetAntigravity, '2.34.0');
    assert.equal(parsedAtom2?.body.includes('&gt;'), false);
    assert.equal(parsedAtom2?.body.includes('Node.js >= 22'), true);

    const atomSvc = new UpdateService({
      dataDir,
      pluginRoot: fakePluginRoot,
      detectAgyImpl: () => '2.34.0',
      detectProxyImpl: () => 'http://127.0.0.1:7897',
      fetchJsonImpl: async () => {
        const err = new Error('HTTP 403');
        err.statusCode = 403;
        throw err;
      },
      fetchTextImpl: async (url) => {
        assert.equal(url, 'https://github.com/Curelove/agy-anchor-wheel/releases.atom');
        return sampleAtom;
      },
    });
    const atomRes = await atomSvc.checkForUpdates({ force: true });
    assert.equal(atomRes.ok, true);
    assert.equal(atomRes.source, 'github_atom');
    assert.equal(atomRes.latestVersion, '0.5.0');
    assert.equal(atomRes.updateAvailable, true);
    assert.equal(atomRes.targetAntigravity, '2.34.x');
    assert.equal(atomRes.releaseUrl, 'https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.5.0');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('plugin.json stays strictly within Antigravity 10-field allowlist and reads compatibility.json cleanly', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const allowedKeys = new Set([
    'name',
    'displayName',
    'description',
    'version',
    'logo',
    'author',
    'homepage',
    'repository',
    'suggestedPrompts',
    'disabled',
  ]);
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'plugin.json'), 'utf8'));
  const unknownKeys = Object.keys(manifest).filter((k) => !allowedKeys.has(k));
  assert.deepEqual(unknownKeys, []);

  const svc = new UpdateService({ pluginRoot: repoRoot, detectAgyImpl: () => '2.34.0' });
  const meta = svc.getPluginMeta();
  assert.ok(Array.isArray(meta.compatibility?.testedAntigravityVersions));
  assert.ok(meta.compatibility.testedAntigravityVersions.includes('2.34.0'));
  assert.equal(meta.localAntigravity.compatLevel, 'verified');
});

test('parseReleasesAtom selects highest stable semver across multiple entries and UpdateService supports per-version ignore + next-version re-notify', async () => {
  const multiAtom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Repository/12345/v0.8.1</id>
    <updated>2026-11-27T01:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.8.1"/>
    <title>v0.8.1 edited older release</title>
    <content type="html">&lt;p&gt;Old release edited later&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/12345/v0.11.0-rc.1</id>
    <updated>2026-11-26T20:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.11.0-rc.1"/>
    <title>v0.11.0-rc.1</title>
    <content type="html">&lt;p&gt;Pre-release&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/12345/v0.10.0</id>
    <updated>2026-11-26T18:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.10.0"/>
    <title>v0.10.0</title>
    <content type="html">&lt;!-- aw-compat: agy=2.34.x --&gt;&lt;p&gt;Latest stable&lt;/p&gt;</content>
  </entry>
</feed>`;
  const picked = parseReleasesAtom(multiAtom, 'https://github.com/Curelove/agy-anchor-wheel');
  assert.equal(picked?.tag_name, 'v0.10.0');

  // Direct pure helper checks
  assert.deepEqual(
    computeUpdateNotificationState({ ok: true, latestVersion: '0.10.0', updateAvailable: true }, ''),
    { ignoredVersion: '', isIgnored: false, shouldNotify: true }
  );
  assert.deepEqual(
    computeUpdateNotificationState({ ok: true, latestVersion: '0.10.0', updateAvailable: true }, '0.10.0'),
    { ignoredVersion: '0.10.0', isIgnored: true, shouldNotify: false }
  );
  assert.deepEqual(
    computeUpdateNotificationState({ ok: true, latestVersion: '0.10.1', updateAvailable: true }, '0.10.0'),
    { ignoredVersion: '0.10.0', isIgnored: false, shouldNotify: true }
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-upd-ign-'));
  const fakeRoot = path.join(tmpDir, 'plugin');
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(fakeRoot, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(
    path.join(fakeRoot, 'plugin.json'),
    JSON.stringify({ name: 'agy-anchor-wheel', version: '0.9.0', repository: { url: 'https://github.com/Curelove/agy-anchor-wheel' } }),
    'utf8'
  );

  let ignoredVer = '';
  let remoteTag = 'v0.10.0';
  try {
    const svc = new UpdateService({
      dataDir,
      pluginRoot: fakeRoot,
      detectAgyImpl: () => '2.34.0',
      detectProxyImpl: () => '',
      getIgnoredVersion: () => ignoredVer,
      fetchJsonImpl: async () => ({
        tag_name: remoteTag,
        name: `AnchorWheel ${remoteTag}`,
        html_url: `https://github.com/Curelove/agy-anchor-wheel/releases/tag/${remoteTag}`,
        published_at: '2026-11-27T00:00:00Z',
        body: '<!-- aw-compat: agy=2.34.x -->\n- Release update',
        assets: [],
      }),
    });

    const r1 = await svc.checkForUpdates({ force: true });
    assert.equal(r1.updateAvailable, true);
    assert.equal(r1.isIgnored, false);
    assert.equal(r1.shouldNotify, true);

    // User ignores v0.10.0 -> cached and fresh checks both silence notification
    ignoredVer = '0.10.0';
    const r2 = svc.getCachedResult();
    assert.equal(r2.updateAvailable, true);
    assert.equal(r2.isIgnored, true);
    assert.equal(r2.shouldNotify, false);

    // Next release v0.11.0 ships -> automatically re-notifies despite 0.10.0 being ignored!
    remoteTag = 'v0.11.0';
    const r3 = await svc.checkForUpdates({ force: true });
    assert.equal(r3.latestVersion, '0.11.0');
    assert.equal(r3.updateAvailable, true);
    assert.equal(r3.isIgnored, false);
    assert.equal(r3.shouldNotify, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function buildRawTarBuffer(entries) {
  const blocks = [];
  for (const ent of entries) {
    const data = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(String(ent.data || ''), 'utf8');
    const hdr = Buffer.alloc(512, 0);
    const nameBytes = Buffer.from(String(ent.name), 'utf8');
    nameBytes.copy(hdr, 0, 0, Math.min(100, nameBytes.length));
    hdr.write('0000644\0', 100, 'ascii');
    hdr.write('0000000\0', 108, 'ascii');
    hdr.write('0000000\0', 116, 'ascii');
    hdr.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    hdr.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136, 'ascii');
    hdr.fill(0x20, 148, 156);
    hdr[156] = String(ent.typeFlag || '0').charCodeAt(0);
    hdr.write('ustar\0', 257, 'ascii');
    hdr.write('00', 263, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += hdr[i];
    hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    blocks.push(hdr);
    if (data.length > 0) {
      blocks.push(data);
      const rem = data.length % 512;
      if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(blocks);
}

test('One-click self-update: URL trust, SHA-256 parsing, pure-Node tar.gz safety, transactional apply, data preservation & rollback', async () => {
  // 1. Trusted host validation
  assert.equal(
    isTrustedReleaseAssetUrl('https://github.com/Curelove/agy-anchor-wheel/releases/download/v0.16.0/agy-anchor-wheel-v0.16.0.tar.gz', 'Curelove/agy-anchor-wheel'),
    true
  );
  assert.equal(isTrustedReleaseAssetUrl('https://objects.githubusercontent.com/github-production-release-asset/abc'), true);
  assert.equal(isTrustedReleaseAssetUrl('https://release-assets.githubusercontent.com/xyz'), true);
  assert.equal(isTrustedReleaseAssetUrl('http://github.com/Curelove/agy-anchor-wheel/releases/download/v0.16.0/a.tar.gz', 'Curelove/agy-anchor-wheel'), false);
  assert.equal(isTrustedReleaseAssetUrl('https://evil.example/agy-anchor-wheel-v0.16.0.tar.gz', 'Curelove/agy-anchor-wheel'), false);
  assert.equal(isTrustedReleaseAssetUrl('https://github.com/other/repo/releases/download/v0.16.0/a.tar.gz', 'Curelove/agy-anchor-wheel'), false);
  assert.equal(isTrustedReleaseAssetUrl('https://user:pass@github.com/Curelove/agy-anchor-wheel/releases/download/v0.16.0/a.tar.gz', 'Curelove/agy-anchor-wheel'), false);

  // 2. SHA-256 file parsing
  const sampleHex = 'a'.repeat(64);
  assert.equal(parseSha256Text(`${sampleHex}  agy-anchor-wheel-v0.16.0.tar.gz\n`, 'agy-anchor-wheel-v0.16.0.tar.gz'), sampleHex);
  assert.equal(parseSha256Text(`${sampleHex}  other-file.tar.gz\n`, 'agy-anchor-wheel-v0.16.0.tar.gz'), '');
  assert.equal(parseSha256Text(`${sampleHex}\n`), sampleHex);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-selfupd-test-'));
  try {
    // 3. Reject symlinks & path traversal in tar.gz
    const symTarGz = zlib.gzipSync(buildRawTarBuffer([{ name: 'agy-anchor-wheel/evil_link', typeFlag: '2', data: '' }]));
    assert.throws(() => extractTarGzSafe(symTarGz, path.join(tmpDir, 'out_sym')), /unsafe tar entry type/i);

    const travTarGz = zlib.gzipSync(buildRawTarBuffer([{ name: 'agy-anchor-wheel/../../escape.txt', typeFlag: '0', data: 'x' }]));
    assert.throws(() => extractTarGzSafe(travTarGz, path.join(tmpDir, 'out_trav')), /traversal/i);

    // 4. Build a realistic release tar.gz using real system `tar -czf` (matching scripts/package-release.mjs)
    const buildStage = path.join(tmpDir, 'build_stage');
    const pkgDir = path.join(buildStage, 'agy-anchor-wheel');
    fs.mkdirSync(path.join(pkgDir, 'sidecars', 'anchor_wheel', 'shared'), { recursive: true });
    fs.mkdirSync(path.join(pkgDir, 'skills', 'anchor-wheel-edits'), { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, 'plugin.json'),
      JSON.stringify({ name: 'agy-anchor-wheel', version: '0.17.0', repository: { url: 'https://github.com/Curelove/agy-anchor-wheel' } }, null, 2),
      'utf8'
    );
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: 'agy-anchor-wheel', version: '0.17.0' }, null, 2), 'utf8');
    fs.writeFileSync(path.join(pkgDir, 'sidecars', 'anchor_wheel', 'main.mjs'), 'export const VER = "0.17.0";\n', 'utf8');
    fs.writeFileSync(path.join(pkgDir, 'sidecars', 'anchor_wheel', 'shared', 'new_feature.js'), '// v0.17.0\n', 'utf8');
    fs.writeFileSync(path.join(pkgDir, 'skills', 'anchor-wheel-edits', 'SKILL.md'), '# Updated skill\n', 'utf8');

    const tarOut = path.join(tmpDir, 'agy-anchor-wheel-v0.17.0.tar.gz');
    execFileSync('tar', ['-czf', tarOut, 'agy-anchor-wheel'], { cwd: buildStage, stdio: 'ignore' });
    const tarGzBuf = fs.readFileSync(tarOut);
    const tarSha256 = crypto.createHash('sha256').update(tarGzBuf).digest('hex');
    const shaFileBuf = Buffer.from(`${tarSha256}  agy-anchor-wheel-v0.17.0.tar.gz\n`, 'utf8');

    // Setup existing installed plugin tree (v0.16.0) with user data/ + stale file
    const installRoot = path.join(tmpDir, 'installed_plugin');
    const dataDir = path.join(tmpDir, 'sidecar_data');
    fs.mkdirSync(path.join(installRoot, 'sidecars', 'anchor_wheel', 'data'), { recursive: true });
    fs.mkdirSync(path.join(installRoot, 'data'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(installRoot, 'plugin.json'),
      JSON.stringify({ name: 'agy-anchor-wheel', version: '0.16.0', repository: { url: 'https://github.com/Curelove/agy-anchor-wheel' } }, null, 2),
      'utf8'
    );
    fs.writeFileSync(path.join(installRoot, 'package.json'), JSON.stringify({ name: 'agy-anchor-wheel', version: '0.16.0' }, null, 2), 'utf8');
    fs.writeFileSync(path.join(installRoot, 'sidecars', 'anchor_wheel', 'main.mjs'), 'export const VER = "0.16.0";\n', 'utf8');
    fs.writeFileSync(path.join(installRoot, 'sidecars', 'anchor_wheel', 'stale_old_module.mjs'), '// should be pruned\n', 'utf8');
    fs.writeFileSync(path.join(installRoot, 'data', 'settings.json'), '{"theme":"obsidian"}', 'utf8');
    fs.writeFileSync(path.join(installRoot, 'sidecars', 'anchor_wheel', 'data', 'media_annotations.json'), '{"saved":true}', 'utf8');

    // 5. Reject SHA-256 mismatch without modifying installed files
    const badShaSvc = new UpdateService({
      dataDir,
      pluginRoot: installRoot,
      detectAgyImpl: () => '2.34.0',
      detectProxyImpl: () => '',
      fetchJsonImpl: async () => ({
        tag_name: 'v0.17.0',
        name: 'AnchorWheel v0.17.0',
        html_url: 'https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.17.0',
        body: '<!-- aw-compat: agy=2.34.x -->\n- Test',
        assets: [],
      }),
      fetchBufferImpl: async (url) => {
        if (url.endsWith('.sha256')) return Buffer.from(`${'0'.repeat(64)}  agy-anchor-wheel-v0.17.0.tar.gz\n`, 'utf8');
        return tarGzBuf;
      },
    });
    const badRes = await badShaSvc.applyUpdate({ confirm: true, force: true });
    assert.equal(badRes.ok, false);
    assert.match(badRes.error, /SHA-256/i);
    assert.equal(JSON.parse(fs.readFileSync(path.join(installRoot, 'plugin.json'), 'utf8')).version, '0.16.0');

    // 6. Mid-commit failure automatically rolls back pluginRoot & preserves data/
    const rbSvc = new UpdateService({
      dataDir,
      pluginRoot: installRoot,
      detectAgyImpl: () => '2.34.0',
      detectProxyImpl: () => '',
      fetchJsonImpl: async () => ({
        tag_name: 'v0.17.0',
        name: 'AnchorWheel v0.17.0',
        html_url: 'https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.17.0',
        body: '<!-- aw-compat: agy=2.34.x -->\n- Test',
        assets: [],
      }),
      fetchBufferImpl: async (url) => (url.endsWith('.sha256') ? shaFileBuf : tarGzBuf),
      _afterStageHook: ({ pluginRoot }) => {
        // Simulate partial overwrite before failure
        fs.writeFileSync(path.join(pluginRoot, 'plugin.json'), '{"corrupt":true}', 'utf8');
        throw new Error('simulated_disk_error');
      },
    });
    const rbRes = await rbSvc.applyUpdate({ confirm: true, force: true });
    assert.equal(rbRes.ok, false);
    assert.match(rbRes.error, /simulated_disk_error/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(installRoot, 'plugin.json'), 'utf8')).version, '0.16.0');
    assert.equal(fs.readFileSync(path.join(installRoot, 'data', 'settings.json'), 'utf8'), '{"theme":"obsidian"}');

    // 7. Full one-click self-update via Atom fallback (assets: []) succeeds, prunes stale file, preserves ALL data/
    const phases = [];
    let appliedPayload = null;
    const goodSvc = new UpdateService({
      dataDir,
      pluginRoot: installRoot,
      detectAgyImpl: () => '2.34.0',
      detectProxyImpl: () => '',
      fetchJsonImpl: async () => {
        const e = new Error('HTTP 403');
        e.statusCode = 403;
        throw e;
      },
      fetchTextImpl: async () => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Repository/12345/v0.17.0</id>
    <updated>2026-12-02T10:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.17.0"/>
    <title>v0.17.0</title>
    <content type="html">&lt;!-- aw-compat: agy=2.34.x --&gt;&lt;p&gt;New release&lt;/p&gt;</content>
  </entry>
</feed>`,
      fetchBufferImpl: async (url, opts) => {
        if (url.endsWith('.sha256')) return shaFileBuf;
        opts?.onProgress?.({ bytesDownloaded: tarGzBuf.length, totalBytes: tarGzBuf.length, percent: 100 });
        return tarGzBuf;
      },
      onApplyProgress: (st) => phases.push(st.phase),
      onApplied: (res) => { appliedPayload = res; },
    });

    const okRes = await goodSvc.applyUpdate({ confirm: true, force: true });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.applied, true);
    assert.equal(okRes.previousVersion, '0.16.0');
    assert.equal(okRes.installedVersion, '0.17.0');
    assert.equal(okRes.sha256Verified, true);
    assert.equal(okRes.dataPreserved, true);
    assert.ok(phases.includes('downloading') && phases.includes('verifying') && phases.includes('completed'));
    assert.equal(appliedPayload?.installedVersion, '0.17.0');
    assert.equal(JSON.parse(fs.readFileSync(path.join(installRoot, 'plugin.json'), 'utf8')).version, '0.17.0');
    assert.equal(fs.readFileSync(path.join(installRoot, 'sidecars', 'anchor_wheel', 'main.mjs'), 'utf8').includes('0.17.0'), true);
    assert.equal(fs.existsSync(path.join(installRoot, 'sidecars', 'anchor_wheel', 'shared', 'new_feature.js')), true);
    assert.equal(fs.existsSync(path.join(installRoot, 'sidecars', 'anchor_wheel', 'stale_old_module.mjs')), false);
    assert.equal(fs.readFileSync(path.join(installRoot, 'data', 'settings.json'), 'utf8'), '{"theme":"obsidian"}');
    assert.equal(fs.readFileSync(path.join(installRoot, 'sidecars', 'anchor_wheel', 'data', 'media_annotations.json'), 'utf8'), '{"saved":true}');

    // 8. Guard against overwriting a live .git development working tree
    const gitRepoRoot = path.join(tmpDir, 'git_dev_repo');
    fs.mkdirSync(path.join(gitRepoRoot, '.git'), { recursive: true });
    fs.writeFileSync(path.join(gitRepoRoot, 'plugin.json'), JSON.stringify({ name: 'agy-anchor-wheel', version: '0.16.0' }), 'utf8');
    const gitSvc = new UpdateService({ dataDir, pluginRoot: gitRepoRoot, detectAgyImpl: () => '2.34.0' });
    const gitBlocked = await gitSvc.applyUpdate({ confirm: true });
    assert.equal(gitBlocked.ok, false);
    assert.equal(gitBlocked.blocked, 'git_checkout');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});
