const { app, BrowserWindow, ipcMain, desktopCapturer, dialog, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { autoUpdater } = require('electron-updater');

// FFmpeg empaquetado (ffmpeg-static). Dentro de app.asar no se puede ejecutar,
// por eso en la app instalada se usa la copia de app.asar.unpacked.
let ffmpegPath = require('ffmpeg-static');
if (app.isPackaged) {
  ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');
}

let mainWindow = null;
let bubbleWindow = null;
let teleprompterWindow = null;

// Posición de la burbuja recordada entre grabaciones (relativa a la pantalla)
let bubbleOffset = null;
let bubbleDisplayId = null;

// Texto del teleprompter para la ventana que lo pide
let teleprompterScript = '';

// Actualizaciones: si hay una grabación en curso, el aviso espera a que termine
let recordingActive = false;
let pendingUpdate = null;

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

// ---------- Pantallas ----------

function findDisplay(displayId) {
  const displays = screen.getAllDisplays();
  return displays.find(d => String(d.id) === String(displayId)) || screen.getPrimaryDisplay();
}

// ---------- Burbuja de cámara ----------
// Ventana pequeña, redonda y arrastrable. NO está oculta a la captura,
// así que se graba con la pantalla.

function saveBubblePosition() {
  if (!bubbleWindow || bubbleWindow.isDestroyed()) return;
  const display = findDisplay(bubbleDisplayId);
  const b = bubbleWindow.getBounds();
  bubbleOffset = { x: b.x - display.bounds.x, y: b.y - display.bounds.y };
}

function closeBubble() {
  saveBubblePosition();
  if (bubbleWindow && !bubbleWindow.isDestroyed()) bubbleWindow.close();
  bubbleWindow = null;
}

function createBubbleWindow({ displayId, cameraId }) {
  closeBubble();

  const size = 180;
  const margin = 40;
  const display = findDisplay(displayId);
  bubbleDisplayId = String(display.id);

  let x, y;
  if (bubbleOffset) {
    x = display.bounds.x + bubbleOffset.x;
    y = display.bounds.y + bubbleOffset.y;
  } else {
    x = display.bounds.x + display.bounds.width - size - margin;
    y = display.bounds.y + display.bounds.height - size - margin;
  }

  bubbleWindow = new BrowserWindow({
    x, y,
    width: size,
    height: size,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  bubbleWindow.setAlwaysOnTop(true, 'screen-saver');
  bubbleWindow.on('moved', saveBubblePosition);

  bubbleWindow.loadFile(path.join(__dirname, 'renderer', 'overlay.html'), {
    query: { cam: cameraId || '' }
  });
}

// ---------- Teleprompter ----------
// Ventana normal (con marco, se puede mover y cambiar de tamaño), siempre
// encima y oculta a la captura de pantalla.

function closeTeleprompter() {
  if (teleprompterWindow && !teleprompterWindow.isDestroyed()) teleprompterWindow.close();
  teleprompterWindow = null;
}

function createTeleprompterWindow() {
  closeTeleprompter();

  const display = screen.getPrimaryDisplay();
  const width = 760;
  const height = 380;

  teleprompterWindow = new BrowserWindow({
    x: display.bounds.x + Math.round((display.bounds.width - width) / 2),
    y: display.bounds.y + 20,
    width,
    height,
    minWidth: 420,
    minHeight: 220,
    title: 'Teleprompter',
    backgroundColor: '#000000',
    alwaysOnTop: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  teleprompterWindow.setAlwaysOnTop(true, 'screen-saver');
  teleprompterWindow.setContentProtection(true); // no sale en la grabación
  teleprompterWindow.setMenuBarVisibility(false);
  teleprompterWindow.on('closed', () => { teleprompterWindow = null; });
  teleprompterWindow.loadFile(path.join(__dirname, 'renderer', 'teleprompter.html'));
}

// ---------- FFmpeg ----------

function runFfmpeg(args, { onTime } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, ['-hide_banner', '-nostdin', '-y', ...args], { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => {
      const text = d.toString();
      stderr = (stderr + text).slice(-4000);
      if (onTime) {
        const all = [...text.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
        if (all.length) {
          const m = all[all.length - 1];
          onTime(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
        }
      }
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.slice(-800) || `FFmpeg terminó con código ${code}`));
    });
  });
}

// MediaRecorder no guarda la duración en el WebM, y por eso no se puede
// buscar dentro del vídeo. Copiar el archivo sin recodificar lo arregla.
async function remuxWebm(src, dest) {
  const tmp = dest + '.part';
  await runFfmpeg(['-i', src, '-c', 'copy', '-f', 'webm', tmp]);
  fs.renameSync(tmp, dest);
}

function uniquePath(dir, baseName, ext) {
  let candidate = path.join(dir, `${baseName}${ext}`);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${baseName} (${n})${ext}`);
    n++;
  }
  return candidate;
}

// ---------- Arranque ----------

// ---------- Actualizaciones automáticas (GitHub Releases) ----------

async function askToRestart(info) {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const { response } = await dialog.showMessageBox(win, {
    type: 'info',
    buttons: ['Reiniciar ahora', 'Más tarde'],
    defaultId: 0,
    cancelId: 1,
    title: 'Actualización lista',
    message: `TnextLoom ${info.version} está descargada.`,
    detail: 'Se instalará al reiniciar la app.'
  });
  if (response === 0) autoUpdater.quitAndInstall();
}

function setupAutoUpdate() {
  // En desarrollo (npm start) no se comprueba nada
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('error', (err) => {
    console.warn('Error al comprobar actualizaciones:', err.message);
  });

  autoUpdater.on('update-downloaded', (info) => {
    if (recordingActive) {
      pendingUpdate = info; // se pregunta al terminar la grabación
    } else {
      askToRestart(info);
    }
  });

  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 6 * 60 * 60 * 1000);
}

app.whenReady().then(() => {
  createMainWindow();
  setupAutoUpdate();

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

// ---------- IPC ----------

ipcMain.handle('get-displays', () => {
  return screen.getAllDisplays().map(d => ({
    id: d.id,
    bounds: d.bounds,
    workArea: d.workArea,
    scaleFactor: d.scaleFactor,
    label: d.label
  }));
});

ipcMain.handle('get-sources', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 200 }
  });
  return sources.map(s => ({
    id: s.id,
    name: s.name,
    type: s.id.startsWith('screen:') ? 'screen' : 'window',
    displayId: s.display_id || null,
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
  const rawPath = path.join(recordingsDir, filename + '.raw');
  fs.writeFileSync(rawPath, Buffer.from(buffer));
  try {
    await remuxWebm(rawPath, fullPath);
    fs.rmSync(rawPath, { force: true });
  } catch (err) {
    // Si FFmpeg falla, se guarda el archivo tal cual (sin poder buscar en él)
    console.warn('No se pudo reparar la duración:', err.message);
    if (fs.existsSync(rawPath)) fs.renameSync(rawPath, fullPath);
  }
  return { success: true, path: fullPath };
});

// Repara una grabación antigua para poder buscar dentro de ella
ipcMain.handle('fix-recording', async (e, filePath) => {
  try {
    if (!filePath.endsWith('.webm')) return { success: true };
    await remuxWebm(filePath, filePath);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Exporta el vídeo con recorte y efectos (textos y dibujos) dentro del archivo
ipcMain.handle('export-video', async (e, { sourcePath, duration, trimStart, trimEnd, overlays }) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnextloom-'));
  try {
    const start = Math.max(0, trimStart ?? 0);
    const end = Math.min(duration, trimEnd ?? duration);
    if (!(end > start)) throw new Error('El intervalo de recorte no es válido');
    const segLen = end - start;

    // Solo los efectos que caen dentro del recorte
    const valid = overlays
      .map(ov => ({ ...ov, s: Math.max(0, ov.start - start), e: Math.min(segLen, ov.end - start) }))
      .filter(ov => ov.e > ov.s);

    const args = ['-ss', String(start), '-t', String(segLen), '-i', sourcePath];
    valid.forEach((ov, i) => {
      const png = path.join(tmpDir, `efecto-${i}.png`);
      fs.writeFileSync(png, Buffer.from(ov.dataUrl.split(',')[1], 'base64'));
      args.push('-loop', '1', '-i', png);
    });

    const chains = [];
    let last = '[0:v]';
    valid.forEach((ov, i) => {
      const out = `[v${i}]`;
      chains.push(`${last}[${i + 1}:v]overlay=0:0:enable='between(t,${ov.s.toFixed(3)},${ov.e.toFixed(3)})'${out}`);
      last = out;
    });

    const videoMap = chains.length
      ? ['-filter_complex', chains.join(';'), '-map', last]
      : ['-map', '0:v'];

    const outPath = uniquePath(recordingsDir, path.basename(sourcePath, path.extname(sourcePath)) + '-editado', '.mp4');

    args.push(
      ...videoMap,
      '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k',
      '-t', String(segLen),
      '-movflags', '+faststart',
      outPath
    );

    await runFfmpeg(args, {
      onTime: (sec) => {
        e.sender.send('export-progress', Math.min(100, Math.round((sec / segLen) * 100)));
      }
    });
    e.sender.send('export-progress', 100);
    return { success: true, path: outPath };
  } catch (err) {
    return { success: false, error: err.message };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

ipcMain.handle('get-teleprompter-script', () => teleprompterScript);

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

ipcMain.on('recording-started', (e, opts = {}) => {
  recordingActive = true;
  // La ventana de TnextLoom no sale en la grabación
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setContentProtection(true);

  if (opts.showBubble) {
    createBubbleWindow({ displayId: opts.displayId, cameraId: opts.cameraId });
  }
  if (opts.teleprompter) {
    teleprompterScript = opts.teleprompterText || '';
    createTeleprompterWindow();
  }
});

ipcMain.on('recording-stopped', () => {
  recordingActive = false;
  closeBubble();
  closeTeleprompter();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setContentProtection(false);
  if (pendingUpdate) {
    const info = pendingUpdate;
    pendingUpdate = null;
    askToRestart(info);
  }
});
