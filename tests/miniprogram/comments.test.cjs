const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const componentCode = name => fs.readFileSync(path.join(__dirname, '../../miniprogram/components', name, 'index.js'), 'utf8');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const empty = () => ({ items: [], total: 0, cursor: '' });
function harness(extra = {}, wxExtra = {}) {
  let definition, owner = 'a', nextId = 0;
  const calls = [], toast = [];
  const store = {
    scope: () => owner, account: () => owner === 'guest' ? null : { id: owner },
    reference: (type, item, extra) => item.id == null ? null : { type, id: item.id, ...extra },
    refKey: ref => [ref.type, ref.id, ref.chapterId].join(':'), dateLabel: () => '11月28日', id: () => 'submit-' + ++nextId,
    listComments: async () => empty(), login: async () => { owner = 'a'; },
    saveComment: async (...args) => { calls.push(args); return { id: '1', mine: true, content: args[1], createdAt: 1 }; },
    deleteComment: async id => { calls.push(id); }, ...extra
  };
  const inputData = { type: 'chapter', item: { id: 1, name: '书' }, chapter: { id: 1, title: '第1条' } };
  function mount(name, triggerEvent = () => {}) {
    vm.runInNewContext(componentCode(name), { Component: value => { definition = value; },
      require: name => name.endsWith('/reader-identity') ? require('../../miniprogram/utils/reader-identity') : store,
      setTimeout, clearTimeout,
      wx: { showToast: value => toast.push(value), hideKeyboard() {}, showModal: options => options.success({ confirm: true }), ...wxExtra } });
    const component = { ...definition.methods, ready: true, data: { ...structuredClone(definition.data), ...inputData },
      triggerEvent, setData(patch, rendered) { Object.assign(this.data, patch); rendered?.(); } };
    return { component, definition };
  }
  const list = mount('content-comments');
  const writer = mount('writing-composer', (event, detail) => {
    if (detail.kind === 'account') list.component.refresh(true);
    if (detail.kind === 'comment') list.component.commentPosted(detail.ref, detail.saved);
  });
  writer.definition.lifetimes.attached.call(writer.component);
  return { ...list, writer: writer.component, writerDefinition: writer.definition, calls, toast, store, owner: value => { owner = value; } };
}
const input = (writer, value, field = 'writing-content') => writer.input({
  detail: { value }, currentTarget: { dataset: { field } }
});

test('the first comment tap requests focus while opening and retries a missed keyboard once', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { writer } = harness();
  const updates = [];
  const setData = writer.setData.bind(writer);
  writer.setData = (patch, rendered) => { updates.push(patch); setData(patch, rendered); };
  writer.open('comment');
  assert.ok(updates.some(patch => patch.mode === 'comment' && patch.focusContent === true));
  updates.length = 0;
  writer.focus({ currentTarget: { dataset: { field: 'writing-content' } }, detail: { height: 0 } });
  t.mock.timers.tick(1000);
  assert.deepEqual(updates.map(patch => patch.focusContent), [false, true]);
  t.mock.timers.tick(1000);
  assert.equal(updates.length, 2);
});

test('opening focus cannot reopen a dismissed keyboard or a closed composer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { writer } = harness();
  writer.open('comment');
  writer.focus({ currentTarget: { dataset: { field: 'writing-content' } }, detail: { height: 300 } });
  assert.equal(writer.data.keyboardActive, true);
  writer.keyboardChanged({ detail: { height: 0 } });
  writer.blurContent();
  const renders = t.mock.method(writer, 'setData');
  t.mock.timers.tick(1000);
  assert.equal(renders.mock.callCount(), 0);
  writer.collapse();
  writer.open('comment');
  writer.collapse();
  t.mock.timers.tick(1000);
  assert.equal(writer.data.focusContent, false);
});

test('the first global keyboard event reserves space before the input focus arrives', () => {
  let listener;
  const { writer } = harness({}, {
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }),
    onKeyboardHeightChange: callback => { listener = callback; },
    offKeyboardHeightChange: () => {}
  });
  writer.open('comment');
  assert.equal(writer.data.keyboardActive, false);
  listener({ height: 328 });
  assert.equal(writer.data.keyboardInset, 328);
  assert.equal(writer.data.scrollField, '');
  writer.focus({ currentTarget: { dataset: { field: 'writing-content' } } });
  assert.equal(writer.data.scrollField, 'writing-content');
  listener({ height: 0 });
  assert.equal(writer.data.keyboardInset, 0);
  assert.equal(writer.data.keyboardActive, false);
});

test('keyboard inset accounts for an already resized viewport in either event order', () => {
  let resized;
  const { writer } = harness({}, {
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }),
    onWindowResize: callback => { resized = callback; },
    offWindowResize: () => {}
  });
  writer.open('comment');
  const reportResize = windowHeight => resized({ size: { windowWidth: 390, windowHeight } });
  reportResize(640);
  writer.keyboardChanged({ detail: { height: 328 } });
  assert.equal(writer.data.keyboardInset, 124);
  reportResize(516);
  assert.equal(writer.data.keyboardInset, 0);
  assert.equal(writer.data.keyboardActive, true);
  writer.keyboardChanged({ detail: { height: 0 } });
  reportResize(844);
  writer.keyboardChanged({ detail: { height: 328 } });
  assert.equal(writer.data.keyboardInset, 328);
  reportResize(516);
  assert.equal(writer.data.keyboardInset, 0);
});

test('closing, hiding and detaching the composer remove listeners and ignore stale events', () => {
  const active = new Set();
  const { writer, writerDefinition } = harness({}, {
    onKeyboardHeightChange: callback => active.add(callback),
    offKeyboardHeightChange: callback => assert.ok(active.delete(callback))
  });
  writer.open('comment');
  const [firstListener] = active;
  firstListener({ height: 328 });
  writer.collapse();
  assert.equal(active.size, 0);
  writer.open('comment');
  firstListener({ height: 328 });
  assert.equal(writer.data.keyboardInset, 0);
  const [secondListener] = active;
  writerDefinition.pageLifetimes.hide.call(writer);
  secondListener({ height: 328 });
  assert.equal(active.size, 0);
  assert.equal(writer.data.keyboardInset, 0);
  writerDefinition.pageLifetimes.show.call(writer);
  assert.equal(active.size, 1);
  writerDefinition.lifetimes.detached.call(writer);
  assert.equal(active.size, 0);
});

test('chapter switches ignore stale results and keep independent unsent drafts', async () => {
  const pending = deferred(); let calls = 0;
  const { component: c, writer } = harness({ listComments: () => ++calls === 1 ? pending.promise : Promise.resolve(empty()) });
  const old = c.refresh();
  writer.open('comment');
  input(writer, '第一章草稿');
  writer.collapse();
  assert.equal(writer.data.resumeMode, 'comment');
  c.data.chapter = writer.data.chapter = { id: 2 };
  await c.refresh();
  writer.refresh();
  assert.equal(writer.data.resumeMode, '');
  pending.resolve({ items: [{ id: 'old', createdAt: 1 }], total: 1, cursor: '' });
  await old;
  assert.equal(c.data.items.length, 0);
  writer.data.chapter = { id: 1 };
  writer.refresh();
  writer.resume();
  assert.equal(writer.data.content, '第一章草稿');
});

test('failed publishing retains text and reuses its submission ID without double posting', async () => {
  const pending = deferred(), calls = [];
  const { writer } = harness({ saveComment: (...args) => { calls.push(args); return calls.length === 1 ? pending.promise : Promise.resolve({ id: '1', createdAt: 1 }); } });
  writer.open('comment');
  input(writer, '  我的心得  ');
  const sending = writer.submit();
  await writer.submit();
  assert.equal(calls.length, 1);
  pending.reject(Error('网络断开'));
  await sending;
  assert.equal(writer.data.content, '  我的心得  ');
  assert.equal(writer.data.error, '网络断开');
  await writer.submit();
  assert.equal(calls[0][2], calls[1][2]);
  assert.equal(calls[1][1], '我的心得');
  assert.equal(writer.data.content, '');
  assert.equal(writer.data.mode, '');
  assert.equal(writer.data.busy, false);
});

test('editing after a failed publish gets a new submission ID and empty comments never submit', async () => {
  const ids = [];
  const { writer } = harness({ saveComment: async (ref, content, id) => { ids.push(id); throw Error('offline'); } });
  writer.open('comment');
  input(writer, '　\n  ');
  await writer.submit();
  assert.equal(ids.length, 0);
  input(writer, '甲');
  await writer.submit();
  input(writer, '乙');
  await writer.submit();
  assert.notEqual(ids[0], ids[1]);
});

test('new chapters cannot receive late publish results or delete actions from the previous chapter', async () => {
  const pending = deferred();
  const { component: c, writer, calls } = harness({ saveComment: () => pending.promise });
  await c.refresh();
  writer.open('comment');
  input(writer, '旧章点评');
  const task = writer.submit();
  c.data.chapter = writer.data.chapter = { id: 2 };
  await c.refresh();
  writer.open('comment');
  input(writer, '新章点评');
  pending.resolve({ id: 'old', createdAt: 1 });
  await task;
  assert.equal(writer.data.content, '新章点评');
  assert.equal(c.data.items.length, 0);
  c.data.items = [{ id: 'other', mine: false }];
  await c.remove({ currentTarget: { dataset: { id: 'other' } } });
  assert.equal(calls.length, 0);
});

test('account changes isolate drafts, and login resumes writing in the same panel', async () => {
  const { component: c, writer, owner, definition, store } = harness();
  await c.refresh();
  writer.open('comment');
  input(writer, '账号甲的草稿');
  owner('b');
  writer.open('comment');
  assert.equal(writer.data.content, '');
  owner('guest');
  await c.refresh();
  writer.open('comment');
  assert.equal(c.data.loggedIn, false);
  await writer.login();
  assert.equal(c.data.loggedIn, true);
  assert.equal(writer.data.mode, 'comment');
  assert.equal(writer.data.content, '账号甲的草稿');
  assert.equal(writer.data.busy, false);
  const pending = deferred();
  store.listComments = () => pending.promise;
  const loading = c.loadPage();
  definition.lifetimes.detached.call(c);
  c.setData = () => { throw Error('detached update'); };
  pending.resolve(empty());
  await loading;
});

test('expired sessions fall back to public comments without retaining delete permissions', async () => {
  const h = harness(); await h.component.refresh();
  h.component.data.items = [{ id: 'mine', mine: true }];
  h.store.listComments = async () => {
    if (h.store.account()) { h.owner('guest'); throw Object.assign(Error('expired'), { status: 401 }); }
    return { items: [{ id: 'mine', mine: false, createdAt: 1 }], total: 1, cursor: '' };
  };
  await h.component.loadPage(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.component.data.loggedIn, false); assert.equal(h.component.data.items[0].mine, false);
  assert.equal(h.component.data.loading, false);
});

test('pagination retries preserve previous entries and do not duplicate rows', async () => {
  let calls = 0; const cursors = [];
  const { component: c } = harness({ listComments: async (_, cursor) => {
    cursors.push(cursor);
    if (++calls === 1) return { items: [{ id: '3', createdAt: 1 }], total: 3, cursor: '3' };
    if (calls === 2) throw Error('offline');
    return { items: [{ id: '3', createdAt: 1 }, { id: '2', createdAt: 1 }], total: 3, cursor: '' };
  } });
  await c.refresh(); await c.more(); assert.equal(c.data.items.length, 1); assert.equal(c.data.cursor, '3');
  await c.retry(); assert.deepEqual(Array.from(c.data.items, row => row.id), ['3', '2']); assert.deepEqual(cursors, ['', '3', '3']);
});

test('confirmed deletes update the list, and delete failures preserve it', async () => {
  const { component: c, store } = harness(); await c.refresh();
  c.data.items = [{ id: '1', mine: true }]; c.data.total = 1;
  store.deleteComment = async () => { throw Error('offline'); };
  await c.remove({ currentTarget: { dataset: { id: '1' } } });
  assert.equal(c.data.items.length, 1); assert.equal(c.data.deleting, '');
  store.deleteComment = async () => {};
  await c.remove({ currentTarget: { dataset: { id: '1' } } });
  assert.equal(c.data.items.length, 0); assert.equal(c.data.total, 0);
});

test('posted comments immediately update only the matching list', async () => {
  const { component: c, store } = harness();
  await c.refresh();
  c.data.items = [{ id: 'other', mine: false, author: '另一位学友' }];
  c.data.total = 1;
  const saved = { id: '1', mine: true, author: '微信昵称', createdAt: 1 };
  c.commentPosted({ ...c.data.ref, chapterId: 'old' }, saved);
  assert.equal(c.data.total, 1);
  const pending = deferred();
  store.listComments = () => pending.promise;
  const loading = c.commentPosted(c.data.ref, saved);
  assert.equal(c.data.total, 2);
  assert.equal(c.data.items[0].avatarText, '微');
  assert.equal(c.data.items[1].author, '另一位学友');
  pending.resolve({ items: [saved], total: 2, cursor: '' });
  await loading;
});

test('private notes keep their linked chapter and draft through collapse, error and retry', async () => {
  const drafts = new Map();
  let blocked = true;
  const { writer } = harness({
    getDraft: key => drafts.get(key),
    setDraft: (key, note) => drafts.set(key, note),
    saveDraft: async (key, note) => drafts.set(key, note),
    synchronize: async () => {},
    saveNote: async (note, draftId) => {
      assert.equal(note.ref.chapterId, '1');
      assert.equal(note.content, '这是一条私密笔记');
      assert.equal(draftId, 'ref:chapter:1:1');
      if (blocked) throw Error('网络断开');
      return { ...note, version: 1 };
    }
  });
  writer.open('note');
  assert.equal(writer.data.title, '读《第1条》');
  input(writer, '这是一条私密笔记');
  writer.collapse();
  assert.equal(writer.data.resumeMode, 'note');
  writer.resume();
  assert.equal(writer.data.content, '这是一条私密笔记');
  await writer.submit();
  assert.equal(writer.data.error, '网络断开');
  assert.equal(writer.data.content, '这是一条私密笔记');
  blocked = false;
  await writer.submit();
  assert.equal(writer.data.mode, '');
  assert.equal(writer.data.resumeMode, '');
});
