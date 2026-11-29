const store = require('../../utils/learning-store');
const { avatarText } = require('../../utils/reader-identity');

Component({
  properties: { type: String, item: Object, chapter: Object, inset: { type: Boolean, value: true } },
  data: { ref: null, loggedIn: false, items: [], total: 0, cursor: '',
    loading: false, deleting: '', error: '', deleteError: '' },
  observers: {
    'type,item,chapter': function () { if (this.ready) this.refresh(); }
  },
  lifetimes: {
    attached() { this.ready = true; this.refresh(); },
    detached() { this.disposed = true; }
  },
  pageLifetimes: { show() { if (this.ready) this.refresh(true); } },
  methods: {
    noop() {},
    current(context) { return !this.disposed && this.context === context && context.owner === store.scope(); },
    refresh(force = false) {
      if (this.disposed) return;
      const { type, item, chapter } = this.data;
      const ref = (!item || (type === 'chapter' && !chapter)) ? null : store.reference(type, item,
        type === 'chapter' ? { chapterId: String(chapter.id), title: chapter.title, source: item.name || item.title } : {});
      const owner = store.scope();
      const key = owner + '/' + (ref ? store.refKey(ref) : '');
      if (this.context && this.context.key === key) {
        if (force && ref) return this.loadPage();
        return;
      }
      this.context = { key, owner, ref };
      this.setData({ ref, loggedIn: Boolean(store.account()), items: [], total: 0, cursor: '',
        error: '', deleteError: '', loading: false, deleting: '' });
      if (ref) return this.loadPage();
    },
    async loadPage(append = false) {
      const context = this.context;
      if (!context || !context.ref || !this.current(context)) return;
      const cursor = append ? this.data.cursor : '';
      if (append && (!cursor || this.data.loading)) return;
      const request = this.listRequest = {};
      this.failedAppend = append;
      this.setData({ loading: true, error: '' });
      try {
        const result = await store.listComments(context.ref, cursor);
        if (!this.current(context) || this.listRequest !== request) return;
        const items = result.items.map(item => ({ ...item, avatarText: avatarText(item.author, '书友'), dateLabel: store.dateLabel(item.createdAt) }));
        const previous = append ? this.data.items : [];
        const seen = new Set(previous.map(item => item.id));
        this.setData({ items: previous.concat(items.filter(item => !seen.has(item.id))),
          total: result.total, cursor: result.cursor, error: '' });
      } catch (error) {
        if (this.current(context) && this.listRequest === request) this.setData({ error: error.message });
        if (error.status === 401 && !this.disposed && this.context === context) this.refresh(true);
      } finally {
        if (this.current(context) && this.listRequest === request) this.setData({ loading: false });
      }
    },
    retry() { return this.loadPage(this.failedAppend); },
    more() { if (!this.data.deleting) return this.loadPage(true); },
    compose() { this.triggerEvent('compose', { mode: 'comment' }); },
    commentPosted(ref, saved) {
      const context = this.context;
      if (!context?.ref || !this.current(context) || store.refKey(ref) !== store.refKey(context.ref)) return;
      const exists = this.data.items.some(item => item.id === saved.id);
      this.setData({
        items: [{ ...saved, avatarText: avatarText(saved.author, '书友'), dateLabel: store.dateLabel(saved.createdAt) },
          ...this.data.items.filter(item => item.id !== saved.id)],
        total: this.data.total + (exists ? 0 : 1)
      });
      return this.loadPage();
    },
    async remove(event) {
      if (this.data.deleting) return;
      const context = this.context;
      if (!context || !this.current(context)) { this.refresh(); return; }
      const id = event.currentTarget.dataset.id;
      const item = this.data.items.find(row => row.id === id && row.mine);
      if (!item) return;
      this.setData({ deleting: id, deleteError: '' });
      try {
        const answer = await new Promise((resolve, reject) => wx.showModal({ title: '删除点评',
          content: '确定删除这条点评吗？', confirmText: '删除', confirmColor: '#a77936', success: resolve, fail: reject }));
        if (!answer.confirm || !this.current(context)) return;
        await store.deleteComment(id);
        if (!this.current(context)) return;
        this.listRequest = null;
        this.setData({ items: this.data.items.filter(row => row.id !== id), total: Math.max(0, this.data.total - 1), loading: false });
        wx.showToast({ title: '点评已删除', icon: 'success' });
        await this.loadPage();
      } catch (error) {
        if (this.current(context)) this.setData({ deleteError: error.message || '删除失败，请重试' });
        if (error.status === 401 && !this.disposed && this.context === context) this.refresh(true);
      } finally { if (this.current(context)) this.setData({ deleting: '' }); }
    }
  }
});
