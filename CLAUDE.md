# TnextLoom — guía de estado del proyecto

Este archivo es para cualquier agente (Claude Code u otro) que trabaje en este repo. Úsalo para saber en qué punto está el proyecto. **Actualízalo cuando cambie algo importante** (ver al final).

Para coordinar el trabajo entre agentes (qué está en curso, dónde continuar y el historial) lee primero [AGENT_SYNC.md](AGENT_SYNC.md).

Última actualización: 2026-12-13

## Qué es

TnextLoom es una app de escritorio para **Windows (y macOS como objetivo de build)** hecha con **Electron 34**. Sirve para:

- Grabar pantalla (pantalla completa o ventana), cámara y audio del micrófono.
- Cuenta regresiva antes de grabar, pausa/reanudar y cancelar.
- Burbuja de cámara y barra de herramientas superpuestas en pantalla (ventana overlay transparente).
- Biblioteca de grabaciones, con borrado a la papelera.
- Editor básico: anotaciones sobre el video, marcas de recorte y comentarios por grabación.
- Ajustes: carpeta de grabaciones.

La interfaz está en **español**. Los mensajes al usuario y los comentarios del código también van en español.

## Repositorio

- GitHub: https://github.com/viDDiv72/Videos-TnextLoom (público)
- Rama principal: `main`
- Carpeta local: `C:\Users\viD\Documents\Rea_Originalabs\Videos TNextLoom\TnextLoom`
- La raíz del repo es esta carpeta (`TnextLoom/`). La carpeta padre `Videos TNextLoom/` no es parte del repo.
- Commit inicial: `f8792c9` ("Initial commit: TnextLoom app").

## Estructura

```
package.json          Scripts, config de electron-builder (appId com.tnextloom.app)
build-icon.js         Script que genera los iconos
assets/               icon.ico, icon.svg, icon-256.png, icon-512.png
src/
  main.js             Proceso principal: ventanas, IPC, sistema de archivos
  preload.js          contextBridge: expone window.tnextloom al renderer
  renderer/
    index.html        Interfaz principal (pestañas: Grabar, Biblioteca, Editor, Ajustes)
    app.js            Lógica del renderer (~680 líneas)
    styles.css
    overlay.html      Ventana superpuesta (burbuja de cámara, barra de herramientas)
```

Excluidos del repo por `.gitignore`: `node_modules/`, `dist/` (instaladores), `temp-user-data/` (datos locales de Electron).

## Arquitectura

- **Seguridad:** `nodeIntegration: false`, `contextIsolation: true`. El renderer solo accede a `window.tnextloom`, definido en `preload.js`. No añadas `nodeIntegration` ni expongas `ipcRenderer` completo.
- **IPC:** cada canal nuevo va en dos sitios: `ipcMain.handle(...)` en `main.js` y un método en `contextBridge` de `preload.js`. Después úsalo desde `app.js` como `window.tnextloom.<metodo>()`.
- **Carpeta de grabaciones:** `app.getPath('videos')/TnextLoom`, creada al arrancar. Los archivos son `TnextLoom-<fecha>.webm`. Los comentarios van en `<nombre>.comments.json` junto al video.
- **Captura:** `desktopCapturer` para las fuentes de pantalla/ventana, `getUserMedia` para cámara y micrófono, y `MediaRecorder` con WebM. Se combinan los streams en `app.js`.
- **Overlay:** `createOverlayWindow` en `main.js` abre una ventana transparente, siempre encima y que ignora el ratón. Se abre con `recording-started` y se cierra con `recording-stopped`.

## Cómo ejecutar y compilar

```powershell
cd "C:\Users\viD\Documents\Rea_Originalabs\Videos TNextLoom\TnextLoom"
npm install
npm start          # ejecuta Electron en modo desarrollo
npm run build:win  # genera el instalador NSIS en dist/
```

`npm run build` compila para Windows y macOS. Para macOS falta `assets/icon.icns` (ver pendientes).

## Estado actual

### Funciona (implementado)
- Grabación de pantalla/ventana con cámara y micrófono, con selección de dispositivos.
- Vista previa de cámara y nivel de micrófono.
- Cuenta regresiva, temporizador, pausa, reanudar y cancelar.
- Overlay de cámara y barra de herramientas sobre la pantalla grabada.
- Biblioteca: listar, abrir, borrar a la papelera y mostrar en carpeta.
- Editor: reproducir, anotar sobre el video (con color) y limpiar anotaciones.
- Comentarios por grabación, guardados en JSON.
- Compilación de instalador Windows 1.0.0 (verificada localmente; el `.exe` no está en el repo).

### Solo visual o incompleto (no implementado de verdad)
- **Recorte (trim):** la UI marca inicio y fin, pero "Aplicar recorte" solo muestra un `alert`. No modifica el archivo. Está previsto usar FFmpeg, que aún no está en las dependencias.
- **Transcripción automática:** el ajuste `settings-autotranscribe` solo escribe un `console.log`. No hay transcripción.
- **Idioma:** el selector `settings-language` está deshabilitado. Solo hay español.
- **Cambiar carpeta de grabaciones:** `btn-change-folder` solo cambia el campo de texto. No se guarda, y la ruta solo se fija al arrancar. Hace falta una opción persistente y que la app la use al iniciar.

### Pendientes conocidos
- Falta `assets/icon.icns`, así que el build de macOS fallará hasta que exista.
- En `main.js`, el handler `get-sources` recibe `(opts)`, pero el primer argumento de `ipcMain.handle` es el evento. El parámetro no se usa, así que no rompe nada, pero conviene corregirlo.
- No hay tests automáticos ni script de lint.
- No hay README para usuarios.

## Convenciones para agentes

- Haz cambios pequeños y verifícalos con `npm start` antes de dar algo por terminado.
- No subas `node_modules/`, `dist/` ni `temp-user-data/`.
- Mensajes de commit en español o inglés, pero sé consistente con el historial.
- No pongas claves ni tokens en el código. Si hace falta una API externa, usa variables de entorno.

## Cómo mantener este archivo

Actualiza este documento cuando:
- Se implemente o se elimine una funcionalidad de la sección "Estado actual".
- Cambie la arquitectura (nuevos canales IPC, nuevas ventanas, nuevas dependencias).
- Se haga un commit o release importante (anota la fecha y el hash).

Mueve los puntos de "Pendientes" a "Funciona" cuando estén resueltos, y pon la fecha de la última actualización arriba.
