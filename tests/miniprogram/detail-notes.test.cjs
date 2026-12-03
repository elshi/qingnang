const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

function mount(overrides = {}, type = 'chapter') {
  let definition, owner = 'a';
  const visits = [], events = [], toasts = [], favorites = new Set(), notes = new Map();
  const refKey = ref => [ref.type, ref.id, ref.chapterId].join(':');
  const store = {
    account: () => owner === 'guest' ? null : { id: owner }, scope: () => owner,
    reference: (type, item, extra) => ({ type, id: String(item.id), ...extra }), refKey,
    relatedNotes: ref => notes.get(owner + '/' + refKey(ref)) || [], dateLabel: () => '12月3日',
    isFavorite: ref => favorites.has(owner + '/' + refKey(ref)),
    toggleFavorite: async ref => {
      const key = owner + '/' + refKey(ref);
      if (favorites.has(key)) { favorites.delete(key); return false; }
      favorites.add(key); return true;
    },
    visit: ref => visits.push(ref), synchronize: async () => 0,
    ...overrides
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/components/learning-actions/index.js'), 'utf8'), {
    Component: value => { definition = value; }, require: () => store,
    wx: { showToast: value => toasts.push(value.title) }
  });
  const component = { ...definition.methods, ready: true,
    data: { ...structuredClone(definition.data), type, item: { id: 7, name: '医书' }, chapter: { id: 1, title: '第一章' }, track: type !== 'chapter' },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent: (...args) => events.push(args) };
  return { component, definition, store, visits, notes, favorites, events, toasts, owner: value => { owner = value; } };
}

test('detail footer tracks one visit, refreshes private notes and favorites, and leaves reader progress to the page', async () => {
  for (const type of ['case', 'prescription', 'meridian', 'acupoint', 'chapter']) {
    const h = mount({}, type), c = h.component;
    await c.reloadNotes();
    const key = 'a/' + h.store.refKey(c.data.ref);
    h.notes.set(key, [{ key: 'note:1', title: '心得', content: '正文', updatedAt: 1 }]);
    c.refresh(false);
    assert.equal(c.data.items.length, 1);
    await c.favorite(); assert.equal(c.data.favorite, true);
    await c.favorite(); assert.equal(c.data.favorite, false);
    h.notes.set(key, []);
    h.definition.pageLifetimes.show.call(c);
    assert.equal(c.data.items.length, 0);
    assert.equal(h.visits.length, type === 'chapter' ? 0 : 1);
    c.note(); assert.equal(h.events.at(-1)[1].mode, 'note');
  }
});

test('old chapter synchronization and favorite results cannot overwrite the new chapter', async () => {
  const sync = deferred(), favorite = deferred(); let calls = 0;
  const h = mount({ synchronize: () => ++calls === 1 ? sync.promise : Promise.resolve(0), toggleFavorite: () => favorite.promise });
  const c = h.component;
  const first = c.reloadNotes(), toggling = c.favorite();
  c.data.chapter = { id: 2, title: '第二章' };
  h.notes.set('a/chapter:7:2', [{ key: 'note:2', title: '第二章心得', content: '新内容' }]);
  h.favorites.add('a/chapter:7:2');
  await c.reloadNotes();
  sync.reject(new Error('第一章请求失败')); favorite.resolve(false);
  await Promise.all([first, toggling]);
  assert.equal(c.data.items[0].key, 'note:2');
  assert.equal(c.data.favorite, true); assert.equal(c.data.error, ''); assert.equal(c.data.busy, false);
  assert.equal(h.toasts.length, 0);
});

test('account changes and logout clear private rows while old requests are in flight', async () => {
  const sync = deferred();
  const h = mount({ synchronize: () => sync.promise }), c = h.component;
  h.notes.set('a/chapter:7:1', [{ key: 'private-a' }]);
  const task = c.reloadNotes();
  assert.equal(c.data.items[0].key, 'private-a');
  h.owner('b'); h.notes.set('b/chapter:7:1', [{ key: 'private-b' }]);
  c.refresh(false); assert.equal(c.data.items[0].key, 'private-b');
  h.owner('guest'); await c.reloadNotes();
  sync.reject(new Error('expired')); await task;
  assert.equal(c.data.items.length, 0); assert.equal(c.data.favorite, false);
  assert.equal(c.data.loggedIn, false); assert.equal(c.data.error, '');
});

test('failed synchronization retains cached notes and retry recovers; detaching ignores pending work', async () => {
  const h = mount({ synchronize: async () => { throw new Error('离线'); } }), c = h.component;
  h.notes.set('a/chapter:7:1', [{ key: 'cached' }]);
  await c.reloadNotes();
  assert.equal(c.data.items[0].key, 'cached'); assert.match(c.data.error, /离线.*缓存/);
  h.store.synchronize = async () => 0;
  await c.reloadNotes(); assert.equal(c.data.error, '');
  const sync = deferred(); h.store.synchronize = () => sync.promise;
  const task = c.reloadNotes(); h.definition.lifetimes.detached.call(c);
  c.setData = () => assert.fail('Cannot update a detached footer');
  sync.resolve(0); await task;
});

test('guest favorite logs in, targets this chapter, refreshes notes and prevents duplicate taps', async () => {
  const login = deferred(); let calls = 0, target;
  const h = mount({ toggleFavorite: async ref => {
    calls++; target = ref; await login.promise; h.owner('a');
    h.favorites.add('a/' + h.store.refKey(ref)); return true;
  } }), c = h.component;
  h.owner('guest'); await c.reloadNotes();
  const task = c.favorite(); await c.favorite(); assert.equal(calls, 1);
  h.notes.set('a/chapter:7:1', [{ key: 'mine' }]);
  login.resolve(); await task;
  assert.equal(target.type, 'chapter'); assert.equal(target.chapterId, '1');
  assert.equal(c.data.favorite, true); assert.equal(c.data.items[0].key, 'mine');
  assert.equal(c.data.busy, false); assert.equal(c.data.loggedIn, true);
});

test('writing events open only notes and immediately refresh the matching footer after save', () => {
  let behavior; const h = mount(), c = h.component, opened = [];
  c.refresh(false);
  vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/utils/detail-writing.js'), 'utf8'), { module: { exports: {} }, Behavior: value => { behavior = value; } });
  const page = { ...behavior.methods, selectComponent: id => id === '#related-notes' ? c : { open: mode => opened.push(mode) } };
  page.openWriting({ detail: { mode: 'comment' } }); assert.equal(opened.length, 0);
  page.openWriting({ detail: { mode: 'note' } }); assert.deepEqual(opened, ['note']);
  h.notes.set('a/chapter:7:1', [{ key: 'saved', title: '新笔记', content: '刚保存' }]);
  page.writingChanged({ detail: { kind: 'note' } }); assert.equal(c.data.items[0].key, 'saved');
});
