const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const share = require('../../miniprogram/utils/content-share');
const { readingGroups } = require('../../miniprogram/utils/chapter-reading');

function harness(file, modules = {}, wxExtra = {}, stack = [{}]) {
  let definition;
  const navigation = [], timers = new Map(), storage = new Map();
  let timerId = 0;
  const defaults = {
    'content-share': share, 'atlas-images': require('../../miniprogram/utils/atlas-images'),
    'legacy-atlas': require('../../miniprogram/utils/legacy-atlas'),
    'chapter-reading': { readingGroups },
    'search': require('../../miniprogram/utils/search'),
    'books-api': {}, 'cases-api': {}, 'prescriptions-api': {}, 'meridians-api': {}, 'acupoints-api': {},
    'learning-store': {}, 'detail-writing': {}, 'meridians': require('../../miniprogram/utils/meridians'),
    'acupoint-location': require('../../miniprogram/utils/acupoint-location'), ...modules
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), {
    Page: value => { definition = value; }, Component: value => { definition = value; },
    require: name => {
      const key = Object.keys(defaults).find(key => name.endsWith('/' + key));
      if (!key) throw Error(name);
      return defaults[key];
    },
    getApp: () => ({ getDisclaimer: () => '学习参考' }), getCurrentPages: () => stack,
    wx: {
      getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value),
      getWindowInfo: () => ({ windowWidth: 375, statusBarHeight: 20 }),
      getMenuButtonBoundingClientRect: () => ({ top: 24, height: 32 }),
      navigateTo: args => navigation.push(['navigateTo', args.url]),
      switchTab: args => navigation.push(['switchTab', args.url]),
      pageScrollTo: () => {},
      navigateBack: () => navigation.push(['navigateBack']), showToast: () => {}, ...wxExtra
    },
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: id => timers.delete(id)
  });
  const page = { ...definition, ...definition.methods, data: structuredClone(definition.data),
    setData(patch, callback) { Object.assign(this.data, patch); if (callback) callback(); } };
  return { page, definition, navigation, storage,
    flush: () => { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); } };
}
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };
const home = 'miniprogram/pages/home/home.js';
const reader = 'miniprogram/pages/books/reader/reader.js';

test('home shows only the first five API formulas and preserves zero IDs', async () => {
  const calls = [];
  const { page, navigation } = harness(home, { 'prescriptions-api': { getPrescriptions: async query => {
    calls.push(query); return { items: [0,1,2,3,4,5].map(id => ({ id, title: '经方' + id })) };
  } } });
  await page.loadFeaturedPrescriptions();
  assert.equal(calls[0].page_size, 5);
  assert.deepEqual(Array.from(page.data.featuredPrescriptions, item => item.id), [0,1,2,3,4]);
  page.openPrescription({ currentTarget: { dataset: { id: 0 } } });
  assert.equal(navigation[0][1], '/pages/prescriptions/detail/detail?id=0');
});

test('home preserves curated cases and fills five unique results in API order', async () => {
  const calls = [];
  const row = (id, doctor = '其他医家') => ({ id, doctor, title: '医案' + id, source: '出处', content_preview: '正文' });
  const { page, navigation } = harness(home, { 'cases-api': { getCases: async query => {
    calls.push(query);
    if (query.doctor === '张仲景') return { items: [row(3, query.doctor)] };
    if (query.doctor === '吴鞠通') return { items: query.keyword ? [] : [row(2, query.doctor)] };
    if (query.doctor === '叶天士') return { items: [row(4, query.doctor)] };
    return { items: [row(3), row(1), row(2), row(4), row(5, '张仲景')] };
  } } });
  await page.loadFeaturedCases();
  assert.deepEqual(Array.from(page.data.featuredCases, item => item.id), [3,2,4,1,5]);
  assert.equal(calls.find(query => !query.doctor).page_size, 5);
  assert.ok(calls.some(query => query.doctor === '吴鞠通' && !query.keyword && query.page_size === 1));
  assert.deepEqual(Array.from(page.data.featuredCases, item => item.thumbnailPosition), [
    'left: 0%; top: 0%', 'left: -100%; top: 0%', 'left: -200%; top: 0%',
    'left: -200%; top: -100%', 'left: 0%; top: 0%'
  ]);
  assert.equal(page.data.featuredCases[0].excerpt, '正文');
  assert.equal(page.data.casesLoading, false);
  assert.equal(page.data.casesFailed, false);
  page.openCase({ currentTarget: { dataset: { id: 5 } } });
  assert.equal(navigation[0][1], '/pages/cases/detail/detail?id=5');
});

test('home retains partial case results, retries failed supplements and handles sparse or empty data', async () => {
  let mode = 'failure';
  const { page } = harness(home, { 'cases-api': { getCases: async query => {
    if (mode === 'empty') return { items: [] };
    if (query.doctor) return { items: query.doctor === '张仲景' ? [{ id: 1, doctor: query.doctor }] : [] };
    if (mode === 'failure') throw Error('offline');
    return { items: [{ id: 1 }, { id: 2 }] };
  } } });
  await page.loadFeaturedCases();
  assert.deepEqual(Array.from(page.data.featuredCases, item => item.id), [1]);
  assert.equal(page.data.casesFailed, true);
  assert.equal(page.data.casesLoading, false);
  mode = 'sparse';
  await page.loadFeaturedCases();
  assert.deepEqual(Array.from(page.data.featuredCases, item => item.id), [1,2]);
  assert.equal(page.data.casesFailed, false);
  mode = 'empty';
  await page.loadFeaturedCases();
  assert.equal(page.data.featuredCases.length, 0);
  assert.equal(page.data.casesFailed, false);
});

test('home can fill five cases when a curated request fails and caps larger unions', async () => {
  const { page } = harness(home, { 'cases-api': { getCases: async query => {
    if (query.doctor === '吴鞠通') throw Error('offline');
    if (query.doctor) return { items: [{ id: query.doctor === '张仲景' ? 8 : 9, doctor: query.doctor }] };
    return { items: [1,2,3,4,5].map(id => ({ id })) };
  } } });
  await page.loadFeaturedCases();
  assert.deepEqual(Array.from(page.data.featuredCases, item => item.id), [8,9,1,2,3]);
  assert.equal(page.data.casesFailed, true);
});

test('home case retries ignore stale and unloaded responses', async () => {
  const pending = deferred(); let first = true;
  const { page } = harness(home, { 'cases-api': { getCases: query => {
    if (query.doctor) return Promise.resolve({ items: [] });
    if (first) { first = false; return pending.promise; }
    return Promise.resolve({ items: [{ id: 2 }] });
  } } });
  const old = page.loadFeaturedCases();
  await page.loadFeaturedCases();
  pending.resolve({ items: [{ id: 1 }] }); await old;
  assert.deepEqual(Array.from(page.data.featuredCases, item => item.id), [2]);
  const unloaded = deferred();
  const another = harness(home, { 'cases-api': { getCases: query => query.doctor
    ? Promise.resolve({ items: [] }) : unloaded.promise } }).page;
  const task = another.loadFeaturedCases(); another.onUnload();
  unloaded.resolve({ items: [{ id: 3 }] }); await task;
  assert.equal(another.data.featuredCases.length, 0);
});

test('home searches the remaining categories without books and scrolls new searches to the top', async () => {
  let bookCalls = 0;
  const scrolls = [];
  const modules = { 'books-api': { getBooks: async () => {
    bookCalls += 1; return { items: [{ id: 1, name: '经典' }] };
  } } };
  for (const category of ['cases', 'prescriptions', 'meridians', 'acupoints']) {
    const method = 'get' + category[0].toUpperCase() + category.slice(1);
    modules[category + '-api'] = { [method]: async query => {
      assert.equal(query.keyword, '经典');
      return { items: [{ id: 1, title: '经典' }], has_more: true };
    } };
  }
  const { page } = harness(home, modules, { pageScrollTo: options => scrolls.push({ ...options }) });
  page.updateSearch('经典');
  await page.searchLibrary('经典', page.searchRequest);
  assert.equal(bookCalls, 0);
  assert.deepEqual(Array.from(page.data.searchResults, item => item.key), ['case-1', 'prescription-1', 'meridian-1', 'acupoint-1']);
  assert.equal(page.data.searchFailed, false);
  assert.equal(page.data.hasMoreCases, true);
  assert.equal(page.data.hasMorePrescriptions, true);
  assert.deepEqual(scrolls, [{ scrollTop: 0, duration: 0 }]);
  page.clearSearch();
  assert.equal(page.data.isSearching, false);
  assert.deepEqual(scrolls, [{ scrollTop: 0, duration: 0 }, { scrollTop: 0, duration: 0 }]);
});

test('home formula retries ignore stale and unloaded responses', async () => {
  const first = deferred(); let calls = 0;
  const { page } = harness(home, { 'prescriptions-api': { getPrescriptions: () => ++calls === 1 ? first.promise : Promise.resolve({ items: [{ id: 2 }] }) } });
  const old = page.loadFeaturedPrescriptions();
  await page.loadFeaturedPrescriptions(); first.resolve({ items: [{ id: 1 }] }); await old;
  assert.equal(page.data.featuredPrescriptions[0].id, 2);
  const pending = deferred();
  const another = harness(home, { 'prescriptions-api': { getPrescriptions: () => pending.promise } }).page;
  const task = another.loadFeaturedPrescriptions(); another.onUnload(); pending.resolve({ items: [{ id: 3 }] }); await task;
  assert.equal(another.data.featuredPrescriptions.length, 0);
});

test('home syncs personal data in the background without a history section', () => {
  let syncCalls = 0;
  const { page } = harness(home, { 'learning-store': { syncQuietly: () => { syncCalls += 1; } } });
  page.onShow();
  assert.equal(syncCalls, 1);
  const markup = fs.readFileSync(path.join(root, home.replace(/\.js$/, '.wxml')), 'utf8');
  assert.doesNotMatch(markup, /历史记录|recentHistory/);
});

test('history page retains cached records and resumes reading when sync fails', async () => {
  const ref = { type: 'chapter', id: 7, chapterId: 1 };
  const row = { key: 'history:chapter:7:1', title: '缓存章节', ref, scrollTop: 320, contentMode: 'original', updatedAt: Date.now() };
  let opened;
  const store = {
    ...require('../../miniprogram/utils/learning-store'),
    records: () => [row],
    open: (...args) => { opened = args; },
    synchronize: async () => { throw Error('offline'); }
  };
  const { page } = harness('miniprogram/pages/history/index/index.js', { 'learning-store': store });
  page.onShow();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(page.data.syncError, /缓存/);
  assert.equal(page.data.groups.length, 1);
  page.openItem({ currentTarget: { dataset: { key: row.key } } });
  assert.deepEqual(opened, [ref, row]);
});

test('all public details use the branded 5:4 cover and identify the content category', () => {
  const cover = '/assets/common/share-cover.png';
  const png = fs.readFileSync(path.join(root, 'miniprogram', cover));
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16) * 4, png.readUInt32BE(20) * 5);
  for (const [file, category] of [['cases', '医案'], ['prescriptions', '经方'], ['meridians', '经络'], ['acupoints', '穴位']]) {
    const { page } = harness(`miniprogram/pages/${file}/detail/detail.js`);
    page.data.item = { id:0, title:'内容标题' };
    const result = page.onShareAppMessage();
    assert.equal(result.path, `/pages/${file}/detail/detail?id=0`);
    assert.equal(result.title, category + '｜内容标题');
    assert.equal(result.imageUrl, cover);
    assert.equal(Object.keys(result).sort().join(','), 'imageUrl,path,title');
  }
  const { page } = harness(reader);
  page.data.book = { id:7, name:'伤寒论' }; page.data.chapter = { id:0, title:'第一章' };
  assert.equal(page.onShareAppMessage().path, '/pages/books/reader/reader?id=7&chapterId=0');
  assert.equal(page.onShareAppMessage().title, '医书｜伤寒论 · 第一章');
  assert.equal(page.onShareAppMessage().imageUrl, cover);
  assert.deepEqual(share.contentShare('case', null), { title: '青囊经典', path: '/pages/home/home', imageUrl: cover });
});

test('reader records original scroll position and ignores events while changing chapters', () => {
  const visits = [];
  const { page, storage, flush } = harness(reader, { 'learning-store': { reference: (type,item,extra) => ({type,id:item.id,...extra}), visit: (...args) => visits.push(args) } });
  page.bookId = '7'; page.data.book = {id:7,name:'伤寒论'}; page.data.chapter = {id:1,title:'第一章'};
  page.data.selectedChapterId = 1; page.data.currentChapterIndex = 0; page.currentScrollTop = 320;
  page.data.chapterLoading = true;
  page.onReaderScroll({detail:{scrollTop:0}}); assert.equal(page.currentScrollTop, 320);
  page.persistProgress(); assert.equal(visits.at(-1)[1].scrollTop, 320);
  assert.equal(storage.get('bookReaderProgress:7').contentMode, 'original');
  page.data.chapterLoading = false;
  page.onReaderScroll({detail:{scrollTop:420}}); flush(); assert.equal(visits.at(-1)[1].scrollTop, 420);
});

test('reader migrates old local and linked shiyi positions to original top; keeps original positions', async () => {
  for (const mode of ['shiyi','original']) {
    const { page, storage } = harness(reader, {'books-api':{ getBookDetail: async () => ({id:7,name:'医书',chapters:[{id:1,title:'第一章'}]}) }});
    let selected;
    page.loadChapter = id => { selected=id; };
    storage.set('bookReaderProgress:7',{chapterId:1,contentMode:mode,scrollTop:320});
    page.bookId = 7; await page.loadBook();
    assert.equal(selected,1); assert.equal(page.restoreScrollTop,mode==='shiyi'?0:320); assert.equal(page.data.contentMode,'original');
    page.loadBook = () => {};
    page.onLoad({id:'7',chapterId:'1',resume:'1',scrollTop:'480',contentMode:mode});
    assert.equal(page.resumeScrollTop,mode==='shiyi'?0:480);
  }
});

test('chapter changes refresh original paragraphs and reset reading position', async () => {
  const { page, flush } = harness(reader, { 'books-api': {getBookChapter:async () => ({id:2,title:'第二章',content:'正文',shiyi:'旧释义'})} });
  page.persistProgress = () => {}; page.bookId=7; page.data.chapters=[{id:1},{id:2}];
  page.data.chapter={id:1}; page.currentScrollTop=320;
  await page.loadChapter(2); flush();
  assert.equal(page.data.chapter.id,2); assert.equal(page.data.contentParagraphs[0].text,'正文');
  assert.equal(page.data.scrollTop,0); assert.equal(page.currentScrollTop,0); assert.equal(page.data.contentMode,'original');
});

test('chapter explanations follow their passages and edited or unaligned text stays complete', () => {
  const content = '太阳病，发热而渴，不恶寒者，为温病。\n若发汗已，身灼热者，名曰风温。若被下者，小便不利，直视失溲。';
  const shiyi = '同样以发热起病，如果口渴而不怕冷，本条称为“温病”。\n如果发汗后身体反而灼热，原文称为“风温”。接着分述误治后的不同变化。';
  const result = readingGroups({id:545, content, shiyi}, 3);
  assert.deepEqual(result.map(group => group.topic), ['温病的辨别', '风温的表现', '误治后的变化']);
  assert.equal(result.map(group => group.text).join(''), content.replace('\n', ''));
  assert.equal(result.map(group => group.commentary).join(''), shiyi.replace('\n', ''));
  assert.ok(result.every(group => group.expanded));
  const edited = readingGroups({id:545, content, shiyi:'新版全章解说'}, 3);
  assert.deepEqual(edited.map(group => [group.text, group.commentary]), [[content, '新版全章解说']]);
  const formula = readingGroups({content:'条文\n桂枝汤方\n药味\n方后文字', shiyi:'条意\n方意'}, 3);
  assert.deepEqual(formula.map(group => [group.text, group.commentary]), [['条文', '条意'], ['桂枝汤方\n药味\n方后文字', '方意']]);
});

test('changing from an annotated chapter to an empty shiyi clears all commentary', async () => {
  for (const shiyi of [null, '', ' \r\n　', '<p><br/>&nbsp;</p>']) {
    const { page } = harness(reader, { 'books-api': { getBookChapter: async (_, id) => ({
      id, content:'原文甲\n原文乙', shiyi:id === 1 ? '甲解说\n乙解说' : shiyi
    }) } });
    page.bookId = 7;
    page.persistProgress = () => {};
    await page.loadChapter(1);
    assert.equal(page.data.hasCommentary, true);
    await page.loadChapter(2);
    assert.equal(page.data.hasCommentary, false);
    assert.deepEqual(Array.from(page.data.contentParagraphs, p => p.text), ['原文甲', '原文乙']);
    assert.ok(page.data.contentParagraphs.every(p => !p.commentary));
  }
});

test('related notes refresh on return, switch chapters, and never retain another account notes', async () => {
  let owner='a', rows=[{key:'a',content:'私有内容',updatedAt:1}], requested;
  const store = { account:()=>owner==='guest'?null:{id:owner}, scope:()=>owner,
    reference:(type,item,extra)=>item?{type,id:item.id,...extra}:null,
    refKey:ref=>[ref.type,ref.id,ref.chapterId].join(':'), isFavorite:()=>false,
    relatedNotes:ref=>{requested=ref;return rows;}, dateLabel:()=> '11月22日', synchronize:async()=>0 };
  const { page, definition } = harness('miniprogram/components/learning-actions/index.js', {'learning-store':store});
  page.ready = true;
  Object.assign(page.data,{track:false,type:'chapter',item:{id:7,name:'书'},chapter:{id:1,title:'第一章'}});
  await page.reloadNotes(); assert.equal(requested.chapterId,'1'); assert.equal(page.data.items[0].key,'a');
  page.data.chapter={id:2,title:'第二章'}; definition.observers['type,item,chapter'].call(page);
  assert.equal(requested.chapterId,'2');
  rows=[]; await page.reloadNotes(); assert.equal(page.data.items.length,0);
  owner='guest'; rows=[{key:'old'}]; await page.reloadNotes(); assert.equal(page.data.items.length,0);
});

test('related note synchronization cannot update detached components', async () => {
  const pending=deferred();
  const { page, definition }=harness('miniprogram/components/learning-actions/index.js',{'learning-store':{
    account:()=>({id:'a'}),scope:()=> 'a',reference:()=>({type:'case',id:'1'}),refKey:()=> 'case:1',
    isFavorite:()=>false,relatedNotes:()=>[],synchronize:()=>pending.promise
  }});
  Object.assign(page.data,{type:'case',item:{id:1},track:false});
  const task=page.reloadNotes(); definition.lifetimes.detached.call(page);
  page.setData=()=>{throw Error('detached update');}; pending.resolve(0); await task;
});

test('profile note entry and standalone editor save use tab navigation', async () => {
  const {page,navigation}=harness('miniprogram/pages/profile/index/index.js',{'learning-store':{requireLogin:async()=>({id:'a'})}});
  await page.openPage({currentTarget:{dataset:{page:'notes'}}});
  assert.deepEqual(navigation,[['switchTab','/pages/notes/index/index']]);
  const editor=harness('miniprogram/pages/notes/editor/editor.js',{'learning-store':{scope:()=> 'a',saveNote:async()=>({version:1})}});
  editor.page.owner='a'; editor.page.data.busy=false; editor.page.note=()=>({title:'笔记',content:'正文'});
  await editor.page.save(); assert.deepEqual(editor.navigation,[['switchTab','/pages/notes/index/index']]);
});

test('shared content cold starts can return to home', () => {
  const {page,navigation}=harness(reader); page.persistProgress=()=>{}; page.goBack();
  assert.deepEqual(navigation,[['switchTab','/pages/home/home']]);
  const nav=harness('miniprogram/components/custom-nav/custom-nav.js'); nav.page.goBack();
  assert.deepEqual(nav.navigation,[['switchTab','/pages/home/home']]);
});
