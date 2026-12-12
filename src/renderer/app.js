// TnextLoom - Aplicación de grabación, edición y colaboración

const state = {
  mode: 'screen-camera',
  sourceId: null,
  cameraStream: null,
  micStream: null,
  screenStream: null,
  combinedStream: null,
  mediaRecorder: null,
  chunks: [],
  isRecording: false,
  isPaused: false,
  startTime: null,
  pausedTime: 0,
  pauseStart: null,
  currentRecordingPath: null,
  currentVideoFile: null,
  editorAnnotations: [],
  trimStart: null,
  trimEnd: null,
  comments: [],
  devices: { cameras: [], mics: [] }
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// ---------- Tabs ----------
$$('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('.tab').forEach(t => t.classList.remove('active'));
    $$('.tab-panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    $(`#tab-${tab.dataset.tab}`).classList.add('active');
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
}

// ---------- Camera preview ----------
async function refreshCameraPreview() {
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach(t => t.stop());
    state.cameraStream = null;
  }

  if (state.mode === 'screen') {
    $('#camera-preview').style.display = 'none';
    $('#camera-empty').style.display = 'flex';
    return;
  }

  try {
    const constraints = {
      video: { deviceId: $('#camera-select').value ? { exact: $('#camera-select').value } : true },
      audio: false
    };
    state.cameraStream = await navigator.mediaDevices.getUserMedia(constraints);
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
let micAnalyser = null;
let micAnimationId = null;

function startMicLevel(stream) {
  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(stream);
  micAnalyser = audioCtx.createAnalyser();
  micAnalyser.fftSize = 256;
  source.connect(micAnalyser);

  const data = new Uint8Array(micAnalyser.frequencyBinCount);
  function update() {
    micAnalyser.getByteFrequencyData(data);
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
async function loadScreenSources() {
  const sources = await window.tnextloom.getSources();
  const select = $('#source-select');
  select.innerHTML = '';
  sources.forEach(src => {
    const opt = document.createElement('option');
    opt.value = src.id;
    opt.textContent = `${src.type === 'screen' ? '🖥' : '🪟'} ${src.name}`;
    select.appendChild(opt);
  });
  if (sources.length > 0) {
    state.sourceId = sources[0].id;
  }
}

$('#source-select')?.addEventListener('change', (e) => {
  state.sourceId = e.target.value;
});

// ---------- Recording ----------
async function startRecording() {
  try {
    const wantScreen = state.mode === 'screen' || state.mode === 'screen-camera';
    const wantCamera = state.mode === 'camera' || state.mode === 'screen-camera';
    const wantMic = true;

    state.chunks = [];

    // Screen stream
    if (wantScreen) {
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

    // Camera stream
    if (wantCamera) {
      state.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: $('#camera-select').value ? { exact: $('#camera-select').value } : true },
        audio: false
      });
    }

    // Mic stream
    state.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });

    // Combine streams
    state.combinedStream = new MediaStream();
    if (state.screenStream) {
      state.screenStream.getVideoTracks().forEach(t => state.combinedStream.addTrack(t));
    } else if (state.cameraStream) {
      state.cameraStream.getVideoTracks().forEach(t => state.combinedStream.addTrack(t));
    }
    state.micStream.getAudioTracks().forEach(t => state.combinedStream.addTrack(t));

    // MediaRecorder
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

    // Countdown
    if ($('#countdown-enable').checked) {
      await runCountdown();
    }

    // UI state
    $('#btn-start-recording').disabled = true;
    $('#recording-hud').classList.remove('hidden');
    $('#countdown-overlay').classList.add('hidden');

    startMicLevel(state.micStream);
    startTimer();

    window.tnextloom.recordingStarted({
      showOverlay: $('#bubble-cam').checked && wantScreen,
      mode: state.mode
    });
  } catch (err) {
    console.error('Error al iniciar grabación:', err);
    alert('No se pudo iniciar la grabación: ' + err.message);
    cleanupStreams();
  }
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
    const mins = Math.floor(elapsed / 60000);
    const secs = Math.floor((elapsed % 60000) / 1000);
    $('#rec-time').textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
}

function pauseRecording() {
  if (!state.isRecording || state.isPaused) return;
  state.mediaRecorder.pause();
  state.isPaused = true;
  state.pauseStart = Date.now();
  $('#btn-pause-recording').textContent = 'Reanudar';
}

function resumeRecording() {
  if (!state.isRecording || !state.isPaused) return;
  state.mediaRecorder.resume();
  state.isPaused = false;
  state.pausedTime += Date.now() - state.pauseStart;
  state.pauseStart = null;
  $('#btn-pause-recording').textContent = 'Pausar';
}

function cancelRecording() {
  if (!state.isRecording) return;
  state.isCancelled = true;
  stopRecording();
}

function cleanupStreams() {
  [state.screenStream, state.cameraStream, state.micStream, state.combinedStream].forEach(s => {
    if (s) s.getTracks().forEach(t => t.stop());
  });
  state.screenStream = null;
  state.cameraStream = null;
  state.micStream = null;
  state.combinedStream = null;
}

async function onRecordingStopped() {
  if (state.isCancelled) {
    state.isCancelled = false;
    state.chunks = [];
    cleanupStreams();
    return;
  }

  const blob = new Blob(state.chunks, { type: 'video/webm' });
  cleanupStreams();

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `TnextLoom-${timestamp}.webm`;
  const buffer = await blob.arrayBuffer();

  const result = await window.tnextloom.saveRecording({
    buffer: new Uint8Array(buffer),
    filename
  });

  if (result.success) {
    state.currentRecordingPath = result.path;
    if ($('#settings-autotranscribe')?.checked) {
      // Placeholder: la transcripción real se genera al abrir el editor
      console.log('Transcripción automática activada (se generará al abrir el editor)');
    }
    loadLibrary();
    // Switch to library tab
    $$('.tab').forEach(t => t.classList.remove('active'));
    $$('.tab-panel').forEach(p => p.classList.remove('active'));
    $(`[data-tab="library"]`).classList.add('active');
    $('#tab-library').classList.add('active');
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

// ---------- Library ----------
async function loadLibrary() {
  const recordings = await window.tnextloom.listRecordings();
  const container = $('#recordings-list');
  container.innerHTML = '';

  if (recordings.length === 0) {
    container.innerHTML = '<p style="color: var(--text-dim)">Todavía no hay grabaciones. ¡Empieza a grabar!</p>';
    return;
  }

  recordings.forEach(rec => {
    const card = document.createElement('div');
    card.className = 'recording-card';

    const video = document.createElement('video');
    video.src = `file:///${rec.path.replace(/\\/g, '/')}`;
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
      if (confirm(`¿Eliminar "${rec.name}"? Se moverá a la papelera.`)) {
        await window.tnextloom.deleteRecording(rec.path);
        loadLibrary();
      }
    };

    actions.appendChild(btnEdit);
    actions.appendChild(btnFolder);
    actions.appendChild(btnDelete);

    card.appendChild(video);
    card.appendChild(body);
    card.appendChild(actions);
    container.appendChild(card);
  });
}

$('#btn-refresh-library').addEventListener('click', loadLibrary);
$('#btn-goto-library').addEventListener('click', () => {
  $(`[data-tab="library"]`).click();
});

// ---------- Editor ----------
function openEditor(recording) {
  state.currentVideoFile = recording;
  state.editorAnnotations = [];
  state.comments = [];
  state.trimStart = null;
  state.trimEnd = null;

  $('#editor-empty').classList.add('hidden');
  $('#editor-layout').classList.remove('hidden');

  const video = $('#editor-video');
  video.src = `file:///${recording.path.replace(/\\/g, '/')}`;

  $$('.tab').forEach(t => t.classList.remove('active'));
  $$('.tab-panel').forEach(p => p.classList.remove('active'));
  $(`[data-tab="editor"]`).classList.add('active');
  $('#tab-editor').classList.add('active');

  setupAnnotationCanvas();
  loadComments(recording.path);
}

function setupAnnotationCanvas() {
  const canvas = $('#annotation-canvas');
  const video = $('#editor-video');
  let currentTool = 'select';
  let isDrawing = false;
  let startX = 0, startY = 0;
  let currentShape = null;

  $$('.tool-btn[data-tool]').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.tool-btn[data-tool]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentTool = btn.dataset.tool;
      canvas.style.pointerEvents = currentTool === 'select' ? 'none' : 'auto';
    });
  });

  $('#btn-clear-annotations').addEventListener('click', () => {
    state.editorAnnotations = [];
    redrawAnnotations();
  });

  function getPos(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width * canvas.width,
      y: (e.clientY - rect.top) / rect.height * canvas.height
    };
  }

  canvas.addEventListener('mousedown', (e) => {
    if (currentTool === 'select') return;
    isDrawing = true;
    const pos = getPos(e);
    startX = pos.x;
    startY = pos.y;
    currentShape = {
      tool: currentTool,
      color: $('#annotation-color').value,
      x: pos.x, y: pos.y, x2: pos.x, y2: pos.y,
      time: video.currentTime
    };
  });

  canvas.addEventListener('mousemove', (e) => {
    if (!isDrawing) return;
    const pos = getPos(e);
    currentShape.x2 = pos.x;
    currentShape.y2 = pos.y;
    redrawAnnotations();
    drawShape(currentShape);
  });

  canvas.addEventListener('mouseup', () => {
    if (!isDrawing) return;
    isDrawing = false;
    state.editorAnnotations.push(currentShape);
    currentShape = null;
  });

  function drawShape(shape) {
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = shape.color;
    ctx.fillStyle = shape.color;
    ctx.lineWidth = 3;

    if (shape.tool === 'rect') {
      ctx.strokeRect(shape.x, shape.y, shape.x2 - shape.x, shape.y2 - shape.y);
    } else if (shape.tool === 'arrow') {
      drawArrow(ctx, shape.x, shape.y, shape.x2, shape.y2);
    } else if (shape.tool === 'pen') {
      ctx.beginPath();
      ctx.moveTo(shape.x, shape.y);
      ctx.lineTo(shape.x2, shape.y2);
      ctx.stroke();
      if (shape.points) {
        shape.points.forEach(p => ctx.lineTo(p.x, p.y));
      }
      ctx.stroke();
    }
  }

  function drawArrow(ctx, fromX, fromY, toX, toY) {
    const headLen = 12;
    const angle = Math.atan2(toY - fromY, toX - fromX);
    ctx.beginPath();
    ctx.moveTo(fromX, fromY);
    ctx.lineTo(toX, toY);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(toX, toY);
    ctx.lineTo(toX - headLen * Math.cos(angle - Math.PI / 6), toY - headLen * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(toX - headLen * Math.cos(angle + Math.PI / 6), toY - headLen * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
  }

  function redrawAnnotations() {
    const rect = video.getBoundingClientRect();
    canvas.width = rect.width * window.devicePixelRatio;
    canvas.height = rect.height * window.devicePixelRatio;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    state.editorAnnotations.forEach(drawShape);
  }

  video.addEventListener('loadedmetadata', redrawAnnotations);
  window.addEventListener('resize', redrawAnnotations);
}

// Trim controls
$('#btn-trim-start').addEventListener('click', () => {
  state.trimStart = $('#editor-video').currentTime;
  $('#trim-start-display').textContent = formatTime(state.trimStart);
});

$('#btn-trim-end').addEventListener('click', () => {
  state.trimEnd = $('#editor-video').currentTime;
  $('#trim-end-display').textContent = formatTime(state.trimEnd);
});

$('#btn-apply-trim').addEventListener('click', () => {
  if (state.trimStart === null || state.trimEnd === null) {
    alert('Marca primero el inicio y el fin del recorte.');
    return;
  }
  if (state.trimEnd <= state.trimStart) {
    alert('El fin debe ser posterior al inicio.');
    return;
  }
  alert(`Recorte aplicado: ${formatTime(state.trimStart)} — ${formatTime(state.trimEnd)}\n\n(El recorte real del archivo se implementará con FFmpeg)`);
});

function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

// ---------- Comments ----------
async function loadComments(recordingPath) {
  const commentsFile = recordingPath.replace(/\.(webm|mp4)$/, '.comments.json');
  const saved = await window.tnextloom.readFileJson(commentsFile);
  state.comments = saved || [];
  renderComments();
}

async function saveComments() {
  if (!state.currentVideoFile) return;
  const commentsFile = state.currentVideoFile.path.replace(/\.(webm|mp4)$/, '.comments.json');
  await window.tnextloom.writeFileJson(commentsFile, state.comments);
}

function renderComments() {
  const list = $('#comments-list');
  list.innerHTML = '';
  state.comments
    .sort((a, b) => a.time - b.time)
    .forEach(c => {
      const item = document.createElement('div');
      item.className = 'comment-item';
      const time = document.createElement('div');
      time.className = 'comment-time';
      time.textContent = formatTime(c.time);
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
  saveComments();
});

// ---------- Settings ----------
async function loadSettings() {
  const dir = await window.tnextloom.getRecordingsDir();
  $('#settings-folder').value = dir;
}

$('#btn-open-folder').addEventListener('click', () => {
  window.tnextloom.showInFolder($('#settings-folder').value);
});

$('#btn-change-folder').addEventListener('click', async () => {
  const newDir = await window.tnextloom.selectDirectory();
  if (newDir) {
    $('#settings-folder').value = newDir;
    // Nota: cambiar la carpeta requiere reiniciar la app (implementación futura)
  }
});

// ---------- Init ----------
async function init() {
  await enumerateDevices();
  await loadScreenSources();
  await refreshCameraPreview();

  // Request mic permission to get device labels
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
