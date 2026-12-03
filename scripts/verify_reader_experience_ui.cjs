// Runs only in an isolated temporary project with a fake API/account and scoped test storage.
const automator = require('miniprogram-automator');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const reuseProject = process.env.READER_QA_PROJECT;
const project = reuseProject || fs.mkdtempSync(path.join(os.tmpdir(), 'qingnang-reader-ui-'));
const folder = process.env.READER_QA_OUTPUT || path.join(root, 'outputs/reader-experience-qa');
fs.mkdirSync(folder, { recursive: true });
const storagePrefix = reuseProject
  ? /const PREFIX = '([^']+)'/.exec(fs.readFileSync(path.join(project, 'utils/learning-store.js'), 'utf8'))[1]
  : 'qingnang.reader-ui.' + Date.now() + ':';
const user = { id: 'a'.repeat(32), token: 'c'.repeat(64), expiresAt: Date.now() + 86400000,
  nickname: '杏林学友', avatarUrl: '/assets/personal/book.png' };
if (!reuseProject) {
fs.cpSync(path.join(root, 'miniprogram'), project, { recursive: true });
const config = JSON.parse(fs.readFileSync(path.join(project, 'project.config.json'), 'utf8'));
config.projectname = '青囊详情离线验收';
fs.writeFileSync(path.join(project, 'project.config.json'), JSON.stringify(config));
const app = JSON.parse(fs.readFileSync(path.join(project, 'app.json'), 'utf8'));
delete app.plugins;
fs.writeFileSync(path.join(project, 'app.json'), JSON.stringify(app));
fs.writeFileSync(path.join(project, 'app.js'), 'App({getDisclaimer(){return "本内容仅供学习参考";}});');
const storeFile = path.join(project, 'utils/learning-store.js');
fs.writeFileSync(storeFile, fs.readFileSync(storeFile, 'utf8').replaceAll('qingnang.learning.v2:', storagePrefix)
  .replaceAll('qingnang.learning.v1:', storagePrefix + 'legacy:').replaceAll("'noteDraft'", JSON.stringify(storagePrefix + 'noteDraft')));
const readerFile = path.join(project, 'pages/books/reader/reader.js');
fs.writeFileSync(readerFile, fs.readFileSync(readerFile, 'utf8').replaceAll('bookReader', storagePrefix + 'bookReader'));
fs.writeFileSync(path.join(project, 'utils/request.js'), 'const user=' + JSON.stringify(user) + ';\nconst records = {};\nmodule.exports.request=' + (async function(options) {
  const endpoint = options.path.split('?')[0];
  if (endpoint === '/api/personal/session') return { ...user };
  if (endpoint === '/api/personal/profile') { Object.assign(user, { nickname: options.data.nickname }); return { ...user }; }
  if (endpoint === '/api/personal/records') {
    if (options.method !== 'POST') return { records: Object.values(records), cursor: '' };
    const { record, draftKey } = options.data;
    const saved = { ...record, version: (records[record.key]?.version || 0) + 1, updatedAt: Date.now() };
    records[record.key] = saved;
    if (draftKey) {
      const clearedDraft = { kind: 'draft', key: draftKey, version: 1, deleted: true };
      records[draftKey] = clearedDraft;
      return { ...saved, clearedDraft };
    }
    return saved;
  }
  if (endpoint === '/api/personal/import') return { records: [] };
  if (endpoint.endsWith('/comments')) throw new Error('详情页不应加载公开点评');
  if (endpoint === '/api/books/1') return { id: 1, name: '黄帝内经', chapters: [{ id: 1, title: '上古天真论' }, { id: 2, title: '第二章' }] };
  if (endpoint === '/api/books/1/chapters/2') return { id: 2, title: '第二章', content: '第二章正文。', shiyi: '' };
  if (endpoint === '/api/books/1/chapters/1') return { id: 1, title: '上古天真论', content: '食饮有节，起居有常。', shiyi: '饮食和起居应当有规律。这里的解说也可以长按选择复制。' };
  if (endpoint === '/api/meridians/1') return { id: 1, title: '经络示例', classification: '经脉',
    related_points: ['天池','天泉','曲泽','郄门','间使','内关','大陵'].map((name, i) => ({ id: i + 1, name, code: 'PC' + (i + 1) })),
    sections: [{ title: '循行', source: '经典文献', text: '经脉循行文字，可以长按选中复制。' }] };
  if (endpoint === '/api/cases/1') return { id: 1, title: '医案示例', source: '临证指南医案', tags: ['咳嗽'],
    content: '原文第一段。\n原文第二段。', analysis: '医案解析内容。', method: '治法文字', course_days: '三日', prescription: [{ name: '示例药材', dose: '原文剂量' }] };
  if (endpoint === '/api/prescriptions/1') return { id: 1, title: '经方示例', tags: [], source: '伤寒论', modern_dose: '原文剂量', indications: '主治文字', explanation: '方义方解', decoction: '煎服法文字' };
  if (endpoint === '/api/acupoints/1') return { id: 1, title: '穴位示例', name: '穴位示例', pinyin: 'Xuè Wèi', locate: '穴位定位文字', indications: '主治文字' };
  return { items: [], total: 0, cursor: '' };
}).toString() + ';');
}
let mini;
const exceptions = [];
const checks = [];
async function checkDisclaimer(page) {
  const notes = await page.$('#related-notes');
  await page.waitFor(async () => (await notes.data('ref')) && !(await notes.data('loading')));
  const list = await notes.$('.related-notes');
  const bottom = Number((await list.offset()).top) + Number((await list.size()).height);
  assert.ok(Number((await (await page.$('.disclaimer')).offset()).top) >= bottom, 'Content notice must follow the entire note list');
}
async function checkFirstKeyboard(page, writer, scroll, sheetHeight) {
  const { width, height } = await page.size();
  const keyboardHeight = Math.round(height * 0.39);
  assert.equal(await writer.data('keyboardActive'), false);
  await writer.callMethod('applyKeyboardHeight', keyboardHeight);
  await page.waitFor(async () => (await writer.data('keyboardInset')) === keyboardHeight);
  const sheet = await writer.$('.writing-sheet');
  const dock = await writer.$('.writing-dock');
  assert.ok(Math.abs((await sheet.size()).height - sheetHeight * width / 750) <= 2);
  assert.ok(Math.abs((await dock.size()).height - (await sheet.size()).height - keyboardHeight) <= 1);
  const submit = await writer.$('.writing-submit');
  assert.ok((await submit.offset()).top + (await submit.size()).height <= height - keyboardHeight + 2);
  assert.ok((await scroll.size()).height >= 32);
  await scroll.scrollTo(0, 10000);
  await page.waitFor(350);
  assert.ok(await scroll.property('scrollTop') > 0);
  await writer.callMethod('applyKeyboardHeight', 0);
  await page.waitFor(async () => !(await writer.data('keyboardActive')));
}
async function checkWriting(page, { reader = false } = {}) {
  const notes = await page.$('#related-notes');
  const writer = await page.$('writing-composer');
  const scroll = await page.$(reader ? '.reader-scroll' : '.detail-scroll');
  const originalHeight = (await scroll.size()).height;
  await page.waitFor(async () => (await notes.data('ref')) && !(await notes.data('loading')));
  assert.equal((await page.$$('learning-actions')).length, 1);
  assert.equal(await page.$('content-comments'), null);
  assert.match(await (await notes.$('.notes-heading')).text(), /我的笔记/);
  const initialCount = (await notes.data('items')).length;
  await scroll.scrollTo(0, 100000);
  await page.waitFor(350);
  const favorite = await notes.$('.notes-favorite');
  await favorite.tap();
  await page.waitFor(async () => (await notes.data('favorite')) && !(await notes.data('busy')));
  await favorite.tap();
  await page.waitFor(async () => !(await notes.data('favorite')) && !(await notes.data('busy')));
  const heading = await notes.$('.notes-heading');
  const label = await notes.$('.notes-label'), actions = await notes.$('.notes-actions');
  assert.ok((await actions.offset()).left >= (await label.offset()).left + (await label.size()).width);
  assert.ok(Math.abs((await actions.offset()).top - (await heading.offset()).top) < 10);
  await (await notes.$('.notes-write')).tap();
  await page.waitFor(async () => (await writer.data('mode')) === 'note');
  assert.ok(await writer.$('.writing-title'));
  assert.equal(await writer.$('.writing-source'), null);
  assert.match(await (await writer.$('.writing-meta')).text(), /仅自己可见/);
  assert.ok((await scroll.size()).height < originalHeight);
  assert.equal(await scroll.property('scrollY'), true);
  if (page.path.startsWith('pages/cases/')) await checkFirstKeyboard(page, writer, scroll, 316);
  await (await writer.$('.writing-content')).input('模拟器关联笔记');
  await (await writer.$('.writing-close')).tap();
  assert.equal(await writer.data('resumeMode'), 'note');
  await (await writer.$('.writing-resume button')).tap();
  assert.equal(await writer.data('content'), '模拟器关联笔记');
  const name = reader ? 'chapter' : page.path.split('/')[1];
  await mini.screenshot({ path: path.join(folder, name + '-write-note.png') });
  await (await writer.$('.writing-submit')).tap();
  await page.waitFor(async () => !(await writer.data('mode')) && (await notes.data('items')).length === initialCount + 1);
  assert.match(await (await notes.$('.notes-count')).text(), new RegExp(String(initialCount + 1)));
  await mini.callWxMethod('hideToast');
  await scroll.scrollTo(0, 100000);
  await page.waitFor(350);
  await mini.screenshot({ path: path.join(folder, name + '-notes.png') });
  if (page.path.startsWith('pages/cases/')) {
    await (await notes.$('.note-block')).tap();
    await page.waitFor(300);
    const editor = await mini.currentPage();
    assert.equal(editor.path, 'pages/notes/editor/editor');
    await editor.waitFor(async () => !(await editor.data('busy')));
    await (await editor.$('.editor-content')).input('编辑后的关联笔记');
    await (await editor.$('.save-note')).tap();
    await page.waitFor(async () => (await notes.data('items')).some(row => row.content === '编辑后的关联笔记'));
    await (await notes.$('.note-block')).tap();
    await page.waitFor(300);
    const deletingEditor = await mini.currentPage();
    await deletingEditor.waitFor(async () => !(await deletingEditor.data('busy')));
    await mini.mockWxMethod('showModal', { confirm: true, cancel: false });
    try { await (await deletingEditor.$('.delete-note')).tap(); }
    finally { await mini.restoreWxMethod('showModal'); }
    await page.waitFor(async () => (await notes.data('items')).length === initialCount);
  }
}
const watchdog = setTimeout(() => { console.error('UI verification timed out'); process.exit(1); }, 180000);
(async () => {
  const cli = process.env.WECHAT_CLI || 'C:/Program Files (x86)/Tencent/微信web开发者工具/cli.bat';
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const autoPort = Number(process.env.READER_QA_PORT || 9435);
  let output = JSON.stringify({ autoPort });
  if (!reuseProject) {
    try {
      output = execFileSync('powershell.exe', ['-NoProfile', '-Command', '& ' + quote(cli) + ' auto --project ' + quote(project) + ' --auto-port ' + autoPort + ' --trust-project'],
        { timeout: 45000, windowsHide: true, stdio: 'pipe', encoding: 'utf8' });
    } catch (error) {
      // The CLI may leave inherited pipes open after successfully starting automation.
      if (error.code !== 'ETIMEDOUT' || !/"autoPort"\s*:\s*\d+/.test(error.stdout || '')) throw error;
      output = error.stdout;
    }
  }
  const port = /"autoPort"\s*:\s*(\d+)/.exec(output);
  if (!port) throw Error('Developer tools did not return an automation port: ' + output);
  mini = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + port[1] });
  mini.on('exception', error => exceptions.push(error));
  for (let attempt = 0; !(await mini.currentPage().catch(() => null)); attempt++) {
    if (attempt >= 60) throw Error('Mini program did not finish compiling');
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  console.log('Checking profile');
  await mini.callWxMethod('setStorageSync', storagePrefix + 'account', user);
  let page = await mini.switchTab('/pages/profile/index/index');
  await page.waitFor('reader-profile');
  const profile = await page.$('reader-profile');
  await profile.callMethod('cancel');
  assert.match(await (await profile.$('.profile-nickname')).text(), /^杏林(学友|读书人)$/);
  assert.equal(await profile.$('.profile-caption'), null);
  const edit = await profile.$('.profile-edit');
  const editOffset = await edit.offset();
  const avatar = await profile.$('.profile-avatar');
  const avatarOffset = await avatar.offset();
  assert.ok(Math.abs(Number(editOffset.top) - Number(avatarOffset.top)) < 2);
  assert.ok(Number(editOffset.left) > Number(avatarOffset.left) + Number((await avatar.size()).width));
  await mini.screenshot({ path: path.join(folder, 'profile.png') });
  await edit.tap();
  assert.ok(await profile.$('.profile-dialog'));
  const tabBarHidden = () => mini.evaluate(() => {
    const pages = getCurrentPages();
    return pages[pages.length - 1].getTabBar().data.hidden;
  });
  assert.equal(await tabBarHidden(), true);
  await page.callMethod('onHide');
  assert.equal(await tabBarHidden(), false);
  await page.callMethod('onShow');
  assert.equal(await tabBarHidden(), true);
  await (await profile.$('.profile-cancel')).tap();
  assert.equal(await tabBarHidden(), false);
  await edit.tap();
  assert.doesNotMatch(await (await profile.$('.profile-form')).text(), /点击使用微信头像|确认后用于公开的学友点评/);
  assert.equal(await profile.$('.avatar-picker'), null);
  assert.equal(await profile.$('image'), null);
  assert.equal(await (await profile.$('.profile-avatar')).text(), '杏');
  await mini.screenshot({ path: path.join(folder, 'profile-editor.png') });
  await (await profile.$('.nickname-input')).input('青囊读书人');
  await (await profile.$('.profile-save')).tap();
  await page.waitFor(async () => (await page.data('user')).nickname === '青囊读书人');
  assert.equal(await (await profile.$('.profile-avatar')).text(), '青');
  assert.equal(await profile.$('.profile-dialog'), null);
  assert.equal(await tabBarHidden(), false);
  checks.push('头像行右上角编辑入口打开弹窗，保存后更新个人中心，弹窗无多余提示');
  console.log('Checking meridian grid');
  page = await mini.navigateTo('/pages/meridians/detail/detail?id=1');
  await page.waitFor('.point-cell');
  const cells = await page.$$('.point-cell');
  assert.equal(cells.length, 10);
  const widths = await Promise.all(cells.map(async cell => Number((await cell.size()).width)));
  assert.ok(widths.every(width => Math.abs(width - widths[0]) <= 1), JSON.stringify(widths));
  assert.equal(await (await page.$('.hero-name')).property('userSelect'), true);
  await checkDisclaimer(page);
  await mini.screenshot({ path: path.join(folder, 'meridian.png') });
  await checkWriting(page);
  checks.push('穴位表末行与所有单元格等宽');
  console.log('Checking chapter notes');
  page = await mini.navigateTo('/pages/books/reader/reader?id=1');
  await page.waitFor('.chapter-paragraph');
  for (const selector of ['.chapter-paragraph', '.chapter-commentary__body', '.chapter-title']) {
    assert.equal(await (await page.$(selector)).property('userSelect'), true);
  }
  const notes = await page.$('#related-notes');
  const width = Number((await page.size()).width);
  const offset = await (await notes.$('.related-notes')).offset();
  assert.ok(Number(offset.left) < width * 0.05, JSON.stringify(offset));
  assert.ok(Number(offset.left) >= width * 0.042, JSON.stringify(offset));
  assert.equal((await page.$$('.reader-tool')).length, 4);
  assert.equal((await page.$$('.reader-scroll')).length, 1);
  await checkWriting(page, { reader: true });
  const readerScroll = await page.$('.reader-scroll');
  for (const theme of ['paper', 'eye', 'night']) {
    await page.callMethod('selectTheme', { currentTarget: { dataset: { value: theme } } });
    await readerScroll.scrollTo(0, 100000);
    await page.waitFor(200);
    await mini.screenshot({ path: path.join(folder, 'chapter-notes-' + theme + '.png') });
  }
  await page.callMethod('goNextChapter');
  await page.waitFor(async () => (await page.data('chapter')).id === 2 && !(await notes.data('loading')));
  assert.equal((await notes.data('items')).length, 0);
  assert.equal(await notes.data('favorite'), false);
  await page.callMethod('goPreviousChapter');
  await page.waitFor(async () => (await page.data('chapter')).id === 1 && (await notes.data('items')).length === 1);
  checks.push('章末显示本章私人笔记，收藏仅作用于当前章；切换章节不串数据，工具栏保留四个操作');
  for (const [kind, selectors] of [['cases',['.detail-title','.original-line']], ['prescriptions',['.detail-title','.prescription-content']], ['acupoints',['.detail-title','.acupoint-content']]]) {
    page = await mini.navigateTo('/pages/' + kind + '/detail/detail?id=1');
    await page.waitFor('.detail-title');
    for (const selector of selectors) assert.equal(await (await page.$(selector)).property('userSelect'), true);
    await checkDisclaimer(page);
    await (await page.$('scroll-view')).scrollTo(0, 100000);
    await mini.screenshot({ path: path.join(folder, kind + '.png') });
    await checkWriting(page);
  }
  checks.push('医案、经方和穴位的详情文字可选中');
  checks.push('医案、经方、经络和穴位的平台内容说明位于完整笔记列表之后');
  checks.push('五类详情仅有章末或文末笔记区域，可收藏、取消收藏、保存及恢复笔记草稿；医案笔记编辑与删除返回后即时刷新');
  checks.push('笔记首次收到模拟键盘事件时，面板和操作按钮都在键盘上方');
  const guestNotes = await page.$('#related-notes');
  await mini.callWxMethod('removeStorageSync', storagePrefix + 'account');
  await guestNotes.callMethod('reloadNotes');
  assert.equal((await guestNotes.data('items')).length, 0);
  assert.equal(await guestNotes.data('loggedIn'), false);
  assert.equal(await guestNotes.data('favorite'), false);
  await (await guestNotes.$('.notes-write')).tap();
  const guestWriter = await page.$('writing-composer');
  await page.waitFor(async () => (await guestWriter.data('mode')) === 'note');
  assert.match(await (await guestWriter.$('.writing-guest')).text(), /微信登录后写笔记/);
  await mini.screenshot({ path: path.join(folder, 'guest-note.png') });
  await guestWriter.callMethod('collapse');
  checks.push('退出登录后私人笔记清空，写笔记入口提示登录');
  assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
  const { windowWidth, windowHeight } = await mini.callWxMethod('getWindowInfo');
  const report = { mockedApi: true, actualWeChatProfileAndClipboardVerified: false, viewport: { windowWidth, windowHeight }, checks, cellWidths: widths, exceptions };
  fs.writeFileSync(path.join(folder, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  clearTimeout(watchdog);
  if (mini) {
    const info = await mini.callWxMethod('getStorageInfoSync');
    for (const key of info.keys.filter(key => key.startsWith(storagePrefix))) await mini.callWxMethod('removeStorageSync', key);
    await mini.close();
  }
});
