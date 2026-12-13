#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findGhExecutable, isPrereleaseVersion, readRepoMetadata } from './publish-release.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export function computePromotedVersion(rawVersion) {
  const clean = String(rawVersion || '').trim().replace(/^v/i, '');
  const m = /^(\d+\.\d+\.\d+)-([0-9A-Za-z.-]+)$/.exec(clean);
  if (!m) {
    throw new Error(`Current version (${clean || '(empty)'}) is not a prerelease (expected X.Y.Z-beta.N)`);
  }
  return m[1];
}

export function promoteReleaseNotesText(rawMarkdown, betaVersion, stableVersion) {
  const betaVer = String(betaVersion || '').replace(/^v/i, '');
  const stableVer = String(stableVersion || '').replace(/^v/i, '');
  const betaTag = `v${betaVer}`;
  const stableTag = `v${stableVer}`;
  let out = String(rawMarkdown || '').replace(/\r\n/g, '\n');
  out = out.replace(/^\s*#\s+([^\n]+)/, (_, heading) => {
    const cleaned = heading
      .replace(new RegExp(betaTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), stableTag)
      .replace(/\s*[\[【(（]\s*Beta(?:\s*测试版|\s*预发布版?)?\s*[\]】)）]\s*/gi, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return `# ${cleaned}`;
  });
  out = out
    .replace(new RegExp(betaTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), stableTag)
    .replace(new RegExp(betaVer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), stableVer)
    .replace(/^>\s*\[!(?:NOTE|IMPORTANT|WARNING)\]\s*\n(?:>[^\n]*Beta[^\n]*\n)+\s*/gim, '');
  return `${out.trim()}\n`;
}

function parseArgs(argv = []) {
  const opts = { dryRun: false, noPush: false, skipTest: false, allowDirty: false };
  for (const a of argv) {
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--no-push') opts.noPush = true;
    else if (a === '--skip-test') opts.skipTest = true;
    else if (a === '--allow-dirty') opts.allowDirty = true;
  }
  return opts;
}

function runPromoteCli() {
  const opts = parseArgs(process.argv.slice(2));
  const meta = readRepoMetadata(REPO_ROOT);
  if (!isPrereleaseVersion(meta.version)) {
    throw new Error(`Repo is already at stable version ${meta.version}; nothing to promote.`);
  }
  const betaVersion = meta.version;
  const betaTag = `v${betaVersion}`;
  const stableVersion = computePromotedVersion(betaVersion);
  const stableTag = `v${stableVersion}`;

  if (!opts.dryRun && !opts.allowDirty) {
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    if (dirty) {
      throw new Error(`Working tree is not clean. Commit or stash changes first (or pass --allow-dirty):\n${dirty}`);
    }
  }

  console.log(`[release:promote] Promoting ${betaTag} -> ${stableTag}${opts.dryRun ? ' (DRY RUN)' : ''}`);
  if (opts.dryRun) {
    console.log(`  plugin.json / package.json : ${betaVersion} -> ${stableVersion}`);
    console.log(`  docs/releases/${betaTag}.md -> docs/releases/${stableTag}.md`);
    console.log(`  CHANGELOG.md               : update ${betaTag} -> ${stableTag}`);
    console.log(`  Git tag & GitHub Release   : ${stableTag} (--latest, --prerelease=false)`);
    return;
  }

  // 1. Bump plugin.json & package.json
  for (const rel of ['plugin.json', 'package.json']) {
    const file = path.join(REPO_ROOT, rel);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.version = stableVersion;
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  }

  // 2. Promote release notes
  const betaNotesPath = path.join(REPO_ROOT, 'docs', 'releases', `${betaTag}.md`);
  const stableNotesPath = path.join(REPO_ROOT, 'docs', 'releases', `${stableTag}.md`);
  if (fs.existsSync(betaNotesPath)) {
    const raw = fs.readFileSync(betaNotesPath, 'utf8');
    fs.writeFileSync(stableNotesPath, promoteReleaseNotesText(raw, betaVersion, stableVersion), 'utf8');
  } else if (!fs.existsSync(stableNotesPath)) {
    throw new Error(`Missing release notes file: ${betaNotesPath}`);
  }

  // 3. Update CHANGELOG.md heading/links if betaTag appears
  const changelogPath = path.join(REPO_ROOT, 'CHANGELOG.md');
  if (fs.existsSync(changelogPath)) {
    const cl = fs.readFileSync(changelogPath, 'utf8');
    const updatedCl = cl
      .replace(new RegExp(betaTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), stableTag)
      .replace(/\s*[\[【(（]\s*Beta(?:\s*测试版|\s*预发布版?)?\s*[\]】)）]/gi, '');
    if (updatedCl !== cl) fs.writeFileSync(changelogPath, updatedCl, 'utf8');
  }

  // 4. Test & build release bundles
  if (!opts.skipTest) {
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['test'], { cwd: REPO_ROOT, stdio: 'inherit' });
  }
  execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'package-release.mjs')], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  // 5. Commit, tag, push & publish Stable Release
  if (opts.noPush) {
    console.log(`[release:promote] Local files and dist bundles updated for ${stableTag} (--no-push set).`);
    return;
  }

  const stageFiles = ['plugin.json', 'package.json', 'CHANGELOG.md', path.join('docs', 'releases', `${stableTag}.md`)];
  execFileSync('git', ['add', ...stageFiles], { cwd: REPO_ROOT, stdio: 'inherit' });
  execFileSync('git', ['commit', '-m', `release: promote ${stableTag} from ${betaTag}`], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  execFileSync('git', ['push', 'origin', 'HEAD'], { cwd: REPO_ROOT, stdio: 'inherit' });
  execFileSync('git', ['tag', '-a', stableTag, '-m', `Release ${stableTag}`], { cwd: REPO_ROOT, stdio: 'inherit' });
  execFileSync('git', ['push', 'origin', stableTag], { cwd: REPO_ROOT, stdio: 'inherit' });

  const ghExe = findGhExecutable();
  if (ghExe) {
    let authed = false;
    try {
      execFileSync(ghExe, ['auth', 'status'], { cwd: REPO_ROOT, stdio: 'ignore' });
      authed = true;
    } catch {}
    if (authed) {
      execFileSync(
        process.execPath,
        [path.join(REPO_ROOT, 'scripts', 'publish-release.mjs'), '--skip-test', '--skip-package', '--stable', '--tag', stableTag],
        { cwd: REPO_ROOT, stdio: 'inherit' }
      );
    }
  }
  console.log(`[release:promote] Promoted ${betaTag} -> ${stableTag} (Latest Stable) cleanly.`);
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] || '')).href) {
  runPromoteCli();
}
