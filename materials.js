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
function grain(x, img, alpha, mode = 'overlay', scale = 1) { x.save(); x.setTransform(scale, 0, 0, scale, 0, 0); x.globalAlpha = alpha; x.globalCompositeOperation = mode; x.fillStyle = x.createPattern(img, 'repeat'); x.fillRect(0, 0, x.canvas.width / scale, x.canvas.height / scale); x.restore(); }

// 高度圖 → 法線圖，在顯示卡上算
let gl = null, K = 1;                                       // K：貼圖放大倍率（電腦 2、手機 1.5）
const NORMAL = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { h: { value: null }, px: { value: new THREE.Vector2() }, bump: { value: 1 } }, vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: 'varying vec2 u; uniform sampler2D h; uniform vec2 px; uniform float bump; float H(float x, float y){ return texture2D(h, u + vec2(x, y) * px).r; } void main(){ gl_FragColor = vec4(normalize(vec3((H(-1., 0.) - H(1., 0.)) * bump, (H(0., -1.) - H(0., 1.)) * bump, 1.)) * .5 + .5, 1.); }' });
const QUAD = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), NORMAL), FLAT = new THREE.Camera(); QUAD.frustumCulled = false;
function normalMap(c, bump) {
  const src = new THREE.CanvasTexture(c); src.wrapS = src.wrapT = THREE.RepeatWrapping; src.generateMipmaps = false; src.minFilter = THREE.LinearFilter;
  const rt = new THREE.WebGLRenderTarget(c.width, c.height, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 8, depthBuffer: false });
  NORMAL.uniforms.h.value = src; NORMAL.uniforms.px.value.set(1 / c.width, 1 / c.height); NORMAL.uniforms.bump.value = bump; gl.setRenderTarget(rt); gl.render(QUAD, FLAT); gl.setRenderTarget(null); src.dispose(); c.width = c.height = 0; return rt.texture;
}

// paint(put, [顏色, 粗金, 高度, 發光], rnd)；put(x, y, w, h, { c 顏色, r 粗糙, m 金屬, z 高度, e 發光 })。座標固定用原始尺寸，解析度由 K 決定
function surface(w, h, bump, paint, opts = {}) {
  const k = [K, 1, K, 1], C = k.map(k => canvas(w * k, h * k)), X = C.map((c, i) => { const x = c.getContext('2d'); x.scale(k[i], k[i]); return x; });
  const put = (a, b, p, q, { c, r = .8, m = 0, z = 1, e = '#000' }) => { [c, rgb(0, r * 255, m * 255), grey(z), e].forEach((f, i) => { X[i].fillStyle = f; X[i].fillRect(a, b, p, q); }); };
  paint(put, X, random(w * 31 + h + paint.length + bump * 100 | 0));
  const tex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const orm = tex(C[1]), { glow, ...rest } = opts;
  const mat = new THREE.MeshStandardMaterial({ map: tex(C[0], true), roughnessMap: orm, metalnessMap: orm, normalMap: normalMap(C[2], bump * K), roughness: 1, metalness: 1, vertexColors: true, ...rest });
  if (glow) { mat.emissiveMap = tex(C[3], true); mat.emissive.set(0xffffff); mat.userData.glow = glow; mat.emissiveIntensity = glow[0]; }   // glow = [白天, 夜晚]
  return mat;
}
// 只畫在顏色圖上的漸層陰影：窗洞內側、窗台下、樓板下。dir：陰影最深的一側
function shade(X, x, y, w, h, a, dir = 't') { const g = dir === 't' ? X[0].createLinearGradient(0, y, 0, y + h) : dir === 'b' ? X[0].createLinearGradient(0, y + h, 0, y) : dir === 'l' ? X[0].createLinearGradient(x, 0, x + w, 0) : X[0].createLinearGradient(x + w, 0, x, 0); g.addColorStop(0, `rgba(12,14,20,${a})`); g.addColorStop(1, 'rgba(12,14,20,0)'); X[0].fillStyle = g; X[0].fillRect(x, y, w, h); }

// ---- 牆面：每張 4 開間 × 4 層，一格 3.2 公尺見方；格子之間都不一樣 ----
const LIT = ['#ffd9a0', '#ffe9c8', '#ffc988', '#fff4e0', '#cfe2ff'];
function pane(put, X, rnd, x, y, w, h, o = {}) {              // 一扇窗：框、玻璃、窗簾或百葉、燈光、內側陰影
  const lit = rnd() < (o.lit ?? .42) ? LIT[Math.floor(rnd() * LIT.length)] : '#05070a', f = o.frame ?? 3, k = .82 + rnd() * .3, on = lit !== '#05070a', fc = o.frameColor ?? '#c9ccd0';
  if (f > 1) { put(x - f - 1.5, y - f - 1.5, w + f * 2 + 3, h + f * 2 + 3, { c: 'rgba(30,30,34,.45)', r: .8, z: .55 }); shade(X, x - f, y + h + f + 1, w + f * 2, 12, .32); }
  put(x - f, y - f, w + f * 2, h + f * 2, { c: fc, r: .38, m: .7, z: .85 });
  const g = X[0].createLinearGradient(0, y, 0, y + h); g.addColorStop(0, rgb(150 * k, 172 * k, 190 * k)); g.addColorStop(1, rgb(74 * k, 90 * k, 104 * k));
  put(x, y, w, h, { c: g, r: .06, m: .88, z: .3, e: lit });
  if (on) { const e = X[3].createLinearGradient(0, y, 0, y + h); e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(20,10,0,.55)'); X[3].fillStyle = e; X[3].fillRect(x, y, w, h); }
  const kind = rnd(), cut = o.curtain ?? .4;
  if (kind < cut * .65) {                                   // 布窗簾，有皺褶
    const c = ['#e6dfd0', '#cfc6b6', '#b9c2c6', '#d9cdb8', '#c9a99a'][Math.floor(rnd() * 5)], side = rnd() < .5, d = side ? h : h * (.3 + rnd() * .55), p = side ? w * (.2 + rnd() * .16) : w;
    for (const a of side ? [x, x + w - p] : [x]) { put(a, y, p, d, { c, r: .8, m: 0, z: .4, e: on ? '#b98f58' : lit }); X[0].fillStyle = 'rgba(70,58,44,.2)'; for (let u = a + 2; u < a + p - 1; u += 4.2) X[0].fillRect(u, y, 1.6, d); }
  } else if (kind < cut) { const d = h * (.35 + rnd() * .65); for (let v = 0; v < d; v += 3.4) put(x, y + v, w, 2.3, { c: '#dcdad4', r: .6, m: .1, z: .42, e: on ? '#c9a878' : lit }); }   // 百葉
  if (!o.single) put(x + w / 2 - 1.5, y, 3, h, { c: fc, r: .38, m: .7, z: .8 });
  shade(X, x, y, w, Math.min(12, h * .2), .55); shade(X, x, y, Math.min(7, w * .2), h, .34, 'l');
}
function cooler(put, X, x, y) {                              // 冷氣室外機：風扇網、散熱片、下方陰影
  put(x, y, 44, 27, { c: '#e2e2dd', r: .5, z: 1 }); put(x + 30, y + 3, 11, 21, { c: '#b9bbb8', r: .5, z: .9 }); for (let i = 0; i < 6; i++) put(x + 30, y + 4 + i * 3.4, 11, 1.2, { c: '#8f918f', r: .5, z: .75 });
  for (const c of [X[0], X[2]]) { c.fillStyle = c === X[0] ? '#4b4e51' : grey(.6); c.beginPath(); c.arc(x + 15.5, y + 13.5, 10.5, 0, 7); c.fill(); } X[0].strokeStyle = '#a9abaa'; X[0].lineWidth = .8; for (let r = 3; r < 11; r += 2.5) { X[0].beginPath(); X[0].arc(x + 15.5, y + 13.5, r, 0, 7); X[0].stroke(); } shade(X, x, y + 27, 44, 9, .4);
}
function pipe(put, X, x, c = '#c9c6be') { put(x, 0, 5, 512, { c, r: .5, z: 1 }); X[0].fillStyle = 'rgba(20,20,24,.28)'; X[0].fillRect(x + 5, 0, 3.4, 512); X[0].fillStyle = 'rgba(255,255,255,.35)'; X[0].fillRect(x + 1, 0, 1.2, 512); for (let y = 20; y < 512; y += 64) put(x - 1.5, y, 8, 3, { c: '#8b8a86', r: .5, m: .4, z: 1 }); }
const slabs = (X, a = .16) => { for (let j = 0; j < 4; j++) shade(X, 0, j * 128, 512, 26, a); };                 // 每層樓板下方稍暗
const wash = (X, a = .16) => { grain(X[0], DUST, a * .45); grain(X[0], SOFT, a * .4, 'multiply', 2); grain(X[1], DUST, .08); };   // 只留很淡的質感，牆面保持乾淨
const FACADES = [
  // 0 二丁掛磁磚公寓：小窗、冷氣、部分鐵窗
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#efece6', r: .42 }); for (let y = 0; y < 512; y += 8) { put(0, y, 512, 1, { c: '#cfcac0', r: .8, z: .72 }); for (let x = (y / 8 % 2) * 10 - 20; x < 512; x += 20) { const v = rnd(); X[0].fillStyle = v < .5 ? `rgba(120,96,70,${v * .16})` : `rgba(255,255,255,${(v - .5) * .3})`; X[0].fillRect(x + 1, y + 1, 19, 7); put(x, y, 1, 8, { c: '#d6d1c8', r: .8, z: .75 }); } } wash(X); slabs(X); pipe(put, X, 121); pipe(put, X, 380, '#a9b0b0');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x = i * 128 + 24, y = j * 128 + 30; put(x - 7, y + 66, 94, 6, { c: '#d9d5cc', r: .6, z: 1 }); pane(put, X, rnd, x, y, 80, 60); if (rnd() < .35) for (let k = 0; k < 9; k++) put(x + k * 10, y - 2, 2, 64, { c: '#e9ebec', r: .35, m: .8, z: .95 }); if (rnd() < .4) cooler(put, X, x + 18, y + 72); }
  },
  // 1 玻璃帷幕
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#8f979e', r: .3, m: .9 });
    for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) { const x = i * 64 + 2, y = j * 128; pane(put, X, rnd, x + 1, y + 34, 58, 91, { frame: 1, single: true, curtain: .14, lit: .5, frameColor: '#9aa3aa' }); const k = .8 + rnd() * .3; put(x, y + 3, 60, 28, { c: rgb(88 * k, 104 * k, 116 * k), r: .14, m: .85, z: .6 }); put(x, y + 31, 60, 2, { c: '#aeb6bb', r: .3, m: .9, z: .9 }); shade(X, x, y + 33, 60, 8, .4); }
    for (let i = 0; i < 8; i++) put(i * 64 - 2, 0, 4, 512, { c: '#c2c8cc', r: .3, m: .95, z: 1 });
  },
  // 2 水平帶狀窗
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#e3e1dc', r: .75 }); wash(X, .2);
    for (let j = 0; j < 4; j++) { const y = j * 128; put(0, y + 28, 512, 3, { c: '#a9a59d', r: .8, z: .6 }); for (let i = 0; i < 8; i++) pane(put, X, rnd, i * 64 + 2, y + 34, 60, 62, { frame: 2, single: true, curtain: .3, lit: .45, frameColor: '#6d7378' }); put(0, y + 99, 512, 4, { c: '#f1efea', r: .6, z: 1 }); shade(X, 0, y + 103, 512, 12, .3); for (let i = 0; i < 4; i++) { put(i * 128, y + 103, 1.2, 53, { c: '#bdb9b1', r: .8, z: .7 }); if (rnd() < .2) cooler(put, X, i * 128 + 40, y + 2); } }
  },
  // 3 陽台公寓
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#f0ebe2', r: .7 }); wash(X, .18); slabs(X, .2); pipe(put, X, 125, '#d8d3c8');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const x = i * 128, y = j * 128; if ((i + j * 3) % 4 === 1) { pane(put, X, rnd, x + 34, y + 36, 60, 56); continue; }
      put(x + 10, y + 14, 108, 100, { c: '#6a655d', r: .85, z: .25 }); shade(X, x + 10, y + 14, 108, 34, .7); shade(X, x + 10, y + 14, 20, 100, .45, 'l'); pane(put, X, rnd, x + 26, y + 22, 76, 90, { lit: .5, frame: 2 });
      if (rnd() < .5) for (let k = 0; k < 5; k++) put(x + 18 + k * 18, y + 40 + rnd() * 6, 11, 18 + rnd() * 12, { c: `hsl(${rnd() * 360},35%,${55 + rnd() * 25}%)`, r: .9, z: .4 });
      if (rnd() < .5) { put(x + 8, y + 74, 112, 42, { c: '#dcd6ca', r: .6, z: 1 }); } else for (let k = 0; k < 19; k++) put(x + 9 + k * 6, y + 74, 2, 42, { c: '#d3d6d8', r: .35, m: .85, z: .95 });
      put(x + 6, y + 71, 116, 4, { c: '#f7f4ee', r: .5, z: 1 }); shade(X, x + 6, y + 75, 116, 5, .25); shade(X, x + 6, y + 116, 116, 10, .34); if (rnd() < .4) for (let i = 0; i < 5; i++) { X[0].fillStyle = `hsl(${85 + rnd() * 30},38%,${24 + rnd() * 16}%)`; X[0].beginPath(); X[0].ellipse(x + 20 + i * 9 + rnd() * 5, y + 69 - rnd() * 6, 6, 5, 0, 0, 7); X[0].fill(); }
    }
  },
  // 4 石材與直式長窗
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#ddd5c8', r: .5 }); for (let j = 0; j < 8; j++) { put(0, j * 64, 512, 2, { c: '#b3a998', r: .8, z: .7 }); for (let i = 0; i < 4; i++) put(i * 128 + (j % 2) * 64, j * 64, 2, 64, { c: '#b8ae9e', r: .8, z: .72 }); } for (let j = 0; j < 8; j++) for (let i = 0; i < 4; i++) { const v = rnd(); X[0].fillStyle = v < .5 ? `rgba(110,92,70,${v * .14})` : `rgba(255,250,240,${(v - .5) * .24})`; X[0].fillRect(i * 128 + (j % 2) * 64 + 2, j * 64 + 2, 126, 62); } wash(X, .22); slabs(X, .1);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) pane(put, X, rnd, i * 64 + 19, j * 128 + 20, 27, 92, { single: true, frame: 4, frameColor: '#5c534a', curtain: .35 });
  },
  // 5 粉刷牆老屋：木框窗、雨遮
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#f3eee4', r: .88 }); wash(X, .3); grain(X[2], FINE, .25); slabs(X, .12); pipe(put, X, 8, '#b7b0a2'); X[0].strokeStyle = 'rgba(40,40,44,.6)'; X[0].lineWidth = 1.2; for (const y of [118, 246, 374]) { X[0].beginPath(); X[0].moveTo(0, y); X[0].bezierCurveTo(170, y + 7, 340, y - 4, 512, y); X[0].stroke(); }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x = i * 128 + 30 + rnd() * 6, y = j * 128 + 40; if (rnd() < .12) continue; pane(put, X, rnd, x, y, 64, 52, { frameColor: ['#6f5a43', '#e8e6e0', '#4f6660'][Math.floor(rnd() * 3)], frame: 4 }); put(x - 10, y - 14, 84, 8, { c: ['#5f7f74', '#9b5a48', '#cfcac0'][Math.floor(rnd() * 3)], r: .55, m: .2, z: 1 }); shade(X, x - 10, y - 6, 84, 12, .42); if (rnd() < .3) cooler(put, X, x + 10, y + 60); X[0].globalAlpha = .1; X[0].fillStyle = '#6b6152'; X[0].fillRect(x + 6, y + 60, 5, 30); X[0].fillRect(x + 48, y + 60, 4, 22); X[0].globalAlpha = 1; }
  },
  // 6 直向格柵辦公樓
  (put, X, rnd) => {
    put(0, 0, 512, 512, { c: '#4c5359', r: .4, m: .5 }); for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) pane(put, X, rnd, i * 64 + 12, j * 128 + 14, 48, 104, { single: true, frame: 1, lit: .5, curtain: .1, frameColor: '#3d4348' });
    for (let i = 0; i < 16; i++) { put(i * 32 + 3, 0, 7, 512, { c: '#ece9e2', r: .45, m: .1, z: 1 }); shade(X, i * 32 + 10, 0, 9, 512, .5, 'l'); }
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
    for (let i = 0; i < 4; i++) put(x + 24 + i * 56, y + 26, 34, 5, { c: '#fffdf4', r: .4, z: .3, e: '#ffffff' });
    shade(X, x + 10, y + 18, 236, 40, .35); shade(X, x + 10, y + 200, 236, 44, .4, 'b'); shade(X, x + 10, y + 18, 26, 226, .3, 'l'); shade(X, x + 220, y + 18, 26, 226, .3, 'r');
    for (let i = 0; i < 3; i++) { const u = x + 20 + rnd() * 190, v = y + 96 + rnd() * 70, a = 14 + rnd() * 14, b = a * (1.1 + rnd() * .4); put(u, v, a, b, { c: ['#f7f3ea', '#ffd84d', '#e8483c', '#3f8fd6'][Math.floor(rnd() * 4)], r: .5, z: .5, e: '#3a3a38' }); X[0].fillStyle = 'rgba(30,30,30,.55)'; for (let q = 0; q < 3; q++) X[0].fillRect(u + 2, v + 4 + q * b * .26, a * (.5 + rnd() * .35), 1.6); }
    // 玻璃反光：斜向亮帶
    X[0].save(); X[0].beginPath(); X[0].rect(x + 10, y + 18, 236, 226); X[0].clip(); X[0].globalAlpha = .16; X[0].fillStyle = '#e8f3fb'; X[0].beginPath(); X[0].moveTo(x + 40, y); X[0].lineTo(x + 110, y); X[0].lineTo(x + 20, y + 256); X[0].lineTo(x - 50, y + 256); X[0].fill(); X[0].beginPath(); X[0].moveTo(x + 190, y); X[0].lineTo(x + 215, y); X[0].lineTo(x + 125, y + 256); X[0].lineTo(x + 100, y + 256); X[0].fill(); X[0].restore();
    X[1].globalAlpha = .75; X[1].fillStyle = rgb(0, 20, 60); X[1].fillRect(x + 10, y + 18, 236, 226); X[1].globalAlpha = 1;
    for (const [a, w] of [[4, 7], [92, 4], [172, 6], [245, 7]]) put(x + a, y + 14, w, 242, { c: s.frame, r: .35, m: .5, z: 1 }); put(x + 4, y + 12, 248, 7, { c: s.frame, r: .35, m: .5, z: 1 }); put(x + 4, y + 236, 248, 20, { c: s.frame, r: .5, m: .3, z: 1 }); put(x + 180, y + 130, 4, 34, { c: '#e6e8ea', r: .2, m: 1, z: 1 });
  }
}

// ---- 植物：左上闊葉、右上開花、左下棕櫚葉、右下灌木草叢 ----
function foliage() {
  const c = canvas(1024), x = c.getContext('2d'), rnd = random(77); x.scale(2, 2);
  const leaves = (cx, cy, n, rx, ry, hue, flower) => { for (let i = 0; i < n; i++) { const a = rnd() * 6.283, d = Math.sqrt(rnd()) * (.8 + .2 * Math.sin(a * 5 + cx)), px = cx + Math.cos(a) * d * rx, py = cy + Math.sin(a) * d * ry, l = 11 + 17 * i / n + 13 * (1 - (py - cy + ry) / (2 * ry)) + rnd() * 9; x.save(); x.translate(px, py); x.rotate(rnd() * 6.283); x.fillStyle = flower && i > n * .5 && rnd() < .12 ? `hsl(${46 + rnd() * 8},70%,${46 + rnd() * 16}%)` : `hsl(${hue + rnd() * 20},${26 + rnd() * 15}%,${l}%)`; x.beginPath(); x.ellipse(0, 0, 3.4 + rnd() * 1.9, 1.5 + rnd() * .8, 0, 0, 6.283); x.fill(); x.restore(); } };
  leaves(128, 128, 2700, 116, 116, 82); leaves(384, 128, 2600, 114, 114, 76, true); leaves(384, 418, 2600, 116, 84, 88);
  x.lineCap = 'round'; for (let i = 0; i < 84; i++) { const u = i / 84, px = 14 + u * 228, len = 74 * Math.sin(Math.PI * Math.min(1, u * 1.05 + .06)) + 6; for (const s of [-1, 1]) { x.strokeStyle = `hsl(${84 + rnd() * 16},${38 + rnd() * 12}%,${24 + rnd() * 18}%)`; x.lineWidth = 2.6; x.beginPath(); x.moveTo(px, 384); x.quadraticCurveTo(px + 14, 384 + s * len * .5, px + 26, 384 + s * len); x.stroke(); } } x.strokeStyle = '#7c7a45'; x.lineWidth = 5; x.beginPath(); x.moveTo(4, 384); x.lineTo(240, 384); x.stroke();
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
function route(rgb, tip) {
  const c = canvas(128, 256), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 128, 0); [[0, .74], [.045, .74], [.07, .11], [.5, .03], [.93, .11], [.955, .74], [1, .74]].forEach(([p, a]) => g.addColorStop(p, `rgba(${rgb},${a})`)); x.fillStyle = g; x.fillRect(0, 0, 128, 256);
  x.strokeStyle = `rgba(${tip},.72)`; x.lineWidth = 12; x.lineJoin = 'round'; x.beginPath(); x.moveTo(36, 150); x.lineTo(64, 108); x.lineTo(92, 150); x.stroke();
  const t = new THREE.CanvasTexture(c); t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return fadeBehind(new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
}
// 接觸陰影：左半是圓形（樹、車、人的腳下），右半是線性（牆腳、路緣）
function contact() {
  const c = canvas(128, 64), x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 3, 32, 32, 31); g.addColorStop(0, 'rgba(0,0,0,.9)'); g.addColorStop(.55, 'rgba(0,0,0,.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const l = x.createLinearGradient(0, 64, 0, 0); l.addColorStop(0, 'rgba(0,0,0,.82)'); l.addColorStop(.35, 'rgba(0,0,0,.42)'); l.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = l; x.fillRect(66, 0, 62, 64);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: 0x05060a, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}
function worn() {                                           // 標線：漆面有細小剝落
  const c = canvas(512), x = c.getContext('2d'), rnd = random(31); x.fillStyle = '#fff'; x.fillRect(0, 0, 512, 512); grain(x, SOFT, .12, 'multiply', 2); x.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 2600; i++) { x.globalAlpha = .5 + rnd() * .5; x.beginPath(); x.ellipse(rnd() * 512, rnd() * 512, .6 + rnd() * rnd() * 4, .5 + rnd() * 1.6, rnd() * 3, 0, 7); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// 夜間燈光落在地面的光暈
function pool() {
  const c = canvas(128), x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 2, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.35, 'rgba(255,255,255,.38)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
}

// ---- 車漆與車窗的反光 ----
// 把街道當成兩面牆、一片天、一條路，直接算出反射方向會看到什麼：大樓、窗戶、天空、路燈。隨里程移動，所以倒影會流過車身。
// 只算車身那幾個像素，不用把場景多畫一次。at：車的位置與前進方向；go：里程
export const street = Object.fromEntries(Object.entries({ rsO: new THREE.Vector3(), rsF: new THREE.Vector3(1, 0, 0), rsKey: new THREE.Vector3(0, 1, 0), rsTop: new THREE.Color(), rsLow: new THREE.Color(), rsSun: new THREE.Color(), rsGo: 0, rsNight: 0 }).map(([k, value]) => [k, { value }]));
const STREET = `varying vec3 vW; uniform vec3 rsO, rsF, rsKey, rsTop, rsLow, rsSun; uniform float rsGo, rsNight;
float rsH(vec2 p){ return fract(sin(dot(p, vec2(41.31, 289.17))) * 43758.5453); }
float rsN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(rsH(i), rsH(i + vec2(1., 0.)), f.x), mix(rsH(i + vec2(0., 1.)), rsH(i + 1.), f.x), f.y); }
vec3 rsSee(vec3 P, vec3 r){
  vec3 R = vec3(-rsF.z, 0., rsF.x), o = P - rsO; float x = dot(o, R), side = dot(r, R), along = dot(r, rsF), s = side < 0. ? -1. : 1., d0 = rsGo + dot(o, rsF);
  float t = (14. * s - x) / (s * max(abs(side), .03)), h = P.y + t * r.y, d = d0 + t * along, cell = floor(d / 15.), tall = 8. + 24. * rsH(vec2(cell, s));
  vec3 c = mix(rsLow, rsTop, pow(max(r.y, 0.), .7) * .85) * .62;
  if (r.y > .05) { vec2 q = vec2(d0 + 40. * along / r.y, x + 40. * side / r.y) / 22.; float n = rsN(q) * .6 + rsN(q * 2.3 + 5.) * .4; c = mix(c, mix(rsLow, vec3(1.), .5) * .85, smoothstep(.44, .74, n) * .75 * (1. - rsNight)); }
  vec2 w = vec2(d / 2.7, h / 3.3), fw = fwidth(w); float solid = clamp((tall - h) / max(fwidth(h), .05) + .5, 0., 1.);
  if (solid > 0.) {                                          // 大樓：向光面亮、背光面暗，窗戶是深色玻璃，夜裡有的亮燈。太密的窗戶糊成一片，才不會閃爍
    float far = max(smoothstep(18., 70., t), clamp(max(fw.x, fw.y) * 2.2 - .15, 0., 1.)), win = mix(step(.2, fract(w.x)) * step(fract(w.x), .78) * step(.28, fract(w.y)) * step(fract(w.y), .84), .34, far), on = mix(step(.58, rsH(floor(w) + s * 37.)), .4, far);
    vec3 wall = mix(vec3(.56, .5, .44), vec3(.3, .33, .38), rsH(vec2(cell, s + 7.))) * mix(.34, 1.25, smoothstep(-.2, .5, dot(R, rsKey) * -s));
    c = mix(c, mix(mix(wall, rsLow * .22, win), vec3(.012, .013, .02) + vec3(1.5, 1.02, .55) * win * on, rsNight), solid);
  }
  if (r.y < 0.) { float g = -P.y / min(r.y, -.02), y = x + g * side; c = mix(vec3(.085, .088, .095), vec3(.02, .021, .026), rsNight) * (abs(y) > 8.5 ? 2.1 : 1.); }      // 路面與較亮的人行道
  if (r.y > .05) { float q = (7.4 - P.y) / r.y, y = x + q * side, e = fract((d0 + q * along) / 26.) - .5; c += vec3(4.2, 2.9, 1.5) * rsNight * smoothstep(1.5, .1, abs(abs(y) - 6.5)) * smoothstep(.075, .01, abs(e)); }      // 路燈一盞一盞滑過
  return c;
}
`;
// 示範路線的亮線：車子後面已經走過，淡掉，才看得到路面
export function fadeBehind(m) {
  m.onBeforeCompile = s => { Object.assign(s.uniforms, street); s.vertexShader = 'varying vec3 vW;\n' + s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.)).xyz;'); s.fragmentShader = 'varying vec3 vW; uniform vec3 rsO, rsF;\n' + s.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= mix(.08, 1., smoothstep(-3., 3.5, dot(vW - rsO, rsF)) + step(25., distance(vW, rsO)));\n#include <opaque_fragment>'); };
  return m;
}
// coat：表面清漆的反光；metal：金屬漆帶本身顏色的反光
export function reflectStreet(m, coat, metal) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, street);
    s.vertexShader = 'varying vec3 vW;\n' + s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.)).xyz;');
    s.fragmentShader = STREET + s.fragmentShader.replace('#include <opaque_fragment>', `{ vec3 N = inverseTransformDirection(normal, viewMatrix), E = normalize(cameraPosition - vW), r = reflect(-E, N); float f = pow(1. - clamp(dot(N, E), 0., 1.), 4.);
      outgoingLight += rsSee(vW, r) * (vec3(${coat.toFixed(3)}) + f * .55 + diffuseColor.rgb * ${metal.toFixed(3)});
      float rim = pow(1. - clamp(dot(N, E), 0., 1.), 3.) * smoothstep(-.2, .6, N.y);
      outgoingLight += rsSun * pow(max(dot(r, rsKey), 0.), 120.) * .6 + mix(rsLow * .16, vec3(.5, .62, .95) * .1, rsNight) * rim; }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'street' + coat + metal; m.envMapIntensity = .45; return m;
}

export function makeMaterials(renderer, scale) {
  gl = renderer; K = scale;
  const flat = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o }), M = {
    asphalt: surface(1024, 1024, .5, (put, X, rnd) => {
      const S = 1024, wrap = f => { for (const a of [-S, 0, S]) for (const b of [-S, 0, S]) { X[0].save(); X[0].translate(a, b); f(X[0]); X[0].restore(); } };   // 跨邊界的圖樣也能無縫拼接
      put(0, 0, S, S, { c: '#7e7d7b', r: .74, z: .5 }); grain(X[0], DUST, .2); grain(X[0], SOFT, .12, 'multiply', 3); grain(X[2], DUST, .8); grain(X[1], SOFT, .28, 'overlay', 3);
      for (let i = 0; i < 9000; i++) { const v = rnd() < .5 ? 158 + rnd() * 30 : 84 + rnd() * 26; X[0].fillStyle = `rgba(${v},${v},${v},.55)`; const r = .7 + rnd() * 1.1; X[0].fillRect(rnd() * S, rnd() * S, r, r); }
      for (let i = 0; i < 5; i++) { const px = rnd() * S, py = rnd() * S, r = 40 + rnd() * 90; wrap(x => { const g = x.createRadialGradient(px, py, 2, px, py, r); g.addColorStop(0, 'rgba(38,38,42,.2)'); g.addColorStop(1, 'rgba(38,38,42,0)'); x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2); }); }
      for (let i = 0; i < 9; i++) { let px = rnd() * S, py = rnd() * S, a = rnd() * 6.28; const pts = [[px, py]], tar = i < 3; for (let k = 0; k < 26; k++) { a += rnd() * .9 - .45; px += Math.cos(a) * 12; py += Math.sin(a) * 12; pts.push([px, py]); } wrap(x => { x.strokeStyle = tar ? 'rgba(42,43,46,.6)' : 'rgba(46,46,50,.5)'; x.lineWidth = tar ? 5 : 1.3; x.lineJoin = 'round'; x.beginPath(); pts.forEach(p => x.lineTo(...p)); x.stroke(); }); }
    }),
    paving: surface(512, 512, 1.6, (put, X, rnd) => { put(0, 0, 512, 512, { c: '#8c8880', r: .9, z: .55 }); for (let j = 0; j < 16; j++) for (let i = -1; i < 8; i++) { const k = .92 + rnd() * .14; put(i * 64 + (j % 2) * 32 + 1, j * 32 + 1, 62, 30, { c: rgb(186 * k, 181 * k, 171 * k), r: .7 + rnd() * .1, z: .97 }); X[0].fillStyle = 'rgba(255,255,255,.16)'; X[0].fillRect(i * 64 + (j % 2) * 32 + 1, j * 32 + 1, 62, 1.2); X[0].fillStyle = 'rgba(40,36,30,.2)'; X[0].fillRect(i * 64 + (j % 2) * 32 + 1, j * 32 + 29.6, 62, 1.4); } grain(X[0], DUST, .14); grain(X[0], SOFT, .07, 'multiply', 2); }),
    wall: surface(256, 256, .8, (put, X) => { put(0, 0, 256, 256, { c: '#e2ded6', r: .85, z: .8 }); grain(X[0], SOFT, .07, 'multiply'); grain(X[0], DUST, .1); grain(X[2], DUST, .3); for (let j = 0; j < 2; j++) put(0, j * 128, 256, 1.5, { c: '#c4beb3', r: .9, z: .6 }); }),
    sheet: surface(256, 256, 3, (put, X) => { put(0, 0, 256, 256, { c: '#dfe2e3', r: .42, m: .45 }); for (let i = 0; i < 256; i += 16) { put(i, 0, 5, 256, { c: '#c3c8ca', r: .45, m: .5, z: .55 }); } grain(X[0], SOFT, .16, 'multiply'); }),
    grass: surface(256, 256, 1.2, (put, X) => { put(0, 0, 256, 256, { c: '#6f8a48', r: .95, z: .5 }); grain(X[0], FINE, .6); grain(X[0], SOFT, .3, 'multiply'); grain(X[2], FINE, .9); }),
    shop: surface(1024, 512, 1.2, shopfronts, { glow: [.3, 1.7] }),
    leaf: foliage(), poster: posters(), decal: decals(), guide: route('40,240,165', '200,255,232'), guess: route('255,176,32', '255,236,190'), pool: pool(), shade: contact(),
    plain: flat({ roughness: .72, metalness: .04 }), gloss: reflectStreet(flat({ roughness: .24, metalness: .35 }), .07, .5), steel: flat({ roughness: .24, metalness: .95 }),
    paint: flat({ roughness: .6, map: worn(), alphaTest: .5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    puddle: new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: .03, metalness: .15, transparent: true, opacity: .72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    water: new THREE.MeshStandardMaterial({ color: 0x35525a, roughness: .08, metalness: .2 }),
    light: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
  M.guide.userData.maps = [M.guide.map, M.guess.map];      // guide 綠：有車道資料；guess 黃：推估
  FACADES.forEach((f, i) => { M['facade' + i] = surface(512, 512, [1.6, 1, 1.2, 1.6, 1.6, 1.4, 1.6][i], f, { glow: [0, 1.5] }); });
  return M;
}
