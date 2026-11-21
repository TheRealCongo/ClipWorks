// Startup: theme, engine, first project, and app-level wiring.
'use strict';
(async function boot() {
  Theme.load();
  renderSpine(); $('#search-btn').addEventListener('click', () => App.openCommands());
  App.project = newProject();
  Engine.init();
  host.onRenderProgress(d => App.emit('render-progress', d));
  // a project file the app was started with, or that a second start passed to this running copy (main.js)
  const openFile = async f => { if (f && (await App.confirmDiscard())) await App.openPath(f); };
  host.onOpenFile(openFile);
  host.onCloseRequest(async () => { Engine.pause(); if (await App.confirmDiscard()) host.confirmClose(); });
  App.loadProject(App.project);
  let start = 'edit'; try { start = localStorage.getItem('bf.page') || 'edit'; } catch (e) {}
  App.showPage(App.pages[start] ? start : 'edit');
  const startFile = await host.startFile(); if (startFile) await openFile(startFile);
  host.changelog().then(c => { App.version = c.version; const v = $('#st-version'); if (v) v.textContent = c.version; }).catch(() => {});
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => e.preventDefault());
  AI.systemCheck().catch(e => console.warn('system check', e)); // read now; its notice waits its turn below
  const tools = await host.toolsCheck();
  // What the user sees first (src/opening.js): on the very first open, the welcome tour before anything else; after an update,
  // What's new once the system check is closed; otherwise nothing.
  let opening = { kind: 'none' };
  try { const c = await host.changelog(), seen = App.seenVersion(); opening = { ...c, seen, kind: Opening.kind(seen, c.version) }; } catch (e) { console.warn('changelog', e); }
  if (opening.kind === 'tour') await App.welcomeTour(Opening.steps(opening.welcome), opening.version);
  if (!tools.ffmpeg || !tools.ffprobe) popup('FFmpeg not found', el('p', { style: 'margin:0;color:var(--muted)' }, 'ClipWorks uses ffmpeg and ffprobe for import and rendering. Install ffmpeg and make sure it is on PATH, or set WORKS_FFMPEG and WORKS_FFPROBE to their full paths, then restart.'));
  if (tools.ffmpeg && App.recent().length && !startFile) App.projectManager(); // start at the project manager when there are recent projects
  // what this computer can run, told once (and when the hardware changes); then, once that is closed, what's new in this version
  AI.notice().catch(e => console.warn('system check', e))
    .then(() => { if (opening.kind === 'whatsnew') App.whatsNew(Opening.notes(opening.text, opening.seen, opening.version), opening.version); }).catch(e => console.warn('what\'s new', e));
})();
