const store = require('../../utils/learning-store');

Component({
  properties: { type: String, item: Object, chapter: Object, track: { type: Boolean, value: true }, inset: { type: Boolean, value: true } },
  data: { ref: null, favorite: false, busy: false, items: [], loggedIn: false, loading: false, error: '' },
  observers: {
    'type,item,chapter'() { if (this.ready) this.reloadNotes(); }
  },
  lifetimes: {
    attached() { this.ready = true; this.reloadNotes(); },
    detached() { this.disposed = true; }
  },
  pageLifetimes: {
    show() { if (this.ready) this.reloadNotes(); }
  },
  methods: {
    noop() {},
    current(context) { return !this.disposed && this.context === context && context.owner === store.scope(); },
    refresh(track = false) {
      if (this.disposed) return;
      const { type, item, chapter } = this.data;
      const ref = item && (type !== 'chapter' || chapter)
        ? store.reference(type, item, type === 'chapter'
          ? { chapterId: String(chapter.id), title: chapter.title, source: item.name || item.title } : {})
        : null;
      const owner = store.scope();
      const key = owner + '/' + (ref ? store.refKey(ref) : '');
      if (this.context?.key !== key) {
        this.context = { key, owner, ref, visited: false };
        this.notesRequest = null;
        this.favoriteRequest = null;
        this.setData({ error: '', loading: false, busy: false });
      }
      const loggedIn = Boolean(store.account());
      const items = loggedIn && ref ? store.relatedNotes(ref).map(({ key, title, content, updatedAt }) => ({
        key, title, content, dateLabel: store.dateLabel(updatedAt)
      })) : [];
      this.setData({ ref, loggedIn, items, favorite: Boolean(loggedIn && ref && store.isFavorite(ref)) });
      // The reader records its own scroll position. Other details record one visit per context.
      if (track && this.data.track && loggedIn && ref && !this.context.visited) {
        this.context.visited = true;
        store.visit(ref);
      }
    },
    async reloadNotes() {
      if (this.disposed) return;
      this.refresh(true);
      const context = this.context;
      if (!context.ref || !this.data.loggedIn) return;
      const request = this.notesRequest = {};
      this.setData({ loading: true, error: '' });
      try {
        const pending = await store.synchronize();
        if (this.current(context) && request === this.notesRequest && pending) {
          this.setData({ error: '有待处理的恢复副本，请打开对应笔记核对' });
        }
      } catch (error) {
        if (this.current(context) && request === this.notesRequest) {
          this.setData({ error: error.message + '；当前显示上次缓存' });
        }
      } finally {
        if (!this.disposed && request === this.notesRequest) {
          this.setData({ loading: false });
          this.refresh(false);
        }
      }
    },
    async loginForNotes() {
      try { await store.requireLogin(); await this.reloadNotes(); }
      catch (error) {
        if (!this.disposed) { this.refresh(false); this.setData({ error: error.message }); }
      }
    },
    editRelatedNote(event) {
      this.refresh(false);
      const key = event.currentTarget.dataset.key;
      if (this.data.items.some(item => item.key === key)) store.editNote(null, key);
    },
    async favorite() {
      this.refresh(false);
      if (this.data.busy || !this.data.ref) return;
      const context = this.context;
      const request = this.favoriteRequest = {};
      this.setData({ busy: true });
      try {
        const favorite = await store.toggleFavorite(context.ref);
        if (!this.disposed && request === this.favoriteRequest &&
            (context.owner === 'guest' || context.owner === store.scope())) {
          wx.showToast({ title: favorite ? '已收藏' : '已取消收藏', icon: 'none' });
          await this.reloadNotes();
        }
      } catch (error) {
        if (!this.disposed && request === this.favoriteRequest &&
            (context.owner === 'guest' || context.owner === store.scope())) {
          wx.showToast({ title: error.message, icon: 'none' });
        }
      } finally {
        if (!this.disposed && request === this.favoriteRequest) {
          this.setData({ busy: false });
          this.refresh(false);
        }
      }
    },
    note() {
      this.refresh(false);
      if (this.data.ref) this.triggerEvent('compose', { mode: 'note' });
    }
  }
});
