const { app, BrowserWindow, ipcMain, desktopCapturer, dialog, shell, screen, globalShortcut, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { autoUpdater } = require('electron-updater');

// FFmpeg empaquetado (ffmpeg-static). Dentro de app.asar no se puede ejecutar,
// por eso en la app instalada se usa la copia de app.asar.unpacked.
let ffmpegPath = require('ffmpeg-static');
if (app.isPackaged) {
  ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');
}

// Tamaños compartidos. TELEPROMPTER_STRIP_DIP debe ser igual en app.js (se recorta de la grabación).
const TELEPROMPTER_STRIP_DIP = 220;
let bubbleSize = 180;
const BUBBLE_MIN = 120;
const BUBBLE_MAX = 400;
const bubblePrefsPath = path.join(app.getPath('userData'), 'bubble.json');
let lastBubbleView = null;
let bubbleBg = { mode: 'none' };  // fondo: none | blur
const FRAME_VERSION = 2;           // versión del cálculo del encuadre de la cara   // último encuadre de la cara, para que la grabación empiece igual
let resizeTimer = null;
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
// Dónde va la franja del teleprompter: 'bottom' (abajo) o 'top' (arriba)
let teleprompterPosition = 'bottom';

// Texto del teleprompter para la ventana que lo pide
let teleprompterScript = '';
// La grabación ya ha empezado: el texto del teleprompter se pone en marcha solo
let teleprompterRunning = false;

// Actualizaciones: si hay una grabación en curso, el aviso espera a que termine
let recordingActive = false;
let pendingUpdate = null;

const recordingsDir = path.join(app.getPath('videos'), 'TnextLoom');
if (!fs.existsSync(recordingsDir)) {
  fs.mkdirSync(recordingsDir, { recursive: true });
}

function createMainWindow() {
  // Tamaño grande que cabe en la pantalla, sin maximizar, para ver todas las opciones
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1400, area.width - 40);
  const height = Math.min(1100, area.height - 40);
  mainWindow = new BrowserWindow({
    width,
    height,
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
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

function loadBubblePrefs() {
  try {
    const p = JSON.parse(fs.readFileSync(bubblePrefsPath, 'utf8'));
    if (p.offset && p.displayId) { bubbleOffset = p.offset; bubbleDisplayId = String(p.displayId); }
    if (p.size) bubbleSize = clamp(Math.round(p.size), BUBBLE_MIN, BUBBLE_MAX);
    // El encuadre guardado solo vale con el cálculo actual (frameVersion)
    if (p.view && p.frameVersion === FRAME_VERSION) lastBubbleView = p.view;
    if (p.bg) bubbleBg = { mode: p.bg.mode === 'blur' ? 'blur' : 'none' };
  } catch (err) {
    // Sin ajustes guardados: la burbuja empieza en su posición por defecto
  }
}
loadBubblePrefs();

function saveBubblePrefs() {
  try {
    fs.mkdirSync(path.dirname(bubblePrefsPath), { recursive: true });
    fs.writeFileSync(bubblePrefsPath, JSON.stringify({
      offset: bubbleOffset, displayId: bubbleDisplayId, size: bubbleSize, view: lastBubbleView, frameVersion: FRAME_VERSION, bg: bubbleBg
    }));
  } catch (err) {
    // No se pudo guardar: los ajustes valen para esta sesión
  }
}

// Avisa a la ventana principal para que la vista previa use la nueva posición o tamaño
function notifyBubblePrefs() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('bubble-prefs');
}

function closeBubble() {
  clearInterval(dragTimer);
  dragTimer = null;
  saveBubblePosition();
  saveBubblePrefs();
  if (bubbleWindow && !bubbleWindow.isDestroyed()) bubbleWindow.close();
  bubbleWindow = null;
}

function createBubbleWindow({ displayId, cameraId, idle = false }) {
  closeBubble();

  const display = findDisplay(displayId);
  bubbleDisplayId = String(display.id);

  const reserve = teleprompterReserve();
  const minX = display.bounds.x;
  const maxX = display.bounds.x + display.bounds.width - bubbleSize;
  const minY = display.bounds.y + reserve.top;
  const maxY = display.bounds.y + display.bounds.height - reserve.bottom - bubbleSize;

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
    width: bubbleSize,
    height: bubbleSize,
    frame: false,
    // Sin borde de Windows: así al mantener el ratón no se estira la ventana
    thickFrame: false,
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
  // Si alguna vez cambia de tamaño, vuelve al tamaño de la burbuja
  bubbleWindow.on('resize', () => {
    const [w, h] = bubbleWindow.getSize();
    if (w !== bubbleSize || h !== bubbleSize) bubbleWindow.setSize(bubbleSize, bubbleSize);
  });

  bubbleWindow.loadFile(path.join(__dirname, 'renderer', 'overlay.html'), {
    query: {
      cam: cameraId || '',
      idle: idle ? '1' : '',
      view: lastBubbleView ? JSON.stringify(lastBubbleView) : ''
    }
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
    const reserve = teleprompterReserve();
    const x = clamp(c.x - offX, d.bounds.x, d.bounds.x + d.bounds.width - bubbleSize);
    const y = clamp(c.y - offY, d.bounds.y + reserve.top, d.bounds.y + d.bounds.height - reserve.bottom - bubbleSize);
    bubbleWindow.setBounds({ x: Math.round(x), y: Math.round(y), width: bubbleSize, height: bubbleSize });
  }, 16);
}

function stopBubbleDrag() {
  clearInterval(dragTimer);
  dragTimer = null;
  saveBubblePosition();
  saveBubblePrefs();
  notifyBubblePrefs();
}

// Cambio de tamaño: se arrastra la esquina inferior derecha; la esquina superior izquierda queda fija
function startBubbleResize() {
  if (!bubbleWindow || bubbleWindow.isDestroyed()) return;
  clearInterval(resizeTimer);
  resizeTimer = setInterval(() => {
    if (!bubbleWindow || bubbleWindow.isDestroyed()) {
      clearInterval(resizeTimer);
      resizeTimer = null;
      return;
    }
    const c = screen.getCursorScreenPoint();
    const b = bubbleWindow.getBounds();
    const d = findDisplay(bubbleDisplayId);
    const fit = Math.min(d.bounds.x + d.bounds.width - b.x, d.bounds.y + d.bounds.height - b.y);
    const want = clamp(Math.round(Math.max(c.x - b.x, c.y - b.y)), BUBBLE_MIN, Math.min(BUBBLE_MAX, fit));
    if (want !== bubbleSize) {
      bubbleSize = want;
      bubbleWindow.setBounds({ x: b.x, y: b.y, width: want, height: want });
    }
  }, 16);
}

function stopBubbleResize() {
  clearInterval(resizeTimer);
  resizeTimer = null;
  saveBubblePrefs();
  notifyBubblePrefs();
}

// ---------- Teleprompter ----------
// Franja fija en la parte de abajo de la pantalla que se graba. La grabación
// recorta esa franja, así que el teleprompter se ve pero no sale en el vídeo.

// Franja que ocupa el teleprompter arriba o abajo (0 si no está activo)
function teleprompterReserve() {
  if (!teleprompterOn) return { top: 0, bottom: 0 };
  return teleprompterPosition === 'top'
    ? { top: TELEPROMPTER_STRIP_DIP, bottom: 0 }
    : { top: 0, bottom: TELEPROMPTER_STRIP_DIP };
}

function sendTeleprompterPlay() {
  if (teleprompterWindow && !teleprompterWindow.isDestroyed()) teleprompterWindow.webContents.send('teleprompter-play');
}

function closeTeleprompter() {
  if (teleprompterWindow && !teleprompterWindow.isDestroyed()) teleprompterWindow.close();
  teleprompterWindow = null;
}

// ensayo: sin grabar, para practicar el texto
function createTeleprompterWindow(displayId, ensayo = false) {
  closeTeleprompter();

  const display = findDisplay(displayId);
  const height = TELEPROMPTER_STRIP_DIP;

  const win = new BrowserWindow({
    x: display.bounds.x,
    y: teleprompterPosition === 'top' ? display.bounds.y : display.bounds.y + display.bounds.height - height,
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

  teleprompterWindow = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setMenuBarVisibility(false);
  // La anterior puede terminar de cerrarse cuando ya hay otra abierta
  win.on('closed', () => { if (teleprompterWindow === win) teleprompterWindow = null; });
  // Sin cuenta atrás, la grabación puede empezar antes de que la ventana cargue
  win.webContents.on('did-finish-load', () => {
    if (teleprompterRunning && !ensayo) sendTeleprompterPlay();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'teleprompter.html'), ensayo ? { query: { ensayo: '1' } } : undefined);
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

// macOS sin firmar: no hay actualización automática, solo se avisa de que hay versión nueva
const UPDATE_REPO = 'viDDiv72/Videos-TnextLoom';
let macNotifiedVersion = null;

function isNewerVersion(latest, current) {
  const a = latest.split('.').map(Number);
  const b = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

// Consulta pública de la última release (no necesita sesión ni token)
async function checkMacUpdate() {
  const res = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
    headers: { 'User-Agent': 'TnextLoom', Accept: 'application/vnd.github+json' }
  });
  if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
  const data = await res.json();
  const latest = String(data.tag_name || '').replace(/^v/, '');
  if (!latest || !isNewerVersion(latest, APP_VERSION)) return { status: 'none', current: APP_VERSION };
  return { status: 'available', current: APP_VERSION, latest, manual: true };
}

function setupMacUpdateNotice() {
  const check = async () => {
    try {
      const r = await checkMacUpdate();
      if (r.status === 'available' && macNotifiedVersion !== r.latest) {
        macNotifiedVersion = r.latest;
        const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
        await dialog.showMessageBox(win, {
          type: 'info',
          buttons: ['Entendido'],
          defaultId: 0,
          title: 'Actualización disponible',
          message: `Hay una versión nueva de TnextLoom (${r.latest}).`,
          detail: `Tienes la ${APP_VERSION}.`
        });
      }
    } catch (err) {
      console.warn('Error al comprobar actualizaciones:', err.message);
    }
  };
  check();
  setInterval(check, 6 * 60 * 60 * 1000);
}

function setupAutoUpdate() {
  // En desarrollo (npm start) no se comprueba nada
  if (!app.isPackaged) return;
  if (process.platform === 'darwin') return setupMacUpdateNotice();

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
  if (process.platform === 'darwin') {
    try {
      return await checkMacUpdate();
    } catch (err) {
      return { status: 'error', current, error: err.message };
    }
  }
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
  const mac = process.platform === 'darwin';
  if (mac) {
    // Diagnóstico en macOS: se ve en la Terminal si se abre la app desde /Applications/TnextLoom.app/Contents/MacOS/TnextLoom
    const screens = sources.filter(s => s.id.startsWith('screen:'));
    const wins = sources.filter(s => !s.id.startsWith('screen:'));
    console.log(`[fuentes] permiso de pantalla: ${systemPreferences.getMediaAccessStatus('screen')}`);
    console.log(`[fuentes] pantallas: ${screens.length} · ventanas: ${wins.length} · ventanas sin miniatura: ${wins.filter(s => s.thumbnail.isEmpty()).length}`);
    wins.forEach(s => console.log(`[fuentes] ventana: "${s.name}" (${s.id}) miniatura=${s.thumbnail.isEmpty() ? 'no' : 'si'}`));
  }
  return sources
    // En Windows, las ventanas sin imagen son ventanas ocultas de las aplicaciones: no se ofrecen.
    // En macOS no se descarta por miniatura (solo las ventanas sin nombre), para ver todas las ventanas.
    .filter(s => s.id.startsWith('screen:') || (mac ? s.name.trim() !== '' : !s.thumbnail.isEmpty()))
    .map(s => ({
      id: s.id,
      // WhatsApp, por ejemplo, pone el número de mensajes en el título: "WhatsApp (1)"
      name: s.name.replace(/\s\(\d+\)$/, ''),
      type: s.id.startsWith('screen:') ? 'screen' : 'window',
      displayId: s.display_id || null,
      thumbnail: s.thumbnail.toDataURL()
    }));
});

// Una ventana no dice en qué pantalla está. Se busca su posición con Windows y se devuelve
// la pantalla donde está su centro. Así se graba esa pantalla, con la burbuja y el teleprompter.
// Rectángulo de una ventana: { l, t, r, b } o null.
// Windows: píxeles físicos (PowerShell + user32). macOS: puntos (CGWindowList vía JXA).
function getWindowRect(hwnd) {
  if (process.platform === 'darwin') return getWindowRectMac(hwnd);
  const script = [
    'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices;',
    'public class TnlRect { [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }',
    '[DllImport(\\"user32.dll\\")] public static extern bool GetWindowRect(IntPtr h, out RECT r); }"',
    `$r = New-Object TnlRect+RECT; [void][TnlRect]::GetWindowRect([IntPtr]${hwnd}, [ref]$r); "$($r.L),$($r.T),$($r.R),$($r.B)"`
  ].join(' ');
  return new Promise((resolve) => {
    execFile('powershell', ['-NoProfile', '-Command', script], { timeout: 15000 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const [l, t, r, b] = stdout.trim().split(',').map(Number);
      if ([l, t, r, b].some(Number.isNaN)) return resolve(null);
      resolve({ l, t, r, b });
    });
  });
}

// macOS: CoreGraphics da la lista de ventanas con su número (el mismo que usa desktopCapturer)
// y su rectángulo en puntos, con el origen arriba a la izquierda, igual que Electron.
// Leer posiciones no pide permiso de grabación de pantalla.
function getWindowRectMac(windowNumber) {
  const id = Number(windowNumber);
  if (!Number.isInteger(id)) return Promise.resolve(null);
  const script = `(function () {
    ObjC.import('CoreGraphics');
    var id = ${id};
    var list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, $.kCGNullWindowID));
    var w = list.find(function (x) { return x.kCGWindowNumber === id; });
    var b = w ? w.kCGWindowBounds : null;
    return b ? [b.X, b.Y, b.X + b.Width, b.Y + b.Height].join(',') : '';
  })()`;
  return new Promise((resolve) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', script], { timeout: 15000 }, (err, stdout) => {
      if (err || !stdout || !stdout.trim()) return resolve(null);
      const [l, t, r, b] = stdout.trim().split(',').map(Number);
      if ([l, t, r, b].some(Number.isNaN)) return resolve(null);
      resolve({ l, t, r, b });
    });
  });
}

// Ventana en puntos de Electron: pantalla donde está su centro y su tamaño
async function windowGeometry(sourceId) {
  const m = /^window:(\d+):/.exec(sourceId || '');
  if (!m) return null;
  const rect = await getWindowRect(m[1]);
  if (!rect || rect.r - rect.l <= 0 || rect.b - rect.t <= 0) return null;
  // En Windows el rectángulo viene en píxeles físicos; en macOS ya viene en puntos.
  const mac = process.platform === 'darwin';
  const unit = mac ? 1 : (screen.getPrimaryDisplay().scaleFactor || 1);
  const center = screen.getDisplayNearestPoint({
    x: Math.round((rect.l + rect.r) / 2 / unit),
    y: Math.round((rect.t + rect.b) / 2 / unit)
  });
  const s = mac ? 1 : (center.scaleFactor || unit);
  return {
    display: center,
    left: rect.l / s,
    top: rect.t / s,
    width: (rect.r - rect.l) / s,
    height: (rect.b - rect.t) / s
  };
}

ipcMain.handle('window-display', async (e, sourceId) => {
  const g = await windowGeometry(sourceId);
  return g ? String(g.display.id) : null;
});

// Dónde se ve la burbuja dentro de lo que se graba: la pantalla entera, o la ventana elegida
// (la burbuja se mete dentro de la ventana si está fuera). Todo en puntos de Electron.
ipcMain.handle('stage-layout', async (e, { sourceId, displayId }) => {
  const g = await windowGeometry(sourceId);
  const bDisp = bubbleDisplayId ? findDisplay(bubbleDisplayId) : findDisplay(displayId);
  let bx;
  let by;
  if (bubbleOffset && String(bDisp.id) === String(bubbleDisplayId)) {
    bx = bDisp.bounds.x + bubbleOffset.x;
    by = bDisp.bounds.y + bubbleOffset.y;
  } else {
    bx = bDisp.bounds.x + bDisp.bounds.width - bubbleSize - BUBBLE_MARGIN;
    by = bDisp.bounds.y + bDisp.bounds.height - bubbleSize - BUBBLE_MARGIN;
  }
  const display = { id: String(bDisp.id), x: bDisp.bounds.x, y: bDisp.bounds.y };

  if (sourceId && /^window:/.test(sourceId) && !g) {
    // No se conoce la posición de la ventana: el cliente calcula el tamaño con el vídeo
    return {
      width: 0, height: 0, origin: { x: 0, y: 0 }, x: 0, y: 0, size: bubbleSize,
      displayWidth: bDisp.bounds.width, displayHeight: bDisp.bounds.height,
      bubbleX: Math.round(bx - bDisp.bounds.x), bubbleY: Math.round(by - bDisp.bounds.y), display
    };
  }

  if (g) {
    return {
      width: g.width,
      height: g.height,
      origin: { x: g.left, y: g.top },
      x: Math.round(clamp(bx - g.left, 0, g.width - bubbleSize)),
      y: Math.round(clamp(by - g.top, 0, g.height - bubbleSize)),
      size: bubbleSize,
      display
    };
  }
  const screenDisp = findDisplay(displayId);
  return {
    width: screenDisp.bounds.width,
    height: screenDisp.bounds.height,
    origin: { x: screenDisp.bounds.x, y: screenDisp.bounds.y },
    x: Math.round(clamp(bx - screenDisp.bounds.x, 0, screenDisp.bounds.width - bubbleSize)),
    y: Math.round(clamp(by - screenDisp.bounds.y, 0, screenDisp.bounds.height - bubbleSize)),
    size: bubbleSize,
    display
  };
});

ipcMain.handle('get-recordings-dir', () => recordingsDir);

ipcMain.handle('list-recordings', () => {
  if (!fs.existsSync(recordingsDir)) return [];
  const files = fs.readdirSync(recordingsDir)
    .filter(f => !f.startsWith('.') && (f.endsWith('.mp4') || f.endsWith('.webm')))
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
    const related = new RegExp('^' + root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\.(webm|mp4)(\\.raw)?|-editado( \\(\\d+\\))?\\.mp4|\\.(comments|edit)\\.json)$');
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
// Información de FFmpeg sobre un archivo (sirve para saber si tiene audio)
function probeInfo(filePath) {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, ['-hide_banner', '-i', filePath]);
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', () => resolve(stderr));
    proc.on('error', () => resolve(''));
  });
}


ipcMain.handle('export-video', async (e, { sourcePath, width, height, duration, trimStart, trimEnd, overlays, zooms, blurs, cuts, tempOutput }) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnextloom-'));
  try {
    const start = Math.max(0, trimStart ?? 0);
    const end = Math.min(duration, trimEnd ?? duration);
    if (!(end > start)) throw new Error('El intervalo de recorte no es válido');

    // Tramos que se conservan: el recorte menos los cortes (tiempos del vídeo original)
    const cutList = (cuts || [])
      .map(c => ({ start: Math.max(start, c.start), end: Math.min(end, c.end) }))
      .filter(c => c.end > c.start)
      .sort((a, b) => a.start - b.start);
    const keeps = [];
    let cursor = start;
    for (const c of cutList) {
      if (c.start > cursor) keeps.push({ start: cursor, end: c.start });
      cursor = Math.max(cursor, c.end);
    }
    if (end > cursor) keeps.push({ start: cursor, end });
    if (keeps.length === 0) throw new Error('No queda nada que exportar después de los cortes');
    const total = keeps.reduce((sum, k) => sum + (k.end - k.start), 0);

    // Tiempo del vídeo original -> tiempo del vídeo exportado
    const mapTime = (t) => keeps.reduce((sum, k) => sum + Math.max(0, Math.min(t, k.end) - k.start), 0);
    const valid = overlays
      .map(ov => ({ ...ov, s: mapTime(ov.start), e: mapTime(ov.end) }))
      .filter(ov => ov.e > ov.s + 0.01);
    const lupas = (zooms || [])
      .map(z => ({ ...z, s: mapTime(z.start), e: mapTime(z.end) }))
      .filter(z => z.e > z.s + 0.01);

    const withAudio = /Audio:/.test(await probeInfo(sourcePath));

    const args = ['-i', sourcePath];
    valid.forEach((ov, i) => {
      const file = path.join(tmpDir, `efecto-${i}.${ov.gif ? 'gif' : 'png'}`);
      fs.writeFileSync(file, Buffer.from(ov.dataUrl.split(',')[1], 'base64'));
      if (ov.gif) args.push('-ignore_loop', '0', '-t', (ov.end - ov.start + 0.1).toFixed(3), '-i', file);
      else args.push('-loop', '1', '-i', file);
    });

    // Une los tramos que se conservan
    const chains = [];
    const pieces = [];
    keeps.forEach((k, i) => {
      chains.push(`[0:v]trim=start=${k.start.toFixed(3)}:end=${k.end.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`);
      if (withAudio) {
        chains.push(`[0:a]atrim=start=${k.start.toFixed(3)}:end=${k.end.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
        pieces.push(`[v${i}][a${i}]`);
      } else {
        pieces.push(`[v${i}]`);
      }
    });
    chains.push(`${pieces.join('')}concat=n=${keeps.length}:v=1:a=${withAudio ? 1 : 0}[vcat]${withAudio ? '[acat]' : ''}`);

    let last = '[vcat]';

    // Los efectos están calculados para el tamaño que se ve en el editor. Los vídeos
    // importados pueden tener píxeles no cuadrados: se llevan antes a ese tamaño
    if (width && height) {
      chains.push(`${last}scale=${width}:${height},setsar=1[vsize]`);
      last = '[vsize]';
    }

    // Difuminados: van primero, para que la lupa tampoco enseñe lo que está tapado.
    // La zona se reduce a unos pocos puntos y se amplía: no se puede recuperar.
    (blurs || [])
      .map(b => ({ ...b, s: mapTime(b.start), e: mapTime(b.end) }))
      .filter(b => b.e > b.s + 0.01)
      .forEach((b, i) => {
        chains.push(`${last}split=2[bm${i}][bc${i}]`);
        chains.push(`[bc${i}]crop=${b.w}:${b.h}:${b.x}:${b.y},scale=${b.n}:${b.m}:flags=area,scale=${b.w}:${b.h}:flags=bilinear[bs${i}]`);
        chains.push(`[bm${i}][bs${i}]overlay=${b.x}:${b.y}:enable='between(t,${b.s.toFixed(3)},${b.e.toFixed(3)})'[bo${i}]`);
        last = `[bo${i}]`;
      });

    // Lupas: una copia del vídeo, recortada, ampliada y girada, solo en su tramo
    if (lupas.length) {
      chains.push(`${last}split=${lupas.length + 1}[vb]${lupas.map((_, i) => `[zc${i}]`).join('')}`);
      lupas.forEach((z, i) => {
        const { w, h, rot = 0 } = z.panel;
        const cos = Math.abs(Math.cos(rot));
        const sin = Math.abs(Math.sin(rot));
        // Al girar, la caja crece para que quepan las esquinas (con fondo transparente)
        z.ow = rot ? Math.ceil((w * cos + h * sin) / 2) * 2 : w;
        z.oh = rot ? Math.ceil((w * sin + h * cos) / 2) * 2 : h;
        const turn = rot ? `,format=rgba,rotate=${rot.toFixed(5)}:ow=${z.ow}:oh=${z.oh}:c=none` : '';
        chains.push(`[zc${i}]crop=${z.crop.w}:${z.crop.h}:${z.crop.x}:${z.crop.y},scale=${z.panel.w}:${z.panel.h},setsar=1${turn}[zs${i}]`);
      });
      last = '[vb]';
      lupas.forEach((z, i) => {
        const out = `[oz${i}]`;
        chains.push(`${last}[zs${i}]overlay=${Math.round(z.panel.cx - z.ow / 2)}:${Math.round(z.panel.cy - z.oh / 2)}:enable='between(t,${z.s.toFixed(3)},${z.e.toFixed(3)})'${out}`);
        last = out;
      });
    }

    // Textos y dibujos encima, en su tramo ya recalculado
    valid.forEach((ov, i) => {
      const out = `[o${i}]`;
      let layer = `[${i + 1}:v]`;
      let pos = '0:0';
      if (ov.gif) {
        const { cx, cy, rot } = ov.gif;
        const w = Math.max(1, Math.round(ov.gif.w));
        const h = Math.max(1, Math.round(ov.gif.h));
        const cos = Math.abs(Math.cos(rot));
        const sin = Math.abs(Math.sin(rot));
        const ow = rot ? Math.ceil(w * cos + h * sin) : w;
        const oh = rot ? Math.ceil(w * sin + h * cos) : h;
        const turn = rot ? `,rotate=${rot.toFixed(5)}:ow=${ow}:oh=${oh}:c=black@0` : '';
        // El GIF avanza con el vídeo original: en los cortes también se salta su parte
        const spans = keeps
          .map(k => ({ a: Math.max(k.start, ov.start), b: Math.min(k.end, ov.end) }))
          .filter(k => k.b > k.a);
        const seen = spans.map(k => `gte(t,${k.a.toFixed(3)})*lt(t,${k.b.toFixed(3)})`).join('+');
        const time = spans.map(k => `clip(T-${k.a.toFixed(3)},0,${(k.b - k.a).toFixed(3)})`).join('+');
        // premultiply: al cambiar de tamaño no aparece un borde claro en lo transparente
        chains.push(`${layer}format=gbrap,premultiply=inplace=1,scale=${w}:${h},setsar=1${turn},unpremultiply=inplace=1,format=rgba,`
          + `fps=30,settb=1/1000,setpts='PTS+${ov.start.toFixed(3)}/TB',select='${seen}',setpts='(${ov.s.toFixed(3)}+${time})/TB'[g${i}]`);
        layer = `[g${i}]`;
        pos = `${Math.round(cx - ow / 2)}:${Math.round(cy - oh / 2)}`;
      }
      chains.push(`${last}${layer}overlay=${pos}:enable='between(t,${ov.s.toFixed(3)},${ov.e.toFixed(3)})'${out}`);
      last = out;
    });

    // Calidad de exportación: como máximo 1080p (se mantiene la proporción)
    chains.push(`${last}scale=-2:'trunc(min(ih\\,1080)/2)*2'[vout]`);

    // Para unir: archivo temporal oculto (no aparece en la biblioteca y se borra al terminar la unión)
    const outPath = tempOutput
      ? path.join(recordingsDir, `.join-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp4`)
      : uniquePath(recordingsDir, path.basename(sourcePath, path.extname(sourcePath)) + '-editado', '.mp4');

    args.push(
      '-filter_complex', chains.join(';'),
      '-map', '[vout]',
      ...(withAudio ? ['-map', '[acat]'] : []),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      ...(withAudio ? ['-c:a', 'aac', '-b:a', '160k'] : ['-an']),
      '-t', total.toFixed(3),
      '-movflags', '+faststart',
      outPath
    );

    await runFfmpeg(args, {
      onTime: (sec) => {
        e.sender.send('export-progress', Math.min(100, Math.round((sec / total) * 100)));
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

// Unir varios vídeos de la biblioteca en uno nuevo (los originales no se tocan).
// Todos se llevan al tamaño del primero, a 30 fps y audio a 48 kHz estéreo;
// si un vídeo no tiene audio, se rellena con silencio.
function parseDurationSec(info) {
  const m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(info);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

// Tamaño con el que se ve un vídeo: los de móvil llevan un giro aparte y otros,
// píxeles no cuadrados, así que no siempre coincide con el del archivo
function displaySize(info) {
  const m = /Video:[^\n]*?(\d{2,5})x(\d{2,5})(?: \[SAR (\d+):(\d+))?/.exec(info);
  if (!m) return null;
  let width = Number(m[1]);
  let height = Number(m[2]);
  if (m[3] && Number(m[3]) && Number(m[4])) width = Math.round(width * Number(m[3]) / Number(m[4]));
  const turn = /rotation of (-?[\d.]+) degrees/.exec(info);
  if (turn && Math.round(Math.abs(Number(turn[1])) / 90) % 2 === 1) [width, height] = [height, width];
  return { width, height };
}

ipcMain.handle('join-recordings', async (e, paths) => {
  try {
    if (!Array.isArray(paths) || paths.length < 2) throw new Error('Selecciona al menos dos vídeos');
    const dir = path.resolve(recordingsDir);
    const files = paths.map(p => path.resolve(p));
    for (const f of files) {
      if (path.dirname(f) !== dir || !fs.existsSync(f)) throw new Error(`Vídeo no válido: ${path.basename(f)}`);
    }

    const infos = [];
    for (const f of files) infos.push(await probeInfo(f));
    const durations = infos.map(parseDurationSec);
    if (durations.some(d => !(d > 0))) {
      const bad = files.find((f, i) => !(durations[i] > 0));
      throw new Error(`No se puede leer la duración de ${path.basename(bad)}. Ábrelo en el editor y vuelve a intentarlo.`);
    }
    const total = durations.reduce((a, b) => a + b, 0);

    const size = displaySize(infos[0]);
    const W = size ? Math.round(size.width / 2) * 2 : 1280;
    const H = size ? Math.round(size.height / 2) * 2 : 720;

    const args = [];
    files.forEach(f => args.push('-i', f));
    const chains = [];
    const pieces = [];
    infos.forEach((info, i) => {
      chains.push(`[${i}:v]scale=iw*sar:ih,setsar=1,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`);
      if (/Audio:/.test(info)) {
        chains.push(`[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`);
      } else {
        chains.push(`aevalsrc=0:d=${durations[i].toFixed(3)}:s=48000:c=stereo[a${i}]`);
      }
      pieces.push(`[v${i}][a${i}]`);
    });
    chains.push(`${pieces.join('')}concat=n=${files.length}:v=1:a=1[vout][aout]`);
    args.push('-filter_complex', chains.join(';'), '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart');

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const outPath = uniquePath(dir, `Unido-${stamp}`, '.mp4');
    args.push(outPath);

    await runFfmpeg(args, {
      onTime: (sec) => {
        e.sender.send('join-progress', Math.min(99, Math.round((sec / total) * 100)));
      }
    });
    e.sender.send('join-progress', 100);
    return { success: true, path: outPath, name: path.basename(outPath) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Volumen del audio a lo largo del vídeo, de 0 a 1, para dibujar la onda.
// Devuelve null si el vídeo no tiene sonido.
let peaksProc = null;
ipcMain.handle('audio-peaks', (e, { filePath, duration }) => new Promise((resolve) => {
  if (peaksProc) peaksProc.kill(); // se ha abierto otro vídeo
  const rate = 8000;
  const peaks = new Array(1200).fill(0);
  const perPeak = Math.max(1, duration * rate / peaks.length);
  let count = 0;
  let rest = Buffer.alloc(0);
  const proc = spawn(ffmpegPath, ['-v', 'error', '-nostdin', '-i', filePath, '-vn', '-ac', '1', '-ar', String(rate),
    '-f', 's16le', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  peaksProc = proc;
  proc.stdout.on('data', (chunk) => {
    const data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const even = data.length - (data.length % 2);
    for (let i = 0; i < even; i += 2) {
      const at = Math.min(peaks.length - 1, Math.floor(count++ / perPeak));
      const v = Math.abs(data.readInt16LE(i)) / 32768;
      if (v > peaks[at]) peaks[at] = v;
    }
    rest = data.subarray(even);
  });
  proc.on('error', () => resolve(null));
  proc.on('close', () => {
    if (peaksProc === proc) peaksProc = null;
    resolve(count ? peaks : null);
  });
}));

// Duración y tamaño de un vídeo (para unir vídeos con ediciones)
ipcMain.handle('media-info', async (e, filePath) => {
  try {
    const info = await probeInfo(filePath);
    const size = displaySize(info);
    return {
      success: true,
      duration: parseDurationSec(info),
      width: size ? size.width : 0,
      height: size ? size.height : 0
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Importar vídeos hechos con otras apps. Se copian a la carpeta de grabaciones
// para que el editor, la unión y los comentarios funcionen igual.
// Solo se recodifica si el códec no lo puede reproducir la app.
const IMPORT_VIDEO_OK = { mp4: /^h264$/, webm: /^(vp8|vp9|av1)$/ };
const IMPORT_AUDIO_OK = { mp4: /^(aac|mp3|opus)$/, webm: /^(opus|vorbis)$/ };

function codecOf(info, kind) {
  const m = new RegExp(`${kind}: (\\w+)`).exec(info);
  return m ? m[1].toLowerCase() : null;
}

ipcMain.handle('import-recordings', async (e) => {
  try {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Importar vídeos',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Vídeos', extensions: ['mp4', 'webm', 'mov', 'mkv', 'avi'] }]
    });
    if (res.canceled) return { success: true, canceled: true, imported: [], errors: [] };

    fs.mkdirSync(recordingsDir, { recursive: true });
    const imported = [];
    const errors = [];
    for (const src of res.filePaths) {
      const name = path.basename(src);
      const ext = path.extname(src).slice(1).toLowerCase();
      const base = path.basename(src, path.extname(src)).replace(/[<>:"/\\|?*]/g, '_');
      const tmp = path.join(recordingsDir, `.import-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`);
      try {
        const info = await probeInfo(src);
        const vcodec = codecOf(info, 'Video');
        if (!vcodec) throw new Error('no contiene vídeo');

        // Se comprueba contra las reglas de mp4 o webm según el destino
        const target = ext === 'webm' ? 'webm' : 'mp4';
        const acodec = codecOf(info, 'Audio');
        // El píxel debe ser yuv420p: un H.264 4:4:4 no se reproduce en el navegador
        const yuv420 = /Video: [^\n]*?yuvj?420p/.test(info);
        const compatible = IMPORT_VIDEO_OK[target].test(vcodec) && yuv420 &&
          (!acodec || IMPORT_AUDIO_OK[target].test(acodec));

        if (compatible && target === 'webm') {
          const dest = uniquePath(recordingsDir, base, '.webm');
          await fs.promises.copyFile(src, dest);
          imported.push(path.basename(dest));
        } else if (compatible) {
          // Ya es reproducible: solo se cambia el contenedor, sin recodificar
          const dest = uniquePath(recordingsDir, base, '.mp4');
          if (ext === 'mp4') {
            await fs.promises.copyFile(src, dest);
          } else {
            await runFfmpeg(['-i', src, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', tmp]);
            fs.renameSync(tmp, dest);
          }
          imported.push(path.basename(dest));
        } else {
          // Códec no reproducible en la app: se recodifica a mp4 H.264 + AAC
          const dest = uniquePath(recordingsDir, base, '.mp4');
          await runFfmpeg(['-i', src, '-map', '0:v:0', '-map', '0:a?',
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', tmp]);
          fs.renameSync(tmp, dest);
          imported.push(path.basename(dest));
        }
      } catch (err) {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        errors.push(`${name}: ${err.message.split('\n')[0]}`);
      }
    }
    return { success: true, canceled: false, imported, errors };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Borra los temporales de la unión que hayan quedado
ipcMain.handle('clean-join-temp', () => {
  if (!fs.existsSync(recordingsDir)) return;
  for (const f of fs.readdirSync(recordingsDir)) {
    if (f.startsWith('.join-tmp-')) fs.rmSync(path.join(recordingsDir, f), { force: true });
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
  teleprompterPosition = opts.teleprompterPosition === 'top' ? 'top' : 'bottom';
  closeBubble(); // cierra la prueba de burbuja si estaba abierta
  closeTeleprompter(); // y el ensayo del teleprompter

  if (teleprompterOn) {
    teleprompterScript = opts.teleprompterText || '';
    teleprompterRunning = false;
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
// Botón de la burbuja cuando no se graba: empieza la grabación
ipcMain.on('bubble-start', () => sendShortcut('start'));

// Prueba de la burbuja (sin grabar), para ver y ajustar la cámara
ipcMain.on('bubble-test', (e, { on, cameraId, displayId }) => {
  if (on) {
    createBubbleWindow({ displayId, cameraId, idle: true });
  } else {
    closeBubble();
  }
});

// Posición de la burbuja para la vista previa: tamaño de la pantalla y dónde está la burbuja
ipcMain.handle('bubble-layout', (e, displayId) => {
  const display = findDisplay(displayId);
  const sameDisplay = bubbleOffset && String(display.id) === String(bubbleDisplayId);
  const x = sameDisplay ? bubbleOffset.x : display.bounds.width - bubbleSize - BUBBLE_MARGIN;
  const y = sameDisplay ? bubbleOffset.y : display.bounds.height - bubbleSize - BUBBLE_MARGIN;
  return { x, y, size: bubbleSize, width: display.bounds.width, height: display.bounds.height };
});

// Arrastrar la burbuja en la vista previa: se guarda la posición y, si está abierta, se mueve
ipcMain.on('set-bubble-offset', (e, { displayId, x, y }) => {
  const display = findDisplay(displayId);
  bubbleDisplayId = String(display.id);
  bubbleOffset = {
    x: clamp(Math.round(x), 0, display.bounds.width - bubbleSize),
    y: clamp(Math.round(y), 0, display.bounds.height - bubbleSize)
  };
  if (bubbleWindow && !bubbleWindow.isDestroyed()) {
    bubbleWindow.setBounds({
      x: display.bounds.x + bubbleOffset.x,
      y: display.bounds.y + bubbleOffset.y,
      width: bubbleSize,
      height: bubbleSize
    });
  }
});

// Botones del teleprompter: pausar y parar la grabación
ipcMain.on('teleprompter-command', (e, action) => {
  if (action === 'pause' || action === 'stop') sendShortcut(action);
});

// Ensayar el texto sin grabar
ipcMain.on('teleprompter-rehearse', (e, { text, position, displayId }) => {
  if (recordingActive) return;
  teleprompterScript = text || '';
  teleprompterPosition = position === 'top' ? 'top' : 'bottom';
  createTeleprompterWindow(displayId, true);
});
ipcMain.on('teleprompter-rehearse-close', () => {
  if (!recordingActive) closeTeleprompter();
});

// La grabación acaba de empezar (tras la cuenta atrás): arranca el texto
ipcMain.on('teleprompter-start', () => {
  teleprompterRunning = true;
  sendTeleprompterPlay();
});

// La ventana principal avisa si la grabación está en pausa, y se lo mostramos al teleprompter
ipcMain.on('recording-state', (e, paused) => {
  if (teleprompterWindow && !teleprompterWindow.isDestroyed()) {
    teleprompterWindow.webContents.send('rec-state', !!paused);
  }
});
// Encuadre de la cara que calcula la burbuja: se reenvía a la ventana principal
// para que la grabación de ventanas use el mismo recorte que la burbuja
ipcMain.on('bubble-view', (e, view) => {
  lastBubbleView = view;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('bubble-view', view);
});
ipcMain.handle('get-bubble-bg', () => bubbleBg);
ipcMain.on('set-bubble-bg', (e, bg) => {
  bubbleBg = { mode: bg && bg.mode === 'blur' ? 'blur' : 'none' };
  saveBubblePrefs();
  if (bubbleWindow && !bubbleWindow.isDestroyed()) bubbleWindow.webContents.send('bubble-bg', bubbleBg);
  notifyBubblePrefs();
});
ipcMain.on('bubble-resize', (e, action) => {
  if (action === 'start') startBubbleResize();
  else stopBubbleResize();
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
