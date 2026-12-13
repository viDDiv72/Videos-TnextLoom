# AGENT_SYNC.md — Referencia única para agentes en TnextLoom

**Propósito:** este es el único archivo de referencia. Cualquier agente (Claude, ChatGPT/Codex u otro) lo lee antes de tocar el proyecto para saber **qué hay, qué funciona, qué falta y por dónde continuar**. **Léelo antes de cada cambio y anota el tuyo.**

El usuario habla en castellano y quiere respuestas en castellano, con lenguaje sencillo.

Última actualización: 13/12/2026.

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
- Burbuja de cámara y barra de herramientas superpuestas en la pantalla (ventana overlay transparente).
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
| `src/renderer/app.js` | Lógica de la interfaz (~680 líneas): grabar, biblioteca, editor, comentarios, ajustes |
| `src/renderer/index.html` | Pestañas: Grabar, Biblioteca, Editor, Ajustes |
| `src/renderer/overlay.html` | Ventana superpuesta: burbuja de cámara y barra de herramientas |
| `src/renderer/styles.css` | Estilos |
| `assets/` | Iconos (`icon.ico`, `icon.svg`, PNG). Falta `icon.icns` para macOS |
| `build-icon.js` | Genera los iconos |
| `.gitignore` | Excluye `node_modules/`, `dist/`, `temp-user-data/`, logs |

**Reglas técnicas:**
- **Seguridad:** `nodeIntegration: false` y `contextIsolation: true`. El renderer solo accede a `window.tnextloom`. No los cambies ni expongas `ipcRenderer` completo.
- **IPC:** cada canal nuevo va en dos sitios: `ipcMain.handle(...)` en `main.js` y un método en `preload.js`. Desde `app.js` se usa como `window.tnextloom.<metodo>()`.
- **Grabaciones:** se guardan en `app.getPath('videos')/TnextLoom`, carpeta que se crea al arrancar. Los archivos son `TnextLoom-<fecha>.webm`, y los comentarios van en `<nombre>.comments.json` junto al video. Son datos personales: nunca los subas al repo.
- **Captura:** `desktopCapturer` para pantallas y ventanas, `getUserMedia` para cámara y micrófono, y `MediaRecorder` con WebM. Los streams se combinan en `app.js`.
- **Overlay:** `createOverlayWindow` en `main.js` abre una ventana transparente, siempre encima, que ignora el ratón. Se abre con `recording-started` y se cierra con `recording-stopped`.

---

## 4. Trabajo en curso

*(Anota aquí antes de empezar: agente, fecha, archivos y qué haces.)*

- **Sin trabajo en curso.** No hay cambios sin commit.
- **Sin orden aprobado.** Los pendientes de la sección 5 no tienen prioridad fijada por el usuario. Pregunta cuál quiere antes de empezar (regla 0).

---

## 5. Dónde continuar (pendientes)

Huecos del código actual. **Ninguno está aprobado todavía:** pregunta antes de tocarlos.

1. **Recorte de grabaciones (no implementado):** «Aplicar recorte» solo muestra un aviso y no modifica el archivo. Hace falta FFmpeg, que no está en las dependencias.
2. **Transcripción automática (no implementado):** el ajuste `settings-autotranscribe` solo escribe un `console.log`.
3. **Cambiar carpeta de grabaciones (incompleto):** el botón solo cambia el campo de texto. Hace falta guardar la ruta y usarla al arrancar (`recordingsDir` en `main.js` se fija al iniciar).
4. **Idioma (incompleto):** el selector `settings-language` está deshabilitado. Solo hay español.
5. **Icono de macOS:** falta `assets/icon.icns`, así que `npm run build:mac` fallará.
6. **Parámetro sin uso:** en `main.js`, el handler `get-sources` recibe `(opts)`, pero el primer argumento de `ipcMain.handle` es el evento. No rompe nada; conviene corregirlo.
7. **Calidad:** no hay tests automáticos, ni lint, ni README para usuarios.

Cuando el usuario apruebe uno, muévelo a la sección 4 mientras se trabaja y, al terminar, al historial. Si se cambia algo de esta lista, actualiza esta sección.

---

## 6. Cosas que hay que saber

**Ejecutar y compilar**
```powershell
cd "C:\Users\viD\Documents\Rea_Originalabs\Videos TNextLoom\TnextLoom"
npm install
npm start          # Electron en modo desarrollo
npm run build:win  # instalador NSIS en dist/
```
`npm run build` compila Windows y macOS, pero el de macOS falla sin `icon.icns`.

**Estado de la última compilación:** existe un instalador local `TnextLoom Setup 1.0.0.exe` en `dist/` (no está en el repo).

**GitHub**
- Si `git push` o `gh` dan 403 o «Resource not accessible», quita la variable `GH_TOKEN` (`Remove-Item Env:GH_TOKEN`) o ejecuta el comando con `GH_TOKEN=`. Así se usa la cuenta del keyring (`viDDiv72`), que tiene el permiso `repo`. El token de `GH_TOKEN` no lo tiene.
- Nunca pongas tokens en archivos, URLs ni mensajes.

**Convenciones de código**
- Haz cambios pequeños y verifícalos con `npm start` antes de dar algo por terminado.
- No hay tests: la verificación es manual, así que dilo en tu informe.

---

## 7. Historial (lo último arriba)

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
