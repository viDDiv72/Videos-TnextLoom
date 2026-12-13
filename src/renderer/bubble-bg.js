// Fondo de la burbuja: difuminado detrás de la persona (o sin fondo).
// La persona se separa con el segmentador de MediaPipe (modelo incluido en la app).
// Lo usan la burbuja (overlay.html) y la grabación de ventanas (app.js).
(function () {
  const SEG_EVERY_MS = 60;     // segmentación ~15 veces por segundo
  const BLUR_PX = 14;          // difuminado del fondo

  let segmenter = null;
  let loading = null;
  let lastSeg = -Infinity;
  let hasMask = false;

  const mask = document.createElement('canvas');
  const mctx = mask.getContext('2d');
  const person = document.createElement('canvas');
  const pctx = person.getContext('2d');
  const back = document.createElement('canvas');
  const bctx = back.getContext('2d');
  const out = document.createElement('canvas');
  const octx = out.getContext('2d');

  // Carga el segmentador una sola vez. Si falla, la burbuja se ve sin fondo.
  function load() {
    if (!loading) {
      loading = (async () => {
        const resolver = await Vision.FilesetResolver.forVisionTasks('vendor/mediapipe/wasm');
        segmenter = await Vision.ImageSegmenter.createFromOptions(resolver, {
          baseOptions: { modelAssetPath: 'vendor/segment/selfie_segmenter.tflite' },
          runningMode: 'VIDEO',
          outputCategoryMask: true,
          outputConfidenceMasks: false
        });
      })().catch(() => { segmenter = null; });
    }
    return loading;
  }

  // Máscara de la persona a partir del fotograma completo.
  // En el modelo selfie, la categoría 0 es la persona (la 1 es el fondo; probado con la cámara).
  function updateMask(src, now) {
    if (!segmenter || now - lastSeg < SEG_EVERY_MS) return;
    lastSeg = now;
    const res = segmenter.segmentForVideo(src, now);
    const cat = res.categoryMask;
    const w = cat.width;
    const h = cat.height;
    const values = cat.getAsUint8Array();
    if (mask.width !== w || mask.height !== h) {
      mask.width = w;
      mask.height = h;
    }
    const data = new ImageData(w, h);
    for (let i = 0; i < values.length; i++) {
      data.data[i * 4 + 3] = values[i] === 0 ? 255 : 0;
    }
    mctx.putImageData(data, 0, 0);
    if (typeof cat.close === 'function') cat.close();
    res.close?.();
    hasMask = true;
  }

  // Devuelve un lienzo cuadrado con la persona recortada y reflejada, y el fondo elegido.
  // crop = { sx, sy, side } en píxeles del vídeo. bg = { mode: 'none' | 'blur' }.
  // Sin máscara todavía, devuelve solo la persona (sin fondo).
  function render(src, crop, N, now, bg) {
    if (out.width !== N) { out.width = N; out.height = N; }
    if (person.width !== N) { person.width = N; person.height = N; }
    if (back.width !== N) { back.width = N; back.height = N; }
    const { sx, sy, side } = crop;

    if (src.readyState >= 2) updateMask(src, now);

    // Persona: frame reflejado, recortado al área de la máscara
    pctx.clearRect(0, 0, N, N);
    pctx.save();
    pctx.setTransform(-1, 0, 0, 1, N, 0);
    pctx.drawImage(src, sx, sy, side, side, 0, 0, N, N);
    pctx.restore();
    if (hasMask) {
      pctx.save();
      pctx.globalCompositeOperation = 'destination-in';
      pctx.setTransform(-1, 0, 0, 1, N, 0);
      pctx.drawImage(mask, sx, sy, side, side, 0, 0, N, N);
      pctx.restore();
    }

    // Fondo
    bctx.clearRect(0, 0, N, N);
    if (bg.mode === 'blur') {
      bctx.save();
      bctx.filter = `blur(${BLUR_PX}px)`;
      bctx.setTransform(-1, 0, 0, 1, N, 0);
      bctx.drawImage(src, sx, sy, side, side, 0, 0, N, N);
      bctx.restore();
    }

    octx.clearRect(0, 0, N, N);
    if (bg.mode !== 'none') octx.drawImage(back, 0, 0);
    octx.drawImage(person, 0, 0);
    return out;
  }

  window.BubbleBg = { load, render };
})();
