'use strict';

const { QrCode } = require('./qrcodegen.js');
const { deflateSync } = require('zlib');

function chunk(type, payload) {
  const output = Buffer.alloc(payload.length + 12);
  output.writeUInt32BE(payload.length, 0);
  output.write(type, 4, 4, 'ascii');
  payload.copy(output, 8);
  let crc = 0xffffffff;
  for (const byte of output.slice(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  output.writeUInt32BE((~crc) >>> 0, output.length - 4);
  return output;
}

function qrPng(text, maxPx) {
  const qr = text ? QrCode.encodeText(text, QrCode.Ecc.MEDIUM) : null;
  const modules = qr ? qr.size + 8 : 1;
  const scale = Math.floor(maxPx / modules);
  if (!Number.isSafeInteger(maxPx) || scale < 1 || maxPx > 2048) throw RangeError('Invalid QR size');
  const size = modules * scale;
  const stride = size + 1;
  const pixels = Buffer.alloc(stride * size, 255);
  for (let y = 0; y < size; y++) {
    const row = y * stride;
    pixels[row] = 0;
    if (!qr) continue;
    const my = Math.floor(y / scale) - 4;
    for (let mx = 0; mx < qr.size; mx++) {
      if (qr.getModule(mx, my)) {
        const start = row + 1 + (mx + 4) * scale;
        pixels.fill(0, start, start + scale);
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
  return { png, size };
}

module.exports = { qrPng };
