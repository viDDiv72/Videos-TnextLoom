# AGENT_SYNC.md — Coordinación de agentes en TnextLoom

**Propósito:** que varios agentes (Claude, ChatGPT/Codex y otros) trabajen en este proyecto sin pisarse y sepan siempre dónde continuar. **Léelo antes de cada cambio y anota el tuyo.**

El usuario habla en castellano y quiere respuestas en castellano, con lenguaje sencillo.

Para el detalle técnico (arquitectura, IPC, cómo ejecutar) lee también [CLAUDE.md](CLAUDE.md).

---

## 1. Reglas de coordinación

0. **Regla del usuario (la primera de todas):** antes de aplicar cualquier cambio (código, dependencias, GitHub, versiones), dile al usuario qué vas a cambiar y si se aplica o no, y **espera su visto bueno**. Nada se aplica en silencio. Cada cambio aplicado queda apuntado en este archivo. Mirar registros o comprobar estados no necesita permiso.
1. Antes de editar algo, anota en «Trabajo en curso» (sección 4) qué archivos vas a tocar y con qué agente. Al terminar, pásalo al historial (sección 6) con el commit resultante.
2. Nunca reviertas cambios que no son tuyos. Si algo no encaja, pregunta aquí o al usuario antes.
3. Antes de empezar: `git pull`, `git status` y leer este archivo. Si `git status` muestra cambios que no son tuyos, otro agente está trabajando: no los subas ni los borres.
4. Mensajes de commit con el formato del historial del repo (`git log --oneline`). Termina cada commit con la línea de atribución que indique el entorno.
5. No subas `node_modules/`, `dist/` ni `temp-user-data/` (ya están en `.gitignore`). No subas datos personales de grabaciones ni de la carpeta `Videos/TnextLoom`.
6. No cambies el `appId` (`com.tnextloom.app`) ni el `productName` sin avisar al usuario: cambiarlos hace que el instalador de Windows trate la app como otra.
7. No pongas claves, tokens ni contraseñas en archivos, URLs, registros ni mensajes.

---

## 2. Qué es TnextLoom

App de escritorio para **Windows** (y macOS como objetivo de build) hecha con **Electron 34**. Graba pantalla o ventana, cámara y micrófono; permite editar un poco y dejar comentarios sobre cada grabación.

- Interfaz y comentarios del código en **español**.
- Repositorio público: https://github.com/viDDiv72/Videos-TnextLoom (rama `main`).
- Carpeta local: `C:\Users\viD\Documents\Rea_Originalabs\Videos TNextLoom\TnextLoom` (esta carpeta es la raíz del repo).

Dispositivos: este PC con Windows 11.

---

## 3. Estructura

| Ruta | Qué es |
|------|--------|
| `package.json` | Scripts (`start`, `build:win`, `build:mac`) y configuración de electron-builder |
| `src/main.js` | Proceso principal: ventanas, overlay, IPC y archivos de grabaciones |
| `src/preload.js` | `contextBridge`: expone `window.tnextloom` al renderer |
| `src/renderer/app.js` | Lógica de la interfaz: grabar, biblioteca, editor, comentarios, ajustes |
| `src/renderer/index.html` | Pestañas: Grabar, Biblioteca, Editor, Ajustes |
| `src/renderer/overlay.html` | Ventana superpuesta: burbuja de cámara y barra de herramientas |
| `src/renderer/styles.css` | Estilos |
| `assets/` | Iconos (`icon.ico`, `icon.svg`, PNG). Falta `icon.icns` para macOS |
| `build-icon.js` | Genera los iconos |
| `CLAUDE.md` | Guía técnica y estado del proyecto |
| `AGENT_SYNC.md` | Este archivo: coordinación y trabajo en curso |

Fuera del repo (en `.gitignore`): `node_modules/`, `dist/` (instaladores), `temp-user-data/` (datos locales de Electron).

---

## 4. Trabajo en curso

*(Anota aquí antes de empezar: agente, fecha, archivos y qué haces.)*

**Estado a 13/12/2026 (lo deja Claude):**
- Repo creado y código subido. Rama `main`, commits `f8792c9` (código) y `182c31a` (CLAUDE.md).
- **Sin trabajo en curso.** No hay cambios sin commit.
- **Sin orden aprobado todavía.** Los pendientes de la sección 5 no tienen prioridad fijada por el usuario. Antes de empezar uno, pregunta al usuario cuál quiere (regla 0).

---

## 5. Dónde continuar (pendientes conocidos)

Estos son los huecos del código actual, ordenados por lo que más se nota para el usuario. **Ninguno está aprobado todavía:** pregunta antes de tocarlos.

1. **Recorte de grabaciones:** el botón «Aplicar recorte» solo muestra un aviso. Hace falta FFmpeg (no está en las dependencias) para cortar el archivo de verdad.
2. **Transcripción automática:** el ajuste `settings-autotranscribe` solo escribe un `console.log`. No hay transcripción.
3. **Cambiar carpeta de grabaciones:** el botón solo cambia el campo de texto. Hace falta guardar la ruta y usarla al arrancar (`recordingsDir` en `main.js` se fija al iniciar).
4. **Idioma:** el selector `settings-language` está deshabilitado.
5. **Icono de macOS:** falta `assets/icon.icns`, así que `npm run build:mac` fallará.
6. **Parámetro sin uso** en el handler `get-sources` de `main.js`: el primer argumento de `ipcMain.handle` es el evento, no las opciones. No rompe nada, pero conviene corregirlo.
7. **Pruebas y documentación:** no hay tests automáticos, ni lint, ni README para usuarios.

Cuando el usuario apruebe uno, anota aquí qué se hizo y muévelo al historial.

---

## 6. Cosas que hay que saber

**Ejecutar y compilar**
```powershell
cd "C:\Users\viD\Documents\Rea_Originalabs\Videos TNextLoom\TnextLoom"
npm install
npm start          # Electron en modo desarrollo
npm run build:win  # instalador NSIS en dist/
```

**Seguridad**
- `nodeIntegration: false` y `contextIsolation: true`. No los cambies.
- Cada canal IPC nuevo va en dos sitios: `ipcMain.handle` en `main.js` y un método en `preload.js`.

**Dónde se guardan las grabaciones**
- `app.getPath('videos')/TnextLoom`: archivos `TnextLoom-<fecha>.webm` y, al lado, `<nombre>.comments.json` con los comentarios.
- Estos archivos son personales. Nunca los subas al repo.

**GitHub**
- Si `git push` o `gh` dan 403 o «Resource not accessible», quita la variable `GH_TOKEN` del entorno (`Remove-Item Env:GH_TOKEN`) o ejecuta el comando con `GH_TOKEN=`. Así se usa la cuenta del keyring (`viDDiv72`), que tiene el permiso `repo`. Ese permiso no lo tiene el token de `GH_TOKEN`.

---

## 7. Historial (lo último arriba)

- **AGENT_SYNC.md creado** (Claude, 13/12/2026, pedido por el usuario): mismo formato que los otros proyectos, adaptado a TnextLoom. Archivo: `AGENT_SYNC.md`.
- **CLAUDE.md creado y subido** (Claude, 13/12/2026, pedido por el usuario): guía de estado y arquitectura para agentes. Commit `182c31a`.
- **Repo conectado y código subido** (Claude, 13/12/2026, pedido por el usuario): `.gitignore` (excluye `node_modules/`, `dist/`, `temp-user-data/`, logs), `git init` en esta carpeta, remoto `origin` y commit inicial `f8792c9` (14 archivos del código). Revisado antes: sin claves ni tokens en el código.
- **Repo creado en GitHub** (Claude, 13/12/2026, pedido por el usuario): `viDDiv72/Videos-TnextLoom`, público, descripción «Videos TnextLoom». Vacío al crearlo.

---

## 8. Plantilla para anotar cambios

```
- **vX.Y.Z o commit** (agente, fecha): qué cambió y por qué. Archivos: ruta1, ruta2. Pendiente: …
```
