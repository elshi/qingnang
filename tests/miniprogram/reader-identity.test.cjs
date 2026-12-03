const test = require('node:test');
const assert = require('node:assert/strict');
const { avatarText } = require('../../miniprogram/utils/reader-identity');

test('text avatars use the first Unicode character and a consistent empty-name fallback', () => {
  assert.equal(avatarText(' 笑看风云 '), '笑');
  assert.equal(avatarText('𠮷祥'), '𠮷');
  assert.equal(avatarText('🌱学友'), '🌱');
  assert.equal(avatarText('Alice'), 'A');
  assert.equal(avatarText('　'), '青');
  assert.equal(avatarText(null, '学友'), '学');
});
