import test from 'node:test';
import assert from 'node:assert/strict';
import {candidate} from './health.mjs';
import {readFileSync} from 'node:fs';

const source = {
  bookSourceKey: 'test', bookSourceUrl: 'https://example.org',
  popularUrl: 'https://example.org/popular', ruleSearch: {itemList: '$.data'}
};
const catalog = {revision: 15, sources: [source]};
const row = {key: 'test', works: 3, pages: 12, template: source.popularUrl, useSearch: true};

test('promote only an existing route and preserve the original', () => {
  const {draft} = candidate(catalog, [row]);
  assert.equal(draft.revision, 16);
  assert.equal(draft.sources[0].exploreUrl, source.popularUrl);
  assert.deepEqual(draft.sources[0].ruleExplore, source.ruleSearch);
  assert.equal(source.exploreUrl, undefined);
});
test('reject gaps, duplicates, empty lists, and untrusted endpoints', () => {
  for (const rows of [[], [row,row], [{...row, works: 0}], [{...row, key:'other'}],
                      [{...row, template:'https://other.org'}]]) {
    assert.throws(() => candidate(catalog, rows));
  }
  assert.deepEqual(candidate(catalog, [{...row, pages: 0, error:'offline failed'}]).draft, catalog);
});
test('mirror requires both the original route and the reviewed host', () => {
  const item = {bookSourceKey:'48fd547fffa7d12b84f9075e', allowedImageHosts:[],
    ruleContent:{scriptArray:{relativeBaseUrl:'https://res.tgmhfc.uk/'}}};
  const current = {revision:15, sources:[item]};
  assert.equal(candidate(current).changes.length, 0);
  item.allowedImageHosts.push('res456.tgmhfc.uk');
  const {draft} = candidate(current);
  assert.equal(draft.sources[0].ruleContent.scriptArray.relativeBaseUrl, 'https://res456.tgmhfc.uk/');
  assert.equal(candidate(draft).changes.length, 0);
});

test('GoDa uses the reviewed origin and preserves any configured entry', () => {
  const item = {bookSourceKey:'aurora.zh.goda', bookSourceUrl:'https://baozimh.org',
    ruleContent:{encryptedImages:'goda-images-v1'}};
  const build = (extra, revision=15) => candidate({revision, sources:[{...item,...extra}]});
  assert.equal(build({}).draft.sources[0].exploreUrl, 'https://baozimh.org/newss');
  for (const extra of [{bookSourceUrl:'https://example.org'}, {exploreUrl:'/custom'},
                       {catalogSearchUrls:['/list']}, {ruleExplore:{itemList:'other'}}]) {
    assert.equal(build(extra).changes.length, 0);
  }
  assert.equal(build({},16).changes.length, 0);
});

test('the active catalog excludes retired identities and keeps similarly named sources', () => {
  const current = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
  const keys = new Set(current.sources.map(s => s.bookSourceKey));
  for (const id of ['bikabika','ttkmh','manhua36','bukamh','ycymh','manshiduo','miaoqu','didamanhua','manhuaba','manquanzi']) {
    assert.equal(keys.has('aurora.zh.' + id), false, id);
  }
  assert.ok(keys.has('aurora.zh.manhua360'));
  if (current.revision === 16) {
    assert.equal(keys.size, 47);
    assert.equal(new Set(current.sources.map(s => s.bookSourceUrl)).size, 39);
  }
});

test('r18 keeps one entry per new source, the approved routes and the public reader selectors', () => {
  const c = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
  assert.ok(c.revision >= 18);
  for (const id of ["aurora.zh.yumanhua", "aurora.zh.bilimanga", "aurora.zh.gufengmh", "aurora.ja.senmanga", "aurora.zh.mycomic", "aurora.zh.manhuadaquan"]) {
    assert.equal(c.sources.some(r => r.bookSourceKey === id), false, id);
  }
  const byID = new Map(c.sources.map(r => [r.bookSourceKey, r]));
  assert.equal(c.sources.length, 43);
  assert.equal(byID.size, c.sources.length);
  assert.equal(new Set(c.sources.map(r => r.bookSourceUrl)).size, 35);
  const manman = byID.get('aurora.zh.manman');
  assert.equal(manman.chapterProfile, 'manman-free-catalog-v1');
  assert.equal(manman.bookSourceUrl, 'https://m.manmanapp.com');
  assert.deepEqual(manman.allowedImageHosts, ['images.manmanapp.com','images.tmanga.com']);
  assert.equal(byID.get('aurora.zh.tmsmh').ruleContent.imageList, '#img-box img[data-km-pace-url]@data-km-pace-url');
  const raw = byID.get('aurora.ja.rawkuma');
  assert.equal(raw.exploreUrl, 'https://rawkuma.net/');
  assert.equal(raw.documentProfile, undefined);
  assert.equal(raw.ruleContent.imageList, 'main img.readerPage[src]@src');
  assert.equal(candidate(c).changes.length, 0);
});

test('the r15 route updates match the active routes and are idempotent', () => {
  const current = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
  const prior = structuredClone(current);
  prior.revision = 15;
  delete prior.sources.find(r => r.bookSourceKey === 'aurora.zh.goda').exploreUrl;
  prior.sources.find(r => r.bookSourceKey === '48fd547fffa7d12b84f9075e')
    .ruleContent.scriptArray.relativeBaseUrl = 'https://res.tgmhfc.uk/';
  const {draft, changes} = candidate(prior);
  assert.equal(changes.length, 2);
  assert.equal(draft.revision, 16);
  assert.deepEqual(draft.sources, current.sources);
  assert.equal(candidate(draft).changes.length, 0);
});
