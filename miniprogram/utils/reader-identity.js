function avatarText(nickname, fallback = '青囊书友') {
  return Array.from(String(nickname || '').trim() || fallback)[0];
}

module.exports = { avatarText };
