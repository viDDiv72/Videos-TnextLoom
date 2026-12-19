const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tnextloom', {
  getDisplays: () => ipcRenderer.invoke('get-displays'),
  getSources: () => ipcRenderer.invoke('get-sources'),
  getRecordingsDir: () => ipcRenderer.invoke('get-recordings-dir'),
  listRecordings: () => ipcRenderer.invoke('list-recordings'),
  deleteRecording: (p) => ipcRenderer.invoke('delete-recording', p),
  saveRecording: (data) => ipcRenderer.invoke('save-recording', data),
  fixRecording: (p) => ipcRenderer.invoke('fix-recording', p),
  exportVideo: (data) => ipcRenderer.invoke('export-video', data),
  joinRecordings: (paths) => ipcRenderer.invoke('join-recordings', paths),
  audioPeaks: (opts) => ipcRenderer.invoke('audio-peaks', opts),
  mediaInfo: (p) => ipcRenderer.invoke('media-info', p),
  cleanJoinTemp: () => ipcRenderer.invoke('clean-join-temp'),
  importRecordings: () => ipcRenderer.invoke('import-recordings'),
  onJoinProgress: (cb) => {
    const listener = (_e, pct) => cb(pct);
    ipcRenderer.on('join-progress', listener);
    return () => ipcRenderer.removeListener('join-progress', listener);
  },
  onExportProgress: (cb) => {
    const listener = (_e, pct) => cb(pct);
    ipcRenderer.on('export-progress', listener);
    return () => ipcRenderer.removeListener('export-progress', listener);
  },
  onShortcut: (cb) => {
    const listener = (_e, action) => cb(action);
    ipcRenderer.on('shortcut', listener);
    return () => ipcRenderer.removeListener('shortcut', listener);
  },
  getTeleprompterScript: () => ipcRenderer.invoke('get-teleprompter-script'),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  selectDirectory: () => ipcRenderer.invoke('select-directory'),
  readFile: (p) => ipcRenderer.invoke('read-file', p),
  writeFileJson: (fp, data) => ipcRenderer.invoke('write-json', { filePath: fp, data }),
  readFileJson: (fp) => ipcRenderer.invoke('read-json', fp),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  recordingStarted: (opts) => ipcRenderer.send('recording-started', opts),
  recordingStopped: () => ipcRenderer.send('recording-stopped'),
  minimizeMain: () => ipcRenderer.send('minimize-main'),
  bubbleStop: () => ipcRenderer.send('bubble-stop'),
  bubbleStart: () => ipcRenderer.send('bubble-start'),
  bubbleDrag: (action) => ipcRenderer.send('bubble-drag', action),
  bubbleResize: (action) => ipcRenderer.send('bubble-resize', action),
  getBubbleBg: () => ipcRenderer.invoke('get-bubble-bg'),
  setBubbleBg: (bg) => ipcRenderer.send('set-bubble-bg', bg),
  onBubbleBg: (cb) => {
    const listener = (_e, bg) => cb(bg);
    ipcRenderer.on('bubble-bg', listener);
    return () => ipcRenderer.removeListener('bubble-bg', listener);
  },
  onBubblePrefs: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('bubble-prefs', listener);
    return () => ipcRenderer.removeListener('bubble-prefs', listener);
  },
  bubbleView: (view) => ipcRenderer.send('bubble-view', view),
  onBubbleView: (cb) => {
    const listener = (_e, view) => cb(view);
    ipcRenderer.on('bubble-view', listener);
    return () => ipcRenderer.removeListener('bubble-view', listener);
  },
  setBubbleTest: (opts) => ipcRenderer.send('bubble-test', opts),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  windowDisplay: (sourceId) => ipcRenderer.invoke('window-display', sourceId),
  bubbleLayout: (displayId) => ipcRenderer.invoke('bubble-layout', displayId),
  stageLayout: (sourceId, displayId) => ipcRenderer.invoke('stage-layout', { sourceId, displayId }),
  setBubbleOffset: (opts) => ipcRenderer.send('set-bubble-offset', opts),
  getAppVersion: () => ipcRenderer.invoke('app-version'),
  teleprompterCommand: (action) => ipcRenderer.send('teleprompter-command', action),
  rehearseTeleprompter: (opts) => ipcRenderer.send('teleprompter-rehearse', opts),
  closeRehearsal: () => ipcRenderer.send('teleprompter-rehearse-close'),
  startTeleprompter: () => ipcRenderer.send('teleprompter-start'),
  onTeleprompterPlay: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('teleprompter-play', listener);
    return () => ipcRenderer.removeListener('teleprompter-play', listener);
  },
  notifyRecordingState: (paused) => ipcRenderer.send('recording-state', paused),
  onRecordingState: (cb) => {
    const listener = (_e, paused) => cb(paused);
    ipcRenderer.on('rec-state', listener);
    return () => ipcRenderer.removeListener('rec-state', listener);
  }
});
