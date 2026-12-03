module.exports = Behavior({
  methods: {
    openWriting(event) {
      if (event.detail.mode === 'note') this.selectComponent('#writing-composer')?.open('note');
    },
    writingChanged(event) {
      const { kind } = event.detail;
      const notes = this.selectComponent('#related-notes');
      if (kind === 'account') {
        notes?.reloadNotes();
      } else if (kind === 'note') {
        notes?.refresh(false);
      }
    }
  }
});
