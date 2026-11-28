const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../../miniprogram/components/reader-profile/index.js'), 'utf8');

function harness(updateProfile) {
  let definition;
  const user = { id: 'a', nickname: '原昵称', avatarUrl: 'https://example.com/old.jpg' };
  let activeUser = user;
  const events = [];
  vm.runInNewContext(code, { Component: value => { definition = value; }, require: () => ({ account: () => activeUser, updateProfile }) });
  const c = { ...definition.methods, owner: user.id, data: { ...structuredClone(definition.data), user },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name) { events.push(name); } };
  return { c, events, definition, switchAccount(value) { activeUser = value; } };
}

test('the profile form uses the submitted WeChat nickname and retains edits after a failed save', async () => {
  let fail = true;
  const calls = [];
  const { c, events } = harness(async value => { calls.push(value); if (fail) throw Error('网络中断'); });
  c.edit(); c.chooseAvatar({ detail: { avatarUrl: 'wxfile://selected' } });
  await c.save({ detail: { value: { nickname: '微信填充的昵称' } } });
  assert.equal(c.data.nickname, '微信填充的昵称');
  assert.equal(c.data.avatarPath, 'wxfile://selected');
  assert.equal(c.data.editing, true); assert.equal(c.data.saving, false); assert.equal(c.data.error, '网络中断');
  assert.deepEqual(events, []);
  fail = false;
  await c.save({ detail: { value: { nickname: c.data.nickname } } });
  assert.equal(calls[1].nickname, '微信填充的昵称');
  assert.equal(calls[1].avatarPath, 'wxfile://selected');
  assert.equal(c.data.editing, false);
  assert.deepEqual(events, ['saved']);
});

test('cancelled profile edits do not save or change the displayed account', () => {
  const { c } = harness(() => assert.fail('Unexpected save'));
  c.edit(); c.nicknameInput({ detail: { value: '未保存' } });
  c.chooseAvatar({ detail: {} });
  assert.equal(c.data.avatarPath, '');
  c.cancel();
  assert.equal(c.data.user.nickname, '原昵称');
  c.edit(); assert.equal(c.data.nickname, '原昵称');
});

test('a detached editor does not display late profile-save results', async () => {
  let finish;
  const { c, definition, events } = harness(() => new Promise(resolve => { finish = resolve; }));
  c.edit();
  const pending = c.save({ detail: { value: { nickname: '新昵称' } } });
  definition.lifetimes.detached.call(c);
  c.setData = () => assert.fail('Detached update');
  finish(); await pending;
  assert.deepEqual(events, []);
});

test('an old profile form cannot submit into a newly active account', async () => {
  const { c, switchAccount, events } = harness(() => assert.fail('Must not write the previous profile into another account'));
  c.edit(); c.chooseAvatar({ detail: { avatarUrl: 'wxfile://previous-account' } });
  switchAccount({ id: 'b' });
  await c.save({ detail: { value: { nickname: '之前账号的昵称' } } });
  assert.equal(c.data.avatarPath, '');
  assert.equal(c.data.editing, false);
  assert.match(c.data.error, /账号已变更/);
  assert.deepEqual(events, []);
});
