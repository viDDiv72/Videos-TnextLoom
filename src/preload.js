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
  onExportProgress: (cb) => {
    const listener = (_e, pct) => cb(pct);
    ipcRenderer.on('export-progress', listener);
    return () => ipcRenderer.removeListener('export-progress', listener);
  },
  getTeleprompterScript: () => ipcRenderer.invoke('get-teleprompter-script'),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  selectDirectory: () => ipcRenderer.invoke('select-directory'),
  readFile: (p) => ipcRenderer.invoke('read-file', p),
  writeFileJson: (fp, data) => ipcRenderer.invoke('write-json', { filePath: fp, data }),
  readFileJson: (fp) => ipcRenderer.invoke('read-json', fp),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  recordingStarted: (opts) => ipcRenderer.send('recording-started', opts),
  recordingStopped: () => ipcRenderer.send('recording-stopped')
});
