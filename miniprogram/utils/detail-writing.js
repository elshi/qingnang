module.exports = Behavior({
  methods: {
    openWriting(event) {
      this.selectComponent('#writing-composer')?.open(event.detail.mode);
    },
    writingChanged(event) {
      const { kind, ref, saved } = event.detail;
      const comments = this.selectComponent('#detail-comments');
      const notes = this.selectComponent('#related-notes');
      if (kind === 'account') {
        comments?.refresh(true);
        notes?.reloadNotes();
      } else if (kind === 'comment') {
        comments?.commentPosted(ref, saved);
      } else if (kind === 'note') {
        notes?.refresh(false);
      }
    }
  }
});
