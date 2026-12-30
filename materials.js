// 程式產生的 PBR 材質。每種材質畫四張圖：顏色、粗糙度＋金屬度、高度（算成法線）、夜間發光。沒有圖檔。
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
import { random } from './nav.js';

export const canvas = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const rgb = (r, g, b) => `rgb(${r | 0},${g | 0},${b | 0})`, grey = v => rgb(v * 255, v * 255, v * 255);

// 可無縫拼接的灰階雜訊
function noiseTile(size, cells, seed) {
  const r = random(seed), c = canvas(size), x = c.getContext('2d'), img = x.createImageData(size, size), oct = [[cells, .55], [cells * 2, .3], [cells * 4, .15]].map(([n, w]) => ({ n, w, g: Float32Array.from({ length: n * n }, r) })), f = t => t * t * (3 - 2 * t);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let v = 0;
    for (const { n, w, g } of oct) { const a = i / size * n, b = j / size * n, p = Math.floor(a), q = Math.floor(b), s = f(a - p), t = f(b - q), p1 = (p + 1) % n, q1 = (q + 1) % n; v += w * ((g[q * n + p] * (1 - s) + g[q * n + p1] * s) * (1 - t) + (g[q1 * n + p] * (1 - s) + g[q1 * n + p1] * s) * t); }
    const k = (j * size + i) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = v * 255; img.data[k + 3] = 255;
  }
  x.putImageData(img, 0, 0); return c;
}
const FINE = noiseTile(256, 64, 11), DUST = noiseTile(256, 128, 13), SOFT = noiseTile(256, 4, 12);
function grain(x, img, alpha, mode = 'overlay', scale = 1) { x.save(); x.globalAlpha = alpha; x.globalCompositeOperation = mode; x.scale(scale, scale); x.fillStyle = x.createPattern(img, 'repeat'); x.fillRect(0, 0, x.canvas.width / scale, x.canvas.height / scale); x.restore(); }

// paint(put, [顏色, 粗金, 高度, 發光], rnd)；put(x, y, w, h, { c 顏色, r 粗糙, m 金屬, z 高度, e 發光 })
function surface(w, h, bump, paint, opts = {}) {
  const C = [0, 1, 2, 3].map(() => canvas(w, h)), X = C.map(c => c.getContext('2d', { willReadFrequently: true }));
  const put = (a, b, p, q, { c, r = .8, m = 0, z = 1, e = '#000' }) => { [c, rgb(0, r * 255, m * 255), grey(z), e].forEach((f, i) => { X[i].fillStyle = f; X[i].fillRect(a, b, p, q); }); };
  paint(put, X, random(w * 31 + h + paint.length + bump * 100 | 0));
  const H = X[2].getImageData(0, 0, w, h).data, N = X[2].createImageData(w, h), at = (x, y) => H[(((y + h) % h) * w + (x + w) % w) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = (at(x - 1, y) - at(x + 1, y)) * bump, ny = (at(x, y + 1) - at(x, y - 1)) * bump, l = Math.hypot(nx, ny, 1), k = (y * w + x) * 4; N.data[k] = (nx / l * .5 + .5) * 255; N.data[k + 1] = (ny / l * .5 + .5) * 255; N.data[k + 2] = (1 / l * .5 + .5) * 255; N.data[k + 3] = 255; }
  X[2].putImageData(N, 0, 0);
  const tex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const orm = tex(C[1]), { glow, ...rest } = opts;
  const mat = new THREE.MeshStandardMaterial({ map: tex(C[0], true), roughnessMap: orm, metalnessMap: orm, normalMap: tex(C[2]), roughness: 1, metalness: 1, vertexColors: true, ...rest });
  if (glow) { mat.emissiveMap = tex(C[3], true); mat.emissive.set(0xffffff); mat.userData.glow = glow; mat.emissiveIntensity = glow[0]; }   // glow = [白天, 夜晚]
  return mat;
}

// ---- 牆面：每張 4 開間 × 4 層，一格 3.2 公尺見方；格子之間都不一樣 ----
const LIT = ['#ffd9a0', '#ffe9c8', '#ffc988', '#fff4e0', '#cfe2ff'];
function pane(put, X, rnd, x, y, w, h, o = {}) {              // 一扇窗：框、玻璃、窗簾、燈光
  const lit = rnd() < (o.lit ?? .42) ? LIT[Math.floor(rnd() * LIT.length)] : '#05070a', f = o.frame ?? 3, k = .82 + rnd() * .3;
  put(x - f, y - f, w + f * 2, h + f * 2, { c: o.frameColor ?? '#c9ccd0', r: .38, m: .7, z: .8 });
  const g = X[0].createLinearGradient(0, y, 0, y + h); g.addColorStop(0, rgb(150 * k, 172 * k, 190 * k)); g.addColorStop(1, rgb(78 * k, 94 * k, 108 * k));
  put(x, y, w, h, { c: g, r: .06, m: .88, z: .35, e: lit });
  if (rnd() < (o.curtain ?? .4)) { const d = h * (.25 + rnd() * .6), c = ['#e6dfd0', '#cfc6b6', '#b9c2c6', '#d9cdb8'][Math.floor(rnd() * 4)]; put(x, y, w, d, { c, r: .75, m: .05, z: .4, e: lit === '#05070a' ? lit : '#b98f58' }); }
  if (!o.single) put(x + w / 2 - 1.5, y, 3, h, { c: o.frameColor ?? '#c9ccd0', r: .38, m: .7, z: .75 });
}
const wash = (X, a = .16) => { grain(X[0], DUST, a * .45); grain(X[0], SOFT, a * .4, 'multiply', 2); grain(X[1], DUST, .08); };   // 只留很淡的質感，牆面保持乾淨
const FACADES = [
  // 0 二丁掛磁磚公寓：小窗、冷氣、部分鐵窗
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#efece6', r: .42 }); for (let y = 0; y < 512; y += 8) { put(0, y, 512, 1, { c: '#cfcac0', r: .8, z: .72 }); for (let x = (y / 8 % 2) * 10; x < 512; x += 20) put(x, y, 1, 8, { c: '#d6d1c8', r: .8, z: .75 }); } wash(X);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x = i * 128 + 24, y = j * 128 + 30; put(x - 7, y + 66, 94, 6, { c: '#d9d5cc', r: .6, z: 1 }); pane(put, X, rnd, x, y, 80, 60); if (rnd() < .35) for (let k = 0; k < 9; k++) put(x + k * 10, y - 2, 2, 64, { c: '#e9ebec', r: .35, m: .8, z: .95 }); if (rnd() < .4) { put(x + 18, y + 74, 42, 20, { c: '#e4e4e0', r: .5, z: 1 }); put(x + 22, y + 78, 24, 12, { c: '#8f9396', r: .5, m: .4, z: .8 }); } }
  },
  // 1 玻璃帷幕
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#8f979e', r: .3, m: .9 });
    for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) { const x = i * 64 + 2, y = j * 128; pane(put, X, rnd, x + 1, y + 34, 58, 91, { frame: 1, single: true, curtain: .14, lit: .5, frameColor: '#9aa3aa' }); const k = .8 + rnd() * .3; put(x, y + 3, 60, 28, { c: rgb(88 * k, 104 * k, 116 * k), r: .14, m: .85, z: .6 }); }
    for (let i = 0; i < 8; i++) put(i * 64 - 2, 0, 4, 512, { c: '#c2c8cc', r: .3, m: .95, z: 1 });
  },
  // 2 水平帶狀窗
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#e3e1dc', r: .75 }); wash(X, .2);
    for (let j = 0; j < 4; j++) { const y = j * 128; put(0, y + 28, 512, 3, { c: '#a9a59d', r: .8, z: .6 }); for (let i = 0; i < 8; i++) pane(put, X, rnd, i * 64 + 2, y + 34, 60, 62, { frame: 2, single: true, curtain: .3, lit: .45, frameColor: '#6d7378' }); put(0, y + 99, 512, 4, { c: '#f1efea', r: .6, z: 1 }); }
  },
  // 3 陽台公寓
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#f0ebe2', r: .7 }); wash(X, .18);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const x = i * 128, y = j * 128; if ((i + j * 3) % 4 === 1) { pane(put, X, rnd, x + 34, y + 36, 60, 56); continue; }
      put(x + 10, y + 14, 108, 100, { c: '#59554f', r: .85, z: .25 }); pane(put, X, rnd, x + 26, y + 22, 76, 90, { lit: .5, frame: 2 });
      if (rnd() < .5) for (let k = 0; k < 5; k++) put(x + 18 + k * 18, y + 40 + rnd() * 6, 11, 18 + rnd() * 12, { c: `hsl(${rnd() * 360},35%,${55 + rnd() * 25}%)`, r: .9, z: .4 });
      if (rnd() < .5) { put(x + 8, y + 74, 112, 42, { c: '#dcd6ca', r: .6, z: 1 }); } else for (let k = 0; k < 19; k++) put(x + 9 + k * 6, y + 74, 2, 42, { c: '#d3d6d8', r: .35, m: .85, z: .95 });
      put(x + 6, y + 71, 116, 4, { c: '#f7f4ee', r: .5, z: 1 });
    }
  },
  // 4 石材與直式長窗
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#ddd5c8', r: .5 }); for (let j = 0; j < 8; j++) { put(0, j * 64, 512, 2, { c: '#b3a998', r: .8, z: .7 }); for (let i = 0; i < 4; i++) put(i * 128 + (j % 2) * 64, j * 64, 2, 64, { c: '#b8ae9e', r: .8, z: .72 }); } wash(X, .22);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) pane(put, X, rnd, i * 64 + 19, j * 128 + 20, 27, 92, { single: true, frame: 4, frameColor: '#5c534a', curtain: .35 });
  },
  // 5 粉刷牆老屋：木框窗、雨遮
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#f3eee4', r: .88 }); wash(X, .3); grain(X[2], FINE, .25);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x = i * 128 + 30 + rnd() * 6, y = j * 128 + 40; if (rnd() < .12) continue; pane(put, X, rnd, x, y, 64, 52, { frameColor: ['#6f5a43', '#e8e6e0', '#4f6660'][Math.floor(rnd() * 3)], frame: 4 }); put(x - 10, y - 14, 84, 8, { c: ['#5f7f74', '#9b5a48', '#cfcac0'][Math.floor(rnd() * 3)], r: .55, m: .2, z: 1 }); X[0].globalAlpha = .12; X[0].fillStyle = '#6b6152'; X[0].fillRect(x + 6, y + 60, 5, 30); X[0].fillRect(x + 48, y + 60, 4, 22); X[0].globalAlpha = 1; }
  },
  // 6 直向格柵辦公樓
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#4c5359', r: .4, m: .5 }); for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) pane(put, X, rnd, i * 64 + 12, j * 128 + 14, 48, 104, { single: true, frame: 1, lit: .5, curtain: .1, frameColor: '#3d4348' });
    for (let i = 0; i < 16; i++) put(i * 32 + 3, 0, 7, 512, { c: '#ece9e2', r: .45, m: .1, z: 1 });
  },
];

// ---- 店面：8 種樣式排成 4 × 2，一格寬 4 公尺、高 2.9 公尺 ----
function shopfronts(put, X, rnd) {
  const goods = (x, y, w, h, hues, e = 1) => {              // 層架：一排排大小不一的商品，下方有層板
    for (let b = y; b < y + h - 10; b += 22) {
      for (let a = x; a < x + w - 5;) { const n = 1 + Math.floor(rnd() * 4), u = hues[Math.floor(rnd() * hues.length)] + rnd() * 24, l = 46 + rnd() * 30, t = 9 + rnd() * 8, p = 3 + rnd() * 3.5, s = 18 + rnd() * 26; for (let i = 0; i < n && a < x + w - 5; i++, a += p + .8) put(a, b + 18 - t, p, t, { c: `hsl(${u},${s}%,${l}%)`, r: .5, z: .4, e: `hsl(${u},${s}%,${l * e}%)` }); a += rnd() * 3; }
      put(x, b + 18, w, 2, { c: '#d9d3c6', r: .5, z: .5, e: '#6b6252' });
    }
  };
  const style = [
    { wall: '#eef4f5', in: '#f4f8f8', hues: [0, 30, 120, 200], frame: '#dfe5e8' }, { wall: '#5a4433', in: '#c99b66', hues: [20, 35], frame: '#4a3526' },
    { wall: '#e8efec', in: '#dfeee8', hues: [160, 190], frame: '#b9c6c1' }, { wall: '#7d2b22', in: '#e0a45e', hues: [10, 40], frame: '#5b2019' },
    { wall: '#2f3338', in: '#e9dccb', hues: [330, 210, 40], frame: '#25282c' }, { wall: '#4f6b4a', in: '#e6d9a8', hues: [10, 50, 95], frame: '#d9d4c4' },
  ];
  for (let k = 0; k < 8; k++) {
    const x = k % 4 * 256, y = Math.floor(k / 4) * 256;
    if (k === 6) { put(x, y, 256, 256, { c: '#8d9499', r: .5, m: .6 }); for (let j = 0; j < 256; j += 9) put(x + 8, y + j, 240, 3, { c: '#6f767b', r: .5, m: .7, z: .55 }); put(x, y, 8, 256, { c: '#5f656a', r: .5, m: .5 }); put(x + 248, y, 8, 256, { c: '#5f656a', r: .5, m: .5 }); continue; }
    if (k === 7) { put(x, y, 256, 256, { c: '#d8d2c6', r: .8 }); put(x + 150, y + 40, 84, 216, { c: '#8a2f2a', r: .4, m: .3, z: .6 }); for (let j = 0; j < 3; j++) put(x + 162, y + 56 + j * 64, 60, 48, { c: '#9c3b34', r: .35, m: .3, z: .9 }); pane(put, X, rnd, x + 26, y + 70, 92, 80); continue; }
    const s = style[k]; put(x, y, 256, 256, { c: s.wall, r: .5 });
    const g = X[3].createLinearGradient(0, y, 0, y + 256); g.addColorStop(0, s.in); g.addColorStop(1, '#4a3b2a');
    put(x + 10, y + 18, 236, 226, { c: s.in, r: .5, z: .3, e: g });
    if (k === 5) { goods(x + 20, y + 36, 216, 78, s.hues, .6); for (let j = 0; j < 3; j++) { put(x + 14, y + 126 + j * 42, 228, 36, { c: '#9b7a4e', r: .8, z: .8 }); for (let a = x + 18; a < x + 236; a += 11) { const u = s.hues[Math.floor((a - x) / 56) % s.hues.length] + rnd() * 10; for (let i = 0; i < 3; i++) put(a + (i % 2) * 5, y + 120 + j * 42 + i * 5, 9, 8, { c: `hsl(${u},58%,${44 + rnd() * 16}%)`, r: .45, z: .9, e: `hsl(${u},50%,24%)` }); } } continue; }
    goods(x + 18, y + (k === 2 ? 150 : 70), 150, k === 1 || k === 3 ? 60 : k === 2 ? 60 : 150, s.hues, .8);
    if (k === 1 || k === 3) put(x + 16, y + 168, 150, 70, { c: k === 1 ? '#6b4a31' : '#8b3a2c', r: .5, z: .5, e: '#2a1a10' });
    if (k === 2) put(x + 12, y + 90, 232, 46, { c: '#ffffff', r: .4, z: .5, e: '#dff5ee' });
    // 玻璃反光：斜向亮帶
    X[0].save(); X[0].beginPath(); X[0].rect(x + 10, y + 18, 236, 226); X[0].clip(); X[0].globalAlpha = .16; X[0].fillStyle = '#e8f3fb'; X[0].beginPath(); X[0].moveTo(x + 40, y); X[0].lineTo(x + 110, y); X[0].lineTo(x + 20, y + 256); X[0].lineTo(x - 50, y + 256); X[0].fill(); X[0].beginPath(); X[0].moveTo(x + 190, y); X[0].lineTo(x + 215, y); X[0].lineTo(x + 125, y + 256); X[0].lineTo(x + 100, y + 256); X[0].fill(); X[0].restore();
    X[1].globalAlpha = .75; X[1].fillStyle = rgb(0, 20, 60); X[1].fillRect(x + 10, y + 18, 236, 226); X[1].globalAlpha = 1;
    for (const [a, w] of [[4, 7], [92, 4], [172, 6], [245, 7]]) put(x + a, y + 14, w, 242, { c: s.frame, r: .35, m: .5, z: 1 }); put(x + 4, y + 12, 248, 7, { c: s.frame, r: .35, m: .5, z: 1 }); put(x + 4, y + 236, 248, 20, { c: s.frame, r: .5, m: .3, z: 1 }); put(x + 180, y + 130, 4, 34, { c: '#e6e8ea', r: .2, m: 1, z: 1 });
  }
}

// ---- 植物：左上闊葉、右上開花、左下棕櫚葉、右下灌木草叢 ----
function foliage() {
  const c = canvas(512), x = c.getContext('2d'), rnd = random(77);
  const leaves = (cx, cy, n, rad, hue, flower) => { for (let i = 0; i < n; i++) { const a = rnd() * 6.283, d = Math.sqrt(rnd()) * rad * (.82 + .18 * Math.sin(a * 5)), px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d, l = 20 + 22 * (1 - (py - cy + rad) / (2 * rad)) + rnd() * 12; x.save(); x.translate(px, py); x.rotate(rnd() * 6.283); x.fillStyle = flower && rnd() < .1 ? `hsl(${48 + rnd() * 8},80%,${50 + rnd() * 15}%)` : `hsl(${hue + rnd() * 20},${26 + rnd() * 14}%,${l}%)`; x.beginPath(); x.ellipse(0, 0, 4.6 + rnd() * 2.4, 2 + rnd() * 1, 0, 0, 6.283); x.fill(); x.restore(); } };
  leaves(128, 128, 1150, 116, 82); leaves(384, 128, 1100, 114, 76, true);
  x.lineCap = 'round'; for (let i = 0; i < 60; i++) { const u = i / 60, px = 14 + u * 228, len = 74 * Math.sin(Math.PI * Math.min(1, u * 1.05 + .06)) + 6; for (const s of [-1, 1]) { x.strokeStyle = `hsl(${84 + rnd() * 16},${38 + rnd() * 12}%,${24 + rnd() * 18}%)`; x.lineWidth = 3.4; x.beginPath(); x.moveTo(px, 384); x.quadraticCurveTo(px + 14, 384 + s * len * .5, px + 26, 384 + s * len); x.stroke(); } } x.strokeStyle = '#7c7a45'; x.lineWidth = 5; x.beginPath(); x.moveTo(4, 384); x.lineTo(240, 384); x.stroke();
  for (let i = 0; i < 260; i++) { const px = 266 + rnd() * 236, h = 60 + rnd() * 150; x.strokeStyle = `hsl(${80 + rnd() * 24},${36 + rnd() * 16}%,${20 + rnd() * 24}%)`; x.lineWidth = 3; x.beginPath(); x.moveTo(px, 511); x.quadraticCurveTo(px + rnd() * 10 - 5, 511 - h * .6, px + rnd() * 50 - 25, 511 - h); x.stroke(); } leaves(384, 420, 760, 86, 92);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: t, alphaTest: .45, side: THREE.DoubleSide, vertexColors: true, roughness: .75, metalness: 0 });
  m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')); };   // 葉片背面不變黑
  return m;
}

// ---- 看板與彩繪牆（自創圖案）----
function posters() {
  const c = canvas(1024, 512), x = c.getContext('2d'), rnd = random(5);
  [['慢慢開', '平安回家', '#0b3a5b', '#ffd35a'], ['今天吃什麼', '巷口轉角有好味道', '#c8432b', '#fff3df'], ['夏日音樂節', '河濱公園 每週六', '#4b2a86', '#ff9ad5'], ['記得繫安全帶', '全家都要', '#0d6b55', '#eafff6']].forEach(([a, b, bg, fg], i) => { const y = i * 128, g = x.createLinearGradient(0, y, 512, y + 128); g.addColorStop(0, bg); g.addColorStop(1, '#101820'); x.fillStyle = g; x.fillRect(0, y, 512, 128); x.fillStyle = fg; x.globalAlpha = .25; x.beginPath(); x.arc(430, y + 60, 74, 0, 7); x.fill(); x.globalAlpha = 1; x.font = '800 56px system-ui,"Noto Sans TC",sans-serif'; x.fillText(a, 26, y + 68, 380); x.font = '500 27px system-ui,"Noto Sans TC",sans-serif'; x.fillText(b, 28, y + 106, 400); });
  for (let k = 0; k < 4; k++) { const y = k * 128, h = [190, 330, 25, 265][k]; x.save(); x.beginPath(); x.rect(512, y, 512, 128); x.clip(); x.fillStyle = `hsl(${h},45%,42%)`; x.fillRect(512, y, 512, 128); for (let i = 0; i < 26; i++) { x.fillStyle = `hsl(${h + rnd() * 160 - 60},${50 + rnd() * 25}%,${38 + rnd() * 34}%)`; const px = 512 + rnd() * 512, py = y + rnd() * 128, r = 14 + rnd() * 46; x.beginPath(); if (i % 3) x.ellipse(px, py, r, r * (.4 + rnd() * .6), rnd() * 3, 0, 7); else { x.moveTo(px, py - r); x.quadraticCurveTo(px + r * 1.6, py, px, py + r); x.quadraticCurveTo(px - r * .4, py, px, py - r); } x.fill(); } x.restore(); }
  grain(x, SOFT, .15, 'multiply', 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return Object.assign(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: .05, roughness: .55, metalness: 0 }), { userData: { glow: [.04, .38] } });
}

// 路面貼花：補丁、人孔蓋、裂縫
function decals() {
  const c = canvas(512), x = c.getContext('2d'), rnd = random(9);
  x.fillStyle = 'rgba(52,54,58,.62)'; x.fillRect(10, 10, 236, 236); x.strokeStyle = 'rgba(28,29,31,.8)'; x.lineWidth = 5; x.strokeRect(12, 12, 232, 232);
  x.fillStyle = '#4b4d50'; x.beginPath(); x.arc(384, 128, 108, 0, 7); x.fill(); x.strokeStyle = '#2c2e30'; x.lineWidth = 9; x.stroke(); x.fillStyle = '#5d6063'; for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) if (Math.hypot(i - 4, j - 4) < 4.3) x.fillRect(306 + i * 18, 50 + j * 18, 10, 10);
  x.strokeStyle = 'rgba(30,31,33,.75)'; for (let k = 0; k < 4; k++) { let px = 40 + k * 50, py = 262; x.lineWidth = 1.5 + rnd() * 2; x.beginPath(); x.moveTo(px, py); while (py < 505) { px += rnd() * 26 - 13; py += 8 + rnd() * 14; x.lineTo(px, py); } x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: .8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
}

// 示範路線：兩側亮線、中間淡色，加上前進箭頭，不蓋住路面質感
function guide() {
  const c = canvas(128, 256), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 128, 0); [[0, .95], [.07, .95], [.1, .34], [.5, .2], [.9, .34], [.93, .95], [1, .95]].forEach(([p, a]) => g.addColorStop(p, `rgba(40,240,165,${a})`)); x.fillStyle = g; x.fillRect(0, 0, 128, 256);
  x.strokeStyle = 'rgba(215,255,238,.9)'; x.lineWidth = 13; x.lineJoin = 'round'; x.beginPath(); x.moveTo(36, 150); x.lineTo(64, 108); x.lineTo(92, 150); x.stroke();
  const t = new THREE.CanvasTexture(c); t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
}
// 夜間燈光落在地面的光暈
function pool() {
  const c = canvas(128), x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 2, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.35, 'rgba(255,255,255,.38)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
}

export function makeMaterials() {
  const flat = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o }), M = {
    asphalt: surface(512, 512, .35, (put, X, rnd) => { put(0, 0, 512, 512, { c: '#8b8a87', r: .84, z: .5 }); grain(X[0], DUST, .13); grain(X[0], SOFT, .1, 'multiply', 2); grain(X[2], DUST, .7); grain(X[1], SOFT, .25, 'overlay', 2); for (let i = 0; i < 500; i++) { const v = rnd() < .5 ? 150 : 116; X[0].fillStyle = rgb(v, v, v + 2); X[0].fillRect(rnd() * 512, rnd() * 512, 1.5, 1.5); } }),
    paving: surface(512, 512, 1.6, (put, X, rnd) => { put(0, 0, 512, 512, { c: '#8c8880', r: .9, z: .55 }); for (let j = 0; j < 16; j++) for (let i = -1; i < 8; i++) { const k = .92 + rnd() * .14; put(i * 64 + (j % 2) * 32 + 1, j * 32 + 1, 62, 30, { c: rgb(186 * k, 181 * k, 171 * k), r: .7 + rnd() * .1, z: .97 }); } grain(X[0], DUST, .14); grain(X[0], SOFT, .07, 'multiply', 2); }),
    wall: surface(256, 256, .8, (put, X) => { put(0, 0, 256, 256, { c: '#e2ded6', r: .85, z: .8 }); grain(X[0], SOFT, .07, 'multiply'); grain(X[0], DUST, .1); grain(X[2], DUST, .3); for (let j = 0; j < 2; j++) put(0, j * 128, 256, 1.5, { c: '#c4beb3', r: .9, z: .6 }); }),
    sheet: surface(256, 256, 3, (put, X) => { put(0, 0, 256, 256, { c: '#dfe2e3', r: .42, m: .45 }); for (let i = 0; i < 256; i += 16) { put(i, 0, 5, 256, { c: '#c3c8ca', r: .45, m: .5, z: .55 }); } grain(X[0], SOFT, .16, 'multiply'); }),
    grass: surface(256, 256, 1.2, (put, X) => { put(0, 0, 256, 256, { c: '#6f8a48', r: .95, z: .5 }); grain(X[0], FINE, .6); grain(X[0], SOFT, .3, 'multiply'); grain(X[2], FINE, .9); }),
    shop: surface(1024, 512, 1.2, shopfronts, { glow: [.22, .95] }),
    leaf: foliage(), poster: posters(), decal: decals(), guide: guide(), pool: pool(),
    plain: flat({ roughness: .72, metalness: .04 }), gloss: flat({ roughness: .24, metalness: .35 }), steel: flat({ roughness: .24, metalness: .95 }),
    paint: flat({ roughness: .6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    puddle: new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: .03, metalness: .15, transparent: true, opacity: .72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    light: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
  FACADES.forEach((f, i) => { M['facade' + i] = surface(512, 512, [1.6, 1, 1.2, 1.6, 1.6, 1.4, 1.6][i], f, { glow: [0, .8] }); });
  return M;
}
