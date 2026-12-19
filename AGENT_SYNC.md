# AGENT_SYNC.md — Referencia única para agentes en TnextLoom

**Propósito:** este es el único archivo de referencia. Cualquier agente (Claude, ChatGPT/Codex u otro) lo lee antes de tocar el proyecto para saber **qué hay, qué funciona, qué falta y por dónde continuar**. **Léelo antes de cada cambio y anota el tuyo.**

El usuario habla en castellano y quiere respuestas en castellano, con lenguaje sencillo.

Última actualización: 14/12/2026.

---

## 0. Cómo continuar (empieza aquí)

1. `git pull` y `git status`. Si hay cambios que no reconoces, otro agente está trabajando: no los toques.
2. Lee la sección 4 («Trabajo en curso») y la sección 5 («Dónde continuar»).
3. Pregunta al usuario cuál de los pendientes quiere (regla 0). No empieces ninguno por tu cuenta.
4. Antes de editar, anota tu trabajo en la sección 4. Al terminar, pásalo al historial (sección 8).
5. Para ejecutar la app: `npm install` y `npm start` (ver sección 7).

---

## 1. Reglas de coordinación

0. **Regla del usuario (la primera de todas):** antes de aplicar cualquier cambio (código, dependencias, GitHub, versiones), dile al usuario qué vas a cambiar y si se aplica o no, y **espera su visto bueno**. Nada se aplica en silencio. Cada cambio aplicado queda apuntado aquí. Mirar registros o comprobar estados no necesita permiso.
1. Antes de editar algo, anota en la sección 4 qué archivos vas a tocar y con qué agente. Al terminar, pásalo al historial con el commit resultante.
2. Nunca reviertas cambios que no son tuyos. Si algo no encaja, pregunta aquí o al usuario antes.
3. Mensajes de commit con el formato del historial del repo (`git log --oneline`). Termina cada commit con la línea de atribución que indique el entorno.
4. No subas `node_modules/`, `dist/` ni `temp-user-data/` (ya están en `.gitignore`). No subas grabaciones ni datos personales.
5. No cambies el `appId` (`com.tnextloom.app`) ni el `productName` sin avisar al usuario: cambiarlos hace que el instalador de Windows trate la app como otra.
6. No pongas claves, tokens ni contraseñas en archivos, URLs, registros ni mensajes. Si hace falta una API externa, usa variables de entorno.

---

## 2. Qué es TnextLoom

App de escritorio para **Windows** (y macOS como objetivo de build) hecha con **Electron 34**. Graba pantalla o ventana, cámara y micrófono; permite editar un poco y dejar comentarios sobre cada grabación.

- Interfaz y comentarios del código en **español**.
- Repositorio público: https://github.com/viDDiv72/Videos-TnextLoom (rama `main`).
- Carpeta local: `C:\Users\viD\Documents\Rea_Originalabs\Videos TNextLoom\TnextLoom`. Esta carpeta es la raíz del repo; la carpeta padre `Videos TNextLoom/` no forma parte de él.
- Dispositivo de uso: este PC con Windows 11.

### Qué hace la app
- Grabar pantalla completa o una ventana, con cámara y micrófono, y elegir dispositivos.
- Vista previa de cámara y nivel de micrófono.
- Cuenta regresiva, temporizador, pausa, reanudar y cancelar.
- Burbuja de cámara redonda y arrastrable (ventana aparte, sí se graba con la pantalla). Se abre en la pantalla elegida en «Fuente».
- Teleprompter (ventana aparte, oculta a la captura) con el texto de la pestaña Grabar.
- La ventana de TnextLoom se oculta a la captura mientras se graba (`setContentProtection`).
- Editor: línea de tiempo con clic para ir a un punto, textos y dibujos con hora de inicio y fin, marcas de comentarios y recorte.
- Exportar vídeo con FFmpeg (`ffmpeg-static`): recorte y efectos quedan dentro del archivo `…-editado.mp4`.
- Biblioteca: listar, abrir, borrar a la papelera y mostrar en carpeta.
- Editor: reproducir, anotar sobre el video (con color) y limpiar anotaciones.
- Comentarios por grabación, guardados en JSON.
- Ajustes: carpeta de grabaciones (solo en parte; ver pendientes).

---

## 3. Estructura y arquitectura

| Ruta | Qué es |
|------|--------|
| `package.json` | Scripts (`start`, `build:win`, `build:mac`) y configuración de electron-builder |
| `src/main.js` | Proceso principal: ventanas, overlay, IPC y archivos de grabaciones |
| `src/preload.js` | `contextBridge`: expone `window.tnextloom` al renderer |
| `src/renderer/effects.js` | Efectos del editor: geometría, dibujo y tiradores |
| `src/renderer/timeline.js` | Línea de tiempo del editor (miniaturas, onda, arrastres), reproducción y pestañas del panel derecho |
| `src/renderer/tp-common.js` | Ajustes del teleprompter que comparten `app.js` y `teleprompter.html` |
| `src/renderer/app.js` | Lógica de la interfaz (~680 líneas): grabar, biblioteca, editor, comentarios, ajustes |
| `src/renderer/index.html` | Pestañas: Grabar, Biblioteca, Editor, Ajustes |
| `src/renderer/overlay.html` | Ventana de la burbuja de cámara (redonda, arrastrable) |
| `src/renderer/teleprompter.html` | Ventana del teleprompter (texto, velocidad, tamaño, espacio para pausar) |
| `src/renderer/styles.css` | Estilos |
| `assets/` | Iconos: `icon.ico` (Windows), `icon.icns` (macOS), `icon-1024.png` (maestro), `icon-512.png` e `icon-256.png`. `icon.svg` es del icono antiguo, ya no se usa |
| `src/renderer/logo.png` | Logo que se muestra en la barra superior de la app (copia del icono) |
| `build-icon.js` | Regenera `icon.ico`, PNG y SVG. **Cuidado:** sustituye los iconos del repo por una versión más simple; no lo ejecutes sin aprobación |
| `build-icns.js` | Crea `assets/icon.icns` a partir de `icon-256.png` e `icon-512.png`. No toca otros iconos |
| `build/entitlements.mac.plist` | Permisos de macOS para la app firmada: cámara, micrófono y Electron |
| `.github/workflows/build-mac.yml` | Compila DMG y ZIP para macOS en un Mac de GitHub |
| `.gitignore` | Excluye `node_modules/`, `dist/`, `temp-user-data/`, logs |

**Reglas técnicas:**
- **Seguridad:** `nodeIntegration: false` y `contextIsolation: true`. El renderer solo accede a `window.tnextloom`. No los cambies ni expongas `ipcRenderer` completo.
- **IPC:** cada canal nuevo va en dos sitios: `ipcMain.handle(...)` en `main.js` y un método en `preload.js`. Desde `app.js` se usa como `window.tnextloom.<metodo>()`.
- **Grabaciones:** se guardan en `app.getPath('videos')/TnextLoom`, carpeta que se crea al arrancar. Los archivos son `TnextLoom-<fecha>.webm`, y los comentarios van en `<nombre>.comments.json` junto al video. Son datos personales: nunca los subas al repo.
- **Captura:** `desktopCapturer` para pantallas y ventanas, `getUserMedia` para cámara y micrófono, y `MediaRecorder` con WebM. Los streams se combinan en `app.js`.
- **Burbuja y teleprompter:** `createBubbleWindow` y `createTeleprompterWindow` en `main.js`. Se abren con `recording-started` y se cierran con `recording-stopped`. La burbuja se graba con la pantalla; el teleprompter va marcado con `setContentProtection(true)` y no sale en el vídeo.
- **FFmpeg:** `ffmpegPath` viene de `ffmpeg-static`. En la app instalada se usa `app.asar.unpacked` (ver `asarUnpack` en `package.json`). Lo usan `save-recording` (reparar la duración del WebM), `fix-recording` (igual, para grabaciones antiguas) y `export-video` (recorte y efectos).
- **Efectos:** cada texto o dibujo se guarda con coordenadas de 0 a 1 y con hora de inicio y fin. En la exportación se convierte cada efecto en una imagen PNG y se superpone con `overlay` y `enable='between(t,…)'`.

---

## 4. Trabajo en curso

*(Anota aquí antes de empezar: agente, fecha, archivos y qué haces.)*

- **Sin trabajo en curso.** Los cambios de la sección 7 están en el repositorio, pero la grabación con ventana minimizada, franja del teleprompter y burbuja arrastrable **no se ha probado** con una grabación real.

---

## 5. Dónde continuar (pendientes)

Huecos del código actual. **Ninguno está aprobado todavía:** pregunta antes de tocarlos.

1. **Recorte y efectos:** resuelto en la sección 7 (exportar con FFmpeg). Pendiente: los comentarios no se desplazan si se recorta el inicio del vídeo, y los efectos no se pueden editar una vez creados (solo cambiar tiempos o borrar).
2. **Transcripción:** eliminada por decisión del usuario (no se quiere).
3. **Cambiar carpeta de grabaciones (incompleto):** el botón solo cambia el campo de texto. Hace falta guardar la ruta y usarla al arrancar (`recordingsDir` en `main.js` se fija al iniciar).
4. **Idioma:** la app solo está en español. No hay selector de idioma (se quitó de Ajustes). Añadir otros idiomas sería un trabajo nuevo, no algo a medias.
5. **Firma y notarización de macOS (decisión pendiente del usuario):** sin cuenta de Apple Developer, la app sale sin firmar y en el Mac hay que abrirla con clic derecho → Abrir. Firmar y notarizar exige una cuenta de pago de Apple Developer y sus credenciales en secretos de GitHub. No se ha hecho. Sin firma, la actualización automática (`electron-updater`) no funciona en Mac: el usuario tendría que descargar cada versión a mano.
6. **Compilación de macOS sin probar en un Mac:** el DMG y el ZIP solo se pueden generar en macOS (o en el flujo de GitHub Actions). Hasta que alguien lo ejecute, no está verificado.
7. **Grabar una ventana en macOS (escrito, sin probar en Mac):** `getWindowRect` en `main.js` usa PowerShell en Windows y, en macOS, `getWindowRectMac` lee la ventana con `osascript` (JXA) y CoreGraphics (`CGWindowListCopyWindowInfo`). Busca la ventana por su número (el que va en el id `window:<n>:0` de desktopCapturer) y devuelve su rectángulo en puntos. **Pendiente:** comprobar en un Mac que el id coincide con `kCGWindowNumber`, que la burbuja y el teleprompter caen en la posición correcta, y que `osascript` no muestra avisos de permisos.
8. **Parámetro sin uso:** en `main.js`, el handler `get-sources` recibe `(opts)`, pero el primer argumento de `ipcMain.handle` es el evento. No rompe nada; conviene corregirlo.
9. **Calidad:** no hay tests automáticos, ni lint, ni README para usuarios.

Cuando el usuario apruebe uno, muévelo a la sección 4 mientras se trabaja y, al terminar, al historial. Si se cambia algo de esta lista, actualiza esta sección.

---

## 6. Cosas que hay que saber

**Pruebas en macOS:** el checklist paso a paso está en [docs/PRUEBAS-MAC.md](docs/PRUEBAS-MAC.md). Úsalo siempre que se pruebe una versión de Mac, y pasa el resultado al historial.

**Ejecutar y compilar**
```powershell
cd "C:\Users\viD\Documents\Rea_Originalabs\Videos TNextLoom\TnextLoom"
npm install
npm start          # Electron en modo desarrollo
npm run build:win  # instalador NSIS en dist/
```
**Cada sistema compila lo suyo:**
- En Windows: `npm run build:win` (instalador `.exe`).
- macOS (DMG y ZIP, Intel y Apple Silicon): **no se puede desde Windows**. Hay dos caminos:
  1. En GitHub: Actions → *Compilar para macOS* → *Run workflow*. Los instaladores salen como artefacto descargable. También se compila al subir una etiqueta `v*`. El flujo compila solo arm64 (Apple Silicon). Si algún día hace falta Intel (x64), hay que añadir un paso que cambie FFmpeg (`npm rebuild ffmpeg-static` con `npm_config_arch=x64`) antes de compilar, porque `ffmpeg-static` baja el binario de la arquitectura de la máquina; un solo `npm ci` daría un FFmpeg que no sirve en la otra arquitectura.
  2. En un Mac con Node 20: `npm ci` y `npm run build:mac`.
- Icono de macOS: `assets/icon.icns` ya es el icono nuevo (versión brillante). Se generó con Pillow desde `assets/icon-1024.png`. `build-icns.js` solo sirve si se quiere regenerar desde los PNG de 256 y 512, y solo crea esos dos tamaños.
- `npm run build` usa la plataforma actual (sin mezclar Windows y macOS).

**Estado de la última compilación:** existe un instalador local `TnextLoom Setup 1.0.0.exe` en `dist/` (no está en el repo).

**GitHub**
- Si `git push` o `gh` dan 403 o «Resource not accessible», quita la variable `GH_TOKEN` (`Remove-Item Env:GH_TOKEN`) o ejecuta el comando con `GH_TOKEN=`. Así se usa la cuenta del keyring (`viDDiv72`), que tiene el permiso `repo`. El token de `GH_TOKEN` no lo tiene.
- Nunca pongas tokens en archivos, URLs ni mensajes.

**Convenciones de código**
- Haz cambios pequeños y verifícalos con `npm start` antes de dar algo por terminado.
- No hay tests: la verificación es manual, así que dilo en tu informe.

---

## 7. Historial (lo último arriba)

- **Editor más visual y teleprompter más cómodo** (Claude, 19/12/2026, pedido y aprobado por el usuario). Sin publicar todavía (posterior a 1.4.9).
  - Línea de tiempo (`src/renderer/timeline.js`, nuevo, se carga antes que `app.js`): miniaturas (`buildThumbs`, con un `<video>` aparte) y onda de sonido (`audio-peaks` en `main.js`, con FFmpeg; `null` si no hay sonido).
  - Los efectos se arrastran y se estiran por los bordes; los que coinciden van en filas distintas (`effectLanes`). Los tiradores amarillos recortan el principio y el final (`trimStart`/`trimEnd`). El formato de `.edit.json` no cambia.
  - Una sola barra de reproducción: el vídeo ya no usa `controls`. Play, volumen, pantalla completa, deshacer, **rehacer** (Ctrl+Y o Ctrl+Mayús+Z) y «?» con los atajos.
  - Panel derecho con pestañas (Efectos, Tramos borrados, Comentarios). Solo el efecto elegido muestra sus ajustes.
  - Teleprompter: línea actual resaltada, tiempo que queda, barra de progreso, rueda del ratón y clic en una línea. Velocidad en palabras por minuto (lenta 120, normal 150, rápida 180) o «Que dure…». Velocidad y letra se recuerdan (`tnl-tp-settings`).
  - «Ensayar» abre la misma ventana sin grabar (`teleprompter-rehearse`, `?ensayo=1`); se cierra sola al empezar a grabar. Guiones con nombre en `localStorage` (`tnl-tp-scripts`).
  - La burbuja de la cara no se toca: el usuario prefiere dejarla como está por ahora.
  - Probado en la app de Windows (código fuente) con ratón y teclas: arrastres, recorte, deshacer/rehacer, exportación, vídeo sin sonido, ventanas estrechas, ensayo, guiones y grabación simulada. Sin probar: grabación real, instalador y Mac.

- **Editor: barra de efectos con iconos** (Claude, 19/12/2026, pedido y aprobado por el usuario). Publicado en la 1.4.9.
  - Iconos SVG de línea dibujados a mano, sin dependencias: un sprite de `<symbol id="ic-…">` al principio de `index.html`. Cada botón lleva un icono encima del nombre y una explicación al pasar el ratón.
  - Grupos separados: Mover | Anotar (Texto, Flecha, Línea, Resaltar, Círculo, Marcador, Dibujo, Paso) | Destacar (Lupa, Foco, Difuminar) | Imagen.
  - Segunda fila (`.tool-options`): solo aparecen las opciones de la herramienta elegida, según el atributo `data-for` de cada `.opt` (`updateToolHint` en `app.js`). Mover no muestra ninguna. Al elegir Texto se pone el cursor en su casilla. «Borrar todo» va a la derecha de esa fila.
  - Probado en la app de Windows: opciones de cada herramienta, poner texto y flecha, y capturas a 1323, 1100 y 820 px de ancho.

- **Editor: recorte más sencillo y sin «Quitar silencios»** (Claude, 19/12/2026, pedido y aprobado por el usuario). Publicado en la 1.4.9.
  - Abajo quedan «Marcar inicio» y «Marcar fin» (teclas I y O) para elegir una zona (`state.markStart`/`markEnd`, sin guardar). «Recortar» deja solo esa zona (`trimStart`/`trimEnd`) y «Borrar tramo» la quita (se guarda en `cuts`, como antes). «Ver vídeo entero» deshace el recorte.
  - El editor reproduce ya como quedará: salta a `trimStart`, se para en `trimEnd` y salta los tramos borrados. En la línea de tiempo, en morado lo marcado y en gris lo que no sale.
  - Deshacer también incluye el recorte. El panel «Cortes» pasa a «Tramos borrados» con el botón «Recuperar».
  - Quitados el selector de silencio, «Quitar silencios», «Inicio/Fin de corte» y `detect-silences` (`main.js`, `preload.js`). Las ediciones guardadas no cambian de formato.
  - Arreglado: las zonas grises de cortes deshechos se quedaban en la línea de tiempo.
  - Probado en la app de Windows con ratón y teclas: marcar, recortar, borrar tramo, deshacer, recuperar y exportar (2–8,5 s dio 6,5 s).

- **GIF animados como efecto «Imagen»** (Claude, 17/12/2026, pedido por el usuario). Publicado en la 1.4.8.
  - El GIF se guarda entero en `images` del `.edit.json` (máximo 20 MB, `GIF_MAX_MB`). Vista previa: `decodeGif` y `fxImageFrame` en `effects.js`. Se repite en bucle desde el inicio del efecto y solo se mueve al reproducir.
  - Exportación: `buildExportData` manda `gif: {cx, cy, w, h, rot}` y FFmpeg anima el archivo original. El GIF sigue el tiempo del vídeo original, así que los cortes también saltan su parte.
  - `editSnap` compara las ediciones sin el contenido de las imágenes, para que el guardado cada 2 s no vaya lento. `dropFxImages` libera las del vídeo anterior.
  - Solo GIF: WebP y PNG animados salen fijos.
  - Probado en la app de Windows con un perfil aparte: transparencia, giro, corte, exportación, reapertura y unión. Sin probar en Mac ni con GIF grandes.

- **Teleprompter sincronizado, tamaño de imágenes y vídeos importados** (Claude, 17/12/2026, pedido por el usuario). Publicado en la 1.4.8.
  - Teleprompter: el texto se para y continúa con la grabación, se pause desde donde se pause (`rec-state`). Con la grabación en pausa, «Empezar» y la barra espaciadora no lo mueven. Al parar se cierra, como antes.
  - Imágenes: las esquinas mantienen la proporción y los lados la estiran. En la lista: «Tamaño %», «Ajustar al vídeo» y «Llenar» (`setImageWidth`, `placeImage` en `effects.js`).
  - Vídeos importados: el editor ya era el mismo. `export-video` recibe `width`/`height` (tamaño visto en el editor) y escala a él antes de los efectos, por los píxeles no cuadrados. `displaySize` en `main.js` tiene en cuenta el giro de los vídeos de móvil y los píxeles no cuadrados al unir. La altura exportada es siempre par.
  - Probado en la app de Windows con un perfil aparte: MP4 vertical de móvil, MOV de píxeles no cuadrados, WebM y AVI importados, con efectos, exportados y unidos; teleprompter con captura simulada. Sin probar en Mac.

- **Efectos editables, seis efectos nuevos y teleprompter automático** (Claude, 17/12/2026, pedido y aprobado por el usuario). Publicado en la 1.4.8.
  - `src/renderer/effects.js` (nuevo, se carga antes que `app.js`): geometría, dibujo, tiradores y arrastre de los efectos. Todos se mueven, agrandan y giran (`fx.rot`, radianes); flecha y línea se ajustan por sus extremos; **Difuminar no gira**. La lupa tiene zona (`x..y2`) y recuadro (`fx.panel`) independientes.
  - Nuevos: `line`, `marker`, `step`, `focus`, `blur`, `image`. Grosor en `fx.width`. Las imágenes van en `images` dentro de `.edit.json`, no en cada efecto.
  - Orden de dibujo (`fxDrawOrder`), igual en vista previa y exportación: difuminados, lupas, focos y el resto. El difuminado va debajo para que la lupa no enseñe lo tapado: no cambiar ese orden.
  - Tras poner un efecto se pasa a «Mover» (menos en Dibujo). La barra de herramientas está encima del vídeo, ya no lo tapa.
  - El texto del teleprompter arranca solo al empezar la grabación (`teleprompter-start` → `teleprompter-play`), con o sin cuenta atrás.
  - Probado en la app de Windows con un perfil aparte: ratón en todos los efectos, exportación comparada con la vista previa, cortes, unión, ediciones antiguas y teleprompter (con captura simulada). Sin probar en Mac.

- **Release 1.4.7: firma ad-hoc en macOS** (Claude, 16/12/2026). Un usuario con M4 vio «TnextLoom está dañado y no se puede abrir» con 1.4.5. Causa probable: la app no tenía firma válida tras el empaquetado. Se añade `build/adhoc-sign.js` como `afterPack` en `package.json`: firma con `codesign --sign -` y verifica con `--verify --strict`. No es firma de Apple Developer: no hay notarización ni actualización automática en Mac. Publicada con Windows y Mac. **Confirmado por el usuario el 17/12/2026: funciona en un Mac M4.** Si en otro Mac saliera el aviso de «dañado», quitar la marca de descarga: `xattr -cr /Applications/TnextLoom.app`.

- **Unir: posición editable y «Seleccionar todos»** (Claude, 16/12/2026, pedido por el usuario). En la ventana de unión cada vídeo tiene un número de posición editable (`pos` en `openJoinDialog`, `moveTo` recoloca los demás); se mantienen ↑ ↓. La lista tiene scroll (`.join-list`). En la biblioteca, botón «Seleccionar todos» (alterna con «Quitar selección») que marca las casillas de las tarjetas. Sin probar en la app.

- **Teleprompter arriba o abajo** (Claude, 15/12/2026, pedido por el usuario). Selector «Posición del teleprompter» en Ajustes (`#tp-position`, guardado en `localStorage` como `tnl-tp-position`). Se pasa a `recording-started` como `teleprompterPosition`. `main.js` usa `teleprompterReserve()` para la ventana, la burbuja y su arrastre; `startCompositor` en `app.js` recorta la misma franja (arriba o abajo). No es libre: mover la ventana con el ratón haría que saliera en el vídeo. Sin probar en la app.

- **Importar vídeos de otras apps** (Claude, 15/12/2026, pedido por el usuario). Botón «Importar vídeo» en la biblioteca (`import-recordings` en `main.js`). Los archivos se copian a la carpeta de grabaciones y pasan a ser grabaciones normales (editor, unión, comentarios). Solo se recodifica si el códec o el píxel (yuv420p) no los reproduce la app; si solo cambia el contenedor, se remuxan sin recodificar. Probado con FFmpeg en clips de prueba (mkv H.264, mp4 MPEG-4); sin probar en la interfaz de la app.
- **Ediciones en la unión** (Claude, 15/12/2026, pedido por el usuario). Cada vídeo guarda su edición en `<nombre>.edit.json` (recortes, cortes, textos, dibujos y lupas) al cambiar algo en el editor, cada 2 s y al cambiar de vídeo. Al unir, los vídeos con edición se exportan con el mismo motor del editor (`buildExportData`) a temporales `.join-tmp-*.mp4` ocultos, y luego se unen. Los comentarios no pasan al vídeo unido (decisión del usuario). Al borrar un vídeo también se borran sus `.comments.json` y `.edit.json`. Sin probar en la app con interfaz; solo comprobada la parte de FFmpeg.

- **Unir vídeos de la biblioteca** (Claude, 15/12/2026, pedido por el usuario). Casilla en cada tarjeta, botón «Unir seleccionados (n)» (mínimo 2) y ventana para ordenar con ↑ ↓. `join-recordings` en `main.js` usa FFmpeg: normaliza al tamaño del primero, 30 fps, audio 48 kHz (silencio si falta), y guarda `Unido-<fecha>.mp4` en la carpeta de grabaciones. Los originales no se tocan. No se llevan los comentarios, efectos ni recortes del editor. Probado con dos clips de prueba (uno con audio, otro sin audio). Sin probar en Windows con vídeos de 20 minutos.

- **Icono nuevo y versión 1.4.3** (Claude, 14/12/2026, pedido por el usuario). Icono brillante en `assets/` (`icon.ico`, `icon.icns`, PNG) y en el logo de la barra (`src/renderer/logo.png`). Release `v1.4.3` con instalador de Windows y DMG/ZIP de Mac. El icono se ve bien en Windows tras refrescar la caché de iconos (`ie4uinit.exe -ClearIconCache`).
- **Aviso de versión nueva en Mac** (Claude, 14/12/2026, pedido por el usuario). En Mac sin firmar no hay actualización automática. La app consulta la última release pública de GitHub al arrancar y cada 6 horas, y muestra un aviso si hay una versión más nueva (no abre ninguna página). En Ajustes, «Buscar actualizaciones» hace lo mismo. Windows no cambia. Commit `2daabc3`.
- **Versión 1.4.2 publicada** (Claude, 14/12/2026, pedido por el usuario): Windows y Mac (arm64) en la release `v1.4.2`, que pasa a ser la última. El build de Mac sale del workflow con la etiqueta `v1.4.2`.
- **Build de Mac 1.4.3 en cola:** GitHub canceló dos veces el job de macOS por falta de runners (sin llegar a ejecutarse). La tercera vez funcionó.
- **Quitado el selector de idioma (documentación corregida)** (Claude, 14/12/2026): el apunte que decía que el selector estaba deshabilitado estaba desactualizado. No existe; la app solo está en español.

- **Fuentes en macOS: ventanas no aparecían** (Claude, 14/12/2026, pedido por el usuario). Probado por el usuario en un Mac M1: se instala bien, pero en Fuente solo sale la pantalla completa, aunque el permiso de grabación de pantalla está concedido (también tras Cmd+Q y reabrir). Causa probable: en macOS el código ocultaba las ventanas sin miniatura. Cambio en `src/main.js` (`get-sources`): en macOS ya no se descartan por miniatura (solo las ventanas sin nombre) y se escribe en consola el permiso y las fuentes encontradas. Windows no cambia. Commit `527e212`. DMG arm64 nuevo en la release `v1.4.1`. **Confirmado por el usuario:** ya funciona bien en su Mac M1.

- **Quitada la versión Intel de la release 1.4.1** (Claude, 14/12/2026, pedido por el usuario): se borraron `TnextLoom-1.4.1-x64.dmg` y `TnextLoom-1.4.1-x64.zip` de `v1.4.1`. Queda solo arm64 (Apple Silicon). Los Mac Intel no tienen versión en esta release. El flujo de GitHub sigue compilando x64 (no se ha cambiado).
- **Por qué no se actualiza en Mac** (explicado al usuario, 14/12/2026): falta `latest-mac.yml` en la release (el actualizador de Mac lo necesita y el flujo no lo sube), y la app no está firmada, así que macOS no instala actualizaciones. Lo primero se puede resolver sin pagar; lo segundo exige cuenta de Apple Developer.

- **Instaladores de macOS en la release 1.4.1** (Claude, 14/12/2026, pedido por el usuario): subidos a la release existente `v1.4.1` (no se creó otra, para no tocar el `latest.yml` que usa Windows). Archivos: `TnextLoom-1.4.1-arm64.dmg`, `TnextLoom-1.4.1-arm64.zip`, `TnextLoom-1.4.1-x64.dmg`, `TnextLoom-1.4.1-x64.zip`. Enlace: https://github.com/viDDiv72/Videos-TnextLoom/releases/tag/v1.4.1 . Se añadió una nota de Mac en la descripción. No hay `latest-mac.yml`, así que la actualización automática en Mac no está preparada.

- **Workflow de macOS compila** (Claude, 14/12/2026): ejecución https://github.com/viDDiv72/Videos-TnextLoom/actions/runs/49264418401 terminada bien (2 min 47 s). Artefacto `TnextLoom-macOS` (546 MB, sin caducar) con DMG y ZIP de arm64 y x64. Antes falló al intentar publicar en GitHub: se añadió `--publish never` (commit `60b4fb9`). **Pendiente:** probar los instaladores en un Mac con `docs/PRUEBAS-MAC.md`. Sin firma: en el Mac, abrir con clic derecho → Abrir.

- **Workflow de macOS lanzado** (Claude, 14/12/2026, pedido por el usuario): la primera ejecución se canceló en 3 s porque la etiqueta `macos-14` no está disponible para esta cuenta; se cambió a `macos-latest`. Segunda ejecución en curso: https://github.com/viDDiv72/Videos-TnextLoom/actions/runs/49261941940. Pendiente: revisar si compila y, si sale, probar el DMG con `docs/PRUEBAS-MAC.md`.

- **Checklist de pruebas para Mac** (Claude, 14/12/2026, pedido por el usuario): `docs/PRUEBAS-MAC.md`. 11 bloques: instalación, permisos, pantalla, cámara, ventana (⚠️ sin probar), teleprompter, editor y exportación, biblioteca, ajustes, Dock y cierre, arquitectura. Ningún punto se ha probado todavía en un Mac.

- **Grabar ventana en macOS** (Claude, 14/12/2026, pedido por el usuario): `src/main.js`. Nueva función `getWindowRectMac` (CoreGraphics vía `osascript`); `windowGeometry` usa puntos en macOS y píxeles físicos en Windows. Windows no cambia. Verificado solo la sintaxis (`node --check`) y el parseo del resultado; **no probado en un Mac**.

- **Preparación para macOS** (Claude, 14/12/2026, pedido por el usuario): `assets/icon.icns` creado con `build-icns.js` desde los PNG existentes. `package.json`: `mac` con DMG y ZIP en x64 y arm64, `hardenedRuntime`, `entitlements`, textos de permiso de cámara y micrófono; `build` usa la plataforma actual. Nuevos: `build/entitlements.mac.plist` y `.github/workflows/build-mac.yml`. Corregido en el mismo cambio: el DMG de Intel llevaría el FFmpeg de Apple Silicon; el flujo ahora cambia FFmpeg antes de compilar x64, y los targets de `package.json` no fijan arquitectura (la fija el flag de cada paso). Durante el trabajo `build-icon.js` regeneró iconos que no eran los del repo; se restauraron con `git checkout` antes de subir nada. **Pendiente:** ejecutar el workflow y probar el DMG en un Mac; decidir sobre firma y notarización (sección 5).

- **Logo nuevo** (Claude, 13/12/2026). Degradado índigo-cian, triángulo de reproducción, barra de línea de tiempo y punto rojo de grabación. Cambiado en `assets/icon.svg`, `assets/icon-256.png`, `assets/icon-512.png`, `assets/icon.ico` (usado por el instalador) y en la cabecera de `src/renderer/index.html`. Sin commit todavía.
- **Editor: más opciones** (Claude, 13/12/2026, puntos 1 a 4 aprobados por el usuario). Sin commit ni release todavía.
  - Efectos creados: se cambian el texto, el tamaño (pequeño/normal/grande) y el color desde la lista, y se mueven arrastrándolos en la vista previa con la herramienta «Mover». Botón «Poner aquí» para empezar en el momento actual.
  - Herramientas con nombre: Mover, Texto, Flecha, Resaltar, Círculo (nuevo), Dibujo y Lupa (nueva). Hay una pista con lo que hace cada una.
  - Lupa: un recuadro del vídeo se ve ampliado en la esquina inferior derecha, solo en su tramo. En la exportación se hace con FFmpeg (`split`, `crop`, `scale`, `overlay` con `enable`), con un marco.
  - Deshacer (botón y Ctrl+Z) para efectos, cortes y cambios de la lista. Hasta 50 pasos, borrados al abrir otra grabación.
  - Atajos: Espacio, I/O para inicio y fin de corte, ← → (Mayús 5 s), Supr para borrar, Esc para la herramienta Mover.
  - Probado: exportación con lupa, círculo y marco (fotograma comprobado), deshacer, y pantalla del editor. Sin probar: arrastrar efectos con el ratón, y los atajos con el teclado real.
  - Mover efectos: con cualquier herramienta, un clic sobre un efecto existente lo mueve en vez de dibujar otro (probado con el ratón simulado: el círculo se movió y no se creó uno nuevo).
  - Comentarios y cortes (punto 5): el comentario conserva su momento original. La lista muestra el tiempo en el vídeo final; si cae en un corte, aparece como «no sale» y su marca se atenúa. Los comentarios no se exportan dentro del vídeo; son notas. Probado con clip de prueba: comentario en 5 s con corte 2–4 s pasa a 3 s en el vídeo final.
  - Estilos rápidos (punto 6): lista Aviso / Título / Nota / Éxito. Cambia color y tamaño del siguiente texto. Probado.
- **Burbuja: tamaño y ajustes guardados** (Claude, 13/12/2026). Sin commit ni release todavía.
  - Tamaño: se cambia arrastrando la esquina inferior derecha de la burbuja (120–400 px). Probado con ratón real: 168 → 202 px.
  - Los ajustes se guardan en `bubble.json` (en la carpeta de datos de la app): posición, tamaño y último encuadre de la cara. Al cerrar la prueba, se conservan para la grabación y para el próximo arranque. En desarrollo la carpeta es `%APPDATA%\Electron`; en la app instalada, `%APPDATA%\TnextLoom`.
  - La vista previa se actualiza cuando se mueve o cambia el tamaño la burbuja (`bubble-prefs`).
  - Fondo de la burbuja: solo «sin fondo» o «difuminado» (Grabar > «Fondo de la burbuja»). Se quitaron color e imagen por petición del usuario. La persona se separa con `vendor/segment/selfie_segmenter.tflite` (MediaPipe, 250 KB), usado por `src/renderer/bubble-bg.js`, que comparten la burbuja y la grabación de ventanas. En el modelo selfie, la categoría 0 es la persona.
  - Ventana principal: 1100 px de alto como máximo (antes 960), y la pestaña Grabar puede desplazarse si la pantalla es baja. Así se ven todas las opciones, incluido el fondo.
  - Vista previa de la fuente: vuelve a ocupar toda la columna izquierda (la columna de Grabar ya no fija la altura).
  - Columnas de Grabar: la vista previa ocupa más ancho (1,6 frente a 1) para que la pantalla se vea más grande.
  - Encuadre de la cara: la cara ocupa el cuadrado con 3 veces su tamaño (antes 2,2), para que se vea toda la cabeza. El encuadre guardado de versiones anteriores se descarta (`frameVersion` en `bubble.json`).
  - Pendiente: la vista previa de la fuente no muestra el fondo.
- **Ajustes y fuentes** (Claude, 13/12/2026). Sin commit ni release todavía.
  - Quitado el selector de idioma de Ajustes. Se mantienen la carpeta de grabaciones y «Acerca de» con «Buscar actualizaciones».
  - Las ventanas se listan una vez por nombre, y sin el contador «(1)» que pone WhatsApp en el título.
  - La burbuja de la prueba calcula el encuadre de la cara (`overlay.html`) y lo envía (`bubble-view`, vía `main.js`) a la ventana principal. La grabación de ventanas (`startWindowCompositor`) usa ese mismo recorte, así el vídeo sale igual que la prueba. Probado con WhatsApp: la cara sale centrada.
  - Pendiente: la vista previa de la fuente muestra la cámara sin recortar; el encuadre solo existe mientras la burbuja está abierta (prueba o grabación).
- **Ventana como fuente: se graba solo esa ventana** (Claude, 13/12/2026, pedido por el usuario). Sin commit ni release todavía.
  - Vista previa y grabación con una ventana muestran solo esa ventana (`getUserMedia` con el id de la ventana). La burbuja se dibuja encima en `startWindowCompositor` (`app.js`), con la cámara; si la burbuja cae fuera de la ventana se mete en su borde.
  - `stage-layout` (`main.js`) da el tamaño de la ventana en puntos y la posición de la burbuja dentro. Si Windows no da la posición de la ventana (`window-display`), `getStageLayout` supone que ocupa la pantalla.
  - Con pantalla entera no cambia: se graba la pantalla con la franja del teleprompter recortada, como antes.
  - Probado: vista previa con WhatsApp (solo la ventana, burbuja redonda dentro). Grabación de 5 s con WhatsApp: vídeo de 2862x1528, solo la ventana, con la burbuja en la esquina.
  - Pendiente: la cámara de la burbuja se abre dos veces (burbuja y grabación); en esta prueba funcionó.

- **Vista previa de la fuente con la burbuja y lista de ventanas** (Claude, 13/12/2026, pedido por el usuario). Sin commit ni release todavía.
  - En modos con pantalla, la vista previa muestra en directo la pantalla de la fuente elegida (`refreshStage` en `app.js`) con la burbuja encima, en su posición real. La burbuja se arrastra en la vista previa y guarda la posición con `set-bubble-offset` (`main.js`); `bubble-layout` da el tamaño de la pantalla y la posición.
  - La lista de fuentes se vuelve a leer al volver a la app y con el botón «Actualizar lista de ventanas». Se mantiene la fuente elegida, y se quitan la propia ventana y las ventanas sin nombre. Antes la lista se leía una sola vez al abrir la app, por eso no aparecían WhatsApp ni Claude.
  - Probado: la lista muestra WhatsApp y Claude; la vista previa muestra la pantalla en directo. No probada la burbuja en la vista previa, porque la cámara estaba ocupada por otra instancia de la app.

- **Versión 1.3.0: cortes, quitar silencios, exportación a 1080p y arreglos de la burbuja** (Claude, 13/12/2026, pedido por el usuario). Sin commit ni release todavía.
  - Ventana principal: se abre centrada, de hasta 1400x960 y sin maximizar, para que se vean todas las opciones (probado: sin scroll).
  - Burbuja: `thickFrame: false` y comprobación de tamaño para que no se deforme al mantener el ratón (probado con ratón real: sigue en 180 px). Sin grabar, el botón verde empieza la grabación (`bubble-start` → `start` en `onShortcut`).
  - Ventanas como fuente: Windows no dice en qué pantalla está una ventana. `window-display` (PowerShell + `GetWindowRect`) busca la pantalla de su centro y se graba esa pantalla, con la burbuja y el teleprompter. Probado.
  - Cortes del medio: `state.cuts` en `app.js`. Al exportar se unen los tramos con `trim`/`concat` en FFmpeg, y los efectos se recalculan con `mapTime`. Al reproducir se salta cada corte. Los comentarios no se recalculan.
  - Quitar silencios: `detect-silences` (`silencedetect`), umbral -30/-35/-40 dB, margen de 0,25 s, pide confirmación y añade los cortes a la lista.
  - Exportación: máximo 1080p (`scale=-2:'min(ih\,1080)'`).
  - Pruebas: silencios detectados en un clip de prueba; corte de 1,5 s en un vídeo de 6,31 s dio 4,81 s; tramo 1–4 s dio 3,00 s; salida 1920x1080.

- **Botón «Buscar actualizaciones» en Ajustes, versión 1.2.1** (Claude, 13/12/2026, pedido por el usuario). Llama a `check-updates` en `main.js`, que usa `autoUpdater.checkForUpdates()`. Si hay versión nueva, se descarga y se pregunta para reiniciar (o al terminar la grabación). En desarrollo solo muestra un aviso. La versión que se muestra sale de `package.json`. Sin commit ni release todavía; probado en desarrollo (texto y aviso), no en una instalación con versión nueva.

- **Versión 1.2.0 publicada como estable** (Claude, 13/12/2026, pedido por el usuario). Incluye: teleprompter a velocidad 2 y parado al inicio, con controles para pausar y parar la grabación desde él; prueba de la burbuja desde Grabar; encuadre automático de la cara en la burbuja (MediaPipe, modelo local en `src/renderer/vendor/`, que se queda fijo una vez centrado); arrastre de la burbuja durante la grabación (probado con ratón real); borrar un elemento de la biblioteca manda a la papelera todos sus archivos relacionados (original, exportaciones y `.raw`). Los equipos con 1.1.0 o posterior lo reciben por actualización automática. El equipo con 1.0.0 necesita instalar esta versión a mano.
- **Para otros agentes:** `vendor/` pesa unos 30 MB dentro del proyecto. No tocar ni borrar la carpeta sin revisar el encuadre automático.

- **Encuadre automático de la burbuja** (Claude, 13/12/2026, aprobado por el usuario). La burbuja detecta la cara con MediaPipe Face Detector (modelo `blaze_face_short_range`, local en `src/renderer/vendor/`, sin conexión) y recorta centrado en ella, con suavizado; sin cara durante 1,5 s vuelve al encuadre completo. Se quitaron los deslizadores de zoom y centrado, el IPC `set-bubble-frame` y `bubble-frame`. Dependencia nueva: `@mediapipe/tasks-vision`. Los archivos de `vendor/` pesan unos 30 MB en el proyecto. Probado: el detector carga en la burbuja; no se ha podido probar con cámara porque la app abierta la tenía ocupada. Sin commit.

- **Teleprompter y control de la grabación** (Claude, 13/12/2026, aprobado por el usuario). El teleprompter arranca siempre parado a velocidad 2, con botón «Empezar» (o la barra espaciadora). Desde él se puede pausar/continuar y parar la grabación (`teleprompter-command` en `main.js`, que reenvía a los atajos; `rec-state` avisa al teleprompter del estado). Prueba de burbuja desde la pestaña Grabar (`bubble-test`), con deslizadores de zoom y de centrado izquierda/derecha y arriba/abajo (`set-bubble-frame`, `bubble-frame`). El encuadre se guarda en `localStorage` (clave `tnl-bubble-frame`) y se pasa a la burbuja por la URL. Se corrigió que la cámara de la burbuja no se reproducía (faltaba `play()`). Centrado automático de la cara: no implementado (requiere un modelo de detección de caras). Archivos: `src/main.js`, `src/preload.js`, `src/renderer/app.js`, `src/renderer/index.html`, `src/renderer/overlay.html`, `src/renderer/teleprompter.html`, `src/renderer/styles.css`. Sin commit. Probado con un script de prueba automática (no fuera del proyecto): velocidad 2, arranque, pausa/continuar y parada desde el teleprompter, y prueba de burbuja. No probado: arrastre con ratón y el atajo Ctrl+Shift+S.

- **Grabación corregida y sin transcripción** (Claude, 13/12/2026, aprobado por el usuario). La protección de captura de Electron dejaba rectángulos negros en el vídeo, así que se quitó. Ahora: la ventana de TnextLoom se minimiza al empezar (atajos Ctrl+Shift+S parar y Ctrl+Shift+P pausar, y un botón de parar en la burbuja); el teleprompter va en una franja de 220 px abajo de la pantalla y la grabación recorta esa franja (lo hace `startCompositor` en `app.js`, con la misma altura que `TELEPROMPTER_STRIP_DIP` en `main.js`); la burbuja se dibuja en círculo en un lienzo y se arrastra desde `main.js` (`bubble-drag`); la burbuja no baja a la franja. Se quitó el ajuste de transcripción. Archivos: `src/main.js`, `src/preload.js`, `src/renderer/app.js`, `src/renderer/index.html`, `src/renderer/overlay.html`, `src/renderer/teleprompter.html`. Sin commit. Pendiente de prueba real.

- **Actualización automática y versión 1.1.0** (Claude, 13/12/2026, pedido por el usuario). `electron-updater` busca actualizaciones en GitHub Releases al arrancar (solo en la app instalada) y cada 6 h. Si hay una nueva, la descarga y pregunta si reiniciar; si hay una grabación en curso, pregunta al terminar. El instalador se llama `TnextLoom-Setup-<versión>.exe` (sin espacios, para que GitHub no lo renombre). Para publicar: `npx electron-builder --win --publish never`, y subir a una release estable `.exe`, `.exe.blockmap` y `latest.yml`. Las versiones anteriores a 1.1.0 no tienen este sistema y hay que instalar la 1.1.0 a mano una vez.

- **Grabación con burbuja y teleprompter, editor con efectos y exportación con FFmpeg** (Claude, 13/12/2026, aprobado por el usuario). Sin commit. Archivos: `src/main.js`, `src/preload.js`, `src/renderer/app.js`, `src/renderer/index.html`, `src/renderer/styles.css`, `src/renderer/overlay.html`, nuevo `src/renderer/teleprompter.html`, `package.json` (`asarUnpack`) y dependencia `ffmpeg-static`.
  - Causas de los fallos anteriores: la burbuja nunca se abría (`createOverlayWindow` recibía `display` vacío), la ventana no se podía arrastrar (ignoraba el ratón), la cámara no entraba en el vídeo, la cuenta atrás se grababa y el WebM no tenía duración (no se podía buscar).
  - Verificado: sintaxis de `main.js`, `preload.js` y `app.js`; exportación con FFmpeg de un vídeo de prueba (recorte, efecto visible solo entre 1 y 3 s, audio incluido); reparación de WebM con `-c copy`; la app arranca sin errores del proceso principal.
  - Sin probar: captura de pantalla con la ventana oculta y la burbuja sobre el escritorio real. Hay que hacer una grabación de prueba.

- **Referencia única** (Claude, 13/12/2026, pedido por el usuario): este archivo reúne todo lo necesario para continuar. El contenido técnico y de estado que estaba en `CLAUDE.md` se movió aquí; `CLAUDE.md` queda solo como puntero, porque Claude Code lo lee automáticamente.
- **AGENT_SYNC.md creado** (Claude, 13/12/2026, pedido por el usuario): mismo formato que los otros proyectos, adaptado a TnextLoom. Commit `02b806b`.
- **CLAUDE.md creado y subido** (Claude, 13/12/2026, pedido por el usuario): guía de estado y arquitectura. Commit `182c31a`.
- **Repo conectado y código subido** (Claude, 13/12/2026, pedido por el usuario): `.gitignore`, `git init` en esta carpeta, remoto `origin` y commit inicial `f8792c9` (14 archivos del código). Revisado antes: sin claves ni tokens.
- **Repo creado en GitHub** (Claude, 13/12/2026, pedido por el usuario): `viDDiv72/Videos-TnextLoom`, público, descripción «Videos TnextLoom». Vacío al crearlo.

---

## 8. Plantilla para anotar cambios

```
- **commit o vX.Y.Z** (agente, fecha): qué cambió y por qué. Archivos: ruta1, ruta2. Pendiente: …
```
