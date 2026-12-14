// Crea assets/icon.icns (macOS) a partir de los PNG que ya existen en assets/.
// No modifica ningún otro icono. Uso: node build-icns.js
const fs = require('fs');
const path = require('path');

const assetsDir = path.join(__dirname, 'assets');

// Cada entrada: tipo ICNS, archivo PNG de origen y su tamaño en píxeles.
const sources = [
  { type: 'ic08', file: 'icon-256.png', size: 256 },
  { type: 'ic09', file: 'icon-512.png', size: 512 }
];

function readPngSize(buf) {
  const sig = buf.slice(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') throw new Error('No es un PNG válido');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const chunks = sources.map(({ type, file, size }) => {
  const png = fs.readFileSync(path.join(assetsDir, file));
  const { width, height } = readPngSize(png);
  if (width !== size || height !== size) {
    throw new Error(`${file} debe ser ${size}x${size} y es ${width}x${height}`);
  }
  const header = Buffer.alloc(8);
  header.write(type, 0, 4, 'ascii');
  header.writeUInt32BE(png.length + 8, 4);
  return Buffer.concat([header, png]);
});

const body = Buffer.concat(chunks);
const fileHeader = Buffer.alloc(8);
fileHeader.write('icns', 0, 4, 'ascii');
fileHeader.writeUInt32BE(body.length + 8, 4);

fs.writeFileSync(path.join(assetsDir, 'icon.icns'), Buffer.concat([fileHeader, body]));
console.log('assets/icon.icns creado (256 y 512 px).');
