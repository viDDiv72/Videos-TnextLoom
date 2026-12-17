// TnextLoom - Efectos del editor: geometría, dibujo y tiradores.
// Se carga antes que app.js. Las posiciones se guardan de 0 a 1 para que sirvan
// igual en la vista previa y en el vídeo exportado; el giro (rot) va en radianes.

const FX_NAMES = {
  text: 'Texto', arrow: 'Flecha', line: 'Línea', rect: 'Resaltado', ellipse: 'Círculo',
  marker: 'Marcador', pen: 'Dibujo', step: 'Paso', zoom: 'Lupa', focus: 'Foco',
  blur: 'Difuminado', image: 'Imagen'
};
const FX_WIDTHS = [['0.6', 'Fino'], ['1', 'Normal'], ['1.8', 'Grueso'], ['3', 'Muy grueso']];

const fxIsLine = (fx) => fx.tool === 'arrow' || fx.tool === 'line';
const fxHasWidth = (fx) => ['rect', 'ellipse', 'arrow', 'line', 'pen', 'zoom'].includes(fx.tool);
const fxHasColor = (fx) => !['blur', 'focus', 'image'].includes(fx.tool);
const fxCanRotate = (fx) => fx.tool !== 'blur';
// Estos efectos solo cambian de tamaño manteniendo la proporción
const fxIsUniform = (fx, part) => ['text', 'step'].includes(fx.tool) || part === 'panel';
// La lupa tiene dos partes: la zona que amplía y el recuadro donde se ve
const fxParts = (fx) => (fx.tool === 'zoom' ? ['panel', 'source'] : ['main']);

// Orden de dibujo, igual en la vista previa y al exportar: el difuminado va
// debajo de todo, para que la lupa tampoco enseñe lo que está tapado
const FX_LAYER = { blur: 0, zoom: 1, focus: 2 };
function fxDrawOrder(effects) {
  const layer = (fx) => FX_LAYER[fx.tool] ?? 3;
  return [...effects].sort((a, b) => layer(a) - layer(b));
}

// ---------- Imágenes ----------
// Se guardan aparte (id -> imagen) para no repetirlas en cada paso de deshacer
const fxImages = {};

function loadFxImage(id, src) {
  if (fxImages[id]) return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = async () => {
      const gif = src.startsWith('data:image/gif') ? await decodeGif(src).catch(() => null) : null;
      fxImages[id] = { src, img, gif };
      resolve();
    };
    img.onerror = () => resolve();
    img.src = src;
  });
}

// Fotogramas de un GIF y el momento en que acaba cada uno, en segundos.
// Devuelve null si no está animado: entonces se trata como una imagen normal.
const GIF_MAX_MEMORY = 256 * 1024 * 1024;
async function decodeGif(src) {
  const data = await (await fetch(src)).arrayBuffer();
  const decoder = new ImageDecoder({ data, type: 'image/gif' });
  const frames = [];
  const ends = [];
  let total = 0;
  try {
    await decoder.tracks.ready;
    await decoder.completed;
    const count = decoder.tracks.selectedTrack.frameCount;
    if (count < 2) return null;
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      const w = image.displayWidth;
      const h = image.displayHeight;
      // Los GIF largos se reducen en la vista previa para no llenar la memoria
      const k = Math.min(1, Math.sqrt(GIF_MAX_MEMORY / (w * h * 4 * count)));
      total += (image.duration || 100000) / 1e6;
      frames.push(await createImageBitmap(image, {
        resizeWidth: Math.max(1, Math.round(w * k)),
        resizeHeight: Math.max(1, Math.round(h * k))
      }));
      ends.push(total);
      image.close();
    }
    return { frames, ends, total };
  } catch (err) {
    frames.forEach(f => f.close());
    throw err;
  } finally {
    decoder.close();
  }
}

// Lo que se ve de una imagen cuando lleva t segundos en pantalla
function fxImageFrame(im, t) {
  if (!im.gif) return im.img;
  const { frames, ends, total } = im.gif;
  const at = Math.max(0, t) % total;
  const i = ends.findIndex(end => at < end);
  return frames[i < 0 ? frames.length - 1 : i];
}

// Suelta las imágenes que no son del vídeo abierto
function dropFxImages(keep) {
  Object.keys(fxImages).forEach(id => {
    if (keep && keep[id]) return;
    if (fxImages[id].gif) fxImages[id].gif.frames.forEach(f => f.close());
    delete fxImages[id];
  });
}

function loadFxImages(images) {
  return Promise.all(Object.entries(images || {}).map(([id, src]) => loadFxImage(id, src)));
}

function usedFxImages(effects) {
  const out = {};
  effects.forEach(fx => {
    if (fx.tool === 'image' && fxImages[fx.imageId]) out[fx.imageId] = fxImages[fx.imageId].src;
  });
  return out;
}

// ---------- Geometría ----------
function rotatePoint(x, y, ang) {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return { x: x * c - y * s, y: x * s + y * c };
}

const fxMeasureCtx = document.createElement('canvas').getContext('2d');
function textMetrics(fx, h) {
  const size = Math.max(4, h * 0.05 * (fx.size || 1));
  const font = `bold ${size}px "Segoe UI", system-ui, sans-serif`;
  fxMeasureCtx.font = font;
  return { size, font, pad: size * 0.3, tw: fxMeasureCtx.measureText(fx.text).width };
}

function stepRadius(fx, h) {
  return h * 0.04 * (fx.size || 1);
}

// Caja de un efecto en píxeles de un lienzo de w x h: centro, tamaño y giro
function fxBox(fx, part, w, h) {
  const rot = fx.rot || 0;
  if (fx.tool === 'text') {
    const m = textMetrics(fx, h);
    const bw = m.tw + m.pad * 2;
    const bh = m.size + m.pad * 2;
    return { cx: fx.x * w - m.pad + bw / 2, cy: fx.y * h - m.pad + bh / 2, w: bw, h: bh, rot };
  }
  if (fx.tool === 'step') {
    const r = stepRadius(fx, h);
    return { cx: fx.x * w, cy: fx.y * h, w: r * 2, h: r * 2, rot };
  }
  let xs = [fx.x, fx.x2];
  let ys = [fx.y, fx.y2];
  if (fx.tool === 'pen') {
    xs = fx.points.map(p => p.x);
    ys = fx.points.map(p => p.y);
  }
  const x0 = Math.min(...xs) * w;
  const x1 = Math.max(...xs) * w;
  const y0 = Math.min(...ys) * h;
  const y1 = Math.max(...ys) * h;
  const box = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, rot };
  if (part === 'source') return { ...box, rot: 0 };
  if (part === 'panel') {
    const ratio = Math.max(1, box.h) / Math.max(1, box.w);
    let pw = (fx.panel ? fx.panel.w : 0.34) * w;
    if (!fx.panel) pw = Math.min(pw, h * 0.7 / ratio); // una zona muy alta no se sale de la pantalla
    const ph = pw * ratio;
    const margin = w * 0.03;
    return {
      cx: fx.panel ? fx.panel.cx * w : w - margin - pw / 2,
      cy: fx.panel ? fx.panel.cy * h : h - margin - ph / 2,
      w: pw, h: ph, rot
    };
  }
  return box;
}

// Lleva un efecto de su caja original (ob) a una caja nueva (nb)
function setFxBox(fx, part, nb, w, h, orig, ob) {
  if (part === 'panel') {
    fx.panel = { cx: nb.cx / w, cy: nb.cy / h, w: nb.w / w };
    return;
  }
  if (fx.tool === 'text') {
    fx.size = (orig.size || 1) * nb.w / ob.w;
    const m = textMetrics(fx, h);
    fx.x = (nb.cx - (m.tw + m.pad * 2) / 2 + m.pad) / w;
    fx.y = (nb.cy - (m.size + m.pad * 2) / 2 + m.pad) / h;
    return;
  }
  if (fx.tool === 'step') {
    fx.size = (orig.size || 1) * nb.w / ob.w;
    fx.x = nb.cx / w;
    fx.y = nb.cy / h;
    return;
  }
  const sx = ob.w > 2 ? nb.w / ob.w : 1;
  const sy = ob.h > 2 ? nb.h / ob.h : 1;
  const mapX = (v) => (nb.cx + (v * w - ob.cx) * sx) / w;
  const mapY = (v) => (nb.cy + (v * h - ob.cy) * sy) / h;
  fx.x = mapX(orig.x);
  fx.y = mapY(orig.y);
  fx.x2 = mapX(orig.x2);
  fx.y2 = mapY(orig.y2);
  if (orig.points) fx.points = orig.points.map(p => ({ x: mapX(p.x), y: mapY(p.y) }));
  if (part === 'source') {
    // La zona ampliada no puede salir del vídeo
    ['x', 'y', 'x2', 'y2'].forEach(k => { fx[k] = Math.min(1, Math.max(0, fx[k])); });
  }
}

// Lupa: recorte del vídeo y recuadro donde se ve, en píxeles del vídeo (pares, para FFmpeg)
function zoomGeometry(fx, vw, vh) {
  const even = (v) => Math.round(v / 2) * 2;
  const s = fxBox(fx, 'source', vw, vh);
  const p = fxBox(fx, 'panel', vw, vh);
  const cw = Math.min(even(vw - 1), Math.max(2, even(s.w)));
  const ch = Math.min(even(vh - 1), Math.max(2, even(s.h)));
  return {
    crop: {
      x: Math.max(0, Math.min(vw - cw, even(s.cx - s.w / 2))),
      y: Math.max(0, Math.min(vh - ch, even(s.cy - s.h / 2))),
      w: cw, h: ch
    },
    panel: { cx: p.cx, cy: p.cy, w: Math.max(2, even(p.w)), h: Math.max(2, even(p.h)), rot: p.rot }
  };
}

// Difuminado: zona en píxeles del vídeo y a cuántos puntos se reduce. null si queda fuera
function blurGeometry(fx, vw, vh) {
  const b = fxBox(fx, 'main', vw, vh);
  const x0 = Math.max(0, Math.floor((b.cx - b.w / 2) / 2) * 2);
  const y0 = Math.max(0, Math.floor((b.cy - b.h / 2) / 2) * 2);
  const w = Math.floor((Math.min(vw, b.cx + b.w / 2) - x0) / 2) * 2;
  const h = Math.floor((Math.min(vh, b.cy + b.h / 2) - y0) / 2) * 2;
  if (w < 2 || h < 2) return null;
  const block = Math.max(8, vh * 0.035);
  return { x: x0, y: y0, w, h, n: Math.max(1, Math.round(w / block)), m: Math.max(1, Math.round(h / block)) };
}

// ---------- Dibujo ----------
function drawArrowHead(ctx, x, y, x2, y2, lw) {
  const head = Math.max(12, lw * 5);
  const ang = Math.atan2(y2 - y, x2 - x);
  // La línea termina dentro de la punta para que no asome si es gruesa
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2 - head * 0.6 * Math.cos(ang), y2 - head * 0.6 * Math.sin(ang));
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(ang - Math.PI / 6), y2 - head * Math.sin(ang - Math.PI / 6));
  ctx.lineTo(x2 - head * Math.cos(ang + Math.PI / 6), y2 - head * Math.sin(ang + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

function isLightColor(hex) {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) > 160;
}

// Dibuja un efecto en un lienzo de w x h (la lupa y el difuminado van aparte,
// porque necesitan el vídeo: aquí solo sale su contorno mientras se dibujan)
function drawEffect(ctx, fx, w, h, t = fx.start) {
  if (fx.tool === 'pen' && !(fx.points && fx.points.length > 1)) return;
  const lw = Math.max(2, h * 0.006) * (fx.width || 1);
  ctx.save();
  ctx.strokeStyle = fx.color;
  ctx.fillStyle = fx.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = lw;

  if (fxIsLine(fx)) {
    const p = [fx.x * w, fx.y * h, fx.x2 * w, fx.y2 * h];
    if (fx.tool === 'arrow') {
      drawArrowHead(ctx, ...p, lw);
    } else {
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[2], p[3]);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const b = fxBox(fx, fx.tool === 'zoom' ? 'source' : 'main', w, h);
  if (fx.tool === 'focus') {
    // Todo oscuro menos la zona elegida
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.moveTo(b.cx + (b.w / 2) * Math.cos(b.rot), b.cy + (b.w / 2) * Math.sin(b.rot));
    ctx.ellipse(b.cx, b.cy, b.w / 2, b.h / 2, b.rot, 0, Math.PI * 2);
    ctx.fill('evenodd');
    ctx.restore();
    return;
  }

  // El resto se dibuja alrededor de su centro, ya girado
  ctx.translate(b.cx, b.cy);
  ctx.rotate(b.rot);
  const x = -b.w / 2;
  const y = -b.h / 2;
  if (fx.tool === 'rect') {
    ctx.strokeRect(x, y, b.w, b.h);
  } else if (fx.tool === 'zoom' || fx.tool === 'blur') {
    ctx.setLineDash([lw * 3, lw * 2]);
    ctx.strokeRect(x, y, b.w, b.h);
  } else if (fx.tool === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(0, 0, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (fx.tool === 'marker') {
    ctx.globalAlpha = 0.4;
    ctx.fillRect(x, y, b.w, b.h);
  } else if (fx.tool === 'pen') {
    ctx.beginPath();
    fx.points.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x * w - b.cx, p.y * h - b.cy));
    ctx.stroke();
  } else if (fx.tool === 'step') {
    const r = b.w / 2;
    const ink = isLightColor(fx.color) ? '#111111' : '#ffffff';
    const label = String(fx.num);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = r * 0.12;
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.font = `bold ${r * (label.length > 2 ? 0.75 : 1.1)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, r * 0.06);
  } else if (fx.tool === 'image') {
    const im = fxImages[fx.imageId];
    if (im) ctx.drawImage(fxImageFrame(im, t - fx.start), x, y, b.w, b.h);
  } else if (fx.tool === 'text') {
    const m = textMetrics(fx, h);
    ctx.font = m.font;
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x, y, b.w, b.h);
    ctx.fillStyle = fx.color;
    ctx.fillText(fx.text, x + m.pad, y + m.pad);
  }
  ctx.restore();
}

function renderEffectPng(fx, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  drawEffect(c.getContext('2d'), fx, w, h);
  return c.toDataURL('image/png');
}

// Marco de la lupa, como un cuadro normal
function zoomFrame(fx, w, h) {
  const p = fxBox(fx, 'panel', w, h);
  return {
    tool: 'rect', color: fx.color, width: fx.width, rot: p.rot,
    x: (p.cx - p.w / 2) / w, y: (p.cy - p.h / 2) / h,
    x2: (p.cx + p.w / 2) / w, y2: (p.cy + p.h / 2) / h
  };
}

// Reduce la zona a unos pocos puntos y la vuelve a ampliar (igual que FFmpeg al exportar)
const fxBlurCanvas = document.createElement('canvas');
function drawBlur(ctx, video, g, dx, dy, dw, dh) {
  fxBlurCanvas.width = g.n;
  fxBlurCanvas.height = g.m;
  const small = fxBlurCanvas.getContext('2d');
  small.imageSmoothingQuality = 'high';
  small.drawImage(video, g.x, g.y, g.w, g.h, 0, 0, g.n, g.m);
  ctx.drawImage(fxBlurCanvas, 0, 0, g.n, g.m, dx, dy, dw, dh);
}

// Lupa en la vista previa. Los difuminados activos también se aplican dentro
function drawZoomPanel(ctx, fx, blurs, video, vw, vh) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const { crop } = zoomGeometry(fx, vw, vh);
  const p = fxBox(fx, 'panel', w, h);
  ctx.save();
  ctx.translate(p.cx, p.cy);
  ctx.rotate(p.rot);
  ctx.beginPath();
  ctx.rect(-p.w / 2, -p.h / 2, p.w, p.h);
  ctx.clip();
  ctx.drawImage(video, crop.x, crop.y, crop.w, crop.h, -p.w / 2, -p.h / 2, p.w, p.h);
  const kx = p.w / crop.w;
  const ky = p.h / crop.h;
  blurs.forEach(g => drawBlur(ctx, video, g,
    (g.x - crop.x) * kx - p.w / 2, (g.y - crop.y) * ky - p.h / 2, g.w * kx, g.h * ky));
  ctx.restore();
  drawEffect(ctx, zoomFrame(fx, w, h), w, h);
}

// Todos los efectos activos en un momento, en el mismo orden que al exportar
function drawActiveEffects(ctx, effects, t, video) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const vw = video.videoWidth || 1;
  const vh = video.videoHeight || 1;
  const active = fxDrawOrder(effects.filter(fx => t >= fx.start && t <= fx.end));
  const blurs = active.filter(fx => fx.tool === 'blur').map(fx => blurGeometry(fx, vw, vh)).filter(Boolean);
  blurs.forEach(g => drawBlur(ctx, video, g, g.x * w / vw, g.y * h / vh, g.w * w / vw, g.h * h / vh));
  active.forEach(fx => {
    if (fx.tool === 'blur') return;
    if (fx.tool === 'zoom') drawZoomPanel(ctx, fx, blurs, video, vw, vh);
    else drawEffect(ctx, fx, w, h, t);
  });
}

// ---------- Tiradores ----------
// k: píxeles del lienzo por píxel de pantalla
function fxHandles(fx, part, w, h, k) {
  if (fxIsLine(fx)) {
    const a = { x: fx.x * w, y: fx.y * h };
    const b = { x: fx.x2 * w, y: fx.y2 * h };
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const c = { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, w: 0, h: 0, rot: ang };
    return [{ id: 'p1', ...a }, { id: 'p2', ...b }, rotateHandle(c, w, h, k)];
  }
  const b = fxBox(fx, part, w, h);
  const spots = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  if (!fxIsUniform(fx, part)) {
    // Los lados cortos no llevan tirador: taparía las esquinas
    if (b.w > 40 * k) spots.push([0, -1], [0, 1]);
    if (b.h > 40 * k) spots.push([1, 0], [-1, 0]);
  }
  const list = spots.map(([hx, hy]) => {
    const p = rotatePoint(hx * b.w / 2, hy * b.h / 2, b.rot);
    return { id: 'size', hx, hy, x: b.cx + p.x, y: b.cy + p.y };
  });
  if (fxCanRotate(fx) && part !== 'source') list.push(rotateHandle(b, w, h, k));
  return list;
}

// El tirador de giro va encima; si ahí se sale del vídeo, debajo o por dentro
function rotateHandle(b, w, h, k) {
  const out = 28 * k;
  const options = [-(b.h / 2 + out), b.h / 2 + out, -b.h / 2 + out, 0].map(dy => {
    const p = rotatePoint(0, dy, b.rot);
    return { id: 'rot', x: b.cx + p.x, y: b.cy + p.y };
  });
  const m = 8 * k;
  return options.find(o => o.x > m && o.x < w - m && o.y > m && o.y < h - m) || options[0];
}

function drawSelection(ctx, fx, k) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.save();
  ctx.lineWidth = 1.5 * k;
  fxParts(fx).forEach(part => {
    const color = part === 'source' ? '#f59e0b' : '#6366f1';
    ctx.strokeStyle = color;
    const b = fxBox(fx, part, w, h);
    const handles = fxHandles(fx, part, w, h, k);
    if (!fxIsLine(fx)) {
      ctx.save();
      ctx.translate(b.cx, b.cy);
      ctx.rotate(b.rot);
      ctx.setLineDash([5 * k, 4 * k]);
      ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
      ctx.restore();
    }
    handles.forEach(hd => {
      ctx.fillStyle = hd.id === 'rot' ? color : '#ffffff';
      if (hd.id === 'rot') {
        ctx.beginPath();
        ctx.moveTo(b.cx, b.cy);
        ctx.lineTo(hd.x, hd.y);
        ctx.globalAlpha = 0.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.arc(hd.x, hd.y, (hd.id === 'rot' ? 7 : 5) * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      if (hd.id === 'rot') ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.restore();
    });
  });
  ctx.restore();
}

function hitFxBody(fx, part, p, w, h, k) {
  if (fxIsLine(fx)) {
    const ax = fx.x * w;
    const ay = fx.y * h;
    const dx = fx.x2 * w - ax;
    const dy = fx.y2 * h - ay;
    const t = Math.min(1, Math.max(0, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy) < 12 * k;
  }
  const b = fxBox(fx, part, w, h);
  const l = rotatePoint(p.x - b.cx, p.y - b.cy, -b.rot);
  return Math.abs(l.x) <= b.w / 2 + 6 * k && Math.abs(l.y) <= b.h / 2 + 6 * k;
}

// Qué hay bajo el punto p (píxeles del lienzo). Manda el efecto seleccionado
// (tirador o cuerpo) y después el que está más arriba.
function pickFx(effects, selectedId, t, p, w, h, k) {
  const active = fxDrawOrder(effects.filter(fx => t >= fx.start && t <= fx.end));
  const sel = active.find(fx => fx.id === selectedId);
  if (sel) {
    let best = null;
    // En un efecto pequeño, el centro siempre sirve para moverlo
    const inCore = (part) => {
      if (fxIsLine(sel)) return false;
      const b = fxBox(sel, part, w, h);
      const l = rotatePoint(p.x - b.cx, p.y - b.cy, -b.rot);
      return Math.abs(l.x) < b.w / 4 && Math.abs(l.y) < b.h / 4;
    };
    fxParts(sel).filter(part => !inCore(part)).forEach(part => fxHandles(sel, part, w, h, k).forEach(hd => {
      const d = Math.hypot(hd.x - p.x, hd.y - p.y);
      if (d < 11 * k && (!best || d < best.d)) best = { d, fx: sel, part, handle: hd };
    }));
    if (best) return best;
    const part = fxParts(sel).find(pt => hitFxBody(sel, pt, p, w, h, k));
    if (part) return { fx: sel, part, handle: null };
  }
  const fx = active.reverse().find(f => hitFxBody(f, fxParts(f)[0], p, w, h, k));
  return fx ? { fx, part: fxParts(fx)[0], handle: null } : null;
}

// Otro efecto bajo el mismo punto (clic sin arrastrar: alterna entre los que se solapan)
function pickOtherFx(effects, current, t, p, w, h, k) {
  const hits = fxDrawOrder(effects.filter(fx => t >= fx.start && t <= fx.end))
    .reverse().filter(fx => hitFxBody(fx, fxParts(fx)[0], p, w, h, k));
  if (!hits.length) return null;
  return hits[(hits.indexOf(current) + 1) % hits.length];
}

// Aplica un arrastre. d: { fx, part, handle, start, orig }; p: ratón en píxeles del lienzo
function dragFx(d, p, w, h, k, shift) {
  const { fx, part, handle, start, orig } = d;
  const ob = fxBox(orig, part, w, h);

  if (!handle) {
    const nb = { ...ob, cx: ob.cx + p.x - start.x, cy: ob.cy + p.y - start.y };
    // El centro no sale del vídeo, para no perder el efecto; la zona de la lupa, entera dentro
    const mx = part === 'source' ? ob.w / 2 : 0;
    const my = part === 'source' ? ob.h / 2 : 0;
    nb.cx = Math.min(w - mx, Math.max(mx, nb.cx));
    nb.cy = Math.min(h - my, Math.max(my, nb.cy));
    setFxBox(fx, part, nb, w, h, orig, ob);
    return;
  }

  const snap = Math.PI / 12;
  if (handle.id === 'p1' || handle.id === 'p2') {
    const [kx, ky, ox, oy] = handle.id === 'p1' ? ['x', 'y', 'x2', 'y2'] : ['x2', 'y2', 'x', 'y'];
    const fixed = { x: orig[ox] * w, y: orig[oy] * h };
    let dx = p.x - fixed.x;
    let dy = p.y - fixed.y;
    const len = Math.max(10 * k, Math.hypot(dx, dy));
    let ang = Math.atan2(dy, dx);
    if (shift) ang = Math.round(ang / snap) * snap;
    dx = len * Math.cos(ang);
    dy = len * Math.sin(ang);
    fx[kx] = (fixed.x + dx) / w;
    fx[ky] = (fixed.y + dy) / h;
    return;
  }

  if (handle.id === 'rot') {
    const a0 = Math.atan2(start.y - ob.cy, start.x - ob.cx);
    const a1 = Math.atan2(p.y - ob.cy, p.x - ob.cx);
    const base = fxIsLine(fx)
      ? Math.atan2((orig.y2 - orig.y) * h, (orig.x2 - orig.x) * w)
      : (orig.rot || 0);
    let ang = base + a1 - a0;
    const right = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    if (shift) ang = Math.round(ang / snap) * snap;
    else if (Math.abs(ang - right) < 0.04) ang = right; // se ajusta solo cerca de recto
    setFxAngle(fx, orig, ang - base, w, h);
    return;
  }

  // Cambio de tamaño: la esquina o el lado contrario no se mueve
  const { hx, hy } = handle;
  const a = rotatePoint(-hx * ob.w / 2, -hy * ob.h / 2, ob.rot);
  const anchor = { x: ob.cx + a.x, y: ob.cy + a.y };
  const grab = rotatePoint(p.x - start.x, p.y - start.y, -ob.rot);
  const min = 12 * k;
  let nw = ob.w;
  let nh = ob.h;
  // Imagen: las esquinas mantienen la proporción y los lados la estiran
  if (fxIsUniform(fx, part) || (hx && hy && (shift || fx.tool === 'image'))) {
    const gx = hx * (ob.w + hx * grab.x);
    const gy = hy * (ob.h + hy * grab.y);
    const s = (gx * hx * ob.w + gy * hy * ob.h) / (ob.w * ob.w + ob.h * ob.h);
    const k2 = Math.max(min / Math.max(1, Math.min(ob.w, ob.h)), s);
    nw = ob.w * k2;
    nh = ob.h * k2;
  } else {
    if (hx) nw = Math.max(min, ob.w + hx * grab.x);
    if (hy) nh = Math.max(min, ob.h + hy * grab.y);
  }
  const c = rotatePoint(hx * nw / 2, hy * nh / 2, ob.rot);
  setFxBox(fx, part, { cx: anchor.x + c.x, cy: anchor.y + c.y, w: nw, h: nh, rot: ob.rot }, w, h, orig, ob);
}

// Gira un efecto un ángulo respecto a su estado original
function setFxAngle(fx, orig, delta, w, h) {
  if (!fxIsLine(fx)) {
    const r = (orig.rot || 0) + delta;
    fx.rot = Math.atan2(Math.sin(r), Math.cos(r));
    return;
  }
  const b = fxBox(orig, 'main', w, h);
  const turn = (x, y) => {
    const p = rotatePoint(x * w - b.cx, y * h - b.cy, delta);
    return { x: (b.cx + p.x) / w, y: (b.cy + p.y) / h };
  };
  const p1 = turn(orig.x, orig.y);
  const p2 = turn(orig.x2, orig.y2);
  Object.assign(fx, { x: p1.x, y: p1.y, x2: p2.x, y2: p2.y });
}

// Coloca una imagen centrada y recta, con su proporción original:
// 'fit' entera dentro del vídeo, 'fill' cubriéndolo todo
function placeImage(fx, mode, vw, vh) {
  const im = fxImages[fx.imageId];
  if (!im) return;
  const ratios = [vw / im.img.naturalWidth, vh / im.img.naturalHeight];
  const s = mode === 'fill' ? Math.max(...ratios) : Math.min(...ratios);
  const w = im.img.naturalWidth * s / vw;
  const h = im.img.naturalHeight * s / vh;
  Object.assign(fx, { x: 0.5 - w / 2, y: 0.5 - h / 2, x2: 0.5 + w / 2, y2: 0.5 + h / 2, rot: 0 });
}

// Ancho de la imagen en % del vídeo, sin mover su centro ni deformarla
function setImageWidth(fx, percent) {
  const k = percent / 100 / Math.abs(fx.x2 - fx.x);
  const cx = (fx.x + fx.x2) / 2;
  const cy = (fx.y + fx.y2) / 2;
  const w = Math.abs(fx.x2 - fx.x) * k / 2;
  const h = Math.abs(fx.y2 - fx.y) * k / 2;
  Object.assign(fx, { x: cx - w, y: cy - h, x2: cx + w, y2: cy + h });
}

// Ángulo actual en grados, para la lista de efectos
function fxAngleDeg(fx, w, h) {
  const a = fxIsLine(fx) ? Math.atan2((fx.y2 - fx.y) * h, (fx.x2 - fx.x) * w) : (fx.rot || 0);
  return Math.round(a * 180 / Math.PI);
}
