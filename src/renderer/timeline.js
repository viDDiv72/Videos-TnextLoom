// TnextLoom - Línea de tiempo del editor: miniaturas, onda de sonido, recorte
// arrastrando los extremos y efectos que se mueven y estiran.
// Se carga antes que app.js; usa su estado (state, editor) cuando ya existe.

const tl = {
  drag: null,        // arrastre en curso: posición, extremo del recorte o efecto
  mediaToken: 0,     // cambia al abrir otro vídeo, para descartar lo que aún se prepara
  thumbToken: 0,
  thumbWidth: 0,
  peaks: null
};
const TL_MIN = 0.2;       // duración mínima de un efecto o del recorte, en segundos
const TL_SNAP_PX = 6;     // distancia a la que un borde se pega a otro

function pct(seconds) {
  const dur = $('#editor-video').duration;
  return Number.isFinite(dur) && dur > 0 ? (seconds / dur) * 100 : 0;
}

// 75.43 -> "1:15,4"
function formatTenths(s) {
  const t = Math.max(0, Math.round(s * 10));
  const secs = Math.floor(t / 10);
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')},${t % 10}`;
}

function timeAtPointer(e) {
  const r = $('#timeline-track').getBoundingClientRect();
  return clamp01((e.clientX - r.left) / r.width) * $('#editor-video').duration;
}

// ---------- Miniaturas y sonido ----------
function clearTimelineMedia() {
  tl.mediaToken++;
  tl.thumbToken++;
  tl.thumbWidth = 0;
  tl.peaks = null;
  ['#timeline-thumbs', '#timeline-wave'].forEach(sel => {
    const c = $(sel);
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
  });
}

async function loadTimelineMedia(rec) {
  const token = ++tl.mediaToken;
  buildThumbs();
  const peaks = await window.tnextloom.audioPeaks({ filePath: rec.path, duration: $('#editor-video').duration });
  if (token !== tl.mediaToken) return;
  tl.peaks = peaks;
  drawWave();
}

function waitFor(el, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(reject, new Error('sin respuesta')), 8000);
    const ok = () => done(resolve);
    const bad = () => done(reject, new Error('no se pudo leer'));
    function done(fn, arg) {
      clearTimeout(timer);
      el.removeEventListener(event, ok);
      el.removeEventListener('error', bad);
      fn(arg);
    }
    el.addEventListener(event, ok);
    el.addEventListener('error', bad);
  });
}

// Recorre el vídeo en un reproductor aparte y dibuja una miniatura por hueco
async function buildThumbs() {
  const main = $('#editor-video');
  const canvas = $('#timeline-thumbs');
  const box = $('#timeline-track').getBoundingClientRect();
  if (!main.currentSrc || !main.videoWidth || !(main.duration > 0) || !box.width) return;
  const token = ++tl.thumbToken;
  tl.thumbWidth = box.width;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(box.width * dpr);
  canvas.height = Math.round(box.height * dpr);
  const ctx = canvas.getContext('2d');
  const count = Math.max(1, Math.min(40, Math.round(box.width / (box.height * main.videoWidth / main.videoHeight))));
  const w = canvas.width / count;

  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  try {
    const ready = waitFor(v, 'loadeddata');
    v.src = main.currentSrc;
    await ready;
    for (let i = 0; i < count; i++) {
      if (token !== tl.thumbToken) return;
      const seeked = waitFor(v, 'seeked');
      v.currentTime = main.duration * (i + 0.5) / count;
      await seeked;
      if (token !== tl.thumbToken) return;
      // Cubre el hueco sin deformar la imagen
      const s = Math.max(w / v.videoWidth, canvas.height / v.videoHeight);
      const sw = w / s;
      const sh = canvas.height / s;
      ctx.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, i * w, 0, w, canvas.height);
    }
  } catch (err) {
    console.warn('Miniaturas:', err.message);
  } finally {
    // Suelta el archivo: en Windows, abierto no se puede mover ni borrar
    v.removeAttribute('src');
    v.load();
  }
}

function drawWave() {
  const canvas = $('#timeline-wave');
  const box = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(box.width * dpr));
  canvas.height = Math.max(1, Math.round(box.height * dpr));
  const ctx = canvas.getContext('2d');
  if (!tl.peaks || !tl.peaks.length) return;
  // Se amplía si el sonido es flojo, pero sin convertir el ruido de fondo en voz
  const top = Math.max(0.1, tl.peaks.reduce((m, p) => Math.max(m, p), 0));
  ctx.fillStyle = 'rgba(165, 180, 252, 0.95)';
  const step = 3 * dpr;
  for (let x = 0; x < canvas.width; x += step) {
    const from = Math.floor(x / canvas.width * tl.peaks.length);
    const to = Math.max(from + 1, Math.floor((x + step) / canvas.width * tl.peaks.length));
    let peak = 0;
    for (let i = from; i < to && i < tl.peaks.length; i++) peak = Math.max(peak, tl.peaks[i]);
    const h = Math.max(dpr, peak / top * canvas.height);
    ctx.fillRect(x, canvas.height - h, 2 * dpr, h);
  }
}

// ---------- Dibujo ----------
function updateTrimInfo() {
  const dur = $('#editor-video').duration;
  const zone = markedZone();
  $('#btn-apply-trim').disabled = !zone;
  $('#btn-remove-zone').disabled = !zone;
  const hasTrim = state.trimStart !== null || state.trimEnd !== null;
  $('#btn-trim-reset').classList.toggle('hidden', !hasTrim);
  let text = '';
  if (zone) {
    text = `Zona marcada: ${formatTime(zone.start)} → ${formatTime(zone.end)}`;
  } else if (Number.isFinite(dur) && (hasTrim || state.cuts.length)) {
    text = `El vídeo final dura ${formatTime(keptRanges().reduce((sum, k) => sum + k.end - k.start, 0))}`;
  }
  $('#trim-info').textContent = text;
  $('#trim-info').title = text;
}

function placeTrimHandles(dur) {
  $('#trim-handle-start').style.left = pct(state.trimStart ?? 0) + '%';
  $('#trim-handle-end').style.left = pct(state.trimEnd ?? dur) + '%';
}

// Reparte los efectos en filas: los que coinciden en el tiempo no se tapan
function effectLanes(dur) {
  const ends = [];
  return [...state.effects].sort((a, b) => a.start - b.start).map(fx => {
    const end = Math.min(dur, fx.end);
    let lane = ends.findIndex(t => t <= fx.start + 0.001);
    if (lane < 0) lane = ends.length;
    ends[lane] = end;
    return { fx, lane };
  });
}

function placeBar(bar, fx, dur) {
  const start = Math.min(dur, fx.start);
  const end = Math.min(dur, fx.end);
  bar.style.left = pct(start) + '%';
  bar.style.width = Math.max(0.4, pct(end) - pct(start)) + '%';
}

function renderTimeline() {
  renderComments();
  const dur = $('#editor-video').duration;
  const track = $('#timeline-track');
  const lanes = $('#timeline-lanes');
  track.querySelectorAll('.timeline-mark, .timeline-cut').forEach(n => n.remove());
  lanes.innerHTML = '';
  $('#time-total').textContent = formatTime(dur);
  updateTrimInfo();
  if (!Number.isFinite(dur) || dur <= 0) return;

  // Zona marcada (aún sin aplicar)
  const mark = $('#timeline-trim');
  const zone = markedZone();
  mark.style.display = zone ? 'block' : 'none';
  if (zone) {
    mark.style.left = pct(zone.start) + '%';
    mark.style.width = Math.max(0, pct(zone.end) - pct(zone.start)) + '%';
  }

  // Lo que no sale en el vídeo: fuera del recorte y los tramos borrados
  const gone = [...state.cuts];
  if (state.trimStart !== null) gone.push({ start: 0, end: state.trimStart, trim: true });
  if (state.trimEnd !== null) gone.push({ start: state.trimEnd, end: dur, trim: true });
  gone.forEach(c => {
    const el = document.createElement('div');
    el.className = 'timeline-cut';
    el.style.left = pct(c.start) + '%';
    el.style.width = Math.max(0.3, pct(c.end) - pct(c.start)) + '%';
    track.appendChild(el);
  });
  placeTrimHandles(dur);

  // Efectos: una barra por cada uno
  const placed = effectLanes(dur);
  placed.forEach(({ fx, lane }) => {
    const bar = document.createElement('div');
    const color = fxHasColor(fx) ? fx.color : '#94a3b8';
    bar.className = 'timeline-bar' + (fx.id === editor.selectedId ? ' active' : '');
    bar.dataset.id = fx.id;
    bar.style.top = lane * 24 + 'px';
    bar.style.background = color;
    bar.style.color = isLightColor(color) ? '#111827' : '#ffffff';
    bar.textContent = describeEffect(fx);
    bar.title = `${describeEffect(fx)}: arrastra para cambiar cuándo sale; estira los bordes para cambiar cuánto dura`;
    placeBar(bar, fx, dur);
    lanes.appendChild(bar);
  });
  const rows = placed.reduce((n, p) => Math.max(n, p.lane + 1), 0);
  if (rows) {
    const fill = document.createElement('div');
    fill.style.height = rows * 24 - 4 + 'px';
    lanes.appendChild(fill);
  }
  lanes.classList.toggle('empty', rows === 0);

  // Comentarios como puntos
  state.comments.forEach(c => {
    const el = document.createElement('div');
    el.className = 'timeline-mark';
    el.style.left = pct(c.time) + '%';
    el.title = `${formatTime(c.time)} · ${c.text}`;
    if (editedTime(c.time) === null) {
      el.classList.add('in-cut');
      el.title += ' (en un tramo borrado, no sale)';
    }
    track.appendChild(el);
  });

  updateCursor();
}

// Marca la barra del efecto elegido sin volver a dibujar todo
function highlightBar() {
  $$('#timeline-lanes .timeline-bar').forEach(b => b.classList.toggle('active', b.dataset.id === editor.selectedId));
}

// ---------- Ratón ----------
function showTip(text, seconds) {
  const tip = $('#timeline-tip');
  tip.textContent = text;
  tip.style.left = Math.min(96, Math.max(4, pct(seconds))) + '%';
  tip.classList.remove('hidden');
}

// Pega un tiempo al cursor, al recorte o al borde de otro efecto si está muy cerca
function snapTime(t, points) {
  const dur = $('#editor-video').duration;
  const near = TL_SNAP_PX / $('#timeline-track').getBoundingClientRect().width * dur;
  let best = t;
  let dist = near;
  points.forEach(p => {
    if (Math.abs(p - t) < dist) {
      dist = Math.abs(p - t);
      best = p;
    }
  });
  return best;
}

function dragTimelineBar(d, e) {
  const video = $('#editor-video');
  const dur = video.duration;
  const delta = timeAtPointer(e) - d.from;
  const { fx, orig } = d;
  const len = orig.end - orig.start;
  if (d.part === 'move') {
    const raw = orig.start + delta;
    const bySt = snapTime(raw, d.points);
    const byEnd = snapTime(raw + len, d.points) - len;
    const start = bySt !== raw ? bySt : byEnd;
    fx.start = Math.max(0, Math.min(Math.max(0, dur - Math.min(len, dur)), start));
    fx.end = fx.start + len;
  } else if (d.part === 'start') {
    fx.start = Math.max(0, Math.min(orig.end - TL_MIN, snapTime(orig.start + delta, d.points)));
  } else {
    fx.end = Math.min(dur, Math.max(orig.start + TL_MIN, snapTime(Math.min(dur, orig.end) + delta, d.points)));
  }
  placeBar(d.bar, fx, dur);
  // Se ve en el vídeo el momento que se está ajustando
  video.currentTime = d.part === 'end' ? Math.max(fx.start, fx.end - 0.05) : fx.start;
  showTip(`${formatTenths(fx.start)} → ${formatTenths(fx.end)}`, d.part === 'end' ? fx.end : fx.start);
}

function dragTrimHandle(d, e) {
  const video = $('#editor-video');
  const dur = video.duration;
  const t = snapTime(timeAtPointer(e), d.points);
  if (d.part === 'start') {
    const v = Math.max(0, Math.min((state.trimEnd ?? dur) - TL_MIN, t));
    state.trimStart = v > 0.01 ? v : null;
    video.currentTime = v;
    showTip(`Empieza en ${formatTenths(v)}`, v);
  } else {
    const v = Math.min(dur, Math.max((state.trimStart ?? 0) + TL_MIN, t));
    state.trimEnd = v < dur - 0.01 ? v : null;
    video.currentTime = v;
    showTip(`Acaba en ${formatTenths(v)}`, v);
  }
  renderTimeline();
}

function setupTimeline() {
  const video = $('#editor-video');
  const area = $('#timeline-area');

  area.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !(video.duration > 0)) return;
    // La barra de desplazamiento de las filas no mueve el vídeo
    const lanes = $('#timeline-lanes');
    if (lanes.contains(e.target) && e.clientX > lanes.getBoundingClientRect().left + lanes.clientWidth) return;
    e.preventDefault();
    if (document.activeElement) document.activeElement.blur();
    const wasPlaying = !video.paused;
    video.pause();

    const handle = e.target.closest('.trim-handle');
    if (handle) {
      tl.drag = {
        kind: 'trim', part: handle.id === 'trim-handle-start' ? 'start' : 'end', x: e.clientX, moved: false,
        points: [video.currentTime, ...state.cuts.flatMap(c => [c.start, c.end])]
      };
      return;
    }
    const bar = e.target.closest('.timeline-bar');
    const fx = bar && state.effects.find(f => f.id === bar.dataset.id);
    if (fx) {
      const r = bar.getBoundingClientRect();
      const edge = Math.min(8, r.width / 4);
      const at = e.clientX - r.left;
      tl.drag = {
        kind: 'bar', bar, fx, orig: { start: fx.start, end: fx.end }, x: e.clientX, from: timeAtPointer(e), moved: false,
        part: at < edge ? 'start' : at > r.width - edge ? 'end' : 'move',
        points: [0, video.duration, video.currentTime, state.trimStart, state.trimEnd,
          ...state.effects.filter(f => f !== fx).flatMap(f => [f.start, f.end])].filter(p => p !== null)
      };
      return;
    }
    tl.drag = { kind: 'seek', wasPlaying };
    video.currentTime = timeAtPointer(e);
  });

  window.addEventListener('mousemove', (e) => {
    const d = tl.drag;
    if (!d) return;
    if (d.kind === 'seek') {
      video.currentTime = timeAtPointer(e);
      showTip(formatTenths(timeAtPointer(e)), timeAtPointer(e));
      return;
    }
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) < 3) return;
      d.moved = true;
      snapshot();
      if (d.kind === 'bar') {
        editor.selectedId = d.fx.id;
        highlightBar();
      }
    }
    if (d.kind === 'bar') dragTimelineBar(d, e);
    else dragTrimHandle(d, e);
  });

  window.addEventListener('mouseup', () => {
    const d = tl.drag;
    if (!d) return;
    tl.drag = null;
    $('#timeline-tip').classList.add('hidden');
    if (d.kind === 'seek') {
      if (d.wasPlaying) video.play();
    } else if (d.kind === 'bar') {
      if (d.moved) {
        renderEffects();
        renderTimeline();
      } else {
        selectEffect(d.fx.id);
      }
    }
  });

  // Al pasar por encima se ve a qué momento corresponde cada punto
  area.addEventListener('mousemove', (e) => {
    if (tl.drag || !(video.duration > 0)) return;
    showTip(formatTenths(timeAtPointer(e)), timeAtPointer(e));
  });
  area.addEventListener('mouseleave', () => {
    if (!tl.drag) $('#timeline-tip').classList.add('hidden');
  });

  // Si cambia el ancho de la ventana, las miniaturas se rehacen al terminar
  let timer = null;
  new ResizeObserver(() => {
    drawWave();
    clearTimeout(timer);
    timer = setTimeout(() => {
      const w = $('#timeline-track').getBoundingClientRect().width;
      if (w && Math.abs(w - tl.thumbWidth) > 20) buildThumbs();
    }, 400);
  }).observe($('#timeline-track'));
}

// ---------- Reproducción ----------
function togglePlay() {
  const video = $('#editor-video');
  if (!video.paused) {
    video.pause();
    return;
  }
  // Al final del vídeo recortado, vuelve a empezar
  const end = state.trimEnd ?? video.duration;
  if (video.currentTime >= end - 0.05) video.currentTime = state.trimStart ?? 0;
  video.play().catch(() => {});
}

function setupTransport() {
  const video = $('#editor-video');
  const icon = (btn, name) => $(`${btn} use`).setAttribute('href', `#ic-${name}`);
  const showPlay = () => {
    icon('#btn-play', video.paused ? 'play' : 'pause');
    $('#btn-play').title = (video.paused ? 'Reproducir' : 'Pausar') + ' (Espacio)';
  };
  video.addEventListener('play', showPlay);
  video.addEventListener('pause', showPlay);
  $('#btn-play').addEventListener('click', togglePlay);
  // Clic en el vídeo: reproducir o pausar (si no se acaba de mover un efecto)
  video.addEventListener('click', () => { if (editor.tool === 'select') togglePlay(); });

  const volume = $('#volume');
  const showVolume = () => {
    const off = video.muted || video.volume === 0;
    icon('#btn-mute', off ? 'mute' : 'volume');
    volume.value = off ? 0 : video.volume;
  };
  video.addEventListener('volumechange', showVolume);
  volume.addEventListener('input', () => {
    video.muted = false;
    video.volume = Number(volume.value);
  });
  volume.addEventListener('change', () => volume.blur());
  $('#btn-mute').addEventListener('click', () => {
    if (video.volume === 0) video.volume = 1;
    else video.muted = !video.muted;
  });

  $('#btn-fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else $('.editor-video').requestFullscreen();
  });
}

// ---------- Panel derecho ----------
function showSideTab(name) {
  $$('.side-tab').forEach(b => b.classList.toggle('active', b.dataset.side === name));
  $$('.side-pane').forEach(p => p.classList.toggle('hidden', p.dataset.side !== name));
}

function updateSideCounts() {
  const counts = { effects: state.effects.length, cuts: state.cuts.length, comments: state.comments.length };
  $$('.side-tab').forEach(b => { b.querySelector('b').textContent = counts[b.dataset.side] || ''; });
}

function toggleShortcuts(open) {
  const box = $('#shortcuts-box');
  box.classList.toggle('hidden', open === undefined ? undefined : !open);
}
