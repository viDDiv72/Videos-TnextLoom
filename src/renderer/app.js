// TnextLoom - Aplicación de grabación, edición y colaboración

const TP_KEY = 'tnl-teleprompter-text';
const TP_POS_KEY = 'tnl-tp-position';
// Altura de la franja del teleprompter en píxeles lógicos. Debe ser igual que en main.js
const TELEPROMPTER_STRIP_DIP = 220;

const state = {
  mode: 'screen-camera',
  sourceId: null,
  sourceDisplayId: null,
  cameraStream: null,
  micStream: null,
  screenStream: null,
  combinedStream: null,
  mediaRecorder: null,
  chunks: [],
  isRecording: false,
  isPaused: false,
  isCancelled: false,
  startTime: null,
  pausedTime: 0,
  pauseStart: null,
  timerInterval: null,
  currentVideoFile: null,
  effects: [],          // textos y dibujos con hora de inicio y fin (coordenadas 0..1)
  trimStart: null,
  trimEnd: null,
  cuts: [],             // tramos quitados del medio: { start, end } en segundos del vídeo original
  markStart: null,      // zona marcada en la línea de tiempo (aún sin aplicar)
  markEnd: null,
  comments: [],
  devices: { cameras: [], mics: [] },
  fixAttempted: false,
  compositor: null,
  bubbleCamStream: null,  // cámara para la burbuja cuando se graba una ventana
  bubbleView: null        // encuadre de la cara que calcula la burbuja
};

// Estado del editor (herramienta activa, dibujo en curso, efecto seleccionado)
const editor = {
  tool: 'select',
  drawing: null,
  selectedId: null,
  ready: false,
  looping: false,
  canvasKey: ''
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function fileUrl(p) {
  return `file:///${p.replace(/\\/g, '/')}`;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '--:--';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function showTab(name) {
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tab-panel').forEach(p => p.classList.remove('active'));
  $(`#tab-${name}`).classList.add('active');
}

// ---------- Tabs ----------
$$('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    showTab(tab.dataset.tab);
    if (tab.dataset.tab === 'library') loadLibrary();
    if (tab.dataset.tab === 'settings') loadSettings();
  });
});

// ---------- Mode selector ----------
$$('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('.mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.mode = btn.dataset.mode;
    $('#screen-source-block').style.display =
      (state.mode === 'screen' || state.mode === 'screen-camera') ? 'flex' : 'none';
    refreshCameraPreview();
  });
});

// ---------- Device enumeration ----------
async function enumerateDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  state.devices.cameras = devices.filter(d => d.kind === 'videoinput');
  state.devices.mics = devices.filter(d => d.kind === 'audioinput');

  const camSelect = $('#camera-select');
  const micSelect = $('#mic-select');
  const prevCam = camSelect.value;
  const prevMic = micSelect.value;
  camSelect.innerHTML = '';
  micSelect.innerHTML = '';

  state.devices.cameras.forEach((cam, i) => {
    const opt = document.createElement('option');
    opt.value = cam.deviceId;
    opt.textContent = cam.label || `Cámara ${i + 1}`;
    camSelect.appendChild(opt);
  });

  state.devices.mics.forEach((mic, i) => {
    const opt = document.createElement('option');
    opt.value = mic.deviceId;
    opt.textContent = mic.label || `Micrófono ${i + 1}`;
    micSelect.appendChild(opt);
  });

  if (prevCam) camSelect.value = prevCam;
  if (prevMic) micSelect.value = prevMic;
}

// ---------- Vista previa de la fuente con la burbuja ----------
const stage = { screenStream: null, camStream: null, token: 0, layout: null, displayId: null, drag: null };

function stopStage() {
  stage.token++;
  [stage.screenStream, stage.camStream].forEach(s => {
    if (s) s.getTracks().forEach(t => t.stop());
  });
  stage.screenStream = null;
  stage.camStream = null;
  $('#stage-screen').srcObject = null;
  $('#stage-cam').srcObject = null;
}

function isWindowSource(sourceId) {
  return !!sourceId && sourceId.startsWith('window:');
}

function winStreamWidth(stream) {
  return stream.getVideoTracks()[0].getSettings().width || 16;
}
function winStreamHeight(stream) {
  return stream.getVideoTracks()[0].getSettings().height || 9;
}

// Diseño de la burbuja en la fuente. Si Windows no da la posición de la ventana,
// se supone que la ventana ocupa la pantalla con la misma proporción del vídeo.
async function getStageLayout(sourceId, displayId, vw, vh) {
  const l = await window.tnextloom.stageLayout(sourceId, displayId);
  if (l.width > 0) return l;
  const width = l.displayWidth;
  const height = l.displayWidth * vh / vw;
  return {
    width,
    height,
    origin: { x: l.display.x, y: l.display.y },
    x: clamp(l.bubbleX, 0, width - l.size),
    y: clamp(l.bubbleY, 0, height - l.size),
    size: l.size,
    display: l.display
  };
}

// Pantalla que se graba para la fuente elegida
async function resolveScreenSource() {
  if (!state.sourceId) return null;
  let displayId = state.sourceDisplayId;
  if (state.sourceId.startsWith('window:')) {
    displayId = await window.tnextloom.windowDisplay(state.sourceId);
  }
  const sources = await window.tnextloom.getSources();
  const screenSource = sources.find(s => s.type === 'screen' && s.displayId === displayId)
    || sources.find(s => s.type === 'screen');
  return screenSource ? { id: screenSource.id, displayId: screenSource.displayId } : null;
}

// Parte de la vista previa donde se ve la pantalla (sin bandas negras)
function fitRect(cw, ch, ar) {
  if (cw / ch > ar) {
    const w = ch * ar;
    return { left: (cw - w) / 2, top: 0, w, h: ch };
  }
  const h = cw / ar;
  return { left: 0, top: (ch - h) / 2, w: cw, h };
}

// Coloca la burbuja donde quedará en la grabación
function placeBubble() {
  if (!stage.layout) return;
  const sr = $('#stage').getBoundingClientRect();
  const f = fitRect(sr.width, sr.height, stage.layout.width / stage.layout.height);
  const scale = f.w / stage.layout.width;
  const size = stage.layout.size * scale;
  const el = $('#stage-bubble');
  el.style.width = size + 'px';
  el.style.height = size + 'px';
  el.style.left = (f.left + stage.layout.x * scale) + 'px';
  el.style.top = (f.top + stage.layout.y * scale) + 'px';
}

async function refreshStage() {
  stopStage();
  const token = stage.token;
  const empty = $('#stage-empty');
  const bubble = $('#stage-bubble');
  bubble.style.display = 'none';
  stage.layout = null;

  // Con una ventana se ve solo esa ventana; con una pantalla, la pantalla entera
  const isWindow = isWindowSource(state.sourceId);
  const src = isWindow ? { id: state.sourceId } : await resolveScreenSource();
  if (token !== stage.token) return;
  if (!src) {
    empty.textContent = 'Elige una fuente';
    empty.style.display = 'flex';
    return;
  }
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: src.id, maxFrameRate: 15 } }
    });
    if (token !== stage.token) { s.getTracks().forEach(t => t.stop()); return; }
    stage.screenStream = s;
    $('#stage-screen').srcObject = s;
  } catch (err) {
    empty.textContent = 'No se puede ver esta fuente';
    empty.style.display = 'flex';
    return;
  }
  empty.style.display = 'none';

  const vw = $('#stage-screen').videoWidth || 16;
  const vh = $('#stage-screen').videoHeight || 9;
  stage.layout = await getStageLayout(state.sourceId, state.sourceDisplayId, vw, vh);
  if (token !== stage.token) return;

  if (state.mode === 'screen-camera' && $('#bubble-cam').checked) {
    try {
      const camId = $('#camera-select').value;
      const cam = await navigator.mediaDevices.getUserMedia({
        video: camId ? { deviceId: { exact: camId } } : true,
        audio: false
      });
      if (token !== stage.token) { cam.getTracks().forEach(t => t.stop()); return; }
      stage.camStream = cam;
      $('#stage-cam').srcObject = cam;
      bubble.style.display = 'block';
      placeBubble();
    } catch (err) {
      console.warn('Cámara no disponible para la vista previa:', err);
    }
  }
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

// Arrastrar la burbuja en la vista previa: se guarda y se usa en la grabación
const stageBubble = $('#stage-bubble');
stageBubble.addEventListener('pointerdown', (e) => {
  if (!stage.layout) return;
  stageBubble.setPointerCapture(e.pointerId);
  const r = stageBubble.getBoundingClientRect();
  stage.drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
  e.preventDefault();
});
stageBubble.addEventListener('pointermove', (e) => {
  if (!stage.drag || !stage.layout) return;
  const sr = $('#stage').getBoundingClientRect();
  const f = fitRect(sr.width, sr.height, stage.layout.width / stage.layout.height);
  const scale = f.w / stage.layout.width;
  const size = stage.layout.size * scale;
  const left = clamp(e.clientX - sr.left - stage.drag.dx, f.left, f.left + f.w - size);
  const top = clamp(e.clientY - sr.top - stage.drag.dy, f.top, f.top + f.h - size);
  stageBubble.style.left = left + 'px';
  stageBubble.style.top = top + 'px';
});
stageBubble.addEventListener('pointerup', () => {
  if (!stage.drag || !stage.layout) return;
  stage.drag = null;
  const r = stageBubble.getBoundingClientRect();
  const sr = $('#stage').getBoundingClientRect();
  const f = fitRect(sr.width, sr.height, stage.layout.width / stage.layout.height);
  const scale = f.w / stage.layout.width;
  // Posición en puntos de la pantalla, igual que en la grabación
  // Posición absoluta en puntos, y luego relativa a la pantalla de la burbuja
  const absX = stage.layout.origin.x + (r.left - sr.left - f.left) / scale;
  const absY = stage.layout.origin.y + (r.top - sr.top - f.top) / scale;
  stage.layout.x = absX - stage.layout.origin.x;
  stage.layout.y = absY - stage.layout.origin.y;
  window.tnextloom.setBubbleOffset({
    displayId: stage.layout.display.id,
    x: absX - stage.layout.display.x,
    y: absY - stage.layout.display.y
  });
});
window.addEventListener('resize', placeBubble);

// Lista de fuentes: se vuelve a leer al volver a la app y con el botón
async function refreshSourcesList() {
  await loadScreenSources();
  refreshStage();
}
window.addEventListener('focus', () => { if (!state.isRecording) refreshSourcesList(); });
$('#btn-refresh-sources').addEventListener('click', refreshSourcesList);

// ---------- Camera preview ----------
function stopCameraPreview() {
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach(t => t.stop());
    state.cameraStream = null;
  }
  $('#camera-preview').srcObject = null;
}

async function refreshCameraPreview() {
  stopCameraPreview();

  // Modos con pantalla: se ve la fuente con la burbuja encima
  if (state.mode === 'screen' || state.mode === 'screen-camera') {
    $('#preview-title').textContent = 'Vista previa de la fuente';
    $('#camera-preview').style.display = 'none';
    $('#camera-empty').style.display = 'none';
    $('#stage').style.display = 'flex';
    refreshStage();
    return;
  }
  stopStage();
  $('#preview-title').textContent = 'Vista previa de la cámara';
  $('#stage').style.display = 'none';

  if (state.mode === 'screen') {
    $('#camera-preview').style.display = 'none';
    $('#camera-empty').style.display = 'flex';
    return;
  }

  try {
    const camId = $('#camera-select').value;
    state.cameraStream = await navigator.mediaDevices.getUserMedia({
      video: camId ? { deviceId: { exact: camId } } : true,
      audio: false
    });
    $('#camera-preview').srcObject = state.cameraStream;
    $('#camera-preview').style.display = 'block';
    $('#camera-empty').style.display = 'none';
  } catch (err) {
    console.warn('Cámara no disponible:', err);
    $('#camera-preview').style.display = 'none';
    $('#camera-empty').style.display = 'flex';
  }
}

// ---------- Microphone level ----------
let micAnimationId = null;

function startMicLevel(stream) {
  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);

  const data = new Uint8Array(analyser.frequencyBinCount);
  function update() {
    analyser.getByteFrequencyData(data);
    const avg = data.reduce((a, b) => a + b, 0) / data.length;
    $('#mic-level').style.width = `${Math.min(avg * 2, 100)}%`;
    micAnimationId = requestAnimationFrame(update);
  }
  update();
}

function stopMicLevel() {
  if (micAnimationId) cancelAnimationFrame(micAnimationId);
  micAnimationId = null;
  $('#mic-level').style.width = '0%';
}

// ---------- Screen sources ----------
function syncSourceFromSelect() {
  const select = $('#source-select');
  state.sourceId = select.value || null;
  state.sourceDisplayId = select.selectedOptions[0]?.dataset.displayId || null;
}

async function loadScreenSources() {
  const prev = state.sourceId;
  // Sin la propia ventana de TnextLoom ni ventanas sin nombre
  // Sin la propia ventana, y sin nombres repetidos (cada aplicación sale una vez)
  const seen = new Set();
  const sources = (await window.tnextloom.getSources())
    .filter(s => s.type === 'screen' || (s.name && s.name !== 'TnextLoom'))
    .filter(s => s.type === 'screen' || !seen.has(s.name) && seen.add(s.name));
  const select = $('#source-select');
  select.innerHTML = '';
  sources.forEach(src => {
    const opt = document.createElement('option');
    opt.value = src.id;
    opt.dataset.displayId = src.displayId || '';
    opt.textContent = `${src.type === 'screen' ? '🖥' : '🪟'} ${src.name}`;
    select.appendChild(opt);
  });
  const first = sources.find(s => s.type === 'screen') || sources[0];
  // Si la fuente elegida sigue abierta, se mantiene
  if (prev && sources.some(s => s.id === prev)) select.value = prev;
  else if (first) select.value = first.id;
  syncSourceFromSelect();
}

$('#source-select').addEventListener('change', () => {
  syncSourceFromSelect();
  refreshStage();
});
$('#bubble-cam').addEventListener('change', () => refreshStage());
$('#camera-select').addEventListener('change', () => { if (state.mode === 'screen-camera') refreshStage(); });

// ---------- Teleprompter text (se guarda entre sesiones) ----------
const tpInput = $('#teleprompter-text');
tpInput.value = localStorage.getItem(TP_KEY) || '';
tpInput.addEventListener('input', () => {
  localStorage.setItem(TP_KEY, tpInput.value);
  showTpSettings();
});

// Velocidad: la misma que usa la ventana del teleprompter (tp-common.js)
function showTpSettings() {
  const s = loadTpSettings();
  const words = countWords(tpInput.value);
  const custom = $('#tp-speed option[value="custom"]');
  custom.hidden = s.mode !== 'custom';
  custom.textContent = `A medida (${s.wpm} palabras/min)`;
  $('#tp-speed').value = s.mode;
  $('#tp-duration').classList.toggle('hidden', s.mode !== 'dur');
  if (document.activeElement !== $('#tp-minutes')) $('#tp-minutes').value = Math.floor(s.sec / 60);
  if (document.activeElement !== $('#tp-seconds')) $('#tp-seconds').value = s.sec % 60;
  const wpm = tpWpm(s, words);
  let info = words ? `${words} palabras · dura ${formatClock(words / wpm * 60)}` : 'Escribe el texto para ver cuánto dura.';
  if (words && wpm > 200) info += ' · habrá que leer muy rápido';
  $('#tp-info').textContent = info;
  $('#btn-tp-rehearse').disabled = !words;
}
$('#tp-speed').addEventListener('change', (e) => {
  saveTpSettings({ mode: e.target.value });
  showTpSettings();
});
['#tp-minutes', '#tp-seconds'].forEach(sel => $(sel).addEventListener('input', () => {
  const sec = Math.round((Number($('#tp-minutes').value) || 0) * 60 + (Number($('#tp-seconds').value) || 0));
  if (sec > 0) saveTpSettings({ sec });
  showTpSettings();
}));
// Si se cambia la velocidad desde el teleprompter, aquí también se ve
window.addEventListener('storage', (e) => { if (e.key === TP_SETTINGS_KEY) showTpSettings(); });

// Ensayar: abre el teleprompter sin grabar
$('#btn-tp-rehearse').addEventListener('click', () => {
  window.tnextloom.rehearseTeleprompter({
    text: tpInput.value,
    position: getTpPosition(),
    displayId: state.sourceDisplayId
  });
});

// Guiones guardados con nombre
const TP_SCRIPTS_KEY = 'tnl-tp-scripts';
function loadScripts() {
  try {
    return JSON.parse(localStorage.getItem(TP_SCRIPTS_KEY)) || {};
  } catch (err) {
    return {};
  }
}
function showScripts(selected = '') {
  const select = $('#tp-scripts');
  select.innerHTML = '';
  const names = Object.keys(loadScripts()).sort((a, b) => a.localeCompare(b, 'es'));
  [['', names.length ? 'Abrir un guion guardado…' : 'No hay guiones guardados'], ...names.map(n => [n, n])].forEach(([v, label]) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label;
    select.appendChild(o);
  });
  select.value = selected;
  select.dataset.current = selected;
  $('#btn-script-delete').disabled = !selected;
}
function closeScriptName() {
  $('#tp-script-name-row').classList.add('hidden');
}
$('#tp-scripts').addEventListener('change', (e) => {
  const name = e.target.value;
  const scripts = loadScripts();
  const current = tpInput.value.trim();
  const saved = Object.values(scripts).some(t => t.trim() === current);
  if (name && current && !saved && !confirm('El texto que tienes escrito no está guardado y se perderá. ¿Abrir el guion?')) {
    e.target.value = e.target.dataset.current;
    return;
  }
  if (name) {
    tpInput.value = scripts[name];
    localStorage.setItem(TP_KEY, tpInput.value);
    showTpSettings();
  }
  closeScriptName();
  showScripts(name);
});
$('#btn-script-save').addEventListener('click', () => {
  if (!tpInput.value.trim()) {
    alert('Escribe primero el texto.');
    return;
  }
  $('#tp-script-name-row').classList.remove('hidden');
  $('#tp-script-name').value = $('#tp-scripts').value;
  $('#tp-script-name').focus();
});
function saveScript() {
  const name = $('#tp-script-name').value.trim();
  if (!name) {
    $('#tp-script-name').focus();
    return;
  }
  const scripts = loadScripts();
  if (Object.hasOwn(scripts, name) && name !== $('#tp-scripts').value
    && !confirm(`Ya hay un guion llamado «${name}». ¿Cambiarlo por este?`)) return;
  scripts[name] = tpInput.value;
  localStorage.setItem(TP_SCRIPTS_KEY, JSON.stringify(scripts));
  closeScriptName();
  showScripts(name);
}
$('#btn-script-ok').addEventListener('click', saveScript);
$('#tp-script-name').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveScript();
  else if (e.key === 'Escape') closeScriptName();
});
$('#btn-script-delete').addEventListener('click', () => {
  const name = $('#tp-scripts').value;
  if (!name || !confirm(`¿Borrar el guion «${name}»? El texto seguirá en la casilla.`)) return;
  const scripts = loadScripts();
  delete scripts[name];
  localStorage.setItem(TP_SCRIPTS_KEY, JSON.stringify(scripts));
  showScripts();
});
showScripts();
showTpSettings();

// Posición del teleprompter (arriba o abajo), se guarda entre sesiones
function getTpPosition() {
  return localStorage.getItem(TP_POS_KEY) === 'top' ? 'top' : 'bottom';
}
$('#tp-position').value = getTpPosition();
$('#tp-position').addEventListener('change', (e) => localStorage.setItem(TP_POS_KEY, e.target.value));

// ---------- Prueba de burbuja ----------
let bubbleTestOn = false;

function setBubbleTestUI(on) {
  bubbleTestOn = on;
  const btn = $('#btn-bubble-test');
  btn.textContent = on ? 'Cerrar prueba' : 'Probar burbuja';
  btn.classList.toggle('on', on);
}

$('#btn-bubble-test').addEventListener('click', () => {
  const on = !bubbleTestOn;
  setBubbleTestUI(on);
  window.tnextloom.setBubbleTest({
    on,
    cameraId: $('#camera-select').value,
    displayId: state.sourceDisplayId
  });
});

// ---------- Recording ----------
async function startRecording() {
  try {
    const wantScreen = state.mode === 'screen' || state.mode === 'screen-camera';
    const wantCamera = state.mode === 'camera';
    const showBubble = state.mode === 'screen-camera' && $('#bubble-cam').checked;
    const useTeleprompter = $('#teleprompter-enable').checked;

    // Al grabar se cierra la prueba de burbuja y la vista previa libera la pantalla
    setBubbleTestUI(false);
    stopStage();

    state.chunks = [];

    // Pantalla. Si se eligió una ventana, se graba la pantalla donde está (con la burbuja dentro)
    if (wantScreen) {
      // Con una ventana se graba solo esa ventana; la burbuja se añade al grabar
      if (isWindowSource(state.sourceId)) {
        const displayId = await window.tnextloom.windowDisplay(state.sourceId);
        if (displayId) state.sourceDisplayId = displayId;
      }
      state.screenStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: state.sourceId,
            maxFrameRate: 30
          }
        }
      });
    }

    // Solo cámara: se graba la cámara. Se suelta la vista previa para no pelear por el dispositivo.
    if (wantCamera) {
      stopCameraPreview();
      const camId = $('#camera-select').value;
      state.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: camId ? { deviceId: { exact: camId } } : true,
        audio: false
      });
      $('#camera-preview').srcObject = state.cameraStream;
    }

    // Micrófono elegido en la lista
    const micId = $('#mic-select').value;
    state.micStream = await navigator.mediaDevices.getUserMedia({
      audio: micId ? { deviceId: { exact: micId } } : true
    });

    // Burbuja, teleprompter y ocultar la ventana de TnextLoom. Va antes de la cuenta atrás
    // para que la ventana ya esté oculta cuando empiece a contar.
    window.tnextloom.recordingStarted({
      showBubble,
      displayId: state.sourceDisplayId,
      cameraId: $('#camera-select').value,
      teleprompter: useTeleprompter,
      teleprompterText: tpInput.value,
      teleprompterPosition: getTpPosition()
    });

    if ($('#countdown-enable').checked) {
      await runCountdown();
    }

    // La ventana de TnextLoom se minimiza para que no salga en el vídeo
    window.tnextloom.minimizeMain();

    // El grabador empieza después de la cuenta atrás
    state.combinedStream = new MediaStream();
    if (state.screenStream && isWindowSource(state.sourceId)) {
      // Ventana: se dibuja la ventana y encima la burbuja con la cámara
      const layout = await getStageLayout(state.sourceId, state.sourceDisplayId, winStreamWidth(state.screenStream), winStreamHeight(state.screenStream));
      let camStream = null;
      if (showBubble) {
        const camId = $('#camera-select').value;
        camStream = await navigator.mediaDevices.getUserMedia({
          video: camId ? { deviceId: { exact: camId } } : true,
          audio: false
        });
      }
      state.bubbleCamStream = camStream;
      state.bubbleBg = bubbleBgFromUi();
      if (state.bubbleBg.mode !== 'none') BubbleBg.load();
      state.compositor = await startWindowCompositor(state.screenStream, camStream, layout);
      state.compositor.stream.getVideoTracks().forEach(t => state.combinedStream.addTrack(t));
    } else if (state.screenStream && useTeleprompter) {
      // Se quita la franja del teleprompter de la grabación
      state.compositor = await startCompositor(state.screenStream, state.sourceDisplayId, TELEPROMPTER_STRIP_DIP, getTpPosition());
      state.compositor.stream.getVideoTracks().forEach(t => state.combinedStream.addTrack(t));
    } else {
      const videoSource = state.screenStream || state.cameraStream;
      videoSource.getVideoTracks().forEach(t => state.combinedStream.addTrack(t));
    }
    state.micStream.getAudioTracks().forEach(t => state.combinedStream.addTrack(t));

    const mimeTypes = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    const mimeType = mimeTypes.find(m => MediaRecorder.isTypeSupported(m)) || 'video/webm';
    state.mediaRecorder = new MediaRecorder(state.combinedStream, {
      mimeType,
      videoBitsPerSecond: parseInt($('#quality-select').value) >= 1080 ? 8000000 : 4000000
    });
    state.mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) state.chunks.push(e.data);
    };
    state.mediaRecorder.onstop = onRecordingStopped;
    state.mediaRecorder.start(1000);

    state.isRecording = true;
    state.isPaused = false;
    state.startTime = Date.now();
    state.pausedTime = 0;

    $('#btn-start-recording').disabled = true;
    $('#recording-hud').classList.remove('hidden');

    startMicLevel(state.micStream);
    startTimer();
    // El texto del teleprompter empieza a la vez que la grabación
    if (useTeleprompter) window.tnextloom.startTeleprompter();
  } catch (err) {
    console.error('Error al iniciar grabación:', err);
    alert('No se pudo iniciar la grabación: ' + err.message);
    window.tnextloom.recordingStopped();
    cleanupStreams();
    refreshCameraPreview();
  }
}

// Copia la pantalla en un lienzo y deja fuera la franja de arriba o abajo, donde está el teleprompter
async function startCompositor(screenStream, displayId, stripDip, position = 'bottom') {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = screenStream;
  video.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px';
  document.body.appendChild(video);
  await video.play();
  if (!video.videoWidth) {
    await new Promise(resolve => { video.onloadedmetadata = resolve; });
  }

  const displays = await window.tnextloom.getDisplays();
  const display = displays.find(d => String(d.id) === String(displayId)) || displays[0];
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const crop = Math.round(stripDip * vh / display.bounds.height);
  const outH = vh - crop;

  const canvas = document.createElement('canvas');
  canvas.width = vw;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  // Si la franja está arriba, se empieza a copiar justo debajo de ella
  const sy = position === 'top' ? crop : 0;
  const draw = () => ctx.drawImage(video, 0, sy, vw, outH, 0, 0, vw, outH);
  draw();
  const timer = setInterval(draw, 1000 / 30);

  return {
    stream: canvas.captureStream(30),
    stop: () => {
      clearInterval(timer);
      video.srcObject = null;
      video.remove();
    }
  };
}

// Grabación de una ventana: su contenido y, encima, la burbuja con la cámara.
// layout viene de stage-layout (puntos de Electron): se pasa a píxeles del vídeo.
async function startWindowCompositor(winStream, camStream, layout) {
  const hidden = (el) => { el.muted = true; el.playsInline = true; el.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px'; document.body.appendChild(el); };
  const video = document.createElement('video');
  hidden(video);
  video.srcObject = winStream;
  await video.play();
  if (!video.videoWidth) await new Promise(resolve => { video.onloadedmetadata = resolve; });

  let cam = null;
  if (camStream) {
    cam = document.createElement('video');
    hidden(cam);
    cam.srcObject = camStream;
    await cam.play().catch(() => {});
  }

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const k = vw / layout.width;          // píxeles del vídeo por punto
  const d = layout.size * k;            // diámetro de la burbuja en píxeles
  const bx = layout.x * k;
  const by = layout.y * k;

  const canvas = document.createElement('canvas');
  canvas.width = vw;
  canvas.height = vh;
  const ctx = canvas.getContext('2d');
  const bg = state.bubbleBg || { mode: 'none' };
  const draw = () => {
    ctx.drawImage(video, 0, 0, vw, vh);
    if (cam && cam.readyState >= 2) {
      // Mismo recorte que la burbuja (cara centrada); sin datos, cuadrado central
      const v = state.bubbleView || { fx: 0, fy: 0, fw: 1, fh: 1 };
      const sxc = v.fx * cam.videoWidth;
      const syc = v.fy * cam.videoHeight;
      const swc = Math.min(v.fw * cam.videoWidth, cam.videoWidth - sxc);
      const shc = Math.min(v.fh * cam.videoHeight, cam.videoHeight - syc);
      ctx.save();
      ctx.beginPath();
      ctx.arc(bx + d / 2, by + d / 2, d / 2, 0, Math.PI * 2);
      ctx.clip();
      if (bg.mode !== 'none') {
        // Persona sobre el fondo elegido (ya viene reflejada)
        const side = Math.min(swc, shc);
        const frame = BubbleBg.render(cam, { sx: sxc, sy: syc, side }, Math.round(d), performance.now(), bg);
        ctx.drawImage(frame, bx, by, d, d);
      } else {
        ctx.translate(bx + d, by);
        ctx.scale(-1, 1);
        ctx.drawImage(cam, sxc, syc, swc, shc, 0, 0, d, d);
      }
      ctx.restore();
    }
    if (cam) {
      ctx.beginPath();
      ctx.arc(bx + d / 2, by + d / 2, d / 2 - 2 * k, 0, Math.PI * 2);
      ctx.lineWidth = 4 * k;
      ctx.strokeStyle = '#6366f1';
      ctx.stroke();
    }
  };
  draw();
  const timer = setInterval(draw, 1000 / 30);

  return {
    stream: canvas.captureStream(30),
    stop: () => {
      clearInterval(timer);
      video.srcObject = null;
      video.remove();
      if (cam) { cam.srcObject = null; cam.remove(); }
    }
  };
}

function runCountdown() {
  return new Promise(resolve => {
    let count = 3;
    $('#countdown-overlay').classList.remove('hidden');
    $('#countdown-number').textContent = count;
    const interval = setInterval(() => {
      count--;
      if (count === 0) {
        clearInterval(interval);
        $('#countdown-overlay').classList.add('hidden');
        resolve();
      } else {
        $('#countdown-number').textContent = count;
      }
    }, 1000);
  });
}

function startTimer() {
  state.timerInterval = setInterval(() => {
    if (state.isPaused || state.pauseStart) return;
    const elapsed = Date.now() - state.startTime - state.pausedTime;
    $('#rec-time').textContent = formatTime(elapsed / 1000);
  }, 200);
}

function stopTimer() {
  clearInterval(state.timerInterval);
}

async function stopRecording() {
  if (!state.isRecording) return;
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.stop();
  }
  state.isRecording = false;
  stopTimer();
  stopMicLevel();
  $('#recording-hud').classList.add('hidden');
  $('#btn-start-recording').disabled = false;
  window.tnextloom.recordingStopped();
  refreshCameraPreview(); // vuelve a mostrar la fuente y la burbuja
}

function pauseRecording() {
  if (!state.isRecording || state.isPaused) return;
  state.mediaRecorder.pause();
  state.isPaused = true;
  state.pauseStart = Date.now();
  $('#btn-pause-recording').textContent = 'Reanudar';
  window.tnextloom.notifyRecordingState(true);
}

function resumeRecording() {
  if (!state.isRecording || !state.isPaused) return;
  state.mediaRecorder.resume();
  state.isPaused = false;
  state.pausedTime += Date.now() - state.pauseStart;
  state.pauseStart = null;
  $('#btn-pause-recording').textContent = 'Pausar';
  window.tnextloom.notifyRecordingState(false);
}

function cancelRecording() {
  if (!state.isRecording) return;
  state.isCancelled = true;
  stopRecording();
}

function cleanupStreams() {
  if (state.compositor) {
    state.compositor.stop();
    state.compositor = null;
  }
  [state.screenStream, state.cameraStream, state.micStream, state.combinedStream, state.bubbleCamStream].forEach(s => {
    if (s) s.getTracks().forEach(t => t.stop());
  });
  state.screenStream = null;
  state.cameraStream = null;
  state.micStream = null;
  state.combinedStream = null;
  state.bubbleCamStream = null;
}

async function onRecordingStopped() {
  if (state.isCancelled) {
    state.isCancelled = false;
    state.chunks = [];
    cleanupStreams();
    refreshCameraPreview();
    return;
  }

  const blob = new Blob(state.chunks, { type: 'video/webm' });
  cleanupStreams();
  refreshCameraPreview();

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `TnextLoom-${timestamp}.webm`;
  const buffer = await blob.arrayBuffer();

  const result = await window.tnextloom.saveRecording({
    buffer: new Uint8Array(buffer),
    filename
  });

  if (result.success) {
    loadLibrary();
    showTab('library');
  } else {
    alert('Error al guardar la grabación: ' + result.error);
  }
}

$('#btn-start-recording').addEventListener('click', startRecording);
$('#btn-stop-recording').addEventListener('click', stopRecording);
$('#btn-pause-recording').addEventListener('click', () => {
  if (state.isPaused) resumeRecording();
  else pauseRecording();
});
$('#btn-cancel-recording').addEventListener('click', cancelRecording);

// Encuadre de la cara de la burbuja (lo calcula la burbuja, en fracciones de la cámara)
window.tnextloom.onBubbleView((view) => { state.bubbleView = view; });

// Fondo de la burbuja (sin fondo o difuminado): se elige aquí y se guarda
function bubbleBgFromUi() {
  return { mode: $('#bubble-bg-mode').value === 'blur' ? 'blur' : 'none' };
}
window.tnextloom.getBubbleBg().then((bg) => {
  $('#bubble-bg-mode').value = bg.mode === 'blur' ? 'blur' : 'none';
});
$('#bubble-bg-mode').addEventListener('change', () => {
  window.tnextloom.setBubbleBg(bubbleBgFromUi());
});

// Atajos y botón de la burbuja (funcionan aunque la ventana esté minimizada)
window.tnextloom.onShortcut((action) => {
  if (action === 'start') {
    if (!state.isRecording) startRecording();
    return;
  }
  if (!state.isRecording) return;
  if (action === 'stop') {
    stopRecording();
  } else if (action === 'pause') {
    if (state.isPaused) resumeRecording();
    else pauseRecording();
  }
});

// ---------- Library ----------
// Vídeos marcados para unir, en el orden en que se marcaron
const joinSelection = new Map();

function updateJoinButton() {
  const btn = $('#btn-join-recordings');
  btn.disabled = joinSelection.size < 2;
  btn.textContent = `Unir seleccionados (${joinSelection.size})`;
}

async function loadLibrary() {
  const recordings = await window.tnextloom.listRecordings();
  const container = $('#recordings-list');
  container.innerHTML = '';
  joinSelection.clear();
  updateJoinButton();
  $('#btn-select-all-recordings').textContent = 'Seleccionar todos';

  if (recordings.length === 0) {
    container.innerHTML = '<p style="color: var(--text-dim)">Todavía no hay grabaciones. ¡Empieza a grabar!</p>';
    return;
  }

  recordings.forEach(rec => {
    const card = document.createElement('div');
    card.className = 'recording-card';

    const video = document.createElement('video');
    video.src = fileUrl(rec.path);
    video.muted = true;
    video.preload = 'metadata';
    video.addEventListener('mouseenter', () => video.play());
    video.addEventListener('mouseleave', () => { video.pause(); video.currentTime = 0; });

    const body = document.createElement('div');
    body.className = 'card-body';
    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = rec.name;
    const meta = document.createElement('div');
    meta.className = 'card-meta';
    const sizeMB = (rec.size / 1024 / 1024).toFixed(1);
    const date = new Date(rec.createdAt).toLocaleString('es-ES');
    meta.textContent = `${sizeMB} MB · ${date}`;
    body.appendChild(title);
    body.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const btnEdit = document.createElement('button');
    btnEdit.textContent = '✎ Editar';
    btnEdit.onclick = (e) => { e.stopPropagation(); openEditor(rec); };

    const btnFolder = document.createElement('button');
    btnFolder.textContent = '📁';
    btnFolder.onclick = (e) => { e.stopPropagation(); window.tnextloom.showInFolder(rec.path); };

    const btnDelete = document.createElement('button');
    btnDelete.textContent = '🗑';
    btnDelete.className = 'danger';
    btnDelete.onclick = async (e) => {
      e.stopPropagation();
      if (confirm(`¿Eliminar "${rec.name}"? Se moverán a la papelera el vídeo original y todas sus exportaciones editadas.`)) {
        await window.tnextloom.deleteRecording(rec.path);
        loadLibrary();
      }
    };

    const pick = document.createElement('input');
    pick.type = 'checkbox';
    pick.title = 'Seleccionar para unir';
    pick.addEventListener('click', (e) => e.stopPropagation());
    pick.addEventListener('change', () => {
      if (pick.checked) joinSelection.set(rec.path, rec);
      else joinSelection.delete(rec.path);
      updateJoinButton();
    });

    actions.appendChild(pick);
    actions.appendChild(btnEdit);
    actions.appendChild(btnFolder);
    actions.appendChild(btnDelete);

    card.appendChild(video);
    card.appendChild(body);
    card.appendChild(actions);
    container.appendChild(card);
  });
}

// Ventana para ordenar y unir los vídeos marcados
function openJoinDialog() {
  const order = [...joinSelection.values()];
  const overlay = document.createElement('div');
  overlay.className = 'join-overlay';
  const box = document.createElement('div');
  box.className = 'join-box';
  const title = document.createElement('h3');
  title.textContent = 'Unir vídeos';
  const hint = document.createElement('p');
  hint.className = 'join-hint';
  hint.textContent = 'Se unirán en este orden, de arriba abajo. Los originales no se modifican.';
  const list = document.createElement('ol');
  list.className = 'join-list';
  const info = document.createElement('p');
  info.className = 'join-hint';
  const bar = document.createElement('div');
  bar.className = 'join-bar';
  bar.style.display = 'none';
  const fill = document.createElement('div');
  fill.className = 'join-fill';
  bar.appendChild(fill);
  const actions = document.createElement('div');
  actions.className = 'join-actions';
  const btnCancel = document.createElement('button');
  btnCancel.className = 'btn-secondary';
  btnCancel.textContent = 'Cancelar';
  const btnGo = document.createElement('button');
  btnGo.textContent = 'Unir vídeos';

  const swap = (a, b) => {
    [order[a], order[b]] = [order[b], order[a]];
    render();
  };
  // Mueve un vídeo a otra posición; los demás se recolocan solos
  const moveTo = (from, to) => {
    const [rec] = order.splice(from, 1);
    order.splice(to, 0, rec);
    render();
  };
  const render = () => {
    list.innerHTML = '';
    order.forEach((rec, i) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'join-name';
      name.textContent = rec.name;
      const up = document.createElement('button');
      up.textContent = '↑';
      up.disabled = i === 0;
      up.onclick = () => swap(i, i - 1);
      const down = document.createElement('button');
      down.textContent = '↓';
      down.disabled = i === order.length - 1;
      down.onclick = () => swap(i, i + 1);
      // Posición editable: escribe el número de orden y el vídeo se coloca ahí
      const pos = document.createElement('input');
      pos.type = 'number';
      pos.min = '1';
      pos.max = String(order.length);
      pos.value = String(i + 1);
      pos.className = 'join-pos';
      pos.title = 'Posición en la unión';
      pos.onchange = () => {
        const n = Math.min(order.length, Math.max(1, Math.round(Number(pos.value)) || i + 1));
        if (n - 1 !== i) moveTo(i, n - 1);
        else pos.value = String(i + 1);
      };
      li.append(pos, name, up, down);
      list.appendChild(li);
    });
    const mb = order.reduce((s, r) => s + r.size, 0) / 1024 / 1024;
    info.textContent = `${order.length} vídeos · ${mb.toFixed(1)} MB en origen`;
  };

  btnCancel.onclick = () => overlay.remove();
  btnGo.onclick = async () => {
    btnGo.disabled = true;
    btnCancel.disabled = true;
    let r;
    try {
      const paths = [];
      for (let i = 0; i < order.length; i++) {
        paths.push(await prepareClipForJoin(order[i], i, order.length, (text) => { info.textContent = text; }));
      }
      bar.style.display = 'block';
      fill.style.width = '0%';
      info.textContent = 'Uniendo vídeos… con vídeos largos puede tardar varios minutos.';
      const unsub = window.tnextloom.onJoinProgress((pct) => { fill.style.width = `${pct}%`; });
      r = await window.tnextloom.joinRecordings(paths);
      unsub();
    } catch (err) {
      r = { success: false, error: err.message };
    } finally {
      await window.tnextloom.cleanJoinTemp();
    }
    if (r.success) {
      overlay.remove();
      joinSelection.clear();
      alert(`Vídeo creado: ${r.name}`);
      loadLibrary();
    } else {
      alert(`No se pudo unir: ${r.error}`);
      btnGo.disabled = false;
      btnCancel.disabled = false;
      bar.style.display = 'none';
      info.textContent = '';
    }
  };

  actions.append(btnCancel, btnGo);
  box.append(title, hint, list, info, bar, actions);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  render();
}

$('#btn-join-recordings').addEventListener('click', openJoinDialog);

// Marca o desmarca todos los vídeos de la biblioteca de una vez
$('#btn-select-all-recordings').addEventListener('click', () => {
  const boxes = [...document.querySelectorAll('#recordings-list .recording-card input[type="checkbox"]')];
  if (boxes.length === 0) return;
  const allOn = boxes.every(b => b.checked);
  boxes.forEach(b => {
    if (b.checked === allOn) {
      b.checked = !allOn;
      b.dispatchEvent(new Event('change'));
    }
  });
  $('#btn-select-all-recordings').textContent = allOn ? 'Seleccionar todos' : 'Quitar selección';
});

// Importa vídeos de otras apps: se copian a la biblioteca y luego se editan igual
async function importVideos() {
  showStatus('Importando vídeos… si hace falta convertirlos, puede tardar.');
  let res;
  try {
    res = await window.tnextloom.importRecordings();
  } finally {
    hideStatus();
  }
  if (!res.success) {
    alert('No se pudo importar: ' + res.error);
    return;
  }
  if (res.canceled) return;
  if (res.errors.length) {
    alert('Algunos vídeos no se pudieron importar:\n' + res.errors.join('\n'));
  }
  loadLibrary();
}
$('#btn-import-recording').addEventListener('click', importVideos);
$('#btn-refresh-library').addEventListener('click', loadLibrary);
$('#btn-goto-library').addEventListener('click', () => showTab('library'));

// ---------- Editor: carga ----------
function openEditor(recording) {
  flushEdit(); // guarda la edición del vídeo anterior antes de cambiar de vídeo
  editSession = null;
  state.currentVideoFile = recording;
  state.effects = [];
  history.stack = [];
  history.redo = [];
  updateHistoryButtons();
  state.comments = [];
  state.trimStart = null;
  state.trimEnd = null;
  state.cuts = [];
  clearMarks();
  renderCuts();
  state.fixAttempted = false;
  editor.drawing = null;
  editor.selectedId = null;

  $('#editor-empty').classList.add('hidden');
  $('#editor-layout').classList.remove('hidden');
  showTab('editor');

  const video = $('#editor-video');
  video.onloadedmetadata = onVideoMetadata;
  video.ondurationchange = renderTimeline;
  video.src = fileUrl(recording.path);

  setupEditorOnce();
  clearTimelineMedia();
  renderEffects();
  loadEdit(recording);
  renderTimeline();
  loadComments(recording.path);
}

// Las grabaciones de MediaRecorder no tienen duración: sin esto no se puede buscar dentro.
async function onVideoMetadata() {
  const video = $('#editor-video');
  const rec = state.currentVideoFile;
  if (!Number.isFinite(video.duration) && rec && rec.name.endsWith('.webm') && !state.fixAttempted) {
    state.fixAttempted = true;
    showStatus('Preparando el vídeo para poder buscar dentro…');
    const res = await window.tnextloom.fixRecording(rec.path);
    hideStatus();
    if (!res.success) {
      alert('No se pudo preparar el vídeo: ' + res.error);
      return;
    }
    video.src = fileUrl(rec.path) + '?v=' + Date.now();
    return;
  }
  renderTimeline();
  if (rec && Number.isFinite(video.duration)) loadTimelineMedia(rec);
}

// ---------- Editor: dibujo y efectos ----------
function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

// ---------- Editor: deshacer, lupa, arrastre y atajos ----------
const history = { stack: [], redo: [] };

function editorState() {
  return JSON.stringify({
    effects: state.effects, cuts: state.cuts, trimStart: state.trimStart, trimEnd: state.trimEnd
  });
}

function updateHistoryButtons() {
  $('#btn-undo').disabled = !history.stack.length;
  $('#btn-redo').disabled = !history.redo.length;
}

// Guarda el estado de efectos, recorte y tramos borrados antes de cambiarlo, para poder deshacer
function snapshot() {
  history.stack.push(editorState());
  if (history.stack.length > 50) history.stack.shift();
  history.redo = []; // un cambio nuevo descarta lo que se podía rehacer
  updateHistoryButtons();
}

function undo() {
  restoreFrom(history.stack, history.redo);
}

function redo() {
  restoreFrom(history.redo, history.stack);
}

// Recupera el último estado de una lista y guarda el actual en la otra
function restoreFrom(from, to) {
  const last = from.pop();
  if (!last) return;
  to.push(editorState());
  updateHistoryButtons();
  const data = JSON.parse(last);
  state.effects = data.effects;
  state.cuts = data.cuts;
  state.trimStart = data.trimStart;
  state.trimEnd = data.trimEnd;
  if (editor.selectedId && !state.effects.some(f => f.id === editor.selectedId)) editor.selectedId = null;
  renderEffects();
  renderCuts();
  renderTimeline();
}

function deleteEffect(id) {
  snapshot();
  state.effects = state.effects.filter(f => f.id !== id);
  if (editor.selectedId === id) editor.selectedId = null;
  renderEffects();
  renderTimeline();
}

function setTool(name) {
  const btn = $(`.tool-btn[data-tool="${name}"]`);
  if (btn) btn.click();
}

const TOOL_HINTS = {
  select: 'Mover: haz clic en un efecto para moverlo. Esquinas: tamaño. Punto de color: girar (Mayús, de 15° en 15°).',
  arrow: 'Flecha: arrastra sobre el vídeo.',
  line: 'Línea: arrastra sobre el vídeo.',
  rect: 'Resaltar: arrastra para marcar un cuadro.',
  ellipse: 'Círculo: arrastra para rodear algo.',
  marker: 'Marcador: arrastra sobre lo que quieres subrayar.',
  pen: 'Dibujo libre: mantén el ratón pulsado y dibuja. Para ajustarlo, pulsa Mover.',
  text: 'Texto: escribe el texto en la casilla y haz clic en el vídeo.',
  step: 'Número de paso: haz clic donde quieras ponerlo. Se numeran solos.',
  zoom: 'Lupa: arrastra sobre la zona que quieres ampliar. Después puedes mover la zona (naranja) y el recuadro (morado).',
  focus: 'Foco: arrastra sobre la zona que quieres destacar. El resto se oscurece.',
  blur: 'Difuminar: arrastra sobre lo que quieres tapar.',
  image: 'Imagen: elige un PNG, un JPG o un GIF animado.'
};

// Muestra solo las opciones que sirven para la herramienta elegida
function updateToolHint() {
  const hint = $('#tool-hint');
  if (hint) hint.textContent = TOOL_HINTS[editor.tool] || '';
  $$('.tool-options .opt').forEach(opt => {
    opt.classList.toggle('hidden', !opt.dataset.for.split(' ').includes(editor.tool));
  });
}

function numberInput(v) {
  const i = document.createElement('input');
  i.type = 'number';
  i.step = '0.1';
  i.min = '0';
  i.value = v.toFixed(1);
  return i;
}

// Ajusta el lienzo al cuadro real del vídeo (sin las franjas negras)
function fitCanvas() {
  const video = $('#editor-video');
  const canvas = $('#annotation-canvas');
  const box = video.getBoundingClientRect();
  if (!box.width || !box.height) return false;
  const vw = video.videoWidth || box.width;
  const vh = video.videoHeight || box.height;
  const scale = Math.min(box.width / vw, box.height / vh);
  const w = Math.round(vw * scale);
  const h = Math.round(vh * scale);
  const left = Math.round((box.width - w) / 2);
  const top = Math.round((box.height - h) / 2);
  const key = [w, h, left, top].join(',');
  if (key !== editor.canvasKey) {
    editor.canvasKey = key;
    const dpr = window.devicePixelRatio || 1;
    canvas.style.left = left + 'px';
    canvas.style.top = top + 'px';
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  return true;
}

function renderPreview() {
  if (!fitCanvas()) return;
  const canvas = $('#annotation-canvas');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const video = $('#editor-video');
  const t = video.currentTime;
  drawActiveEffects(ctx, state.effects, t, video);
  if (editor.drawing) drawEffect(ctx, editor.drawing, canvas.width, canvas.height);
  // Marco y tiradores del efecto seleccionado (no mientras se reproduce)
  const sel = state.effects.find(f => f.id === editor.selectedId);
  if (sel && editor.tool === 'select' && video.paused && t >= sel.start && t <= sel.end) {
    drawSelection(ctx, sel, canvasScale());
  }
}

function updateCursor() {
  const video = $('#editor-video');
  const dur = video.duration;
  $('#time-current').textContent = formatTime(video.currentTime);
  // Al reproducir se ve como quedará el vídeo exportado: sin lo recortado
  // ni los tramos borrados
  if (!video.paused) {
    const start = state.trimStart ?? 0;
    const end = state.trimEnd ?? Infinity;
    const cut = state.cuts.find(c => video.currentTime >= c.start && video.currentTime < c.end);
    if (video.currentTime < start - 0.05) video.currentTime = start;
    else if (video.currentTime >= end) {
      video.pause();
      video.currentTime = end;
    } else if (cut) video.currentTime = cut.end;
  }
  if (!Number.isFinite(dur) || dur <= 0) return;
  $('#timeline-cursor').style.left = pct(video.currentTime) + '%';
}

function startPreviewLoop() {
  if (editor.looping) return;
  editor.looping = true;
  const loop = () => {
    if ($('#tab-editor').classList.contains('active') && !$('#editor-layout').classList.contains('hidden')) {
      renderPreview();
      updateCursor();
    }
    requestAnimationFrame(loop);
  };
  loop();
}

function canvasPos(e) {
  const r = $('#annotation-canvas').getBoundingClientRect();
  return {
    x: clamp01((e.clientX - r.left) / r.width),
    y: clamp01((e.clientY - r.top) / r.height)
  };
}

// Píxeles del lienzo por píxel de pantalla
function canvasScale() {
  return $('#annotation-canvas').width / ($('#annotation-canvas').getBoundingClientRect().width || 1);
}

// Posición del ratón en píxeles del lienzo, también fuera de él
function canvasPx(e) {
  const r = $('#annotation-canvas').getBoundingClientRect();
  const k = canvasScale();
  return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
}

// Efecto, parte o tirador bajo el ratón en la vista previa, o null
function hitEffect(e) {
  if (!fitCanvas()) return null;
  const canvas = $('#annotation-canvas');
  const r = canvas.getBoundingClientRect();
  const m = 10; // los tiradores del borde se pueden coger un poco por fuera
  if (e.clientX < r.left - m || e.clientX > r.right + m || e.clientY < r.top - m || e.clientY > r.bottom + m) return null;
  return pickFx(state.effects, editor.selectedId, $('#editor-video').currentTime, canvasPx(e), canvas.width, canvas.height, canvasScale());
}

function addEffect(fx) {
  snapshot();
  fx.id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  state.effects.push(fx);
  editor.selectedId = fx.id;
  renderEffects();
  renderTimeline();
}

function selectEffect(id) {
  const fx = state.effects.find(f => f.id === id);
  if (!fx) return;
  editor.selectedId = id;
  $('#editor-video').currentTime = fx.start;
  renderEffects();
}

function describeEffect(fx) {
  if (fx.tool === 'text') return `Texto: ${fx.text}`;
  if (fx.tool === 'step') return `Paso ${fx.num}`;
  return FX_NAMES[fx.tool];
}

// Cursor según lo que haya debajo: mover, agrandar o girar
function updateEditorPointer(e) {
  const wrap = $('.editor-video');
  if (editor.tool !== 'select' || !$('#tab-editor').classList.contains('active')) {
    wrap.style.cursor = '';
    return;
  }
  const hit = hitEffect(e);
  let cursor = '';
  if (hit) {
    const id = hit.handle && hit.handle.id;
    if (id === 'rot') cursor = 'grab';
    else if (id === 'size') {
      const b = fxBox(hit.fx, hit.part, $('#annotation-canvas').width, $('#annotation-canvas').height);
      const deg = (Math.atan2(hit.handle.y - b.cy, hit.handle.x - b.cx) * 180 / Math.PI + 360) % 180;
      cursor = deg < 22.5 || deg >= 157.5 ? 'ew-resize' : deg < 67.5 ? 'nwse-resize' : deg < 112.5 ? 'ns-resize' : 'nesw-resize';
    } else cursor = id ? 'crosshair' : 'move';
  }
  wrap.style.cursor = cursor;
}

// Los GIF se guardan enteros dentro de la edición: más grandes la harían lenta
const GIF_MAX_MB = 20;

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

// Imagen o logo: se reduce a 1000 px como máximo y se coloca en el centro.
// Los GIF se guardan tal cual para no perder el movimiento.
async function addImageEffect(file) {
  const isGif = file.type === 'image/gif';
  if (isGif && file.size > GIF_MAX_MB * 1024 * 1024) {
    alert(`Ese GIF ocupa demasiado. El máximo son ${GIF_MAX_MB} MB.`);
    return;
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const imageId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await loadFxImage(imageId, isGif ? await fileToDataUrl(file) : c.toDataURL('image/png'));

    const video = $('#editor-video');
    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    const s = Math.min(vw * 0.3 / c.width, vh * 0.4 / c.height);
    const w = c.width * s / vw;
    const h = c.height * s / vh;
    const t = video.currentTime;
    const dur = Math.max(0.5, Number($('#annotation-duration').value) || 3);
    addEffect({
      tool: 'image', imageId, color: '#94a3b8',
      x: 0.5 - w / 2, y: 0.5 - h / 2, x2: 0.5 + w / 2, y2: 0.5 + h / 2,
      start: t, end: t + dur
    });
  } catch (err) {
    alert('No se pudo abrir la imagen. Prueba con un PNG, JPG o GIF.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function setupEditorOnce() {
  if (editor.ready) return;
  editor.ready = true;

  const video = $('#editor-video');
  const canvas = $('#annotation-canvas');

  $$('.tool-btn[data-tool]').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.tool-btn[data-tool]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      editor.tool = btn.dataset.tool;
      canvas.style.pointerEvents = editor.tool === 'select' ? 'none' : 'auto';
      updateToolHint();
      if (editor.tool === 'image') $('#effect-image-file').click();
      if (editor.tool === 'text') $('#text-content').focus();
    });
  });

  $('#effect-image-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    setTool('select');
    if (file) await addImageEffect(file);
  });
  $('#effect-image-file').addEventListener('cancel', () => setTool('select'));

  $('#btn-clear-annotations').addEventListener('click', () => {
    if (state.effects.length && confirm('¿Borrar todos los textos y efectos?')) {
      snapshot();
      state.effects = [];
      editor.selectedId = null;
      renderEffects();
      renderTimeline();
    }
  });

  canvas.addEventListener('mousedown', (e) => {
    if (editor.tool === 'select' || editor.tool === 'image' || e.button !== 0) return;
    const pos = canvasPos(e);
    const t = video.currentTime;
    const dur = Math.max(0.5, Number($('#annotation-duration').value) || 3);
    const color = $('#annotation-color').value;

    if (editor.tool === 'text') {
      const text = $('#text-content').value.trim();
      if (!text) {
        alert('Escribe primero el texto en la casilla de arriba.');
        return;
      }
      addEffect({ tool: 'text', text, color, size: editor.textSize || 1, x: pos.x, y: pos.y, start: t, end: t + dur });
      // Tras soltar el clic se pasa a Mover, para ajustar el efecto recién puesto
      editor.backToSelect = true;
      return;
    }
    if (editor.tool === 'step') {
      const num = state.effects.reduce((n, f) => (f.tool === 'step' ? Math.max(n, f.num) : n), 0) + 1;
      addEffect({ tool: 'step', num, color, size: 1, x: pos.x, y: pos.y, start: t, end: t + dur });
      editor.backToSelect = true;
      return;
    }

    editor.drawing = {
      tool: editor.tool, color, width: Number($('#annotation-width').value) || 1,
      x: pos.x, y: pos.y, x2: pos.x, y2: pos.y,
      points: [pos], start: t, end: t + dur
    };
  });

  canvas.addEventListener('mousemove', (e) => {
    const d = editor.drawing;
    if (!d) return;
    const pos = canvasPos(e);
    d.x2 = pos.x;
    d.y2 = pos.y;
    if (d.tool === 'pen') d.points.push(pos);
  });

  const finishDrawing = () => {
    if (editor.backToSelect) {
      editor.backToSelect = false;
      setTool('select');
      return;
    }
    const d = editor.drawing;
    if (!d) return;
    editor.drawing = null;
    const dx = Math.abs(d.x2 - d.x);
    const dy = Math.abs(d.y2 - d.y);
    let valid;
    if (d.tool === 'pen') valid = d.points.length > 1;
    else if (fxIsLine(d)) valid = Math.hypot(dx, dy) > 0.01;
    else valid = dx > 0.005 && dy > 0.005;
    if (!valid) return;
    if (d.tool !== 'pen') delete d.points;
    addEffect(d);
    // El dibujo libre sigue activo para hacer varios trazos; el resto pasa a Mover
    if (d.tool !== 'pen') setTool('select');
  };
  canvas.addEventListener('mouseup', finishDrawing);
  canvas.addEventListener('mouseleave', finishDrawing);

  setupTimeline();
  setupTransport();

  // Botones de la barra: deshacer, rehacer y atajos
  $('#btn-undo').addEventListener('click', undo);
  $('#btn-redo').addEventListener('click', redo);
  $('#btn-shortcuts').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleShortcuts();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#shortcuts-box')) toggleShortcuts(false);
  });
  $$('.side-tab').forEach(b => b.addEventListener('click', () => showSideTab(b.dataset.side)));

  // Pista de la herramienta activa
  updateToolHint();

  // Con «Mover»: arrastrar el efecto, o sus tiradores para agrandarlo o girarlo
  const wrap = $('.editor-video');
  wrap.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || editor.tool !== 'select') return;
    const hit = hitEffect(e);
    if (!hit) {
      if (editor.selectedId) {
        // Clic fuera: solo quita la selección, sin reproducir el vídeo
        editor.selectedId = null;
        editor.justMoved = true;
        renderEffects();
      }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (document.activeElement) document.activeElement.blur();
    video.pause();
    const wasSelected = editor.selectedId === hit.fx.id;
    editor.selectedId = hit.fx.id;
    editor.move = { ...hit, wasSelected, start: canvasPx(e), orig: JSON.parse(JSON.stringify(hit.fx)), moved: false };
    renderEffects();
  });
  window.addEventListener('mousemove', (e) => {
    const mv = editor.move;
    if (!mv) {
      updateEditorPointer(e);
      return;
    }
    const p = canvasPx(e);
    const k = canvasScale();
    if (!mv.moved) {
      if (Math.hypot(p.x - mv.start.x, p.y - mv.start.y) < 3 * k) return;
      mv.moved = true;
      snapshot();
    }
    dragFx(mv, p, canvas.width, canvas.height, k, e.shiftKey);
  });
  window.addEventListener('mouseup', () => {
    const mv = editor.move;
    if (editor.justMoved || mv) {
      editor.justMoved = true;
      setTimeout(() => { editor.justMoved = false; }, 0);
    }
    if (!mv) return;
    editor.move = null;
    if (!mv.moved && mv.wasSelected && !mv.handle) {
      // Clic sin arrastrar sobre efectos que se solapan: pasa al siguiente
      const next = pickOtherFx(state.effects, mv.fx, video.currentTime, mv.start, canvas.width, canvas.height, canvasScale());
      if (next) editor.selectedId = next.id;
    }
    renderEffects();
  });
  // Tras arrastrar, el clic de soltar no debe pausar o reproducir el vídeo
  wrap.addEventListener('click', (e) => {
    if (!editor.justMoved) return;
    editor.justMoved = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);

  // Atajos de teclado en el editor (no mientras se escribe en un campo)
  document.addEventListener('keydown', (e) => {
    if ($('#editor-layout').classList.contains('hidden') || !$('#tab-editor').classList.contains('active')) return;
    const tag = document.activeElement ? document.activeElement.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      togglePlay();
    } else if (key === 'i') {
      $('#btn-mark-start').click();
    } else if (key === 'o') {
      $('#btn-mark-end').click();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const step = e.shiftKey ? 5 : 1;
      const delta = e.key === 'ArrowLeft' ? -step : step;
      video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
    } else if (e.key === 'Delete' && editor.selectedId) {
      deleteEffect(editor.selectedId);
    } else if (e.key === '?') {
      toggleShortcuts();
    } else if (e.key === 'Escape') {
      toggleShortcuts(false);
      editor.drawing = null;
      setTool('select');
    }
  });

  startPreviewLoop();
}

function renderEffects() {
  const list = $('#effects-list');
  list.innerHTML = '';
  updateSideCounts();
  highlightBar();
  // Al elegir un efecto se abre su pestaña, con sus ajustes
  if (editor.selectedId && editor.selectedId !== editor.shownId) showSideTab('effects');
  editor.shownId = editor.selectedId;
  if (!state.effects.length) {
    list.innerHTML = '<p class="hint">Aún no hay efectos. Elige una herramienta de arriba y úsala sobre el vídeo.</p>';
    return;
  }

  [...state.effects].sort((a, b) => a.start - b.start).forEach(fx => {
    const item = document.createElement('div');
    item.className = 'effect-item' + (fx.id === editor.selectedId ? ' active' : '');

    const head = document.createElement('div');
    head.className = 'effect-head';
    const name = document.createElement('span');
    name.className = 'effect-text';
    name.textContent = describeEffect(fx);
    const icon = document.createElement('span');
    icon.className = 'effect-icon';
    icon.innerHTML = `<svg class="ic"><use href="#ic-${fx.tool}"/></svg>`;
    if (fxHasColor(fx)) icon.style.color = fx.color;
    const when = document.createElement('span');
    when.className = 'effect-when';
    when.textContent = `${formatTime(fx.start)} – ${formatTime(fx.end)}`;
    head.onclick = () => selectEffect(fx.id);
    const del = document.createElement('button');
    del.textContent = '✕';
    del.title = 'Borrar';
    del.onclick = (e) => {
      e.stopPropagation();
      deleteEffect(fx.id);
    };
    head.append(icon, name, when, del);

    // Solo el efecto elegido muestra sus ajustes
    if (fx.id !== editor.selectedId) {
      item.append(head);
      list.appendChild(item);
      return;
    }

    // Tiempos: desde cuándo y hasta cuándo se ve
    const times = document.createElement('div');
    times.className = 'effect-times';
    const startIn = numberInput(fx.start);
    const endIn = numberInput(fx.end);
    const nowBtn = document.createElement('button');
    nowBtn.className = 'effect-btn';
    nowBtn.textContent = 'Poner aquí';
    nowBtn.title = 'Empieza en el momento actual, con la misma duración';
    nowBtn.onclick = () => {
      snapshot();
      const d = fx.end - fx.start;
      fx.start = $('#editor-video').currentTime;
      fx.end = fx.start + d;
      renderEffects();
      renderTimeline();
    };
    times.append('Desde ', startIn, ' s  hasta ', endIn, ' s ', nowBtn);

    startIn.addEventListener('change', () => {
      const v = Number(startIn.value);
      if (!Number.isFinite(v) || v < 0) return renderEffects();
      snapshot();
      fx.start = v;
      if (fx.end <= fx.start) fx.end = fx.start + 0.5;
      renderEffects();
      renderTimeline();
    });
    endIn.addEventListener('change', () => {
      const v = Number(endIn.value);
      if (!Number.isFinite(v) || v <= fx.start) return renderEffects();
      snapshot();
      fx.end = v;
      renderEffects();
      renderTimeline();
    });

    // Aspecto: texto, tamaño y color
    const style = document.createElement('div');
    style.className = 'effect-times';
    if (fx.tool === 'text') {
      const txt = document.createElement('input');
      txt.type = 'text';
      txt.className = 'effect-input-text';
      txt.value = fx.text;
      txt.addEventListener('change', () => {
        const v = txt.value.trim();
        if (!v) return renderEffects();
        snapshot();
        fx.text = v;
        renderEffects();
      });
      const size = document.createElement('select');
      const sizes = [['0.8', 'Pequeño'], ['1', 'Normal'], ['1.4', 'Grande']];
      const cur = String(fx.size || 1);
      if (!sizes.some(([v]) => v === cur)) sizes.push([cur, 'A medida']);
      sizes.forEach(([v, label]) => {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        if (String(fx.size || 1) === v) o.selected = true;
        size.appendChild(o);
      });
      size.addEventListener('change', () => {
        snapshot();
        fx.size = Number(size.value);
      });
      style.append('Texto ', txt, ' ', size);
    }
    if (fx.tool === 'step') {
      const num = numberInput(fx.num);
      num.step = '1';
      num.value = fx.num;
      num.addEventListener('change', () => {
        const v = Math.round(Number(num.value));
        if (!Number.isFinite(v) || v < 0) return renderEffects();
        snapshot();
        fx.num = v;
        renderEffects();
      });
      style.append('Número ', num);
    }
    if (fx.tool === 'image') {
      const { videoWidth: vw, videoHeight: vh } = $('#editor-video');
      const size = numberInput(0);
      size.step = '5';
      size.min = '1';
      size.value = Math.round(Math.abs(fx.x2 - fx.x) * 100);
      size.title = 'Ancho de la imagen respecto al vídeo';
      size.addEventListener('change', () => {
        const v = Number(size.value);
        if (!Number.isFinite(v) || v < 1) return renderEffects();
        snapshot();
        setImageWidth(fx, Math.min(500, v));
        renderEffects();
      });
      style.append('Tamaño ', size, '%');
      [['fit', 'Ajustar al vídeo', 'La imagen entera, lo más grande posible'],
        ['fill', 'Llenar', 'Cubre todo el vídeo']].forEach(([mode, label, title]) => {
        const b = document.createElement('button');
        b.className = 'effect-btn';
        b.textContent = label;
        b.title = title;
        b.onclick = () => {
          snapshot();
          placeImage(fx, mode, vw || 16, vh || 9);
          renderEffects();
        };
        style.append(b);
      });
    }
    if (fxHasWidth(fx)) {
      const width = document.createElement('select');
      FX_WIDTHS.forEach(([v, label]) => {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        if (String(fx.width || 1) === v) o.selected = true;
        width.appendChild(o);
      });
      width.addEventListener('change', () => {
        snapshot();
        fx.width = Number(width.value);
      });
      style.append('Grosor ', width);
    }
    if (fxHasColor(fx)) {
      const color = document.createElement('input');
      color.type = 'color';
      color.value = fx.color;
      color.addEventListener('change', () => {
        snapshot();
        fx.color = color.value;
      });
      style.append(' Color ', color);
    }
    if (fxCanRotate(fx)) {
      const { videoWidth: vw, videoHeight: vh } = $('#editor-video');
      const angle = numberInput(0);
      angle.step = '1';
      angle.min = '-180';
      angle.max = '180';
      angle.value = fxAngleDeg(fx, vw || 16, vh || 9);
      angle.addEventListener('change', () => {
        const v = Number(angle.value);
        if (!Number.isFinite(v)) return renderEffects();
        snapshot();
        const orig = JSON.parse(JSON.stringify(fx));
        setFxAngle(fx, orig, (v - fxAngleDeg(fx, vw || 16, vh || 9)) * Math.PI / 180, vw || 16, vh || 9);
        renderEffects();
      });
      style.append(' Giro ', angle, '°');
    }

    item.append(head, times, style);
    list.appendChild(item);
    item.scrollIntoView({ block: 'nearest' });
  });
}

// ---------- Editor: marcar, recortar y borrar tramos ----------
// Las marcas solo eligen una zona; no cambian nada hasta pulsar
// «Recortar» (se queda solo esa zona) o «Borrar tramo» (se quita esa zona).
function markedZone() {
  const { markStart: a, markEnd: b } = state;
  if (a === null && b === null) return null;
  return { start: a ?? (state.trimStart ?? 0), end: b ?? (state.trimEnd ?? $('#editor-video').duration) };
}

function clearMarks() {
  state.markStart = null;
  state.markEnd = null;
}

$('#btn-mark-start').addEventListener('click', () => {
  state.markStart = $('#editor-video').currentTime;
  if (state.markEnd !== null && state.markEnd <= state.markStart) state.markEnd = null;
  renderTimeline();
});

$('#btn-mark-end').addEventListener('click', () => {
  const t = $('#editor-video').currentTime;
  if (state.markStart !== null && t <= state.markStart) {
    alert('El final tiene que ir después del inicio.');
    return;
  }
  state.markEnd = t;
  renderTimeline();
});

$('#btn-apply-trim').addEventListener('click', () => {
  const zone = markedZone();
  if (!zone) return;
  const start = Math.max(zone.start, state.trimStart ?? 0);
  const end = Math.min(zone.end, state.trimEnd ?? Infinity);
  if (!(end - start > 0.1)) {
    alert('La zona marcada está fuera del vídeo recortado.');
    return;
  }
  snapshot();
  state.trimStart = start > 0.01 ? start : null;
  state.trimEnd = end < $('#editor-video').duration - 0.01 ? end : null;
  clearMarks();
  $('#editor-video').currentTime = start;
  renderTimeline();
});

$('#btn-remove-zone').addEventListener('click', () => {
  const zone = markedZone();
  if (!zone) return;
  clearMarks();
  addCut(zone.start, zone.end);
});

$('#btn-trim-reset').addEventListener('click', () => {
  snapshot();
  state.trimStart = null;
  state.trimEnd = null;
  renderTimeline();
});

// ---------- Editor: tramos borrados ----------
function addCut(start, end) {
  if (!(end > start)) return;
  snapshot();
  state.cuts.push({ start, end });
  state.cuts.sort((a, b) => a.start - b.start);
  renderCuts();
  renderTimeline();
}

function renderCuts() {
  renderComments();
  updateSideCounts();
  const list = $('#cuts-list');
  list.innerHTML = '';
  if (state.cuts.length === 0) {
    list.innerHTML = '<p class="hint">No has borrado ningún tramo.</p>';
  }
  $('#btn-clear-cuts').classList.toggle('hidden', state.cuts.length < 2);
  state.cuts.forEach((c, i) => {
    const item = document.createElement('div');
    item.className = 'cut-item';
    const label = document.createElement('span');
    label.textContent = `${formatTime(c.start)} → ${formatTime(c.end)} (${(c.end - c.start).toFixed(1)} s)`;
    const del = document.createElement('button');
    del.className = 'btn-secondary';
    del.textContent = 'Recuperar';
    del.title = 'Vuelve a poner este tramo en el vídeo';
    del.onclick = () => {
      snapshot();
      state.cuts.splice(i, 1);
      renderCuts();
      renderTimeline();
    };
    item.appendChild(label);
    item.appendChild(del);
    list.appendChild(item);
  });
}

$('#btn-clear-cuts').addEventListener('click', () => {
  snapshot();
  state.cuts = [];
  renderCuts();
  renderTimeline();
});

// ---------- Editor: exportar ----------
function showStatus(text, pctValue = null) {
  $('#export-status').classList.remove('hidden');
  $('#export-text').textContent = text;
  if (pctValue !== null) $('#export-bar-fill').style.width = pctValue + '%';
}

function hideStatus() {
  $('#export-status').classList.add('hidden');
  $('#export-bar-fill').style.width = '0%';
}

async function exportVideo() {
  const video = $('#editor-video');
  const rec = state.currentVideoFile;
  if (!rec) return;
  if (!Number.isFinite(video.duration)) {
    alert('Espera a que el vídeo termine de cargar.');
    return;
  }

  const dur = video.duration;
  const start = state.trimStart ?? 0;
  const end = state.trimEnd ?? dur;
  if (!(end > start)) {
    alert('El fin del recorte debe ser posterior al inicio.');
    return;
  }

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    alert('No se pudo leer el tamaño del vídeo.');
    return;
  }

  const btn = $('#btn-export');
  btn.disabled = true;
  showStatus('Preparando textos y efectos…', 0);

  const data = buildExportData(rec.path, currentEdit(), dur, vw, vh);

  const unsubscribe = window.tnextloom.onExportProgress((pct) => {
    showStatus(`Exportando… ${pct}%`, pct);
  });

  try {
    showStatus('Exportando… 0%', 0);
    const res = await window.tnextloom.exportVideo(data);
    if (res.success) {
      showStatus('Listo: ' + res.path.split(/[\\/]/).pop(), 100);
      loadLibrary();
    } else {
      hideStatus();
      alert('No se pudo exportar el vídeo:\n' + res.error);
    }
  } finally {
    unsubscribe();
    btn.disabled = false;
  }
}

// Datos para exportar (o unir) un vídeo con su edición: recortes, cortes, textos, dibujos y lupas
function buildExportData(recPath, edit, dur, vw, vh) {
  const overlays = [];
  const zooms = [];
  const blurs = [];
  fxDrawOrder(edit.effects || []).forEach(fx => {
    const span = { start: fx.start, end: fx.end };
    if (fx.tool === 'blur') {
      const g = blurGeometry(fx, vw, vh);
      if (g) blurs.push({ ...span, ...g });
    } else if (fx.tool === 'zoom') {
      zooms.push({ ...span, ...zoomGeometry(fx, vw, vh) });
      overlays.push({ ...span, dataUrl: renderEffectPng(zoomFrame(fx, vw, vh), vw, vh) });
    } else if (fx.tool === 'image' && fxImages[fx.imageId] && fxImages[fx.imageId].gif) {
      // GIF animado: lo mueve FFmpeg a partir del archivo original
      const { cx, cy, w, h, rot } = fxBox(fx, 'main', vw, vh);
      overlays.push({ ...span, gif: { cx, cy, w, h, rot }, dataUrl: fxImages[fx.imageId].src });
    } else {
      overlays.push({ ...span, dataUrl: renderEffectPng(fx, vw, vh) });
    }
  });
  return {
    sourcePath: recPath,
    width: vw,
    height: vh,
    duration: dur,
    trimStart: edit.trimStart ?? 0,
    trimEnd: edit.trimEnd ?? dur,
    overlays,
    zooms,
    blurs,
    cuts: (edit.cuts || []).map(c => ({ start: c.start, end: c.end }))
  };
}

// ---------- Ediciones guardadas: <nombre>.edit.json junto al vídeo ----------
// editSession: vídeo cuya edición está cargada y el último estado guardado.
// Solo se guarda si coincide con el vídeo abierto, para no pisar otra edición.
let editSession = null;

function editFilePath(recPath) {
  return recPath.replace(/\.(webm|mp4)$/, '.edit.json');
}

function currentEdit() {
  return {
    version: 1,
    trimStart: state.trimStart,
    trimEnd: state.trimEnd,
    cuts: state.cuts,
    effects: state.effects,
    images: usedFxImages(state.effects)
  };
}

function hasEdit(edit) {
  return !!edit && (edit.trimStart != null || edit.trimEnd != null
    || (edit.cuts || []).length > 0 || (edit.effects || []).length > 0);
}

// Para saber si algo ha cambiado bastan los nombres de las imágenes, que pesan mucho
function editSnap(edit) {
  return JSON.stringify({ ...edit, images: Object.keys(edit.images) });
}

function flushEdit() {
  if (!editSession || !state.currentVideoFile || state.currentVideoFile.path !== editSession.path) return;
  const edit = currentEdit();
  const snap = editSnap(edit);
  if (snap === editSession.snap) return;
  editSession.snap = snap;
  window.tnextloom.writeFileJson(editFilePath(editSession.path), edit);
}

async function loadEdit(rec) {
  const saved = await window.tnextloom.readFileJson(editFilePath(rec.path));
  if (saved) await loadFxImages(saved.images);
  if (!state.currentVideoFile || state.currentVideoFile.path !== rec.path) return;
  dropFxImages(saved && saved.images);
  if (saved) {
    state.effects = saved.effects || [];
    state.trimStart = saved.trimStart ?? null;
    state.trimEnd = saved.trimEnd ?? null;
    state.cuts = saved.cuts || [];
    renderCuts();
    renderEffects();
    renderTimeline();
    updateTrimInfo();
  }
  editSession = { path: rec.path, snap: editSnap(currentEdit()) };
}

setInterval(flushEdit, 2000);
window.addEventListener('beforeunload', flushEdit);

// Vídeo listo para unir: si tiene ediciones, se exporta con ellas a un temporal
async function prepareClipForJoin(rec, index, total, onStep) {
  const edit = await window.tnextloom.readFileJson(editFilePath(rec.path));
  if (!hasEdit(edit)) return rec.path;
  onStep(`Aplicando ediciones ${index + 1} de ${total}: ${rec.name}`);
  if (rec.name.endsWith('.webm')) await window.tnextloom.fixRecording(rec.path);
  const info = await window.tnextloom.mediaInfo(rec.path);
  if (!info.success || !(info.duration > 0)) throw new Error(`No se pudo leer ${rec.name}`);
  await loadFxImages(edit.images);
  const data = buildExportData(rec.path, edit, info.duration, info.width, info.height);
  data.tempOutput = true;
  const res = await window.tnextloom.exportVideo(data);
  if (!res.success) throw new Error(`Al aplicar las ediciones de ${rec.name}: ${res.error}`);
  return res.path;
}

$('#btn-export').addEventListener('click', exportVideo);

// ---------- Comments ----------
async function loadComments(recordingPath) {
  const commentsFile = recordingPath.replace(/\.(webm|mp4)$/, '.comments.json');
  const saved = await window.tnextloom.readFileJson(commentsFile);
  state.comments = saved || [];
  renderComments();
  renderTimeline();
}

async function saveComments() {
  if (!state.currentVideoFile) return;
  const commentsFile = state.currentVideoFile.path.replace(/\.(webm|mp4)$/, '.comments.json');
  await window.tnextloom.writeFileJson(commentsFile, state.comments);
}

// Tramos que salen en el vídeo final (mismo cálculo que la exportación)
function keptRanges() {
  const dur = $('#editor-video').duration || 0;
  const start = state.trimStart ?? 0;
  const end = state.trimEnd ?? dur;
  const keeps = [];
  let cursor = start;
  [...state.cuts].sort((a, b) => a.start - b.start).forEach(c => {
    if (c.start > cursor) keeps.push({ start: cursor, end: Math.min(c.start, end) });
    cursor = Math.max(cursor, c.end);
  });
  if (end > cursor) keeps.push({ start: cursor, end });
  return keeps.filter(k => k.end > k.start);
}

// Segundo del vídeo final para un segundo del original; null si cae en un corte o fuera del recorte
function editedTime(t) {
  let sum = 0;
  for (const k of keptRanges()) {
    if (t >= k.start && t <= k.end) return sum + (t - k.start);
    sum += k.end - k.start;
  }
  return null;
}

// Estilos rápidos: color y tamaño del texto (los dibujos usan solo el color)
const STYLE_PRESETS = {
  aviso: { color: '#ff4757', size: 1.4 },
  titulo: { color: '#ffffff', size: 1.4 },
  nota: { color: '#facc15', size: 1 },
  exito: { color: '#22c55e', size: 1 }
};
$('#annotation-style').addEventListener('change', (e) => {
  const p = STYLE_PRESETS[e.target.value];
  if (!p) return;
  $('#annotation-color').value = p.color;
  editor.textSize = p.size;
});

function renderComments() {
  const list = $('#comments-list');
  list.innerHTML = '';
  updateSideCounts();
  state.comments
    .sort((a, b) => a.time - b.time)
    .forEach(c => {
      const item = document.createElement('div');
      item.className = 'comment-item';
      const time = document.createElement('div');
      time.className = 'comment-time';
      const et = editedTime(c.time);
      if (et === null) {
        time.textContent = formatTime(c.time) + ' · no sale en el vídeo final (está en un corte)';
        time.classList.add('in-cut');
      } else if (Math.abs(et - c.time) < 0.05) {
        time.textContent = formatTime(et);
      } else {
        time.textContent = formatTime(et) + ' en el vídeo final · original ' + formatTime(c.time);
      }
      time.onclick = () => { $('#editor-video').currentTime = c.time; };
      const text = document.createElement('div');
      text.textContent = c.text;
      item.appendChild(time);
      item.appendChild(text);
      list.appendChild(item);
    });
}

$('#btn-add-comment').addEventListener('click', () => {
  const text = $('#comment-text').value.trim();
  if (!text || !state.currentVideoFile) return;
  state.comments.push({ time: $('#editor-video').currentTime, text });
  $('#comment-text').value = '';
  renderComments();
  renderTimeline();
  saveComments();
});

// ---------- Settings ----------
async function loadSettings() {
  const dir = await window.tnextloom.getRecordingsDir();
  $('#settings-folder').value = dir;
  const version = await window.tnextloom.getAppVersion();
  $('#about-text').textContent = `TnextLoom v${version} — Grabación, edición y colaboración asíncrona`;
}

// Buscar actualizaciones a mano
$('#btn-check-updates').addEventListener('click', async () => {
  const btn = $('#btn-check-updates');
  const status = $('#update-status');
  btn.disabled = true;
  status.textContent = 'Buscando actualizaciones…';
  const r = await window.tnextloom.checkUpdates();
  btn.disabled = false;
  if (r.status === 'none') {
    status.textContent = `Ya tienes la última versión (${r.current}).`;
  } else if (r.status === 'available' && r.manual) {
    status.textContent = `Hay una versión nueva (${r.latest}). Descárgala desde GitHub cuando quieras.`;
  } else if (r.status === 'available') {
    status.textContent = `Hay una versión nueva (${r.latest}). Se está descargando; te avisaremos para reiniciar.`;
  } else if (r.status === 'dev') {
    status.textContent = 'Las actualizaciones solo funcionan en la app instalada.';
  } else {
    status.textContent = `No se pudo comprobar: ${r.error}`;
  }
});

$('#btn-open-folder').addEventListener('click', () => {
  window.tnextloom.showInFolder($('#settings-folder').value);
});

$('#btn-change-folder').addEventListener('click', async () => {
  const newDir = await window.tnextloom.selectDirectory();
  if (newDir) {
    $('#settings-folder').value = newDir;
    // Nota: cambiar la carpeta requiere reiniciar la app (pendiente)
  }
});

// ---------- Init ----------
async function init() {
  await enumerateDevices();
  await loadScreenSources();
  await refreshCameraPreview();

  // Permiso de micrófono para ver los nombres de los dispositivos
  try {
    const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    tempStream.getTracks().forEach(t => t.stop());
    await enumerateDevices();
  } catch (e) {
    console.warn('Permisos de micrófono pendientes');
  }

  navigator.mediaDevices.addEventListener('devicechange', enumerateDevices);
}

init();
