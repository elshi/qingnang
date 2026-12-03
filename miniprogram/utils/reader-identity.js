function avatarText(nickname, fallback = '青囊学友') {
  return Array.from(String(nickname || '').trim() || fallback)[0];
}

module.exports = { avatarText };
