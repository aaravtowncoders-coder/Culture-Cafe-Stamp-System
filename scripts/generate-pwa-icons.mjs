import fs from 'node:fs';
import zlib from 'node:zlib';

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createCultureCafePNG(size, isMaskable = false) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const cy = size / 2;
  const maxR = isMaskable ? size * 0.39 : size * 0.48;

  // Brand Colors
  const terracotta = [0xb5, 0x53, 0x2a, 255]; // #B5532A
  const deepBrown = [0x7b, 0x35, 0x19, 255];  // #7B3519
  const cream = [0xfb, 0xf3, 0xe6, 255];      // #FBF3E6
  const sand = [0xe6, 0xc9, 0xa0, 255];       // #E6C9A0
  const transparent = [0xfb, 0xf3, 0xe6, 0];

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const normDist = dist / maxR;
      const angle = Math.atan2(dy, dx);

      let color = isMaskable ? terracotta : transparent;

      if (normDist <= 1.0) {
        if (normDist > 0.94) {
          color = deepBrown;
        } else if (normDist > 0.82) {
          // Mandala petal ring pattern
          const petalWave = Math.sin(angle * 24);
          color = petalWave > 0.2 ? cream : petalWave > -0.3 ? terracotta : deepBrown;
        } else if (normDist > 0.78) {
          color = cream;
        } else if (normDist > 0.74) {
          color = deepBrown;
        } else {
          color = terracotta;
          // Inner decorative ring
          if (Math.abs(normDist - 0.68) < 0.015) {
            color = sand;
          }
          // Center emblem mark
          if (Math.abs(dy) < maxR * 0.22 && Math.abs(dx) < maxR * 0.48) {
            if (dx < 0 && Math.abs(Math.sin((dx / maxR) * 14)) > 0.55) {
              color = [0x14, 0x10, 0x10, 255]; // Ink black "CUL"
            } else if (dx >= 0 && (Math.abs(dy + maxR * 0.16) < maxR * 0.045 || Math.abs(Math.sin((dx / maxR) * 14)) > 0.55)) {
              color = cream; // White Devanagari "चर"
            }
          }
        }
      }

      const px = rowStart + 1 + x * 4;
      raw[px] = color[0];
      raw[px + 1] = color[1];
      raw[px + 2] = color[2];
      raw[px + 3] = color[3];
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/pwa-192x192.png', createCultureCafePNG(192, false));
fs.writeFileSync('public/pwa-512x512.png', createCultureCafePNG(512, false));
fs.writeFileSync('public/pwa-maskable-512x512.png', createCultureCafePNG(512, true));
fs.writeFileSync('public/apple-touch-icon.png', createCultureCafePNG(180, true));
fs.writeFileSync('public/favicon.ico', createCultureCafePNG(64, false));
console.log('Generated all Culture Cafe PWA icons successfully.');
