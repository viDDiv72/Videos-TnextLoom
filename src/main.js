const { app, BrowserWindow, ipcMain, desktopCapturer, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow = null;
let overlayWindow = null;

const recordingsDir = path.join(app.getPath('videos'), 'TnextLoom');
if (!fs.existsSync(recordingsDir)) {
  fs.mkdirSync(recordingsDir, { recursive: true });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    },
    title: 'TnextLoom',
    backgroundColor: '#1a1a2e'
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.setMenuBarVisibility(false);
}

function createOverlayWindow(options = {}) {
  const { display, cameraBounds, toolbarBounds } = options;

  overlayWindow = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    focusable: false,
    enableLargerThanScreen: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  overlayWindow.loadFile(path.join(__dirname, 'renderer', 'overlay.html'), {
    query: {
      mode: options.mode || 'screen',
      cameraX: cameraBounds?.x || 0,
      cameraY: cameraBounds?.y || 0,
      cameraW: cameraBounds?.width || 0,
      cameraH: cameraBounds?.height || 0,
      toolbarX: toolbarBounds?.x || 0,
      toolbarY: toolbarBounds?.y || 0
    }
  });

  return overlayWindow;
}

app.whenReady().then(() => {
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC Handlers

ipcMain.handle('get-displays', () => {
  const { screen } = require('electron');
  return screen.getAllDisplays().map(d => ({
    id: d.id,
    bounds: d.bounds,
    workArea: d.workArea,
    scaleFactor: d.scaleFactor,
    label: d.label
  }));
});

ipcMain.handle('get-sources', async (opts) => {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 200 }
  });
  return sources.map(s => ({
    id: s.id,
    name: s.name,
    type: s.id.startsWith('screen:') ? 'screen' : 'window',
    thumbnail: s.thumbnail.toDataURL()
  }));
});

ipcMain.handle('get-recordings-dir', () => recordingsDir);

ipcMain.handle('list-recordings', () => {
  if (!fs.existsSync(recordingsDir)) return [];
  const files = fs.readdirSync(recordingsDir)
    .filter(f => f.endsWith('.mp4') || f.endsWith('.webm'))
    .map(f => {
      const fullPath = path.join(recordingsDir, f);
      const stat = fs.statSync(fullPath);
      return {
        name: f,
        path: fullPath,
        size: stat.size,
        createdAt: stat.birthtimeMs,
        modifiedAt: stat.mtimeMs
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
  return files;
});

ipcMain.handle('delete-recording', async (e, filePath) => {
  try {
    await shell.trashItem(filePath);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('save-recording', async (e, { buffer, filename }) => {
  const fullPath = path.join(recordingsDir, filename);
  fs.writeFileSync(fullPath, Buffer.from(buffer));
  return { success: true, path: fullPath };
});

ipcMain.handle('show-in-folder', (e, filePath) => {
  shell.showItemInFolder(filePath);
});

ipcMain.handle('select-directory', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory']
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('read-file', (e, filePath) => {
  try {
    return fs.readFileSync(filePath);
  } catch (err) {
    return null;
  }
});

ipcMain.handle('write-json', (e, { filePath, data }) => {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('read-json', (e, filePath) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (err) {
    return null;
  }
});

ipcMain.handle('open-external', (e, url) => {
  if (url.startsWith('http://') || url.startsWith('https://')) {
    shell.openExternal(url);
  }
});

ipcMain.on('recording-started', (e, opts) => {
  if (opts.showOverlay) {
    createOverlayWindow(opts);
  }
});

ipcMain.on('recording-stopped', () => {
  if (overlayWindow) {
    overlayWindow.close();
    overlayWindow = null;
  }
});
