import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const mirrorKey = '48fd547fffa7d12b84f9075e';

export function validateReport(catalog, rows) {
  const ids = new Set(catalog.sources.map(s => s.bookSourceKey));
  for (const row of rows) {
    if (!ids.delete(row.key) || !Number.isSafeInteger(row.works) || row.works < 0 ||
        !Number.isSafeInteger(row.pages) || row.pages < 0 ||
        (row.pages > 0 ? !row.works || row.error != null : !row.error)) {
      throw Error('Invalid or duplicate health row');
    }
  }
  if (ids.size || rows.length !== catalog.sources.length) throw Error('Incomplete health report');
}

// Derive every replacement from the verified source. A report cannot introduce a host or selector.
export function candidate(catalog, rows) {
  if (rows) validateReport(catalog, rows);
  const draft = structuredClone(catalog);
  const changes = [];
  for (const rule of draft.sources) {
    const key = rule.bookSourceKey;
    const row = rows?.find(r => r.key === key);
    if (rows && !row.pages) continue;
    if (row?.template) {
      const allowed = [rule.exploreUrl, rule.catalogSearchUrls?.[0], rule.bookSourceUrl, rule.popularUrl, rule.latestUrl];
      if (!allowed.includes(row.template) || typeof row.useSearch !== 'boolean') throw Error('Unknown recovery route');
      rule.exploreUrl = row.template;
      if (row.useSearch) rule.ruleExplore = structuredClone(rule.ruleSearch);
      changes.push({key, field: 'exploreUrl', useSearch: row.useSearch});
    }
    // The r15 homepage contains stale detail links. Use the site's own new releases
    // with the same selectors, work IDs and reader. Never replace a newer explicit route.
    if (catalog.revision === 15 && key === 'aurora.zh.goda' &&
        rule.bookSourceUrl === 'https://baozimh.org' && !rule.exploreUrl &&
        !rule.catalogSearchUrls?.length && !rule.ruleExplore &&
        rule.ruleContent?.encryptedImages === 'goda-images-v1') {
      rule.exploreUrl = new URL('/newss', rule.bookSourceUrl).href;
      changes.push({key, field: 'exploreUrl', from: rule.bookSourceUrl, to: rule.exploreUrl});
    }
    // Only change the existing prefix if the catalog already permits the mirror.
    const script = rule.ruleContent?.scriptArray;
    if (key === mirrorKey && script?.relativeBaseUrl === 'https://res.tgmhfc.uk/' &&
        rule.allowedImageHosts.includes('res456.tgmhfc.uk')) {
      script.relativeBaseUrl = 'https://res456.tgmhfc.uk/';
      changes.push({key, field: 'relativeBaseUrl', from: 'https://res.tgmhfc.uk/', to: script.relativeBaseUrl});
    }
  }
  if (changes.length) {
    draft.revision++;
    draft.updatedAt = new Date().toISOString().slice(0, 10);
  }
  return {draft, changes};
}

async function inspect(ios, destination, digest) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'miaoye-ios-'));
  try {
    for (const item of ['project.yml', 'Sources', 'ThirdParty', 'Resources', 'Tests', 'UITests']) {
      cpSync(path.join(ios, item), path.join(cwd, item), {recursive: true});
    }
    copyFileSync(path.join(dir, 'catalog.signed.json'), path.join(cwd, 'Tests/Fixtures/health-catalog.json'));
    execFileSync('xcodegen', ['generate'], {cwd, stdio: 'inherit'});
    const child = spawn('xcodebuild', ['test', '-scheme', 'AuroraReaderIOS', '-destination', destination,
      '-parallel-testing-enabled', 'NO', '-only-testing:AuroraReaderIOSTests/RepositoryHealthTests',
      '-derivedDataPath', path.join(cwd, 'DerivedData')], {cwd, stdio: ['ignore','pipe','inherit']});
    const exit = new Promise(resolve => {
      child.on('error', e => { console.error(e.message); resolve(1); });
      child.on('close', resolve);
    });
    const rows = [];
    let fingerprint;
    for await (const line of createInterface({input: child.stdout})) {
      const id = line.match(/HEALTH_CATALOG ([a-f0-9]{64})/);
      if (id) fingerprint = id[1];
      const m = line.match(/HEALTH_ROW ([A-Za-z0-9+/=]+)/);
      if (m) {
        const row = JSON.parse(Buffer.from(m[1], 'base64').toString());
        rows.push(row);
        console.log(row.key, row.works, row.pages, row.error ?? 'OK');
      } else if (/error:|failed/i.test(line)) console.error(line);
    }
    if (await exit !== 0 || fingerprint !== digest) throw Error('Native run failed or catalog mismatch');
    return rows;
  } finally {
    rmSync(cwd, {recursive: true, force: true});
  }
}

async function main() {
  const [ios, destination] = process.argv.slice(2);
  if (ios !== '--prepare' && (!ios || !destination)) throw Error('Use --prepare or supply ios/ and a simulator destination');
  execFileSync(process.execPath, [path.join(dir, 'sign.mjs'), '--verify'], {stdio:'inherit'});
  const bytes = readFileSync(path.join(dir, 'catalog.json'));
  const catalog = JSON.parse(bytes);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const rows = ios === '--prepare' ? null : await inspect(path.resolve(ios), destination, digest);
  const {draft, changes} = candidate(catalog, rows);
  const out = mkdtempSync(path.join(process.cwd(), 'health-'));
  const save = (name, value) => writeFileSync(path.join(out, name), JSON.stringify(value, null, 2) + '\n');
  save('report.json', {revision: catalog.revision, digest, checkedAt: new Date().toISOString(), rows, changes});
  if (changes.length) save('catalog.candidate.json', draft);
  console.log(out);
  if (!rows) console.log('Draft only. No iOS test was run.');
  else if (rows.some(row => !row.pages)) process.exitCode = 1;
}
if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await main();
