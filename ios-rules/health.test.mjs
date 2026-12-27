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
  if (c.revision === 18) assert.equal(c.sources.length, 43);
  assert.equal(byID.size, c.sources.length);
  if (c.revision <= 19) assert.equal(new Set(c.sources.map(r => r.bookSourceUrl)).size, 35);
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

test('r19 has one Chinese edition per multilingual site and preserves all 35 sites', () => {
  const c = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
  assert.ok(c.revision >= 19);
  assert.equal(c.sources.length, new Set(c.sources.map(r => r.bookSourceUrl)).size);
  const editions = c.sources.filter(r => ['https://mangadex.org', 'https://www.webtoons.com'].includes(r.bookSourceUrl));
  assert.deepEqual(editions.map(r => r.bookSourceKey).sort(), ['aurora.zh.mangadex', 'aurora.zh.webtoons.zh-hant']);
  const dex = editions.find(r => r.bookSourceKey === 'aurora.zh.mangadex');
  assert.equal(dex.bookSourceLang, 'zh-Hans');
  for (const url of [dex.searchUrl, dex.exploreUrl, dex.popularUrl, dex.latestUrl]) {
    assert.deepEqual(new URL(url).searchParams.getAll('availableTranslatedLanguage[]'), ['zh']);
  }
  assert.deepEqual(new URL(dex.chaptersUrl).searchParams.getAll('translatedLanguage[]'), ['zh']);
  const line = editions.find(r => r.bookSourceKey === 'aurora.zh.webtoons.zh-hant');
  assert.equal(line.bookSourceLang, 'zh-Hant');
  for (const url of [line.searchUrl, line.exploreUrl, line.popularUrl]) {
    assert.ok(new URL(url).pathname.startsWith('/zh-hant/'));
  }
});

test('retained r20 sites have discovery, query, chapters and reader fields', () => {
  const c = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
  assert.ok(c.revision >= 20);
  const hosts = ['www.haokantxt.com', 'm.rungesc.com', 'www.manhuahome.com', 'songzimanhua.com',
    'm.waiwaimhx.com', 'www.wmanhua.com', 'www.manhuaku.com.cn', 'kkwebtoon.com',
    'www.dingmanhua.com', 'www.qipamh.com', 'www.hmwu.cc', 'www.ybsight.com'];
  if (c.revision === 20) hosts.push('www.fumanhua2.com');
  if (c.revision === 20) assert.equal(c.sources.length, 35 + hosts.length);
  for (const host of hosts) {
    const matches = c.sources.filter(s => s.bookSourceUrl === 'https://' + host);
    assert.equal(matches.length, 1, host);
    const [r] = matches;
    assert.ok(r.enable && r.healthCheckQuery && r.allowedImageHosts.length, host);
    for (const endpoint of [r.searchUrl, r.exploreUrl]) assert.equal(new URL(endpoint).origin, r.bookSourceUrl);
    assert.ok(r.searchUrl.includes('{{key}}'));
    for (const list of [r.ruleSearch, r.ruleExplore]) {
      assert.ok(list.itemList && list.itemName && list.itemUrl && list.itemCover, host);
    }
    assert.ok(r.ruleChapter.chapterList && r.ruleChapter.chapterName && r.ruleChapter.chapterUrl, host);
    assert.ok(r.ruleContent.imageList || r.ruleContent.numberedImages || r.ruleContent.htmlPageProfile, host);
    if (['www.wmanhua.com', 'www.manhuaku.com.cn', 'www.dingmanhua.com'].includes(host)) {
      assert.equal(r.chapterProfile, 'public-comic-catalog-v1');
    }
    if (host === 'www.hmwu.cc') assert.ok(r.ruleChapter.nextPageSelector);
  }
  for (const mirror of ['www.guazimanhua.com', 'm.mhkami.com', '2cycomic.com', 'zcymh.com']) {
    assert.ok(!c.sources.some(r => new URL(r.bookSourceUrl).hostname === mirror));
  }
});

test('discovery has distinct ranked routes and keeps the retired source out', () => {
  const c = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
  assert.ok(c.revision >= 22);
  if (c.revision === 22) assert.equal(c.sources.length, 47);
  assert.ok(!c.sources.some(r => r.bookSourceKey === 'aurora.zh.fumanhua2' ||
    r.bookSourceName === '腐漫画' || r.bookSourceUrl === 'https://www.fumanhua2.com'));
  const byKey = key => c.sources.find(r => r.bookSourceKey === 'aurora.zh.' + key);
  const yy = byKey('waiwaimhx');
  assert.deepEqual([yy.exploreUrl, yy.popularUrl, yy.latestUrl],
    ['/top/allfav.html', '/top', '/lists'].map(path => 'https://m.waiwaimhx.com' + path));
  assert.equal(yy.ruleExplore.itemList, "div.classification, .works_recommend ul > a[href^='/book/']");
  assert.equal(yy.ruleExplore.itemName, 'img@alt');
  assert.equal(yy.ruleExplore.itemCover, 'img@data-src');
  assert.equal(yy.ruleExplore.itemUrl, "a[href^='/book/']@href");
  assert.equal(yy.ruleSearch.itemUrl, 'h2 a@href');
  const hm = byKey('hmwu');
  assert.equal(hm.exploreUrl, 'https://www.hmwu.cc/new/');
  assert.equal(hm.popularUrl, 'https://www.hmwu.cc/top/');
  assert.equal(hm.ruleExplore.itemList, 'dl');
  assert.equal(hm.ruleExplore.itemUrl, 'dt a@href');
  assert.equal(hm.ruleExplore.itemCover, 'dt img@src');
  for (const rule of [yy, hm]) {
    assert.equal(rule.ruleExplore.itemName.length > 0, true);
    assert.ok(rule.ruleExplore.itemLatestChapter);
  }
});

test('discovery uses the desktop rank and distinct approved fallback routes', () => {
  const c = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
  const rule = name => c.sources.find(r => r.bookSourceKey === 'aurora.zh.' + name);
  assert.equal(rule('dumanwu').exploreUrl, 'https://www.dumanwu.com/rank/5');
  assert.equal(rule('dumanwu').ruleExplore.itemUrl, '.likeinfo a[href]@abs:href');
  const boylove = rule('boylove.public');
  assert.equal(new URL(boylove.exploreUrl).origin, boylove.bookSourceUrl);
  assert.equal(new URL(boylove.popularUrl).origin, 'https://boylove.cc');
  const yeman = rule('yemancomic');
  assert.equal(new URL(yeman.popularUrl).origin, yeman.bookSourceUrl);
  assert.notEqual(yeman.exploreUrl, yeman.popularUrl);
  assert.ok(yeman.ruleExplore.itemList.includes('.comic-sort'));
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
