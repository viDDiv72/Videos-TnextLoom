# Checklist de pruebas de TnextLoom en macOS

Sirve para probar la versión de macOS (DMG o ZIP) en un Mac real. Marca cada punto como **OK**, **FALLA** o **NO APLICA**, y anota lo que veas al lado. Cuando termines, pasa el resultado al agente que trabaje en el proyecto (ver `AGENT_SYNC.md`).

Ningún punto de esta lista se ha probado todavía en un Mac. Los puntos marcados con ⚠️ son los que más riesgo tienen.

---

## 0. Antes de empezar

- [ ] Anota el **modelo y el chip**: menú  → *Acerca de este Mac*. Si dice «Chip Apple M…», usa el DMG **arm64**. Si dice «Procesador Intel», usa el **x64**.
- [ ] Anota la **versión de macOS** (*Acerca de este Mac*).
- [ ] Anota la **versión de TnextLoom** que vas a probar (ej. 1.4.1).
- [ ] Ten a mano una cámara y un micrófono (los del Mac valen).
- [ ] Descarga el DMG del flujo *Compilar para macOS* de GitHub Actions (artefacto `TnextLoom-macOS`), o el que te pasen.

---

## 1. Instalación y primer arranque

- [ ] Abre el DMG y arrastra **TnextLoom** a **Aplicaciones**.
- [ ] Abre TnextLoom desde Aplicaciones. **Es esperado que macOS la bloquee**, porque no está firmada. Si aparece «no se puede abrir»:
  - Haz clic derecho sobre la app → **Abrir** → **Abrir**, o
  - Ajustes del Sistema → **Privacidad y seguridad** → baja hasta el aviso de TnextLoom → **Abrir de todos modos**, o
  - En Terminal (solo si lo anterior no funciona):
    ```bash
    xattr -dr com.apple.quarantine /Applications/TnextLoom.app
    ```
- [ ] La ventana principal se abre con el icono correcto en el Dock (el de TnextLoom, no el genérico de Electron).
- [ ] Ajustes → muestra la versión correcta.

---

## 2. Permisos de macOS

La app pide tres permisos. Revísalos en **Ajustes del Sistema → Privacidad y seguridad**.

- [ ] **Cámara:** al abrir la vista previa, macOS pregunta si TnextLoom puede usar la cámara. Acepta. La vista previa muestra la imagen.
- [ ] **Micrófono:** al elegir micrófono, macOS pregunta. Acepta. El indicador de nivel se mueve al hablar.
- [ ] **Grabación de pantalla:** al grabar la pantalla, macOS pide este permiso. Concédelo. ⚠️ **Normalmente hay que cerrar y volver a abrir TnextLoom** para que el permiso surta efecto. Anota si hizo falta.
- [ ] Si denegaste un permiso, la app no se rompe: muestra un error o no graba ese dispositivo. Anota qué pasa.

---

## 3. Grabación de pantalla completa

- [ ] En **Fuente**, aparece al menos una pantalla. Pulsa **Actualizar** y sigue apareciendo.
- [ ] Con la cuenta regresiva activada, al pulsar grabar aparece la cuenta atrás en pantalla.
- [ ] Graba 30 segundos hablando y moviendo algo en pantalla. El temporizador avanza.
- [ ] **Pausa** y **Reanudar** funcionan. El tiempo no sigue contando en pausa.
- [ ] **Detener** guarda la grabación y pasa a la Biblioteca (o aparece en la lista).
- [ ] El archivo está en `~/Movies/TnextLoom/` (carpeta **Películas** → **TnextLoom** en Finder). Se llama `TnextLoom-<fecha>.webm`.
- [ ] El vídeo se reproduce en el editor **con sonido** del micrófono y con imagen completa.
- [ ] **Cancelar** durante una grabación no guarda nada.

---

## 4. Cámara y burbuja

- [ ] Con cámara activada, aparece la **burbuja** redonda sobre la pantalla elegida.
- [ ] La burbuja se puede arrastrar, y su tamaño cambia (si hay control para ello).
- [ ] La burbuja **sale en la grabación** de pantalla completa.
- [ ] El botón de prueba de la burbuja (`btn-bubble-test`) muestra la burbuja.
- [ ] Al detener la grabación, la burbuja desaparece.
- [ ] Modo de fondo de la burbuja (`bubble-bg-mode`): el cambio se ve en la burbuja.

---

## 5. Grabación de ventana ⚠️

Este es el punto más incierto. La posición de la ventana se lee con `osascript` en `src/main.js` (`getWindowRectMac`) y **no se ha probado**.

- [ ] En **Fuente**, aparecen las ventanas abiertas (con miniatura).
- [ ] Elige una ventana (por ejemplo, Safari en una página) y graba 20 segundos. Anota **qué se graba**: solo la ventana, toda la pantalla, o nada.
- [ ] La burbuja aparece **dentro de la ventana** grabada (o al menos sobre ella). Anota dónde cae.
- [ ] El **teleprompter** se abre en la misma pantalla que la ventana.
- [ ] Mueve la ventana a otra pantalla (si tienes dos) y graba: ¿se sigue la ventana o no?
- [ ] Minimiza la ventana a mitad de grabación: anota qué pasa.
- [ ] Si la ventana no se encuentra, la app **no debe romperse**. Anota el mensaje de error.

Para ver errores de esta parte: abre la app **Consola**, busca `TnextLoom` y `osascript`.

---

## 6. Teleprompter

- [ ] El teleprompter se abre desde la pestaña Grabar y muestra el texto.
- [ ] Los controles del teleprompter funcionan (velocidad, tamaño de letra, pausa, si los hay).
- [ ] **No aparece en la grabación** (la ventana está protegida con `setContentProtection`). ⚠️ En macOS esta protección funciona de otra forma: comprueba que no sale en el vídeo.
- [ ] Al detener la grabación, el teleprompter se cierra.

---

## 7. Editor y exportación

- [ ] Abre una grabación en el editor. La línea de tiempo responde al clic.
- [ ] **Recorte:** marca inicio y fin, y prueba **Reiniciar recorte**.
- [ ] **Silencios:** pulsa **Buscar silencios** y comprueba que encuentra los silencios del audio.
- [ ] **Efectos:** añade un texto y un dibujo; se ven en la reproducción.
- [ ] **Deshacer** revierte el último cambio.
- [ ] **Exportar** (1080p si está disponible) crea un archivo `…-editado.mp4` en la misma carpeta.
- [ ] ⚠️ El `.mp4` **se reproduce** en QuickTime y en el editor. El recorte y los efectos están dentro del vídeo.
- [ ] La exportación funciona en el Mac: si falla con un error de FFmpeg, anota el mensaje. Esto sirve para confirmar que el FFmpeg de la arquitectura es el correcto (arm64 o x64).
- [ ] Los **comentarios** se guardan y se ven al volver a abrir la grabación.

---

## 8. Biblioteca y archivos

- [ ] La Biblioteca lista las grabaciones con fecha y tamaño. **Refrescar** las actualiza.
- [ ] **Mostrar en carpeta** abre Finder en la carpeta correcta.
- [ ] **Borrar** envía el archivo a la **Papelera** de macOS (no lo borra del todo). Comprueba la Papelera.
- [ ] Los nombres con espacios o acentos funcionan (ej. una grabación con «Prueba ñandú»).

---

## 9. Ajustes

- [ ] **Carpeta de grabaciones:** el botón muestra la carpeta actual. Recuerda que cambiarla **no se guarda** (pendiente conocido).
- [ ] **Abrir carpeta** abre Finder.
- [ ] **Buscar actualizaciones:** se comprueba si hay una versión nueva. Como la app no está firmada, ⚠️ la instalación automática **no se espera que funcione**. Anota qué muestra.

---

## 10. Ventanas, Dock y cierre

- [ ] Al cerrar la ventana roja (✕), la app **sigue abierta en el Dock** (comportamiento de macOS).
- [ ] Al pulsar el icono del Dock, se vuelve a abrir la ventana principal.
- [ ] **Cmd+Q** cierra la app del todo. No quedan ventanas (burbuja, teleprompter) abiertas.
- [ ] Al cerrar la app durante una grabación, anota si la grabación se guarda o se pierde.

---

## 11. Arquitectura

- [ ] Si probaste el DMG **arm64**: la app abre y graba sin avisos de Rosetta.
- [ ] Si probaste el DMG **x64** (Intel o Apple Silicon con Rosetta): la app abre y **la exportación funciona** (FFmpeg x64).

---

## Qué reportar si algo falla

Para cada fallo, anota:
1. El número del punto de esta lista (ej. 5.3).
2. Lo que hiciste, paso a paso.
3. Lo que esperabas y lo que pasó.
4. Modelo y chip, versión de macOS, versión de TnextLoom y si era arm64 o x64.
5. Si hay error: el texto exacto o una captura. En la app **Consola**, busca `TnextLoom` y copia las líneas de error.
