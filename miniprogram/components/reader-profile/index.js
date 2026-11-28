const store = require('../../utils/learning-store');
const { avatarText } = require('../../utils/reader-identity');

Component({
  properties: { user: Object, compact: Boolean },
  data: { editing: false, nickname: '', avatarText: '青', saving: false, error: '' },
  observers: {
    editing(editing) { this.triggerEvent('editingchange', { editing }); },
    user(user) {
      this.setData({ avatarText: avatarText(user?.nickname) });
      if (this.owner !== user?.id) {
        this.owner = user?.id;
        this.saveTask = null;
        this.setData({ editing: false, saving: false, nickname: '', error: '' });
      }
    }
  },
  lifetimes: { detached() { this.disposed = true; this.saveTask = null; } },
  methods: {
    noop() {},
    edit() {
      if (!this.data.user || this.data.saving) return;
      this.setData({ editing: true, nickname: this.data.user.nickname || '', error: '' });
    },
    cancel() { if (!this.data.saving) this.setData({ editing: false, error: '' }); },
    nicknameInput(event) { if (!this.data.saving) this.setData({ nickname: event.detail.value, error: '' }); },
    async save(event) {
      if (this.data.saving) return;
      const owner = store.account()?.id;
      if (!owner || owner !== this.data.user?.id) {
        this.setData({ editing: false, nickname: '', error: '账号已变更，请重新打开页面' });
        return;
      }
      const task = this.saveTask = {};
      const nickname = event.detail.value.nickname;
      this.setData({ saving: true, error: '', nickname });
      try {
        await store.updateProfile({ nickname });
        if (this.disposed || this.saveTask !== task || store.account()?.id !== owner) return;
        this.setData({ editing: false });
        this.triggerEvent('saved');
      } catch (error) {
        if (!this.disposed && this.saveTask === task && store.account()?.id === owner) this.setData({ error: error.message });
      } finally {
        if (!this.disposed && this.saveTask === task) this.setData({ saving: false });
      }
    }
  }
});
