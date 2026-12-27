import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ios-catalog-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  copyFileSync(new URL('sign.mjs', import.meta.url), join(dir, 'sign.mjs'));
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const write = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value, null, 2) + '\n');
  const read = file => JSON.parse(readFileSync(join(dir, file)));
  write('public-keys.json', {test: publicKey.export({type: 'spki', format: 'der'}).subarray(-32).toString('base64')});
  const env = {...process.env, IOS_RULE_SIGNING_KEY_ID: 'test',
    IOS_RULE_SIGNING_PRIVATE_KEY: privateKey.export({type: 'pkcs8', format: 'pem'})};
  function sign(...args) {
    const result = spawnSync(process.execPath, ['sign.mjs', ...args], {cwd: dir, env, encoding: 'utf8'});
    if (result.status !== 0) throw Error(result.stderr || String(result.error));
  }
  write('catalog.json', {schemaVersion: 1, revision: 20, sources: [{bookSourceKey: 'example', exploreUrl: '/old'}]});
  sign();
  return {read, write, sign};
}

test('a changed route without a new revision advances once and verifies', t => {
  const {read, write, sign} = fixture(t);
  const old = read('catalog.json');
  old.sources[0].exploreUrl = '/new';
  write('catalog.json', old);
  assert.throws(() => sign('--verify'), /Stale signed catalog/);
  sign();
  sign('--verify');
  const next = read('catalog.json');
  assert.equal(next.revision, 21);
  assert.deepEqual(next.sources, old.sources);
  const receipt = read('catalog.signed.json');
  assert.deepEqual(JSON.parse(Buffer.from(receipt.payload, 'base64')), next);
  sign();
  assert.deepEqual(read('catalog.signed.json'), receipt);
  assert.deepEqual(read('catalog.json'), next);
});

test('explicit higher revisions are preserved and a downgrade leaves the last signature intact', t => {
  const {read, write, sign} = fixture(t);
  const old = read('catalog.json');
  write('catalog.json', {...old, revision: 25});
  sign();
  sign('--verify');
  assert.equal(read('catalog.json').revision, 25);
  const receipt = read('catalog.signed.json');
  write('catalog.json', old);
  assert.throws(() => sign(), /revision would decrease/);
  assert.deepEqual(read('catalog.signed.json'), receipt);
});

test('invalid prior signatures cannot be used for automatic versioning', t => {
  const {read, write, sign} = fixture(t);
  const prior = read('catalog.signed.json');
  prior.payload = Buffer.from('{"revision":100}').toString('base64');
  write('catalog.signed.json', prior);
  assert.throws(() => sign(), /Invalid catalog signature/);
  assert.equal(read('catalog.json').revision, 20);
});
