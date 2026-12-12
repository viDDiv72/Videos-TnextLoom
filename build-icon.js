// Genera iconos .ico/.icns/.png para TnextLoom (SVG -> PNG -> ICO/ICNS)
const fs = require('fs');
const path = require('path');

const assetsDir = path.join(__dirname, 'assets');
if (!fs.existsSync(assetsDir)) fs.mkdirSync(assetsDir, { recursive: true });

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<rect width="512" height="512" rx="112" fill="#6366f1"/>
<circle cx="256" cy="256" r="150" fill="none" stroke="#ffffff" stroke-width="24"/>
<path d="M215 175 L330 256 L215 337 Z" fill="#ffffff"/>
</svg>`;

fs.writeFileSync(path.join(assetsDir, 'icon.svg'), svg);
console.log('icon.svg creado.');

/*
  Create a proper ICO file with 256x256 resolution
  ICO format: https://en.wikipedia.org/wiki/ICO_(file_format)
*/

// Create 256x256 PNG first (embedded in ICO)
function createPNG(width, height) {
  // Simple PNG with our icon design
  // We'll use a canvas-like approach - create a minimal valid PNG
  const canvas = [];

  // Create PNG header
  const header = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

  // IHDR chunk
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);   // width
  ihdrData.writeUInt32BE(height, 4);  // height
  ihdrData[8] = 8;                    // bit depth
  ihdrData[9] = 6;                    // color type (RGBA)
  ihdrData[10] = 0;                   // compression
  ihdrData[11] = 0;                   // filter
  ihdrData[12] = 0;                   // interlace

  const ihdr = createChunk('IHDR', ihdrData);

  // IDAT chunk - simple solid color for now (we'll improve)
  const idatData = createImageData(width, height);
  const idat = createChunk('IDAT', idatData);

  // IEND chunk
  const iend = createChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([header, ihdr, idat, iend]);
}

function createChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type);
  const crc = Buffer.alloc(4);
  const crcInput = Buffer.concat([typeBuf, data]);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  const table = [];
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c;
  }
  for (let i = 0; i < buf.length; i++) {
    crc = table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createImageData(width, height) {
  // Create a simple gradient icon with the TnextLoom design
  const pixels = [];
  for (let y = 0; y < height; y++) {
    pixels.push(0); // filter type
    for (let x = 0; x < width; x++) {
      const cx = x - width/2;
      const cy = y - height/2;
      const dist = Math.sqrt(cx*cx + cy*cy);

      let r, g, b, a;

      // Rounded rect background
      const rx = Math.abs(cx);
      const ry = Math.abs(cy);
      const corner = width * 0.22; // 112/512
      const inCorner = rx > width/2 - corner && ry > height/2 - corner;
      const cornerDist = inCorner ? Math.sqrt((rx - (width/2 - corner))**2 + (ry - (height/2 - corner))**2) : 0;
      const inRoundedRect = !inCorner || cornerDist <= corner;

      if (inRoundedRect) {
        // Main background color #6366f1 (indigo)
        r = 0x63; g = 0x66; b = 0xf1; a = 255;

        // Draw circle ring
        if (dist > 140 && dist < 160) {
          r = 0xFF; g = 0xFF; b = 0xFF; a = 255;
        }

        // Draw play triangle
        // Triangle points: left-middle, right-top, right-bottom
        const tx = cx * 512 / width;
        const ty = cy * 512 / height;
        // Triangle roughly: (-40, -80) to (75, 0) to (-40, 80) in 512 coords
        // Center at (0,0) in 512 coords, scaled to width
        const px = tx + width/2 * (512/width - 1); // adjust
        const py = ty + height/2 * (512/height - 1);

        // Simple triangle check
        const triCx = 0;
        const triCy = 0;
        const triScale = width / 512;

        // Barycentric triangle test
        const p1x = -40 * triScale, p1y = -80 * triScale;
        const p2x = 75 * triScale, p2y = 0;
        const p3x = -40 * triScale, p3y = 80 * triScale;

        function pointInTriangle(px, py, x1, y1, x2, y2, x3, y3) {
          const denom = ((y2 - y3)*(x1 - x3) + (x3 - x2)*(y1 - y3));
          if (denom === 0) return false;
          const a = ((y2 - y3)*(px - x3) + (x3 - x2)*(py - y3)) / denom;
          const b = ((y3 - y1)*(px - x3) + (x1 - x3)*(py - y3)) / denom;
          const c = 1 - a - b;
          return a >= 0 && b >= 0 && c >= 0;
        }

        if (pointInTriangle(cx, cy, p1x, p1y, p2x, p2y, p3x, p3y)) {
          r = 0xFF; g = 0xFF; b = 0xFF; a = 255;
        }
      } else {
        r = 0; g = 0; b = 0; a = 0;
      }

      pixels.push(r, g, b, a);
    }
  }

  // Compress with zlib
  const zlib = require('zlib');
  const rawData = Buffer.from(pixels);
  return zlib.deflateSync(rawData);
}

// For now, let's create a simpler approach - use an external tool or create basic ICO
// Let's create a simple 256x256 BMP and embed in ICO

function createICO() {
  const sizes = [256, 128, 64, 48, 32, 16];
  const images = [];

  for (const size of sizes) {
    const png = createPNG(size, size);
    images.push({ size, png });
  }

  // ICO header
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);      // reserved
  header.writeUInt16LE(1, 2);      // type (1 = ICO)
  header.writeUInt16LE(images.length, 4); // count

  // Directory entries
  let offset = 6 + images.length * 16;
  const entries = [];
  for (const img of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(img.size === 256 ? 0 : img.size, 0);  // width (0 = 256)
    entry.writeUInt8(img.size === 256 ? 0 : img.size, 1);  // height (0 = 256)
    entry.writeUInt8(0, 2);       // color count
    entry.writeUInt8(0, 3);       // reserved
    entry.writeUInt16LE(1, 4);    // planes
    entry.writeUInt16LE(32, 6);   // bit count
    entry.writeUInt32LE(img.png.length, 8); // size
    entry.writeUInt32LE(offset, 12); // offset
    entries.push(entry);
    offset += img.png.length;
  }

  const ico = Buffer.concat([header, ...entries, ...images.map(i => i.png)]);
  return ico;
}

try {
  const ico = createICO();
  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), ico);
  console.log('icon.ico creado con múltiples resoluciones (256, 128, 64, 48, 32, 16)');
} catch (err) {
  console.error('Error creando icon.ico:', err.message);
  // Fallback: create a minimal ICO manually
  console.log('Intentando método alternativo...');

  // Create a minimal valid ICO with just 256x256
  const png256 = createPNG(256, 256);
  const header = Buffer.from([0, 0, 1, 0, 1, 0]); // reserved, type=1, count=1
  const entry = Buffer.alloc(16);
  entry.writeUInt8(0, 0); entry.writeUInt8(0, 1); // 256x256
  entry.writeUInt8(0, 2); entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png256.length, 8);
  entry.writeUInt32LE(22, 12); // offset after header (6) + entry (16) = 22
  const ico = Buffer.concat([header, entry, png256]);
  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), ico);
  console.log('icon.ico creado (fallback 256x256)');
}

// Also create PNG versions for macOS
const png256 = createPNG(256, 256);
fs.writeFileSync(path.join(assetsDir, 'icon-256.png'), png256);

const png512 = createPNG(512, 512);
fs.writeFileSync(path.join(assetsDir, 'icon-512.png'), png512);

console.log('Iconos generados exitosamente');