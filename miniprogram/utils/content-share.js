const targets = {
  chapter: { path: '/pages/books/reader/reader', category: '医书' },
  case: { path: '/pages/cases/detail/detail', category: '医案' },
  prescription: { path: '/pages/prescriptions/detail/detail', category: '经方' },
  meridian: { path: '/pages/meridians/detail/detail', category: '经络' },
  acupoint: { path: '/pages/acupoints/detail/detail', category: '穴位' }
};

function contentShare(type, item, chapter) {
  const share = {
    title: '青囊经典',
    path: '/pages/home/home',
    // Always use public artwork: the current screen may contain private notes.
    imageUrl: '/assets/common/share-cover.png'
  };
  const target = targets[type];
  if (!target || !item || item.id === undefined || item.id === null) return share;
  if (type === 'chapter' && (!chapter || chapter.id === undefined || chapter.id === null)) return share;
  const title = type === 'chapter'
    ? [item.name || item.title, chapter.title].filter(Boolean).join(' · ')
    : item.title || item.name;
  if (title) share.title = `${target.category}｜${title}`;
  share.path = `${target.path}?id=${encodeURIComponent(item.id)}`;
  if (type === 'chapter') share.path += `&chapterId=${encodeURIComponent(chapter.id)}`;
  return share;
}

module.exports = { contentShare };
