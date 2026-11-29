const store = require('../../utils/learning-store');

Component({
  properties: { type: String, item: Object, chapter: Object },
  data: {
    mode: '', resumeMode: '', loggedIn: false, focusContent: false,
    title: '', content: '', length: 0, busy: false, error: '', draftStatus: '', conflict: false,
    keyboardInset: 0, keyboardActive: false, scrollField: ''
  },
  observers: {
    'type,item,chapter'() { if (this.sessions) this.refresh(); }
  },
  lifetimes: {
    attached() {
      this.sessions = new Map();
      this.refresh();
    },
    detached() {
      this.disposed = true;
      this.stopKeyboard();
      this.flushDraft(this.session);
      this.sessions.clear();
    }
  },
  pageLifetimes: {
    show() {
      this.pageHidden = false;
      if (!this.sessions) return;
      this.refresh();
      if (this.data.mode && this.data.loggedIn) this.startKeyboard();
    },
    hide() {
      this.pageHidden = true;
      this.flushDraft(this.session);
      this.stopKeyboard();
    }
  },
  methods: {
    refresh(keepMode = '') {
      if (this.disposed) return;
      const { type, item, chapter } = this.data;
      const ref = item && (type !== 'chapter' || chapter)
        ? store.reference(type, item, type === 'chapter'
          ? { chapterId: String(chapter.id), title: chapter.title, source: item.name || item.title } : {})
        : null;
      const owner = store.scope();
      const key = ref ? owner + '/' + store.refKey(ref) : '';
      this.setData({ loggedIn: Boolean(store.account()) });
      if (this.session?.key === key) return;
      this.rememberResume();
      this.flushDraft(this.session);
      this.stopKeyboard();
      this.session = ref ? this.sessions.get(key) || { key, owner, ref, comment: { content: '' }, note: null, resumeMode: '' } : null;
      if (this.session) this.sessions.set(key, this.session);
      this.showMode(ref ? keepMode : '', Boolean(keepMode));
    },
    current(session) {
      return Boolean(session && !this.disposed && this.session === session && session.owner === store.scope());
    },
    showMode(mode, focusOnOpen = false) {
      const session = this.session;
      const loggedIn = Boolean(store.account());
      let editor;
      if (mode === 'comment') editor = session.comment;
      if (mode === 'note' && loggedIn) editor = this.openNote(session);
      const value = mode === 'note' ? editor?.value : editor;
      if (mode && loggedIn) this.startKeyboard();
      const keyboard = this.keyboard;
      const requestFocus = Boolean(focusOnOpen && keyboard && !editor?.busy);
      if (requestFocus) keyboard.openingFocus = true;
      this.setData({
        mode, resumeMode: session?.resumeMode || '',
        ...(focusOnOpen || !mode ? { focusContent: requestFocus } : {}),
        title: value?.title || '', content: value?.content || '', length: (value?.content || '').length,
        busy: Boolean(editor?.busy || (!loggedIn && this.loginTask)), error: editor?.error || '',
        draftStatus: editor?.status || '', conflict: Boolean(editor?.conflict),
        scrollField: editor?.error ? 'writing-feedback' : this.data.scrollField
      }, () => {
        if (!requestFocus || this.keyboard !== keyboard || !keyboard.openingFocus) return;
        // Allow one more focus transition if the native keyboard missed the first layout.
        keyboard.focusTimer = setTimeout(() => {
          if (!keyboard.openingFocus || this.keyboard !== keyboard || !this.current(session) || this.data.busy) return;
          this.setData({ focusContent: false }, () => {
            if (keyboard.openingFocus && this.keyboard === keyboard && this.current(session) && !this.data.busy) {
              this.setData({ focusContent: true });
            }
            keyboard.openingFocus = false;
          });
        }, 400);
      });
    },
    open(mode) {
      this.refresh();
      if (!this.session || (mode !== 'comment' && mode !== 'note') || mode === this.data.mode) return;
      this.rememberResume();
      this.flushDraft(this.session);
      this.stopKeyboard();
      this.showMode(mode, true);
    },
    resume() { this.open(this.data.resumeMode); },
    collapse() {
      this.rememberResume();
      this.flushDraft(this.session);
      this.stopKeyboard();
      this.showMode('');
    },
    rememberResume() {
      const session = this.session;
      const { mode } = this.data;
      if (!session || !mode) return;
      if (this.hasDraft(session, mode)) session.resumeMode = mode;
      else if (session.resumeMode === mode) session.resumeMode = '';
    },
    hasDraft(session, mode) {
      return mode === 'comment' ? Boolean(session.comment.content.trim()) : Boolean(session.note?.changed);
    },
    startKeyboard() {
      if (this.keyboard || this.pageHidden || this.disposed) return;
      const window = wx.getWindowInfo?.() || {};
      const state = this.keyboard = {
        fullHeight: window.windowHeight || 0, width: window.windowWidth, height: 0, field: ''
      };
      if (wx.onKeyboardHeightChange && wx.offKeyboardHeightChange) {
        state.listener = ({ height }) => this.applyKeyboardHeight(height, state);
        wx.onKeyboardHeightChange(state.listener);
      }
      if (wx.onWindowResize && wx.offWindowResize) {
        state.resizeListener = ({ size }) => {
          if (this.keyboard !== state || !(size?.windowHeight > 0)) return;
          if (size.windowWidth > 0 && state.width && size.windowWidth !== state.width) {
            state.width = size.windowWidth;
            state.fullHeight = size.windowHeight;
          }
          state.viewportHeight = size.windowHeight;
          state.fullHeight = Math.max(state.fullHeight, size.windowHeight);
          this.layoutKeyboard(state);
        };
        wx.onWindowResize(state.resizeListener);
      }
    },
    stopKeyboard() {
      const state = this.keyboard;
      this.keyboard = null;
      clearTimeout(state?.focusTimer);
      if (state?.listener) wx.offKeyboardHeightChange(state.listener);
      if (state?.resizeListener) wx.offWindowResize(state.resizeListener);
      if (state?.height || state?.field) wx.hideKeyboard({ fail() {} });
      if (!this.disposed && (this.data.keyboardActive || this.data.scrollField || this.data.focusContent)) {
        this.setData({ keyboardInset: 0, keyboardActive: false, scrollField: '', focusContent: false });
      }
    },
    focus(event) {
      const state = this.keyboard;
      if (!state) return;
      state.field = event.currentTarget.dataset.field;
      if (event.detail?.height > 0) this.applyKeyboardHeight(event.detail.height, state);
      if (state.field !== 'writing-content' || state.height) state.openingFocus = false;
      if (state.height) this.setData({ scrollField: state.field });
    },
    blurContent() {
      const state = this.keyboard;
      if (state?.field !== 'writing-content') return;
      state.field = '';
      if (this.data.focusContent) state.openingFocus = false;
    },
    keyboardChanged(event) {
      this.applyKeyboardHeight(event.detail.height);
    },
    applyKeyboardHeight(height, state = this.keyboard) {
      if (!state || this.keyboard !== state) return;
      state.height = Math.max(0, Number(height) || 0);
      if (state.height && state.field === 'writing-content') state.openingFocus = false;
      this.layoutKeyboard(state);
    },
    layoutKeyboard(state) {
      // A resized viewport already accounts for part or all of the native keyboard.
      const viewportHeight = state.viewportHeight || wx.getWindowInfo?.()?.windowHeight || state.fullHeight;
      const keyboardInset = Math.max(0, state.height - Math.max(0, state.fullHeight - viewportHeight));
      const keyboardActive = state.height > 0;
      if (keyboardInset === this.data.keyboardInset && keyboardActive === this.data.keyboardActive) return;
      this.setData({ keyboardInset, keyboardActive, scrollField: keyboardActive ? state.field : '' });
    },
    async login() {
      if (!this.session || this.loginTask || this.data.busy || !this.data.mode) return;
      const { key, ref } = this.session;
      const task = this.loginTask = store.login();
      this.setData({ busy: true, error: '' });
      try {
        await task;
        if (this.disposed) return;
        this.refresh(this.session?.key === key ? this.data.mode : '');
        this.triggerEvent('changed', { kind: 'account', ref });
      } catch (error) {
        if (!this.disposed && this.session?.key === key && this.data.mode) this.setData({ error: error.message });
      } finally {
        if (this.loginTask === task) this.loginTask = null;
        if (!this.disposed && !store.account()) this.setData({ busy: false });
      }
    },
    openNote(session) {
      if (session.note) return session.note;
      const { ref } = session;
      const draftId = 'ref:' + store.refKey(ref);
      const draft = store.getDraft(draftId);
      const note = session.note = {
        draftId, changed: Boolean(draft), status: draft ? '已恢复草稿' : '',
        value: draft ? this.noteValue(draft) : {
          title: ('读《' + ref.title + '》').slice(0, 80), content: '', ref,
          key: 'note:' + store.id(), version: 0, createdAt: Date.now()
        }
      };
      if (!draft) store.synchronize().then(() => {
        if (!this.current(session) || session.note !== note || note.changed || note.busy) return;
        const synced = store.getDraft(draftId);
        if (!synced) return;
        note.value = this.noteValue(synced);
        note.changed = true;
        note.status = '已恢复草稿';
        if (this.data.mode === 'note') this.showMode('note');
      }).catch(() => {});
      return note;
    },
    noteValue(draft) {
      return {
        key: draft.key?.startsWith('note:') ? draft.key : 'note:' + store.id(),
        version: draft.version || 0, title: draft.title || '', content: draft.content || '',
        ref: draft.ref || null, createdAt: draft.createdAt || Date.now()
      };
    },
    input(event) {
      const session = this.session;
      if (!this.current(session) || this.data.busy) return;
      if (this.keyboard) this.keyboard.openingFocus = false;
      const text = event.detail.value;
      if (this.data.mode === 'comment') {
        session.comment.content = text;
        session.comment.error = '';
        this.setData({ content: text, length: text.length, error: '' });
      } else if (this.data.mode === 'note' && session.note) {
        const field = event.currentTarget.dataset.field === 'writing-title' ? 'title' : 'content';
        const note = session.note;
        note.value = { ...note.value, [field]: text };
        note.changed = true;
        note.dirty = true;
        note.error = '';
        try {
          store.setDraft(note.draftId, note.value);
          note.status = '草稿待同步';
        } catch (error) {
          note.status = '';
          note.error = '本机草稿保存失败，请检查存储空间';
        }
        clearTimeout(note.timer);
        note.timer = setTimeout(() => this.flushDraft(session), 1500);
        this.setData({ [field]: text, draftStatus: note.status, error: note.error });
      }
    },
    flushDraft(session) {
      const note = session?.note;
      if (!note) return;
      clearTimeout(note.timer);
      if (!note.dirty || note.busy || session.owner !== store.scope()) return;
      const value = note.value;
      note.dirty = false;
      const task = note.draftTask = store.saveDraft(note.draftId, value);
      task.then(() => {
        if (note.value === value) note.status = '草稿已保存';
      }, () => {
        if (note.value !== value) return;
        note.dirty = true;
        note.status = '草稿未同步';
      }).finally(() => {
        if (note.draftTask === task) note.draftTask = null;
        if (this.current(session) && session.note === note && this.data.mode === 'note' && note.value === value) {
          this.setData({ draftStatus: note.status });
        }
      });
    },
    async submit() {
      const session = this.session;
      const mode = this.data.mode;
      if (!session || !mode || this.data.busy) return;
      if (!this.current(session)) {
        this.refresh(mode);
        this.triggerEvent('changed', { kind: 'account', ref: session.ref });
        return;
      }
      if (!store.account()) return this.login();
      const editor = mode === 'comment' ? session.comment : session.note;
      if (!editor || editor.busy) return;
      editor.busy = true;
      editor.error = '';
      this.setData({ busy: true, error: '', scrollField: this.keyboard?.height ? this.keyboard.field : '' });
      try {
        const saved = mode === 'comment' ? await this.saveComment(session) : await this.saveNote(session, editor);
        if (mode === 'comment') session.comment = { content: '' };
        else session.note = null;
        if (session.resumeMode === mode) {
          const otherMode = mode === 'comment' ? 'note' : 'comment';
          session.resumeMode = this.hasDraft(session, otherMode) ? otherMode : '';
        }
        if (!this.current(session)) return;
        if (this.data.mode === mode) {
          this.stopKeyboard();
          this.showMode('');
        } else {
          this.setData({ resumeMode: session.resumeMode });
        }
        this.triggerEvent('changed', { kind: mode, ref: session.ref, saved });
        wx.showToast({ title: mode === 'comment' ? '点评已发表' : '笔记已保存', icon: 'success' });
      } catch (error) {
        editor.error = error.message;
        if (mode === 'note') {
          if (error.status === 409) editor.conflict = true;
          if (session.owner === store.scope()) {
            try { store.setDraft(editor.draftId, editor.value); }
            catch (storageError) { editor.error += '，本机草稿未保存'; }
          }
        }
        if (this.disposed || this.session !== session) return;
        if (session.owner !== store.scope()) {
          this.refresh(this.data.mode);
          this.triggerEvent('changed', { kind: 'account', ref: session.ref });
        } else if (this.data.mode === mode) {
          this.setData({ error: editor.error, conflict: Boolean(editor.conflict), scrollField: 'writing-feedback' });
        }
      } finally {
        editor.busy = false;
        if (this.current(session) && this.data.mode === mode) this.setData({ busy: false });
      }
    },
    saveComment(session) {
      const comment = session.comment;
      const content = comment.content.trim();
      if (!content) throw new Error('请先填写点评内容');
      if (content.length > 1000) throw new Error('点评最多1000字');
      if (comment.submittedContent !== content) {
        comment.submissionId = store.id();
        comment.submittedContent = content;
      }
      return store.saveComment(session.ref, content, comment.submissionId);
    },
    async saveNote(session, note) {
      clearTimeout(note.timer);
      if (note.draftTask) await note.draftTask.catch(() => {});
      if (session.owner !== store.scope()) throw new Error('账号已变更，请重新打开笔记');
      const saved = await store.saveNote(note.value, note.draftId);
      if (note.forkedFrom) store.dismissConflict(note.forkedFrom);
      return saved;
    },
    saveAsNew() {
      const note = this.session?.note;
      if (!note?.conflict || note.busy || this.data.mode !== 'note') return;
      note.forkedFrom = note.value.key;
      note.value = { ...note.value, key: 'note:' + store.id(), version: 0 };
      note.conflict = false;
      this.setData({ conflict: false });
      return this.submit();
    }
  }
});
