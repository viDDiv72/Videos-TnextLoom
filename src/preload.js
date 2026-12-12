const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tnextloom', {
  getDisplays: () => ipcRenderer.invoke('get-displays'),
  getSources: (opts) => ipcRenderer.invoke('get-sources', opts),
  getRecordingsDir: () => ipcRenderer.invoke('get-recordings-dir'),
  listRecordings: () => ipcRenderer.invoke('list-recordings'),
  deleteRecording: (p) => ipcRenderer.invoke('delete-recording', p),
  saveRecording: (data) => ipcRenderer.invoke('save-recording', data),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  selectDirectory: () => ipcRenderer.invoke('select-directory'),
  readFile: (p) => ipcRenderer.invoke('read-file', p),
  writeFileJson: (fp, data) => ipcRenderer.invoke('write-json', { filePath: fp, data }),
  readFileJson: (fp) => ipcRenderer.invoke('read-json', fp),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  recordingStarted: (opts) => ipcRenderer.send('recording-started', opts),
  recordingStopped: () => ipcRenderer.send('recording-stopped'),
  getOverlayParams: () => {
    const params = new URLSearchParams(window.location.search);
    return {
      mode: params.get('mode'),
      cameraX: parseFloat(params.get('cameraX') || 0),
      cameraY: parseFloat(params.get('cameraY') || 0),
      cameraW: parseFloat(params.get('cameraW') || 0),
      cameraH: parseFloat(params.get('cameraH') || 0),
      toolbarX: parseFloat(params.get('toolbarX') || 0),
      toolbarY: parseFloat(params.get('toolbarY') || 0)
    };
  }
});
