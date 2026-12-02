// Modern HTML5 Canvas + Web Audio (in-memory .au decoder) + Ranking API Runtime
// Runs unmodified Java 1.1 .jar applets directly in the browser without extracting files to disk.

export class AppletStopError extends Error {
  constructor() {
    super('APPLET_STOPPED');
    this.name = 'AppletStopError';
  }
}

export class JavaException extends Error {
  constructor(javaClass, message = '') {
    super(message || javaClass);
    this.javaClass = javaClass;
  }
}

// --- AWT Geometry & Styling ---
export class AwtColor {
  constructor(r, g, b) {
    this.r = 0; this.g = 0; this.b = 0; this.css = 'rgb(0,0,0)';
    if (r !== undefined) this._init(r, g, b);
  }
  _init(r, g, b) {
    if (g === undefined) {
      const rgb = r | 0;
      this.r = (rgb >> 16) & 0xff;
      this.g = (rgb >> 8) & 0xff;
      this.b = rgb & 0xff;
    } else {
      this.r = Math.max(0, Math.min(255, r | 0));
      this.g = Math.max(0, Math.min(255, g | 0));
      this.b = Math.max(0, Math.min(255, b | 0));
    }
    this.css = `rgb(${this.r},${this.g},${this.b})`;
  }
  brighter() {
    const FACTOR = 0.7;
    let r = this.r, g = this.g, b = this.b;
    const i = Math.floor(1.0 / (1.0 - FACTOR));
    if (r === 0 && g === 0 && b === 0) return new AwtColor(i, i, i);
    if (r > 0 && r < i) r = i;
    if (g > 0 && g < i) g = i;
    if (b > 0 && b < i) b = i;
    return new AwtColor(
      Math.min(Math.floor(r / FACTOR), 255),
      Math.min(Math.floor(g / FACTOR), 255),
      Math.min(Math.floor(b / FACTOR), 255)
    );
  }
  darker() {
    const FACTOR = 0.7;
    return new AwtColor(
      Math.max(Math.floor(this.r * FACTOR), 0),
      Math.max(Math.floor(this.g * FACTOR), 0),
      Math.max(Math.floor(this.b * FACTOR), 0)
    );
  }
}
AwtColor.black = new AwtColor(0, 0, 0);
AwtColor.white = new AwtColor(255, 255, 255);
AwtColor.red = new AwtColor(255, 0, 0);
AwtColor.green = new AwtColor(0, 255, 0);
AwtColor.blue = new AwtColor(0, 0, 255);
AwtColor.cyan = new AwtColor(0, 255, 255);
AwtColor.magenta = new AwtColor(255, 0, 255);
AwtColor.yellow = new AwtColor(255, 255, 0);
AwtColor.orange = new AwtColor(255, 200, 0);
AwtColor.gray = new AwtColor(128, 128, 128);
AwtColor.darkGray = new AwtColor(64, 64, 64);
AwtColor.lightGray = new AwtColor(192, 192, 192);
AwtColor.pink = new AwtColor(255, 175, 175);

export class AwtFont {
  constructor(name, style, size) {
    this._init(name, style, size);
  }
  _init(name, style, size) {
    this.name = name || 'Dialog';
    this.style = style | 0;
    this.size = Math.max(1, (size === undefined ? 12 : size) | 0);
    const weight = (this.style & 1) ? 'bold ' : '';
    const italic = (this.style & 2) ? 'italic ' : '';
    const lower = String(this.name).toLowerCase();
    let family = '"MS PGothic", "Yu Gothic", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif';
    if (lower.includes('mono') || lower.includes('courier')) {
      family = '"MS Gothic", "BIZ UDGothic", monospace';
    } else if (lower.includes('serif') || lower.includes('times')) {
      family = '"MS PMincho", "Yu Mincho", serif';
    }
    this.css = `${italic}${weight}${this.size}px ${family}`;
  }
}

export class AwtFontMetrics {
  constructor(font, measureCtx) {
    this.font = font;
    this.ctx = measureCtx;
  }
  stringWidth(str) {
    if (str == null) return 0;
    this.ctx.font = this.font.css;
    return Math.round(this.ctx.measureText(String(str)).width);
  }
}

export class AwtPoint {
  constructor(a = 0, b = 0) {
    this._init(a, b);
  }
  _init(a = 0, b = 0) {
    if (a instanceof AwtPoint) {
      this.x = a.x | 0;
      this.y = a.y | 0;
    } else {
      this.x = a | 0;
      this.y = b | 0;
    }
  }
  move(x, y) {
    this.x = x | 0;
    this.y = y | 0;
  }
  translate(dx, dy) {
    this.x = (this.x + (dx | 0)) | 0;
    this.y = (this.y + (dy | 0)) | 0;
  }
}

export class AwtPolygon {
  constructor(xpoints, ypoints, npoints) {
    this._init(xpoints, ypoints, npoints);
  }
  _init(xpoints, ypoints, npoints) {
    if (xpoints && ypoints) {
      this.npoints = npoints | 0;
      this.xpoints = xpoints.slice(0, this.npoints);
      this.ypoints = ypoints.slice(0, this.npoints);
    } else {
      this.npoints = 0;
      this.xpoints = [];
      this.ypoints = [];
    }
  }
  addPoint(x, y) {
    this.xpoints.push(x | 0);
    this.ypoints.push(y | 0);
    this.npoints++;
  }
  inside(x, y) {
    const n = this.npoints;
    if (n <= 2) return false;
    let hits = 0;
    let lastx = this.xpoints[n - 1];
    let lasty = this.ypoints[n - 1];
    for (let i = 0; i < n; i++) {
      const curx = this.xpoints[i];
      const cury = this.ypoints[i];
      if (cury !== lasty) {
        let leftx;
        if (curx < lastx) {
          if (x >= lastx) { lastx = curx; lasty = cury; continue; }
          leftx = curx;
        } else {
          if (x >= curx) { lastx = curx; lasty = cury; continue; }
          leftx = lastx;
        }
        let test1, test2;
        if (cury < lasty) {
          if (y < cury || y >= lasty) { lastx = curx; lasty = cury; continue; }
          if (x < leftx) { hits++; lastx = curx; lasty = cury; continue; }
          test1 = x - curx;
          test2 = y - cury;
        } else {
          if (y < lasty || y >= cury) { lastx = curx; lasty = cury; continue; }
          if (x < leftx) { hits++; lastx = curx; lasty = cury; continue; }
          test1 = x - lastx;
          test2 = y - lasty;
        }
        if (test1 < (test2 / (lasty - cury)) * (lastx - curx)) {
          hits++;
        }
      }
      lastx = curx;
      lasty = cury;
    }
    return (hits & 1) !== 0;
  }
}

export class AwtEvent {
  constructor(id, x = 0, y = 0, key = 0, modifiers = 0) {
    this.id = id | 0;
    this.x = x | 0;
    this.y = y | 0;
    this.key = key | 0;
    this.modifiers = modifiers | 0;
  }
}

export class AwtImage {
  constructor(source, w = 0, h = 0) {
    this.source = source;
    this.width = w || source.naturalWidth || source.width || 0;
    this.height = h || source.naturalHeight || source.height || 0;
  }
  getGraphics() {
    if (this.source instanceof HTMLCanvasElement) {
      return new AwtGraphics(this.source);
    }
    throw new Error('getGraphics() is only supported on offscreen images');
  }
}

export class AwtGraphics {
  constructor(canvas, color = AwtColor.black, font = new AwtFont('Dialog', 0, 12), clip = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.color = color;
    this.font = font;
    this.clip = clip ? { ...clip } : null;
  }
  create() {
    return new AwtGraphics(this.canvas, this.color, this.font, this.clip);
  }
  dispose() {}
  setColor(c) {
    if (c) this.color = c;
  }
  setFont(f) {
    if (f) this.font = f;
  }
  clipRect(x, y, w, h) {
    const nx1 = x | 0, ny1 = y | 0;
    const nx2 = nx1 + Math.max(0, w | 0);
    const ny2 = ny1 + Math.max(0, h | 0);
    if (!this.clip) {
      this.clip = { x: nx1, y: ny1, w: nx2 - nx1, h: ny2 - ny1 };
    } else {
      const cx1 = Math.max(this.clip.x, nx1);
      const cy1 = Math.max(this.clip.y, ny1);
      const cx2 = Math.min(this.clip.x + this.clip.w, nx2);
      const cy2 = Math.min(this.clip.y + this.clip.h, ny2);
      this.clip = {
        x: cx1,
        y: cy1,
        w: Math.max(0, cx2 - cx1),
        h: Math.max(0, cy2 - cy1),
      };
    }
  }
  _begin() {
    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (this.clip) {
      ctx.beginPath();
      ctx.rect(this.clip.x, this.clip.y, this.clip.w, this.clip.h);
      ctx.clip();
    }
    ctx.fillStyle = this.color.css;
    ctx.strokeStyle = this.color.css;
    ctx.lineWidth = 1;
    ctx.font = this.font.css;
    ctx.textBaseline = 'alphabetic';
    return ctx;
  }
  fillRect(x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    const ctx = this._begin();
    ctx.fillRect(x | 0, y | 0, w | 0, h | 0);
    ctx.restore();
  }
  drawRect(x, y, w, h) {
    if (w < 0 || h < 0) return;
    const ctx = this._begin();
    ctx.strokeRect((x | 0) + 0.5, (y | 0) + 0.5, w | 0, h | 0);
    ctx.restore();
  }
  _roundRectPath(ctx, x, y, w, h, aw, ah) {
    const rx = Math.min(Math.abs(aw) / 2, w / 2);
    const ry = Math.min(Math.abs(ah) / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rx, y);
    ctx.lineTo(x + w - rx, y);
    ctx.ellipse(x + w - rx, y + ry, rx, ry, 0, -Math.PI / 2, 0);
    ctx.lineTo(x + w, y + h - ry);
    ctx.ellipse(x + w - rx, y + h - ry, rx, ry, 0, 0, Math.PI / 2);
    ctx.lineTo(x + rx, y + h);
    ctx.ellipse(x + rx, y + h - ry, rx, ry, 0, Math.PI / 2, Math.PI);
    ctx.lineTo(x, y + ry);
    ctx.ellipse(x + rx, y + ry, rx, ry, 0, Math.PI, Math.PI * 1.5);
    ctx.closePath();
  }
  fillRoundRect(x, y, w, h, aw, ah) {
    if (w <= 0 || h <= 0) return;
    const ctx = this._begin();
    this._roundRectPath(ctx, x | 0, y | 0, w | 0, h | 0, aw | 0, ah | 0);
    ctx.fill();
    ctx.restore();
  }
  drawRoundRect(x, y, w, h, aw, ah) {
    if (w < 0 || h < 0) return;
    const ctx = this._begin();
    this._roundRectPath(ctx, (x | 0) + 0.5, (y | 0) + 0.5, w | 0, h | 0, aw | 0, ah | 0);
    ctx.stroke();
    ctx.restore();
  }
  drawLine(x1, y1, x2, y2) {
    const ctx = this._begin();
    ctx.beginPath();
    ctx.moveTo((x1 | 0) + 0.5, (y1 | 0) + 0.5);
    ctx.lineTo((x2 | 0) + 0.5, (y2 | 0) + 0.5);
    ctx.stroke();
    ctx.restore();
  }
  fillOval(x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    const ctx = this._begin();
    ctx.beginPath();
    ctx.ellipse((x | 0) + w / 2, (y | 0) + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  drawOval(x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    const ctx = this._begin();
    ctx.beginPath();
    ctx.ellipse((x | 0) + w / 2 + 0.5, (y | 0) + h / 2 + 0.5, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  fillArc(x, y, w, h, startAngle, arcAngle) {
    if (w <= 0 || h <= 0 || arcAngle === 0) return;
    const ctx = this._begin();
    const cx = (x | 0) + w / 2;
    const cy = (y | 0) + h / 2;
    const rx = w / 2;
    const ry = h / 2;
    ctx.beginPath();
    if (Math.abs(arcAngle) >= 360) {
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    } else {
      const startRad = (-startAngle * Math.PI) / 180;
      const endRad = (-(startAngle + arcAngle) * Math.PI) / 180;
      const anticlockwise = arcAngle > 0;
      ctx.moveTo(cx, cy);
      ctx.ellipse(cx, cy, rx, ry, 0, startRad, endRad, anticlockwise);
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  }
  fillPolygon(a, b, c) {
    let xs, ys, n;
    if (a instanceof AwtPolygon) {
      xs = a.xpoints; ys = a.ypoints; n = a.npoints;
    } else {
      xs = a; ys = b; n = c | 0;
    }
    if (n < 2) return;
    const ctx = this._begin();
    ctx.beginPath();
    ctx.moveTo(xs[0], ys[0]);
    for (let i = 1; i < n; i++) ctx.lineTo(xs[i], ys[i]);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  drawPolygon(a, b, c) {
    let xs, ys, n;
    if (a instanceof AwtPolygon) {
      xs = a.xpoints; ys = a.ypoints; n = a.npoints;
    } else {
      xs = a; ys = b; n = c | 0;
    }
    if (n < 2) return;
    const ctx = this._begin();
    ctx.beginPath();
    ctx.moveTo(xs[0] + 0.5, ys[0] + 0.5);
    for (let i = 1; i < n; i++) ctx.lineTo(xs[i] + 0.5, ys[i] + 0.5);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }
  drawString(str, x, y) {
    if (str == null) return;
    const ctx = this._begin();
    ctx.fillText(String(str), x | 0, y | 0);
    ctx.restore();
  }
  drawImage(img, x, y, wOrObs, h) {
    if (!img || !img.source) return false;
    const ctx = this._begin();
    if (typeof wOrObs === 'number' && typeof h === 'number') {
      if (wOrObs > 0 && h > 0) {
        ctx.drawImage(img.source, x | 0, y | 0, wOrObs | 0, h | 0);
      }
    } else {
      ctx.drawImage(img.source, x | 0, y | 0);
    }
    ctx.restore();
    return true;
  }
  copyArea(x, y, w, h, dx, dy) {
    if (w <= 0 || h <= 0) return;
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    tmp.getContext('2d').drawImage(this.canvas, x | 0, y | 0, w | 0, h | 0, 0, 0, w | 0, h | 0);
    const ctx = this._begin();
    ctx.drawImage(tmp, (x | 0) + (dx | 0), (y | 0) + (dy | 0));
    ctx.restore();
  }
}

// --- Direct In-Memory Sun .au -> Web Audio API Decoder ---
function ulawToFloat(uVal) {
  uVal = (~uVal) & 0xff;
  const sign = uVal & 0x80;
  const exponent = (uVal >> 4) & 0x07;
  const mantissa = uVal & 0x0f;
  let sample = ((mantissa << 3) + 0x84) << exponent;
  sample -= 0x84;
  return (sign ? -sample : sample) / 32768.0;
}

function alawToFloat(aVal) {
  aVal ^= 0x55;
  const sign = aVal & 0x80;
  const exponent = (aVal >> 4) & 0x07;
  const mantissa = aVal & 0x0f;
  const sample = exponent === 0
    ? ((mantissa << 4) + 8)
    : (((mantissa << 4) + 0x108) << (exponent - 1));
  return (sign ? -sample : sample) / 32768.0;
}

function decodeAuToAudioBuffer(ctx, auBytes) {
  if (!auBytes || auBytes.length < 24) return null;
  const dv = new DataView(auBytes.buffer, auBytes.byteOffset, auBytes.byteLength);
  // ".snd" magic = 0x2e736e64
  if (dv.getUint32(0, false) !== 0x2e736e64) return null;

  const dataOffset = dv.getUint32(4, false);
  const dataSize = dv.getUint32(8, false);
  const encoding = dv.getUint32(12, false);
  const sampleRate = Math.max(3000, dv.getUint32(16, false));
  const channels = Math.max(1, dv.getUint32(20, false));

  const avail = auBytes.length - dataOffset;
  const byteLen = (dataSize === 0xffffffff || dataSize > avail) ? avail : dataSize;
  const bytesPerSample = encoding === 3 ? 2 : 1;
  const totalSamples = Math.floor(byteLen / bytesPerSample);
  const frameCount = Math.floor(totalSamples / channels);
  if (frameCount <= 0) return null;

  const audioBuf = ctx.createBuffer(channels, frameCount, sampleRate);
  const chData = [];
  for (let c = 0; c < channels; c++) chData.push(audioBuf.getChannelData(c));

  let off = dataOffset;
  for (let f = 0; f < frameCount; f++) {
    for (let c = 0; c < channels; c++) {
      let s = 0;
      if (encoding === 1) {
        s = ulawToFloat(auBytes[off++]);
      } else if (encoding === 2) {
        s = dv.getInt8(off++) / 128.0;
      } else if (encoding === 3) {
        s = dv.getInt16(off, false) / 32768.0;
        off += 2;
      } else if (encoding === 27) {
        s = alawToFloat(auBytes[off++]);
      } else {
        off += bytesPerSample;
      }
      chData[c][f] = s;
    }
  }
  return audioBuf;
}

export class SoundManager {
  constructor() {
    this.ctx = null;
    this.gainNode = null;
    this.volume = 0.7;
    this.muted = false;
    this.unlocked = false;
    this.auCache = new Map(); // cacheKey -> Uint8Array
    this.bufferCache = new Map(); // cacheKey -> AudioBuffer
    this.activeSources = new Set();
  }
  _ensureContext() {
    if (!this.unlocked) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
      this.gainNode.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }
  unlock() {
    this.unlocked = true;
    this._ensureContext();
  }
  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.gainNode) this.gainNode.gain.value = this.muted ? 0 : this.volume;
  }
  setMuted(m) {
    this.muted = !!m;
    if (this.gainNode) this.gainNode.gain.value = this.muted ? 0 : this.volume;
  }
  registerAu(key, uint8Bytes) {
    this.auCache.set(key, uint8Bytes);
  }
  _getBuffer(key) {
    if (this.bufferCache.has(key)) return this.bufferCache.get(key);
    const ctx = this._ensureContext();
    if (!ctx) return null;
    const raw = this.auCache.get(key);
    if (!raw) return null;
    const decoded = decodeAuToAudioBuffer(ctx, raw);
    if (decoded) this.bufferCache.set(key, decoded);
    return decoded;
  }
  stopAll() {
    for (const src of Array.from(this.activeSources)) {
      try { src.stop(); } catch {}
    }
    this.activeSources.clear();
  }
  createClip(key) {
    return new AwtAudioClip(this, key);
  }
}

export class AwtAudioClip {
  constructor(mgr, key) {
    this.mgr = mgr;
    this.key = key;
    this.sources = new Set();
  }
  _start(loop) {
    const ctx = this.mgr._ensureContext();
    if (!ctx) return;
    if (loop) this.stop();
    const buf = this.mgr._getBuffer(this.key);
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    src.connect(this.mgr.gainNode);
    this.sources.add(src);
    this.mgr.activeSources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      this.mgr.activeSources.delete(src);
    };
    try { src.start(0); } catch {}
  }
  play() {
    this._start(false);
  }
  loop() {
    this._start(true);
  }
  stop() {
    for (const src of Array.from(this.sources)) {
      try { src.stop(); } catch {}
      this.mgr.activeSources.delete(src);
    }
    this.sources.clear();
  }
}

// --- Pure-JS Synchronous SHA-256 / HMAC-SHA256 / Proof-of-Work ---
// Synchronous implementation so both async fetch (pm2/pm3) and sync XHR (pmt4 pt40/pt41) work seamlessly,
// including on non-HTTPS local LAN URLs where crypto.subtle is unavailable.
const _utf8Encoder = new TextEncoder();
const _SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function _sha256Bytes(msg) {
  const len = msg.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = ((len + 9 + 63) & ~63);
  const buf = new Uint8Array(paddedLen);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + _SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, h0, false); odv.setUint32(4, h1, false);
  odv.setUint32(8, h2, false); odv.setUint32(12, h3, false);
  odv.setUint32(16, h4, false); odv.setUint32(20, h5, false);
  odv.setUint32(24, h6, false); odv.setUint32(28, h7, false);
  return out;
}

function _bytesToHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

function _sha256Hex(str) {
  return _bytesToHex(_sha256Bytes(_utf8Encoder.encode(str)));
}

function _hmacSha256Hex(keyStr, msgStr) {
  let keyBytes = _utf8Encoder.encode(keyStr);
  if (keyBytes.length > 64) keyBytes = _sha256Bytes(keyBytes);
  const block = new Uint8Array(64);
  block.set(keyBytes);
  const msgBytes = _utf8Encoder.encode(msgStr);
  const inner = new Uint8Array(64 + msgBytes.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    inner[i] = block[i] ^ 0x36;
    outer[i] = block[i] ^ 0x5c;
  }
  inner.set(msgBytes, 64);
  outer.set(_sha256Bytes(inner), 64);
  return _bytesToHex(_sha256Bytes(outer));
}

function _solvePow(sessionId, chainHash, prefix = '000') {
  for (let n = 0; n < 2_000_000; n++) {
    const nonce = n.toString(36);
    if (_sha256Hex(`pow|${sessionId}|${chainHash}|${nonce}`).startsWith(prefix)) {
      return nonce;
    }
  }
  return '0';
}

function _sanitizeName(raw) {
  const s = String(raw ?? '')
    .replace(/[\x00-\x1f\x7f/]/g, '')
    .trim()
    .slice(0, 16);
  return s || 'PLAYER';
}

const RUNTIME_HEADERS = Object.freeze({
  'Content-Type': 'application/json',
  'X-Requested-With': 'PetitMirryRuntime',
});

// --- Closed-Scope Play Session Guard (Secrets Never Exposed on window / Public Properties) ---
const _sessionState = {
  gameId: null,
  sessionId: null,
  sessionKey: null,
  chainHash: null,
  seq: 0,
  startedAt: 0,
  lastBeatAt: 0,
  lastBeatScore: 0,
  beatCount: 0,
  trustedInputs: 0,
  frameCount: 0,
  observedScore: 0,
  observedStage: 0,
  totalSubmitted: false,
  stagesSubmitted: false,
  startPromise: null,
  beatQueue: Promise.resolve(),
  turnstileProvider: null,
  lastMoveInputAt: 0,
};

function _resetLocalCounters() {
  _sessionState.seq = 0;
  _sessionState.startedAt = Date.now();
  _sessionState.lastBeatAt = 0;
  _sessionState.lastBeatScore = 0;
  _sessionState.beatCount = 0;
  _sessionState.trustedInputs = 0;
  _sessionState.frameCount = 0;
  _sessionState.observedScore = 0;
  _sessionState.observedStage = 0;
  _sessionState.totalSubmitted = false;
  _sessionState.stagesSubmitted = false;
}

export const PlaySessionGuard = Object.freeze({
  setTurnstileProvider(fn) {
    _sessionState.turnstileProvider = typeof fn === 'function' ? fn : null;
  },

  async beginSession(gameId) {
    if (!LocalRankingStore.serverAvailable) {
      _sessionState.gameId = gameId;
      _sessionState.sessionId = null;
      _sessionState.sessionKey = null;
      _sessionState.chainHash = null;
      _resetLocalCounters();
      return false;
    }
    const task = (async () => {
      let turnstileToken = '';
      if (_sessionState.turnstileProvider) {
        try {
          turnstileToken = (await _sessionState.turnstileProvider()) || '';
        } catch {}
      }
      const res = await fetch('/api/session/start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: RUNTIME_HEADERS,
        body: JSON.stringify({ gameId, turnstileToken }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Session start failed (${res.status})`);
      }
      const data = await res.json();
      if (!data || !data.ok || !data.sessionId || !data.sessionKey || !data.chainHash) {
        throw new Error('Invalid session response');
      }
      _sessionState.gameId = gameId;
      _sessionState.sessionId = data.sessionId;
      _sessionState.sessionKey = data.sessionKey;
      _sessionState.chainHash = data.chainHash;
      _resetLocalCounters();
      return true;
    })();
    _sessionState.startPromise = task.catch((e) => {
      console.warn('Failed to initialize play session:', e);
      return false;
    });
    return _sessionState.startPromise;
  },

  resetRun(gameId) {
    if (!LocalRankingStore.serverAvailable) {
      _resetLocalCounters();
      return;
    }
    const elapsed = Date.now() - _sessionState.startedAt;
    const needsNew =
      !_sessionState.sessionId ||
      _sessionState.gameId !== gameId ||
      _sessionState.totalSubmitted ||
      _sessionState.stagesSubmitted ||
      _sessionState.observedScore > 0 ||
      _sessionState.beatCount > 0 ||
      elapsed > 2500;
    if (needsNew) {
      this.beginSession(gameId);
    }
  },

  recordTrustedInput(domEvent, kind = 'action') {
    if (!domEvent || domEvent.isTrusted !== true) return;
    if (kind === 'move') {
      const now = Date.now();
      if (now - _sessionState.lastMoveInputAt < 250) return;
      _sessionState.lastMoveInputAt = now;
    }
    _sessionState.trustedInputs++;
  },

  recordFrame() {
    _sessionState.frameCount++;
  },

  reportProgress(score, stage = 0, force = false) {
    const s = Math.max(0, parseInt(score, 10) || 0);
    const stg = Math.max(0, parseInt(stage, 10) || 0);
    if (s > _sessionState.observedScore) _sessionState.observedScore = s;
    if (stg > _sessionState.observedStage) _sessionState.observedStage = stg;

    if (!LocalRankingStore.serverAvailable || !_sessionState.sessionId || _sessionState.totalSubmitted) return;

    const now = Date.now();
    const scoreDelta = _sessionState.observedScore - _sessionState.lastBeatScore;
    const elapsedSinceBeat = now - _sessionState.lastBeatAt;
    const shouldBeat =
      force ||
      (scoreDelta > 0 && elapsedSinceBeat >= 3500) ||
      scoreDelta >= 2000 ||
      (_sessionState.beatCount === 0 && _sessionState.observedScore > 0 && _sessionState.trustedInputs >= 1 && _sessionState.frameCount >= 5);

    if (!shouldBeat) return;

    const targetScore = _sessionState.observedScore;
    const targetStage = _sessionState.observedStage;
    const targetSessionId = _sessionState.sessionId;
    _sessionState.lastBeatAt = now;
    _sessionState.lastBeatScore = targetScore;

    _sessionState.beatQueue = _sessionState.beatQueue.then(async () => {
      if (_sessionState.sessionId !== targetSessionId || _sessionState.totalSubmitted) return;
      const nextSeq = _sessionState.seq + 1;
      const inputs = _sessionState.trustedInputs;
      const frames = _sessionState.frameCount;
      const prevChain = _sessionState.chainHash;
      const canonical = `hb|${targetSessionId}|${prevChain}|${nextSeq}|${targetScore}|${targetStage}|${inputs}|${frames}`;
      const sig = _hmacSha256Hex(_sessionState.sessionKey, canonical);
      try {
        const res = await fetch('/api/session/heartbeat', {
          method: 'POST',
          credentials: 'same-origin',
          headers: RUNTIME_HEADERS,
          body: JSON.stringify({
            sessionId: targetSessionId,
            seq: nextSeq,
            score: targetScore,
            stage: targetStage,
            inputs,
            frames,
            sig,
          }),
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (data && data.ok && _sessionState.sessionId === targetSessionId) {
          _sessionState.seq = data.seq;
          _sessionState.chainHash = data.chainHash;
          _sessionState.beatCount++;
        }
      } catch {}
    });
  },

  async flushPendingBeatsAsync() {
    if (_sessionState.startPromise) {
      await _sessionState.startPromise.catch(() => {});
    }
    await _sessionState.beatQueue.catch(() => {});
  },

  _sendSyncHeartbeatIfNeeded(score, stage) {
    if (!_sessionState.sessionId || _sessionState.totalSubmitted) return;
    if (_sessionState.beatCount > 0 && score - _sessionState.lastBeatScore <= 10000) return;
    const hbScore = Math.max(_sessionState.observedScore, Math.min(score, _sessionState.lastBeatScore + 8000));
    const hbStage = Math.max(_sessionState.observedStage, stage);
    const nextSeq = _sessionState.seq + 1;
    const inputs = _sessionState.trustedInputs;
    const frames = _sessionState.frameCount;
    const prevChain = _sessionState.chainHash;
    const canonical = `hb|${_sessionState.sessionId}|${prevChain}|${nextSeq}|${hbScore}|${hbStage}|${inputs}|${frames}`;
    const sig = _hmacSha256Hex(_sessionState.sessionKey, canonical);
    try {
      const data = LocalRankingStore._postSync('/api/session/heartbeat', {
        sessionId: _sessionState.sessionId,
        seq: nextSeq,
        score: hbScore,
        stage: hbStage,
        inputs,
        frames,
        sig,
      });
      if (data && data.ok) {
        _sessionState.seq = data.seq;
        _sessionState.chainHash = data.chainHash;
        _sessionState.beatCount++;
        _sessionState.lastBeatScore = hbScore;
        _sessionState.lastBeatAt = Date.now();
      }
    } catch {}
  },

  buildSubmitTotalPayload(board, rawName, rawScore, rawStage, syncFlush = false) {
    if (!_sessionState.sessionId || !_sessionState.sessionKey) {
      throw new Error('有効なプレイセッションがありません');
    }
    const name = _sanitizeName(rawName);
    const score = parseInt(rawScore, 10) || 0;
    const stage = parseInt(rawStage, 10) || 0;
    if (syncFlush) {
      this._sendSyncHeartbeatIfNeeded(score, stage);
    }
    const nextSeq = _sessionState.seq + 1;
    const prevChain = _sessionState.chainHash;
    const inputs = _sessionState.trustedInputs;
    const frames = _sessionState.frameCount;
    const powNonce = _solvePow(_sessionState.sessionId, prevChain, '000');
    const canonical = `sub|${_sessionState.sessionId}|${prevChain}|${nextSeq}|${board}|${name}|${score}|${stage}|${inputs}|${frames}|${powNonce}`;
    const sig = _hmacSha256Hex(_sessionState.sessionKey, canonical);
    return {
      payload: {
        board,
        name,
        score,
        stage,
        sessionId: _sessionState.sessionId,
        seq: nextSeq,
        inputs,
        frames,
        powNonce,
        sig,
      },
      commit: (resp) => {
        _sessionState.totalSubmitted = true;
        if (resp && typeof resp.seq === 'number') _sessionState.seq = resp.seq;
        else _sessionState.seq = nextSeq;
        if (resp && resp.chainHash) _sessionState.chainHash = resp.chainHash;
        else _sessionState.chainHash = _sha256Hex(`ch|${prevChain}|${sig}`);
      },
    };
  },

  buildSubmitStagesPayload(rawName, rawScores) {
    if (!_sessionState.sessionId || !_sessionState.sessionKey) {
      throw new Error('有効なプレイセッションがありません');
    }
    const name = _sanitizeName(rawName);
    const scores = Array.from({ length: 10 }, (_, i) => Math.max(0, parseInt(rawScores[i], 10) || 0));
    const nextSeq = _sessionState.seq + 1;
    const prevChain = _sessionState.chainHash;
    const inputs = _sessionState.trustedInputs;
    const frames = _sessionState.frameCount;
    const powNonce = _solvePow(_sessionState.sessionId, prevChain, '000');
    const canonical = `stg|${_sessionState.sessionId}|${prevChain}|${nextSeq}|${name}|${scores.join(',')}|${inputs}|${frames}|${powNonce}`;
    const sig = _hmacSha256Hex(_sessionState.sessionKey, canonical);
    return {
      payload: {
        name,
        scores,
        sessionId: _sessionState.sessionId,
        seq: nextSeq,
        inputs,
        frames,
        powNonce,
        sig,
      },
      commit: (resp) => {
        _sessionState.stagesSubmitted = true;
        if (resp && typeof resp.seq === 'number') _sessionState.seq = resp.seq;
        else _sessionState.seq = nextSeq;
        if (resp && resp.chainHash) _sessionState.chainHash = resp.chainHash;
        else _sessionState.chainHash = _sha256Hex(`ch|${prevChain}|${sig}`);
      },
    };
  },
});

// --- Server API + LocalStorage Fallback Ranking Store ---
export const PMT4_STAGE_TITLES = [
  'シーケンスターゲット',
  'パンドラボックス',
  'スピードターゲット',
  '連鎖パネル',
  'バウンドボール',
  'パネルｏｎパネル',
  'クロスフィールド',
  'アミダマ',
  'ゴースト＆ターゲット',
  'クラッシュメイズ',
];

export class LocalRankingStore {
  static serverAvailable = false;
  static resetAllowed = true;
  static turnstileSiteKey = '';
  static cache = null;
  static lastError = null;

  static _key(id) {
    return `my_pm_ranking_v1_${id}`;
  }

  static async initBackend() {
    try {
      const h = await fetch('/api/health', { cache: 'no-store' });
      if (!h.ok) throw new Error('no server');
      const info = await h.json();
      if (!info || !info.ok) throw new Error('invalid health');
      this.serverAvailable = true;
      this.resetAllowed = !!info.resetAllowed;
      this.turnstileSiteKey = info.turnstileSiteKey || '';
      await this.refreshFromServer();
      return { mode: 'server', resetAllowed: this.resetAllowed, turnstileSiteKey: this.turnstileSiteKey };
    } catch {
      this.serverAvailable = false;
      this.resetAllowed = true;
      this.turnstileSiteKey = '';
      this.cache = null;
      return { mode: 'local', resetAllowed: true, turnstileSiteKey: '' };
    }
  }

  static async refreshFromServer() {
    if (!this.serverAvailable) return this.getAllSnapshot();
    const res = await fetch('/api/rankings', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.ok && data.rankings) {
      this.cache = data.rankings;
    }
    return this.cache;
  }

  static getAllSnapshot() {
    if (this.serverAvailable && this.cache) return this.cache;
    return {
      pm2: this.getList('pm2', () => this.defaultPm2()),
      pm3_mod1: this.getList('pm3_mod1', () => this.defaultPm3Mode()),
      pm3_mod2: this.getList('pm3_mod2', () => this.defaultPm3Mode()),
      pmt4_total: this.getList('pmt4_total', () => this.defaultPmt4Total()),
      pmt4_stg: this.getList('pmt4_stg', () => this.defaultPmt4Stages()),
    };
  }

  static getList(id, defaultFactory) {
    if (this.serverAvailable && this.cache && this.cache[id]) return this.cache[id];
    try {
      const raw = localStorage.getItem(this._key(id));
      if (raw) return JSON.parse(raw);
    } catch {}
    const init = defaultFactory();
    this.saveList(id, init);
    return init;
  }

  static saveList(id, data) {
    if (this.cache) this.cache[id] = data;
    try {
      localStorage.setItem(this._key(id), JSON.stringify(data));
    } catch {}
  }

  static async resetAll() {
    if (this.serverAvailable) {
      const res = await fetch('/api/rankings/reset', {
        method: 'POST',
        credentials: 'same-origin',
        headers: RUNTIME_HEADERS,
        body: '{}',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Reset failed (${res.status})`);
      }
      const data = await res.json();
      if (data && data.rankings) this.cache = data.rankings;
      return;
    }
    for (const k of ['pm2', 'pm3_mod1', 'pm3_mod2', 'pm3_stg', 'pmt4_total', 'pmt4_stg']) {
      try { localStorage.removeItem(this._key(k)); } catch {}
    }
  }

  static _postSync(url, payload) {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, false);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('X-Requested-With', 'PetitMirryRuntime');
    xhr.send(JSON.stringify(payload));
    const parsed = (() => {
      try { return JSON.parse(xhr.responseText); } catch { return null; }
    })();
    if (xhr.status >= 200 && xhr.status < 300) {
      return parsed;
    }
    const err = new Error((parsed && parsed.error) || `HTTP ${xhr.status}`);
    err.status = xhr.status;
    throw err;
  }

  static async submitTotalAsync(board, name, score, stage) {
    this.lastError = null;
    const defaultFactory =
      board === 'pm2' ? () => this.defaultPm2()
        : board === 'pmt4_total' ? () => this.defaultPmt4Total()
          : () => this.defaultPm3Mode();
    if (this.serverAvailable) {
      try {
        await PlaySessionGuard.flushPendingBeatsAsync();
        // Flush a final heartbeat before submitting if score jumped recently
        PlaySessionGuard.reportProgress(score, stage, true);
        await PlaySessionGuard.flushPendingBeatsAsync();
        const { payload, commit } = PlaySessionGuard.buildSubmitTotalPayload(board, name, score, stage, false);
        const res = await fetch('/api/rankings/submit', {
          method: 'POST',
          credentials: 'same-origin',
          headers: RUNTIME_HEADERS,
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data && data.ok && data.entries) {
          commit(data);
          if (!this.cache) this.cache = {};
          this.cache[board] = data.entries;
          return data.rank;
        }
        this.lastError = (data && data.error) || `サーバー登録に失敗しました (HTTP ${res.status})`;
        console.warn('Server submit rejected:', this.lastError);
        return null;
      } catch (e) {
        this.lastError = e?.message || 'サーバーへの送信に失敗しました';
        console.warn('Server submit failed:', e);
        return null;
      }
    }
    return this._submitTotalLocal(board, defaultFactory, name, score, stage, board === 'pm2' ? 40 : board === 'pmt4_total' ? 100 : 50);
  }

  static defaultPmt4Total() {
    const arr = [{ name: 'La Tache', score: 20000, stage: 6, ver: 1 }];
    for (let i = 1; i < 100; i++) {
      arr.push({ name: 'NO ENTRY', score: 20000 - i * 100, stage: 6, ver: 1 });
    }
    return arr;
  }
  static defaultPmt4Stages() {
    const stages = [];
    for (let s = 0; s < 10; s++) {
      const list = [];
      for (let i = 0; i < 10; i++) {
        list.push({ name: 'La Tache', score: 3000 - i * 100, stage: s, ver: 1 });
      }
      stages.push(list);
    }
    return stages;
  }
  static defaultPm3Mode(count = 50) {
    const arr = [
      { name: 'LA TACHE', score: 30000, stage: 8, ver: 1 },
      { name: 'MAGIN', score: 25000, stage: 8, ver: 1 },
    ];
    for (let i = 2; i < count; i++) {
      arr.push({ name: 'NO ENTRY', score: Math.max(1000, 20000 - i * 400), stage: 1, ver: 1 });
    }
    return arr;
  }
  static defaultPm2() {
    const arr = [];
    for (let i = 0; i < 40; i++) {
      arr.push({ name: 'Unknown', score: 1000 + (39 - i) * 100, stage: 2, ver: 1 });
    }
    return arr;
  }

  static _submitTotalLocal(key, defaultFactory, name, score, stage, maxLen = 100) {
    const list = this.getList(key, defaultFactory).slice();
    const cleanName = String(name || 'PLAYER').trim() || 'PLAYER';
    const numScore = parseInt(score, 10) || 0;
    const numStage = parseInt(stage, 10) || 0;

    let flag = false, oldScore = 0, oldRank = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].name === cleanName) {
        flag = true; oldScore = list[i].score; oldRank = i;
      }
    }
    let newRank = 200;
    for (let i = list.length - 1; i >= 0; i--) {
      if (numScore >= list[i].score) newRank = i;
    }
    if (newRank !== 200) {
      if (flag) {
        if (oldScore >= numScore) return -1;
        list.splice(oldRank, 1);
        list.splice(newRank, 0, { name: cleanName, score: numScore, stage: numStage, ver: 1 });
      } else {
        list.splice(newRank, 0, { name: cleanName, score: numScore, stage: numStage, ver: 1 });
        if (list.length > maxLen) list.length = maxLen;
      }
      this.saveList(key, list);
    }
    return newRank;
  }

  static submitTotal(key, defaultFactory, name, score, stage, maxLen = 100) {
    this.lastError = null;
    if (this.serverAvailable) {
      try {
        const { payload, commit } = PlaySessionGuard.buildSubmitTotalPayload(key, name, score, stage, true);
        const data = this._postSync('/api/rankings/submit', payload);
        if (data && data.ok) {
          commit(data);
          if (!this.cache) this.cache = {};
          this.cache[key] = data.entries;
          return data.rank;
        }
        this.lastError = (data && data.error) || 'サーバー登録が拒否されました';
        return -2;
      } catch (e) {
        this.lastError = e?.message || 'サーバーへの送信に失敗しました';
        console.warn('Sync server submit failed:', e);
        return -2;
      }
    }
    return this._submitTotalLocal(key, defaultFactory, name, score, stage, maxLen);
  }

  static submitPmt4Stages(name, scores) {
    if (this.serverAvailable) {
      try {
        const { payload, commit } = PlaySessionGuard.buildSubmitStagesPayload(name, scores);
        const data = this._postSync('/api/rankings/submit-stages', payload);
        if (data && data.ok) {
          commit(data);
          if (!this.cache) this.cache = {};
          this.cache.pmt4_stg = data.stages;
          return true;
        }
        this.lastError = (data && data.error) || 'ステージランキング登録が拒否されました';
        return false;
      } catch (e) {
        this.lastError = e?.message || 'ステージランキング送信に失敗しました';
        console.warn('Sync stage submit failed:', e);
        return false;
      }
    }
    const stages = this.getList('pmt4_stg', () => this.defaultPmt4Stages());
    const cleanName = String(name || 'PLAYER').trim() || 'PLAYER';
    for (let s = 0; s < 10; s++) {
      const sc = parseInt(scores[s], 10) || 0;
      const list = stages[s];
      let flag = false, oldScore = 0, oldRank = -1;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].name === cleanName) { flag = true; oldScore = list[i].score; oldRank = i; }
      }
      let newRank = 200;
      for (let i = list.length - 1; i >= 0; i--) {
        if (sc >= list[i].score) newRank = i;
      }
      if (newRank !== 200) {
        if (flag) {
          if (oldScore < sc) {
            list.splice(oldRank, 1);
            list.splice(newRank, 0, { name: cleanName, score: sc, stage: s, ver: 1 });
          }
        } else {
          list.splice(newRank, 0, { name: cleanName, score: sc, stage: s, ver: 1 });
          if (list.length > 10) list.length = 10;
        }
      }
    }
    this.saveList('pmt4_stg', stages);
  }

  static handleVirtualRequest(urlStr, onRankingUpdated) {
    const qIdx = urlStr.indexOf('?');
    const path = qIdx >= 0 ? urlStr.slice(0, qIdx) : urlStr;
    const params = new URLSearchParams(qIdx >= 0 ? urlStr.slice(qIdx + 1) : '');

    if (path.endsWith('licensej.dat')) {
      throw new JavaException('java/io/IOException', 'No local licensej.dat');
    }
    if (path.endsWith('pt40.cgi')) {
      const rank = this.submitTotal('pmt4_total', () => this.defaultPmt4Total(), params.get('name'), params.get('score'), params.get('stage'), 100);
      if (onRankingUpdated) onRankingUpdated('pmt4', rank);
      return ['break<p>', String(rank), '<P>'];
    }
    if (path.endsWith('pt41.cgi')) {
      const scores = [];
      for (let i = 0; i < 10; i++) scores.push(params.get(`stg${i}`) || '0');
      const ok = this.submitPmt4Stages(params.get('name'), scores);
      if (onRankingUpdated && ok !== false) onRankingUpdated('pmt4_stg', 1);
      return ['1', '<P>'];
    }
    if (path.endsWith('mod1rank.cgi') || path.endsWith('mod2rank.cgi')) {
      const key = path.endsWith('mod1rank.cgi') ? 'pm3_mod1' : 'pm3_mod2';
      const rank = this.submitTotal(key, () => this.defaultPm3Mode(), params.get('name'), params.get('score'), params.get('stage'), 50);
      if (onRankingUpdated) onRankingUpdated(key, rank);
      return [String(rank)];
    }
    if (path.endsWith('stgrank.cgi')) return ['1'];
    if (path.endsWith('ranking3.dat')) {
      const list = this.getList('pm2', () => this.defaultPm2());
      return list.map((r) => `${r.name}/${r.score}/${r.stage}/${r.ver}`);
    }
    if (path.endsWith('rank3.cgi')) {
      const rank = this.submitTotal('pm2', () => this.defaultPm2(), params.get('name'), params.get('score'), params.get('stage'), 40);
      if (onRankingUpdated) onRankingUpdated('pm2', rank);
      return [String(rank)];
    }
    throw new JavaException('java/io/IOException', `Unsupported URL: ${urlStr}`);
  }
}

// --- Simple Java I/O / Net / Lang Wrappers ---
export class JavaURL {
  constructor(spec) { this.spec = String(spec || ''); }
  _init(spec) { this.spec = String(spec || ''); }
  toString() { return this.spec; }
  openConnection(onRankingUpdated) { return new JavaURLConnection(this.spec, onRankingUpdated); }
}

export class JavaURLConnection {
  constructor(spec, onRankingUpdated) { this.spec = spec; this.onRankingUpdated = onRankingUpdated; }
  getInputStream() {
    const lines = LocalRankingStore.handleVirtualRequest(this.spec, this.onRankingUpdated);
    return new JavaLineStream(lines);
  }
}

export class JavaLineStream {
  constructor(lines) { this.lines = Array.isArray(lines) ? lines.slice() : []; this.idx = 0; }
  _init(inner) {
    if (inner instanceof JavaLineStream) { this.lines = inner.lines; this.idx = inner.idx; }
    else if (Array.isArray(inner)) { this.lines = inner.slice(); this.idx = 0; }
  }
  readLine() { return this.idx >= this.lines.length ? null : this.lines[this.idx++]; }
  close() {}
}

export class JavaDate {
  constructor() { this.time = Date.now(); }
  _init() { this.time = Date.now(); }
  getTime() { return this.time; }
}

export class JavaStringBuffer {
  constructor(init = '') { this.buf = init == null ? 'null' : String(init); }
  _init(init = '') { this.buf = init == null ? 'null' : String(init); }
  append(val) { this.buf += val == null ? 'null' : String(val); return this; }
  toString() { return this.buf; }
}

export class JavaRandom {
  _init() {}
  nextFloat() { return Math.random(); }
}

export class JavaMediaTracker {
  constructor() {}
  _init() {}
  addImage() {}
  waitForID() {}
}

// --- Java 1.1 Applet Base Class ---
export class JavaApplet {
  constructor(rt) { this.$rt = rt; }
  resize(w, h) {
    if (this.$rt && this.$rt.canvas) {
      this.$rt.canvas.width = w | 0;
      this.$rt.canvas.height = h | 0;
    }
  }
  getGraphics() { return new AwtGraphics(this.$rt.canvas); }
  createImage(w, h) {
    const c = document.createElement('canvas');
    c.width = w | 0;
    c.height = h | 0;
    return new AwtImage(c, w | 0, h | 0);
  }
  getFontMetrics(font) { return new AwtFontMetrics(font, this.$rt.measureCtx); }
  getDocumentBase() { return new JavaURL(`local://${this.$rt.gameId}/`); }
  getCodeBase() { return new JavaURL(`local://${this.$rt.gameId}/`); }
  getParameter(name) { return name === 'url' ? `local://${this.$rt.gameId}/` : null; }
  getAppletContext() {
    return {
      showDocument: (url) => {
        try { LocalRankingStore.handleVirtualRequest(url.toString(), this.$rt.onRankingUpdated); } catch {}
      },
    };
  }
  getImage(_url, path) {
    const filename = String(path).split('/').pop();
    const img = this.$rt.images.get(filename);
    if (!img) {
      console.warn(`[${this.$rt.gameId}] Missing JAR image: ${filename}`);
      const c = document.createElement('canvas');
      c.width = 16; c.height = 16;
      return new AwtImage(c, 16, 16);
    }
    return img;
  }
  getAudioClip(_url, path) {
    const filename = String(path).split('/').pop();
    const key = `${this.$rt.gameId}/${filename}`;
    return this.$rt.sound.createClip(key);
  }
  repaint() {
    if (this.$rt.stopped) return;
    PlaySessionGuard.recordFrame();
    if (typeof this.$update === 'function') {
      this.$update(this.$rt.screenGraphics);
    }
  }
  handleEvent() { return false; }
}

export class JavaThread {
  constructor(rt, runnable = null) {
    this.$rt = rt;
    this.runnable = runnable;
    this.running = false;
  }
  _init(runnable) { this.runnable = runnable; }
  start() {
    if (this.running) return;
    this.running = true;
    this.$rt.stopped = false;
    Promise.resolve()
      .then(() => this.runnable.$run())
      .catch((err) => {
        if (err instanceof AppletStopError) return;
        console.error(`[${this.$rt.gameId}] Applet runtime error:`, err);
      });
  }
  stop() {
    this.running = false;
    this.$rt.stopped = true;
  }
}

function guessMime(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

export function createRuntime({ gameId, canvas, soundManager, onRankingUpdated }) {
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  const screenGraphics = new AwtGraphics(canvas);

  const rt = {
    gameId,
    canvas,
    sound: soundManager,
    onRankingUpdated,
    measureCtx,
    screenGraphics,
    images: new Map(),
    stopped: false,
    Applet: JavaApplet,
    Color: AwtColor,
    Font: AwtFont,
    Point: AwtPoint,
    Polygon: AwtPolygon,
    Event: AwtEvent,
    URL: JavaURL,
    LineStream: JavaLineStream,
    Date: JavaDate,
    StringBuffer: JavaStringBuffer,
    Random: JavaRandom,
    MediaTracker: JavaMediaTracker,
    Thread: JavaThread,
    JavaException,
    AppletStopError,

    toInt(v) {
      if (Number.isNaN(v)) return 0;
      if (v >= 2147483647) return 2147483647;
      if (v <= -2147483648) return -2147483648;
      return Math.trunc(v) | 0;
    },
    idiv(a, b) {
      if (b === 0) throw new JavaException('java/lang/ArithmeticException', '/ by zero');
      return Math.trunc(a / b) | 0;
    },
    irem(a, b) {
      if (b === 0) throw new JavaException('java/lang/ArithmeticException', '/ by zero');
      return (a % b) | 0;
    },
    multiArray(dims, elemType) {
      const defVal = elemType === 'Z' ? false : (elemType.startsWith('L') || elemType.startsWith('[')) ? null : 0;
      const build = (depth) => {
        const len = dims[depth] | 0;
        const arr = new Array(len);
        if (depth === dims.length - 1) arr.fill(defVal);
        else for (let i = 0; i < len; i++) arr[i] = build(depth + 1);
        return arr;
      };
      return build(0);
    },
    sleep(ms) {
      if (rt.stopped) return Promise.reject(new AppletStopError());
      const delay = Math.max(1, Math.round(ms / rt.speedMultiplier));
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (rt.stopped) reject(new AppletStopError());
          else resolve();
        }, delay);
      });
    },
    strValueOfObj(o) {
      if (o === null || o === undefined) return 'null';
      if (typeof o === 'string') return o;
      if (typeof o.toString === 'function') return o.toString();
      return String(o);
    },
    strFromChars(arr) { return arr ? String.fromCharCode(...arr) : ''; },
    strToCharArray(s) {
      const str = String(s);
      const out = new Array(str.length);
      for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i);
      return out;
    },
    strConcat(a, b) { return String(a) + String(b); },
    strEquals(a, b) { return typeof b === 'string' && String(a) === b; },
    strIndexOf(a, b) { return String(a).indexOf(String(b)); },
    strLength(a) { return String(a).length; },
    strSubstring(a, s, e) { return String(a).substring(s | 0, e | 0); },
    intValueOf(s) {
      const n = parseInt(String(s).trim(), 10);
      if (Number.isNaN(n)) throw new JavaException('java/lang/NumberFormatException', String(s));
      return { value: n | 0, intValue() { return this.value; } };
    },
    openConnection(url) { return url.openConnection(rt.onRankingUpdated); },
    println(s) { console.log(`[${rt.gameId}]`, s); },
    systemExit(code) { console.warn(`[${rt.gameId}] System.exit(${code}) intercepted`); },

    async mountJarAssets(jarBundle) {
      // Register .au bytes in memory (decoded synchronously on demand)
      for (const [fn, bytes] of jarBundle.sounds) {
        soundManager.registerAu(`${gameId}/${fn}`, bytes);
      }
      // Decode images from in-memory Blobs
      const promises = [];
      for (const [fn, bytes] of jarBundle.images) {
        promises.push(new Promise((resolve) => {
          const blob = new Blob([bytes], { type: guessMime(fn) });
          const url = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => {
            rt.images.set(fn, new AwtImage(img, img.naturalWidth, img.naturalHeight));
            URL.revokeObjectURL(url);
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            resolve();
          };
          img.src = url;
        }));
      }
      await Promise.all(promises);
    },
  };

  Object.defineProperty(rt, 'speedMultiplier', {
    value: 1.0,
    writable: false,
    configurable: false,
    enumerable: true,
  });

  return rt;
}

export function domKeyToJavaKey(e, forceLowerAlpha = false) {
  switch (e.key) {
    case 'ArrowUp': return 1004;
    case 'ArrowDown': return 1005;
    case 'ArrowLeft': return 1006;
    case 'ArrowRight': return 1007;
    case 'Enter': return 10;
    case 'Backspace': return 8;
    case 'Tab': return 9;
    case 'Escape': return 27;
    case ' ': return 32;
    default:
      if (e.key && e.key.length === 1) {
        let ch = e.key;
        if (forceLowerAlpha && ch >= 'A' && ch <= 'Z') ch = ch.toLowerCase();
        const code = ch.charCodeAt(0);
        if (code < 128) return code;
      }
      if (e.code && e.code.startsWith('Key') && e.code.length === 4) {
        const letter = e.code[3];
        return (forceLowerAlpha || !e.shiftKey ? letter.toLowerCase() : letter).charCodeAt(0);
      }
      if (e.code && e.code.startsWith('Digit') && e.code.length === 6) {
        return e.code[5].charCodeAt(0);
      }
      return 0;
  }
}
