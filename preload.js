// The only bridge between the page and the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('host', {
  probe: inv('media:probe'), thumb: inv('media:thumb'), filmstrip: inv('media:filmstrip'),
  waveform: inv('media:waveform'), proxy: inv('media:proxy'), tagCopy: inv('media:tagCopy'), grayFrames: inv('media:grayFrames'), stillProxy: inv('media:stillProxy'), rawDecode: inv('media:rawDecode'), rgbFrame: inv('media:rgbFrame'), rgbFrameExact: inv('media:rgbFrameExact'), retimeFrame: inv('media:retimeFrame'), hdrStats: inv('media:hdrStats'), encoderWorks: inv('media:encoderWorks'), audioPeak: inv('media:audioPeak'), scenes: inv('media:scenes'),
  renderStart: inv('render:start'), renderCancel: inv('render:cancel'),
  onRenderProgress: (fn) => ipcRenderer.on('render:progress', (_e, d) => fn(d)),
  onCloneProgress: (fn) => ipcRenderer.on('clone:progress', (_e, d) => fn(d)), clone: inv('fs:clone'), copyFile: inv('fs:copyFile'), mkdir: inv('fs:mkdir'),
  toolsCheck: inv('tools:check'),
  modelsDir: inv('models:dir'), modelsList: inv('models:list'), modelDownload: inv('models:download'), onModelProgress: (fn) => ipcRenderer.on('models:progress', (_e, n, got, total) => fn(n, got, total)),
  transcribe: inv('media:transcribe'), onTranscribeProgress: (fn) => ipcRenderer.on('transcribe:progress', (_e, f, s) => fn(f, s)), loudness: inv('media:loudness'), envelope: inv('media:envelope'),
  onMcpCall: (fn) => ipcRenderer.on('mcp:call', (_e, id, method, params) => fn(id, method, params)), mcpReply: (id, result) => ipcRenderer.send('mcp:reply', id, result), agentStatus: inv('agent:status'), openSuite: inv('agent:openSuite'), copy: inv('app:copy'), dataDir: inv('app:dataDir'), processAudio: inv('media:processAudio'), listAudio: inv('fs:listAudio'), rgbFrames: inv('media:rgbFrames'), pcm: inv('media:pcm'), systemInfo: inv('sys:info'), aiUnpack: inv('ai:unpack'), speak: inv('ai:speak'), encodeStart: inv('media:encodeStart'), encodeWrite: inv('media:encodeWrite'), encodeEnd: inv('media:encodeEnd'),
  drives: inv('fs:drives'), list: inv('fs:list'), home: inv('fs:home'), exists: inv('fs:exists'), findFiles: inv('fs:findFiles'),
  writeText: inv('fs:writeText'), readText: inv('fs:readText'), writeBinary: inv('fs:writeBinary'),
  tempDir: inv('fs:tempDir'), removeDir: inv('fs:removeDir'), reveal: inv('shell:reveal'),
  openDialog: inv('dialog:open'), saveDialog: inv('dialog:save'), cacheDir: inv('app:cacheDir'), workDir: inv('app:workDir'), changelog: inv('app:changelog'),
  setTitle: inv('win:title'),
  worksOpen: inv('works:open-app'), worksApps: inv('works:apps'),
  startFile: inv('app:startFile'), onOpenFile: (fn) => ipcRenderer.on('app:openFile', (_e, p) => fn(p)),
  onCloseRequest: (fn) => ipcRenderer.on('app:closeRequest', () => fn()),
  confirmClose: inv('app:confirmClose'),
  pathForFile: (f) => webUtils.getPathForFile(f)
});
