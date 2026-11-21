// What ClipWorks shows when it opens (boot.js), from the version the user last saw (recorded when they close it):
// none recorded (the very first open, or a copy from before the record) -> the welcome tour (WELCOME.md), never the changelog;
// recorded and older than this version -> What's new (CHANGELOG.md's notes since then); the same or newer -> nothing.
// Shared by the page (window.Opening) and by qa/welcome-check.mjs (require).
'use strict';
const Opening = {
  // -1, 0 or 1 for two versions such as 0.1.5
  cmp(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1; return 0; },
  kind(seen, version) { return !seen ? 'tour' : Opening.cmp(seen, version) < 0 ? 'whatsnew' : 'none'; },
  // WELCOME.md's "## Heading" sections as the tour's steps, [{ heading, lines }]; the writer's note (an HTML comment) never shows.
  steps(md) {
    const steps = [];
    for (const line of String(md || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).map(l => l.trim())) {
      const h = /^##\s+(.+)/.exec(line);
      if (h) steps.push({ heading: h[1], lines: [] }); else if (line && steps.length) steps[steps.length - 1].lines.push(line);
    }
    return steps.filter(s => s.lines.length);
  },
  // CHANGELOG.md's bullets for every version after seen, up to this one ("## 0.1.5" headings with "- " bullets, newest first).
  notes(md, seen, version) {
    const notes = []; let take = false;
    for (const line of String(md || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).map(l => l.trim())) {
      const h = /^##\s+v?(\d+(?:\.\d+)*)/.exec(line);
      if (h) take = Opening.cmp(h[1], version) <= 0 && (seen ? Opening.cmp(h[1], seen) > 0 : Opening.cmp(h[1], version) === 0);
      else if (take && /^[-*]\s+/.test(line)) notes.push(line.replace(/^[-*]\s+/, ''));
    }
    return notes;
  }
};
if (typeof module !== 'undefined' && module.exports) module.exports = Opening; else window.Opening = Opening;
