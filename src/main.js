const { app, BrowserWindow, ipcMain, desktopCapturer, dialog, shell, screen, globalShortcut } = require('electron');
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

// Tamaños compartidos. TELEPROMPTER_STRIP_DIP debe ser igual en app.js (se recorta de la grabación).
const TELEPROMPTER_STRIP_DIP = 220;
const BUBBLE_SIZE = 180;
const BUBBLE_MARGIN = 40;

let mainWindow = null;
let bubbleWindow = null;
let teleprompterWindow = null;

// Posición de la burbuja recordada entre grabaciones (relativa a la pantalla)
let bubbleOffset = null;
let bubbleDisplayId = null;
let dragTimer = null;

// Si el teleprompter está activo, la burbuja no puede bajar a su franja
let teleprompterOn = false;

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
      preload: path.join(__dirname, 'preload.js'),
      // Mientras se graba la ventana está minimizada: que siga funcionando
      backgroundThrottling: false
    },
    title: 'TnextLoom',
    backgroundColor: '#1a1a2e'
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.setMenuBarVisibility(false);
}

function sendShortcut(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('shortcut', action);
  }
}

// ---------- Pantallas ----------

function findDisplay(displayId) {
  const displays = screen.getAllDisplays();
  return displays.find(d => String(d.id) === String(displayId)) || screen.getPrimaryDisplay();
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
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
  clearInterval(dragTimer);
  dragTimer = null;
  saveBubblePosition();
  if (bubbleWindow && !bubbleWindow.isDestroyed()) bubbleWindow.close();
  bubbleWindow = null;
}

function createBubbleWindow({ displayId, cameraId }) {
  closeBubble();

  const display = findDisplay(displayId);
  bubbleDisplayId = String(display.id);

  const reserve = teleprompterOn ? TELEPROMPTER_STRIP_DIP : 0;
  const minX = display.bounds.x;
  const maxX = display.bounds.x + display.bounds.width - BUBBLE_SIZE;
  const minY = display.bounds.y;
  const maxY = display.bounds.y + display.bounds.height - reserve - BUBBLE_SIZE;

  let x, y;
  if (bubbleOffset) {
    x = display.bounds.x + bubbleOffset.x;
    y = display.bounds.y + bubbleOffset.y;
  } else {
    x = maxX - BUBBLE_MARGIN;
    y = maxY - BUBBLE_MARGIN;
  }
  x = clamp(x, minX, maxX);
  y = clamp(y, minY, maxY);

  bubbleWindow = new BrowserWindow({
    x, y,
    width: BUBBLE_SIZE,
    height: BUBBLE_SIZE,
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

// Arrastre manual: la ventana sigue al cursor mientras el botón está pulsado
function startBubbleDrag() {
  if (!bubbleWindow || bubbleWindow.isDestroyed()) return;
  clearInterval(dragTimer);
  const cursor = screen.getCursorScreenPoint();
  const b = bubbleWindow.getBounds();
  const offX = cursor.x - b.x;
  const offY = cursor.y - b.y;

  dragTimer = setInterval(() => {
    if (!bubbleWindow || bubbleWindow.isDestroyed()) {
      clearInterval(dragTimer);
      dragTimer = null;
      return;
    }
    const c = screen.getCursorScreenPoint();
    const d = findDisplay(bubbleDisplayId);
    const reserve = teleprompterOn ? TELEPROMPTER_STRIP_DIP : 0;
    const x = clamp(c.x - offX, d.bounds.x, d.bounds.x + d.bounds.width - BUBBLE_SIZE);
    const y = clamp(c.y - offY, d.bounds.y, d.bounds.y + d.bounds.height - reserve - BUBBLE_SIZE);
    bubbleWindow.setPosition(Math.round(x), Math.round(y));
  }, 16);
}

function stopBubbleDrag() {
  clearInterval(dragTimer);
  dragTimer = null;
  saveBubblePosition();
}

// ---------- Teleprompter ----------
// Franja fija en la parte de abajo de la pantalla que se graba. La grabación
// recorta esa franja, así que el teleprompter se ve pero no sale en el vídeo.

function closeTeleprompter() {
  if (teleprompterWindow && !teleprompterWindow.isDestroyed()) teleprompterWindow.close();
  teleprompterWindow = null;
}

function createTeleprompterWindow(displayId) {
  closeTeleprompter();

  const display = findDisplay(displayId);
  const height = TELEPROMPTER_STRIP_DIP;

  teleprompterWindow = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y + display.bounds.height - height,
    width: display.bounds.width,
    height,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    backgroundColor: '#000000',
    alwaysOnTop: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  teleprompterWindow.setAlwaysOnTop(true, 'screen-saver');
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

// Botón «Buscar actualizaciones» de Ajustes: comprueba ahora y descarga si hay versión nueva
ipcMain.handle('check-updates', async () => {
  const current = APP_VERSION;
  if (!app.isPackaged) return { status: 'dev', current };
  try {
    const result = await autoUpdater.checkForUpdates();
    const latest = result && result.updateInfo ? result.updateInfo.version : null;
    if (!latest || latest === current) return { status: 'none', current };
    return { status: 'available', current, latest };
  } catch (err) {
    return { status: 'error', current, error: err.message };
  }
});

// Versión de la app (en desarrollo app.getVersion() devuelve la de Electron)
const APP_VERSION = require(path.join(__dirname, '..', 'package.json')).version;
ipcMain.handle('app-version', () => APP_VERSION);

// ---------- Arranque ----------

app.whenReady().then(() => {
  createMainWindow();
  setupAutoUpdate();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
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
    // Se borra el archivo, su original y todas sus exportaciones editadas
    const dir = path.dirname(filePath);
    const base = path.basename(filePath);
    const root = base.replace(/-editado( \(\d+\))?\.mp4$/, '').replace(/\.(webm|mp4)$/, '');
    const related = new RegExp('^' + root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\.(webm|mp4)(\\.raw)?|-editado( \\(\\d+\\))?\\.mp4)$');
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => related.test(f)) : [];
    if (!names.includes(base)) names.push(base);
    for (const name of names) {
      const full = path.join(dir, name);
      if (fs.existsSync(full)) await shell.trashItem(full);
    }
    return { success: true, removed: names };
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
  teleprompterOn = !!opts.teleprompter;
  closeBubble(); // cierra la prueba de burbuja si estaba abierta

  if (teleprompterOn) {
    teleprompterScript = opts.teleprompterText || '';
    createTeleprompterWindow(opts.displayId);
  }
  if (opts.showBubble) {
    createBubbleWindow({ displayId: opts.displayId, cameraId: opts.cameraId });
  }

  // Control de la grabación cuando la ventana de TnextLoom está minimizada
  globalShortcut.unregisterAll();
  globalShortcut.register('CommandOrControl+Shift+S', () => sendShortcut('stop'));
  globalShortcut.register('CommandOrControl+Shift+P', () => sendShortcut('pause'));
});

// La ventana de TnextLoom se minimiza para que no salga en la grabación
ipcMain.on('minimize-main', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
});

ipcMain.on('bubble-stop', () => sendShortcut('stop'));

// Prueba de la burbuja (sin grabar), para ver y ajustar la cámara
ipcMain.on('bubble-test', (e, { on, cameraId, displayId }) => {
  if (on) {
    createBubbleWindow({ displayId, cameraId });
  } else {
    closeBubble();
  }
});

// Botones del teleprompter: pausar y parar la grabación
ipcMain.on('teleprompter-command', (e, action) => {
  if (action === 'pause' || action === 'stop') sendShortcut(action);
});

// La ventana principal avisa si la grabación está en pausa, y se lo mostramos al teleprompter
ipcMain.on('recording-state', (e, paused) => {
  if (teleprompterWindow && !teleprompterWindow.isDestroyed()) {
    teleprompterWindow.webContents.send('rec-state', !!paused);
  }
});
ipcMain.on('bubble-drag', (e, action) => {
  if (action === 'start') startBubbleDrag();
  else stopBubbleDrag();
});

ipcMain.on('recording-stopped', () => {
  recordingActive = false;
  teleprompterOn = false;
  globalShortcut.unregisterAll();
  closeBubble();
  closeTeleprompter();

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }

  if (pendingUpdate) {
    const info = pendingUpdate;
    pendingUpdate = null;
    askToRestart(info);
  }
});
