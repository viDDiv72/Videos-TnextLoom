// Ajustes del teleprompter que comparten la pestaña Grabar y la ventana del teleprompter.
// Se guardan en localStorage y se recuerdan entre sesiones.
const TP_SETTINGS_KEY = 'tnl-tp-settings';
const TP_WPM = { lenta: 120, normal: 150, rapida: 180 }; // palabras por minuto

function loadTpSettings() {
  const base = { mode: 'normal', wpm: TP_WPM.normal, sec: 180, font: 36 };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(TP_SETTINGS_KEY)) };
  } catch (err) {
    return base;
  }
}

function saveTpSettings(changes) {
  localStorage.setItem(TP_SETTINGS_KEY, JSON.stringify({ ...loadTpSettings(), ...changes }));
}

function countWords(text) {
  return (text.match(/\S+/g) || []).length;
}

// Palabras por minuto según los ajustes ('dur' = que el texto dure lo que se ha pedido)
function tpWpm(settings, words) {
  if (settings.mode === 'dur') return Math.max(1, words / (settings.sec / 60));
  return TP_WPM[settings.mode] || settings.wpm;
}

// 95 -> "1:35"
function formatClock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
