'use strict';

// Recognize the dark navigation card before reusing other parts of that screen.
function textLines(image) {
  const { rgba, width, height } = image;
  const background = new Uint8Array(width * height);
  const foreground = new Uint8Array(width * height);
  for (let i = 0; i < background.length; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const hi = Math.max(r, g, b);
    const lo = Math.min(r, g, b);
    background[i] = g <= 38 && b >= g && hi <= 83;
    foreground[i] = lo;
  }

  // Ignore the map and sidebar beside the dark turn card before tracing rows.
  let leftEdge = 0, rightEdge = width;
  {
    let longest = 0, start = 0, length = 0;
    for (let x = 0; x < width; x++) {
      let fill = 0;
      for (let y = 0; y < height; y++) fill += background[y * width + x];
      if (fill >= height * 0.36) {
        if (!length) start = x;
        length++;
        if (length > longest) {
          longest = length;
          leftEdge = start;
          rightEdge = x + 1;
        }
      } else {
        length = 0;
      }
    }
    if (longest < width * 0.35) return [];
    const margin = Math.ceil(longest * 0.04);
    leftEdge += margin;
    rightEdge -= margin;
  }

  const minHeight = Math.max(3, Math.ceil(height * 0.075));
  const rows = [];
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = leftEdge; x < rightEdge; x++) {
      if (foreground[y * width + x] >= 165) count++;
    }
    rows.push(count >= Math.max(3, width * 0.018));
  }
  const lines = [];
  for (let y = 0; y < height;) {
    if (!rows[y]) { y++; continue; }
    const top = y;
    while (rows[y]) y++;
    const h = y - top;
    if (h < minHeight || h > height * 0.62 || top === 0 || y === height) continue;
    let left = width, right = 0, ink = 0;
    for (let row = top; row < y; row++) {
      for (let x = leftEdge; x < rightEdge; x++) {
        if (foreground[row * width + x] < 165) continue;
        left = Math.min(left, x);
        right = Math.max(right, x + 1);
        ink++;
      }
    }
    const w = right - left;
    if (w < width * 0.12 || w < h * 1.6 || ink > w * h * 0.58) continue;
    // The card fill must surround each line as well as occupy the spaces
    // between the glyphs. This rejects most labels and markings on the map.
    let fill = 0, surrounding = 0;
    for (let row = top - 1; row <= y; row++) {
      for (let x = left; x < right; x++) {
        if (row === top - 1 || row === y) surrounding += background[row * width + x];
        else fill += background[row * width + x];
      }
    }
    if (fill < (w * h - ink) * 0.60 || surrounding < 1.3 * w) continue;
    lines.push({ left, top, w, h });
  }
  return lines;
}

function guidance(image) {
  const lines = textLines(image);
  if (lines.length !== 2) return false;
  const [first, second] = lines;
  const gap = second.top - first.top - first.h;
  return Math.abs(first.left - second.left) <= image.width * 0.10 &&
    gap >= 2 && gap <= Math.max(first.h, second.h) * 1.4 && first.h >= second.h * 1.12;
}

module.exports = { guidance };
