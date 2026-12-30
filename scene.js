// 3D 街景：道路、建築、店面、招牌、樹與車都由程式產生，材質為 PBR（貼圖也是即時計算，沒有圖檔）
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
import { LW, ISLAND, MEDIAN, carPoint, laneLat, onRoute, random, sidewalk, spanAt } from './nav.js';

const CHUNK = 60, AHEAD = 300, BEHIND = 60;
const V = (p, h = 0) => [p[0], h, -p[1]];                  // 平面座標（東、北）→ three.js（x、上、-北）

// ---- 貼圖：f(u, v) 回傳顏色、高度、粗糙度、金屬度，再由高度算出法線 ----
function noise(seed, n) {
  const r = random(seed), g = Float32Array.from({ length: n * n }, r), f = t => t * t * (3 - 2 * t);
  return (u, v) => { const x = u * n, y = v * n, i = Math.floor(x), j = Math.floor(y), a = f(x - i), b = f(y - j), G = (p, q) => g[((q % n + n) % n) * n + (p % n + n) % n];
    return (G(i, j) * (1 - a) + G(i + 1, j) * a) * (1 - b) + (G(i, j + 1) * (1 - a) + G(i + 1, j + 1) * a) * b; };
}
function bake(size, bump, f, extra = {}) {
  const C = new Uint8Array(size * size * 4), N = C.slice(), R = C.slice(), H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, { c, h, r, m = 0 } = f((x + .5) / size, (y + .5) / size);
    H[i] = h; C.set([c[0] * 255, c[1] * 255, c[2] * 255, 255], i * 4); R.set([0, r * 255, m * 255, 255], i * 4);
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (p, q) => H[((q + size) % size) * size + (p + size) % size], dx = (at(x - 1, y) - at(x + 1, y)) * bump, dy = (at(x, y - 1) - at(x, y + 1)) * bump, l = Math.hypot(dx, dy, 1);
    N.set([(dx / l * .5 + .5) * 255, (dy / l * .5 + .5) * 255, (1 / l * .5 + .5) * 255, 255], (y * size + x) * 4);
  }
  const tex = (d, srgb) => { const t = new THREE.DataTexture(d, size, size); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
  const orm = tex(R);
  return new THREE.MeshStandardMaterial({ map: tex(C, true), normalMap: tex(N), roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1, vertexColors: true, ...extra });
}
function makeMaterials() {
  const n1 = noise(1, 8), n2 = noise(2, 64), n3 = noise(3, 128), inBox = (u, v, a, b, c, d) => u > a && u < b && v > c && v < d;
  const glass = (u, v) => { const k = .5 + .5 * n1(u, v); return [.30 * k, .38 * k, .46 * k]; };
  return {
    asphalt: bake(256, 1.6, (u, v) => { const g = n3(u, v), k = .33 + .06 * n1(u, v) + .07 * (g - .5); return { c: [k, k, k * 1.04], h: g * .7 + n2(u, v) * .3, r: .82 + .14 * g }; }),
    paving: bake(256, 4, (u, v) => { const row = Math.floor(v * 8), x = (u * 4 + row % 2 * .5) % 1, y = v * 8 % 1, gap = x < .04 || y < .08, k = .56 + .1 * n2(u, v) + (Math.floor(u * 4 + row % 2 * .5) * 7 + row * 3) % 5 * .012; return { c: gap ? [.33, .32, .3] : [k, k * .96, k * .9], h: gap ? 0 : .8 + .2 * n3(u, v), r: gap ? .95 : .78 }; }),
    // 一格 = 一個開間 × 一層樓：小口磚牆、鋁窗框、玻璃
    facade: bake(256, 3, (u, v) => {
      if (inBox(u, v, .2, .8, .3, .82)) { const pane = inBox(u, v, .23, .485, .33, .79) || inBox(u, v, .515, .77, .33, .79); return pane ? { c: glass(u, v), h: .1, r: .08, m: .85 } : { c: [.62, .63, .65], h: .55, r: .35, m: .9 }; }
      const gap = u * 24 % 1 < .1 || v * 40 % 1 < .14, k = .8 + .12 * n2(u, v) - .12 * n1(u, v) * (1 - v); return { c: gap ? [k * .72, k * .7, k * .68] : [k, k, k], h: gap ? .8 : 1, r: gap ? .9 : .5 };
    }),
    shop: bake(256, 3, (u, v) => {
      if (v < .1) return { c: [.3, .29, .28], h: 1, r: .6 };
      const frame = v > .95 || v < .13 || [0, .33, .66, 1].some(x => Math.abs(u - x) < .018) || Math.abs(v - .74) < .012;
      if (frame) return { c: [.5, .5, .52], h: .9, r: .3, m: .95 };
      const shelf = v * 5 % 1 < .12 ? .5 : 1, k = (.55 + .45 * n2(u, v)) * shelf; return { c: [.62 * k, .5 * k, .34 * k], h: .2, r: .07, m: .25 };
    }),
    shutter: bake(128, 6, (u, v) => ({ c: [.55 + .05 * n1(u, v), .57 + .05 * n1(u, v), .58], h: Math.abs(v * 22 % 1 - .5) * 2, r: .42 + .2 * n2(u, v), m: .85 })),
    leaf: bake(128, 6, (u, v) => { const k = .5 + .7 * n2(u, v); return { c: [.24 * k, .42 * k, .14 * k], h: n2(u, v), r: .8 }; }),
    plain: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .7, metalness: .05 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xd5d9dc, roughness: .22, metalness: 1 }),
    paint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    guide: new THREE.MeshStandardMaterial({ color: 0x05603f, emissive: 0x00c07a, emissiveIntensity: .8, roughness: .6, envMapIntensity: .3, transparent: true, opacity: .8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  };
}

// ---- 幾何累加器 ----
const WHITE = [1, 1, 1];
class Geo {
  p = []; n = []; u = []; c = []; i = [];
  quad(a, b, c, d, face, uv = [0, 0, 1, 1], col = WHITE) {  // face：希望面向的方向
    const e = b.map((x, k) => x - a[k]), f = d.map((x, k) => x - a[k]);
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; const l = Math.hypot(...n) || 1, flip = n[0] * face[0] + n[1] * face[1] + n[2] * face[2] < 0;
    n = n.map(x => x / l * (flip ? -1 : 1)); const k = this.p.length / 3; if (flip) uv = [uv[2], uv[1], uv[0], uv[3]];                 // 反向的面把貼圖左右對調，招牌才不會反字
    this.p.push(...a, ...b, ...c, ...d); this.n.push(...n, ...n, ...n, ...n); this.u.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]); this.c.push(...col, ...col, ...col, ...col);
    this.i.push(...(flip ? [k, k + 2, k + 1, k, k + 3, k + 2] : [k, k + 1, k + 2, k, k + 2, k + 3]));
  }
  add(g, x, y, z, s, col) {                                 // 併入現成的幾何（樹冠、樹幹）
    const k = this.p.length / 3, P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array;
    for (let j = 0; j < P.length; j += 3) { this.p.push(P[j] * s[0] + x, P[j + 1] * s[1] + y, P[j + 2] * s[0] + z); this.n.push(N[j], N[j + 1], N[j + 2]); this.c.push(...col); }
    for (const v of U) this.u.push(v * 2);
    if (g.index) for (const v of g.index.array) this.i.push(k + v); else for (let j = 0; j < P.length / 3; j++) this.i.push(k + j);
  }
  mesh(mat, cast, receive = true) {
    const g = new THREE.BufferGeometry(), set = (n, a, s) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s));
    set('position', this.p, 3); set('normal', this.n, 3); set('uv', this.u, 2); set('color', this.c, 3); g.setIndex(this.i);
    const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = receive; return m;
  }
}
const UP = [0, 1, 0], CROWN = new THREE.IcosahedronGeometry(1, 1), TRUNK = new THREE.CylinderGeometry(.5, .7, 1, 6), TANK = new THREE.CylinderGeometry(.5, .5, 1, 12);

// ---- 招牌：一段街一張貼圖，前半直式（面向來車）、後半橫式（店面上方）----
const KIND = [[/restaurant|food|小吃|早餐|麵館/, '#b3261e'], [/cafe|coffee|bakery|咖啡|麵包/, '#6b3f1d'], [/pharmacy|clinic|doctor|dentist|hospital|藥局|診所/, '#0b7a4b'], [/convenience|supermarket|便利/, '#0a6b8f'], [/bank|office|estate/, '#1f3b73'], [/clothes|beauty|hairdresser|髮廊|jewel/, '#8a2465'], [/fruit|水果|beverages|tea|飲料/, '#c25a00'], [/car|motorcycle|hardware|機車|五金/, '#3a3f47']];
const signColor = k => KIND.find(([r]) => r.test(k))?.[1] ?? ['#7a5c00', '#234f1e', '#4b2a7b', '#8c1d3f'][k.length % 4];
class Signs {
  constructor() { this.cv = document.createElement('canvas'); this.cv.width = this.cv.height = 1024; this.x = this.cv.getContext('2d'); this.k = 0; this.geo = new Geo(); }
  draw(name, color) {                                       // 回傳 [直式 uv, 橫式 uv]，滿了回傳 null
    if (this.k >= 16) return null;
    const { x } = this, k = this.k++, vx = k % 8 * 128, vy = Math.floor(k / 8) * 320, hx = k % 4 * 256, hy = 640 + Math.floor(k / 4) * 96, chars = [...name.replace(/[（(].*/, '').trim()];
    for (const [a, b, w, h] of [[vx, vy, 128, 320], [hx, hy, 256, 96]]) { x.fillStyle = color; x.fillRect(a, b, w, h); x.strokeStyle = '#fff'; x.lineWidth = 5; x.strokeRect(a + 6, b + 6, w - 12, h - 12); }
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    if (/^[\x20-\x7e]+$/.test(name)) { x.save(); x.translate(vx + 64, vy + 160); x.rotate(Math.PI / 2); x.font = '700 60px system-ui,sans-serif'; x.fillText(name, 0, 4, 290); x.restore(); }
    else { const t = chars.slice(0, 6), size = Math.min(92, 290 / t.length); x.font = `700 ${size * .92}px system-ui,"Noto Sans TC",sans-serif`; t.forEach((c, i) => x.fillText(c, vx + 64, vy + 160 + (i - (t.length - 1) / 2) * size)); }
    x.font = '700 56px system-ui,"Noto Sans TC",sans-serif'; x.fillText(chars.join('').slice(0, 14), hx + 128, hy + 50, 226);
    const uv = (a, b, w, h) => [a / 1024, 1 - (b + h) / 1024, (a + w) / 1024, 1 - b / 1024]; return [uv(vx, vy, 128, 320), uv(hx, hy, 256, 96)];
  }
  mesh() {
    const map = new THREE.CanvasTexture(this.cv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
    return this.geo.mesh(new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: .35, roughness: .35, metalness: .1 }), true, false);
  }
}

// ---- 一段街 ----
const TINTS = [[1, .93, .80], [.86, .60, .46], [.68, .78, .86], [1, .80, .70], [.70, .50, .42], [1, 1, .97], [.92, .78, .56], [.66, .78, .66], [.62, .62, .66], [.95, .88, .92]];
// 路線折返、和自己並排時切開：0 = 沒有並排，1 = 這段先走，2 = 這段後走
function twinRuns(trip, q, a, b) {
  const { path, length } = trip, out = [];
  for (let s = a; s < b; s += 10) {
    const c = path.pt(s + 5, -q.leftWidth / 2 - 3), r = q.leftWidth / 2 + 8; let twin = 0;
    for (let x = Math.max(0, s - 500); x < Math.min(length, s + 500) && !twin; x += 6) if (Math.abs(x - s) > 45) { const p = path.at(x); if (Math.hypot(p[0] - c[0], p[1] - c[1]) < r) twin = x > s ? 1 : 2; }
    if (out.at(-1)?.[2] === twin) out.at(-1)[1] = Math.min(b, s + 10); else out.push([s, Math.min(b, s + 10), twin]);
  }
  return out;
}
function buildChunk(trip, mats, index) {
  const { path, crosses, spans, length } = trip, s0 = index * CHUNK, s1 = s0 + CHUNK, rnd = random(index * 7919 + 17);
  const G = Object.fromEntries(Object.keys(mats).map(k => [k, new Geo()])), signs = new Signs();
  const strip = (geo, a, b, l, r, h, col, tile = 4) => {    // 沿路的一條帶狀面；l、r 是橫向位置
    a = Math.max(a, s0); b = Math.min(b, s1); if (b - a < .05) return;
    const k = Math.max(1, Math.ceil((b - a) / 5));
    for (let i = 0; i < k; i++) { const x = a + (b - a) * i / k, y = a + (b - a) * (i + 1) / k; geo.quad(V(path.pt(x, l), h), V(path.pt(x, r), h), V(path.pt(y, r), h), V(path.pt(y, l), h), UP, [l / tile, x / tile, r / tile, y / tile], col); }
  };
  const wall = (geo, a, b, lat, h0, h1, col) => { a = Math.max(a, s0); b = Math.min(b, s1); if (b <= a) return; const k = Math.ceil((b - a) / 8); for (let i = 0; i < k; i++) { const x = a + (b - a) * i / k, y = a + (b - a) * (i + 1) / k, p = path.pt(x, lat), c = path.pt(x, 0); geo.quad(V(p, h0), V(path.pt(y, lat), h0), V(path.pt(y, lat), h1), V(p, h1), [c[0] - p[0], 0, p[1] - c[1]], [0, 0, 1, 1], col); } };
  const tree = (s, lat, size) => { const [x, , z] = V(path.pt(s, lat)); G.plain.add(TRUNK, x, 1.3 * size, z, [.28, 2.6 * size], [.32, .24, .17]); const k = .85 + rnd() * .3; G.leaf.add(CROWN, x, 3.7 * size, z, [1.5 * size, 1.35 * size], [k, k, k]); G.leaf.add(CROWN, x + .7 * size, 4.5 * size, z + .4, [1.05 * size, .95 * size], [k * 1.1, k * 1.1, k]); };
  const own = s => s >= s0 && s < s1, W = [.93, .93, .9], Y = [.95, .68, .08], KERB = [.62, .61, .58], GRASS = [2, 2.2, 1.5];

  // 道路：路口之間的路段
  const blocks = []; let from = -80;
  for (const c of [...crosses, { a: length + 80, b: length + 80 }]) { if (c.a > from) blocks.push([from, c.a, c]); from = Math.max(from, c.b); }
  for (const [ba, bb, next] of blocks) {
    if (bb < s0 || ba > s1) continue;
    for (const q of spans) {
      const a0 = Math.max(ba, q === spans[0] ? -80 : q.s), b0 = Math.min(bb, q === spans.at(-1) ? length + 80 : q.end); if (b0 <= a0 || b0 < s0 || a0 > s1) continue;
      const L = q.leftWidth, sw = sidewalk(q), w = q.width;
      for (const [a, b, twin] of twinRuns(trip, q, a0, b0)) {
      if (b < s0 || a > s1) continue;
      strip(G.asphalt, a, b, twin === 2 ? 0 : -L, w, 0);
      const stop = next.major && Math.abs(b - bb) < .1, left = twin === 2 ? 'none' : q.opp;
      if (left === 'median') { strip(G.leaf, a, b, -MEDIAN + .2, -.2, .22, GRASS, 2); wall(G.plain, a, b, -.2, 0, .22, KERB); for (let s = Math.ceil(a / 13) * 13; s < b - 6; s += 13) if (own(s) && !q.fast) tree(s, -MEDIAN / 2, .95); }
      if (q.island) { const x = q.island * LW; strip(G.leaf, a, b, x + .3, x + ISLAND - .3, .2, GRASS, 2); wall(G.plain, a, b, x + .3, 0, .2, KERB); for (let s = Math.ceil(a / 16) * 16; s < b - 6; s += 16) if (own(s)) tree(s, x + ISLAND / 2, .8); }
      for (const side of [1, -1]) {
        if (side < 0 && twin) continue;
        const e = side > 0 ? w : -L;
        if (q.fast) { wall(G.plain, a, b, e + side * .4, 0, .9, [.72, .73, .74]); strip(G.leaf, a, b, Math.min(e + side * .4, e + side * 30), Math.max(e + side * .4, e + side * 30), -.02, GRASS, 6); continue; }
        strip(G.paving, a, b, Math.min(e, e + side * sw), Math.max(e, e + side * sw), .14, WHITE, 2); wall(G.plain, a, b, e, 0, .14, KERB);
        if (sw > 3) for (let s = Math.ceil(a / 17) * 17 + 5; s < b - 8; s += 17) if (own(s)) tree(s, e + side * .9, .85);
      }
      // 標線：車道虛線（停止線前 25 公尺改實線）、中央線、邊線
      const dash = lat => { const solid = stop ? b - 25 : b; for (let s = Math.ceil(a / 10) * 10; s < solid; s += 10) strip(G.paint, s, Math.min(s + 4, solid), lat - .06, lat + .06, .01, W); if (stop) strip(G.paint, Math.max(a, solid), b - .5, lat - .06, lat + .06, .01, W); };
      for (let i = 1; i < q.n; i++) if (i !== q.island) dash(laneLat(q, i) + LW / 2);
      if (left !== 'none') for (let i = 1; i < q.n; i++) for (let s = Math.ceil(a / 10) * 10; s < b; s += 10) strip(G.paint, s, Math.min(s + 4, b), -L + i * LW - .06, -L + i * LW + .06, .01, W);
      if (left === 'line') for (const x of [-.17, .05]) strip(G.paint, a, b, x, x + .12, .01, Y); else strip(G.paint, a, b, .15, .27, .01, left === 'median' ? Y : W);
      strip(G.paint, a, b, w - .27, w - .15, .01, W);
      if (stop) {
        strip(G.paint, bb - .5, bb, .3, w - .3, .01, W);
        for (let x = (twin === 2 ? 0 : -L) + .5; x < w - .5; x += 1) if (!(left === 'median' && x > -MEDIAN - .3 && x < 0)) strip(G.paint, bb + 1.2, bb + 4, x, x + .5, .01, W);
      }
      // 路面箭頭：只畫有資料的
      if (q.arrows) for (const s of [b - 14, b - 48]) if (s > a + 6 && own(s)) q.arrows.forEach((g, i) => arrow(G.paint, path, s, laneLat(q, i + 1), g, W));
      }
    }
  }
  // 路口鋪面、橫向道路與它旁邊的房子
  for (const c of crosses) {
    if (c.b < s0 || c.a > s1) continue;
    const q = spanAt(trip, c.a - 1), q2 = spanAt(trip, c.b + 1), L = Math.max(q.leftWidth, q2.leftWidth), R = Math.max(q.width, q2.width), sw = sidewalk(q);
    strip(G.asphalt, c.a, c.b, c.left ? -L - sw : -L, c.right ? R + sw : R, -.005);
    if (!c.left && !q.fast) strip(G.paving, c.a, c.b, -L - sw, -L, .14, WHITE, 2);
    if (!c.right && !q.fast) strip(G.paving, c.a, c.b, R, R + sw, .14, WHITE, 2);
    for (const arm of c.arms) {
      if (!own(Math.max(c.a, Math.min(c.b - .01, arm.s)))) continue;
      const t = arm.heading * Math.PI / 180, d = [Math.sin(t), Math.cos(t)], o = path.at(arm.s), at = (u, v) => [o[0] + d[0] * u + d[1] * v, o[1] + d[1] * u - d[0] * v], h = arm.half;
      G.asphalt.quad(V(at(0, -h), -.03), V(at(0, h), -.03), V(at(110, h), -.03), V(at(110, -h), -.03), UP, [0, 0, h / 2, 27]);
      if (h >= 8) for (let u = 26; u < 110; u += 10) G.paint.quad(V(at(u, -.07)), V(at(u, .07)), V(at(u + 4, .07)), V(at(u + 4, -.07)), UP, undefined, W);
      if (!c.major || q.fast) continue;
      for (const side of [1, -1]) for (let u = Math.max(L, R) + 17; u < 95; u += 13) if (!onRoute(trip, at(u + 6.2, side * (h + 7)), 6, c.a)) house(G, null, { at: (x, y) => at(u + x, side * (h + 1.5 + y)), w: 12.4, depth: 11, floors: 4 + Math.floor(rnd() * 5), tint: rnd(), shops: [null, null] });
    }
    if (c.name && own(c.a)) {                               // 路名牌
      const uv = signs.draw(c.name, '#0b6b4f'); if (!uv) continue;
      const p = path.pt(c.a, R + 1), f = path.dir(c.a), r = [f[1], -f[0]], at = x => [p[0] + r[0] * x, p[1] + r[1] * x];
      G.plain.add(TRUNK, ...V(p, 2.7), [.14, 5.4], [.55, .57, .6]); signs.geo.quad(V(at(-3.6), 4.1), V(at(0), 4.1), V(at(0), 5.4), V(at(-3.6), 5.4), [-f[0], 0, f[1]], uv[1]);
    }
  }
  for (const o of trip.islands) if (own((o.a + o.b) / 2)) {     // 圓環中央島
    const at = (r, k) => [o.c[0] + r * Math.cos(k), o.c[1] + r * Math.sin(k)], N = 32;
    for (let i = 0; i < N; i++) { const a = i / N * 2 * Math.PI, b = (i + 1) / N * 2 * Math.PI, m = at(1, (a + b) / 2); G.leaf.quad(V(o.c, .25), V(at(o.r, a), .25), V(at(o.r, b), .25), V(o.c, .25), UP, [0, 0, o.r / 2, 1], GRASS); G.plain.quad(V(at(o.r, a)), V(at(o.r, b)), V(at(o.r, b), .25), V(at(o.r, a), .25), [m[0] - o.c[0], 0, o.c[1] - m[1]], undefined, KERB); }
    for (let i = 0; i < o.r; i++) { const [x, , z] = V(at(o.r * Math.sqrt(rnd()) * .85, rnd() * 6.283)), k = 1 + rnd() * .5; G.plain.add(TRUNK, x, 1.3 * k, z, [.3, 2.6 * k], [.32, .24, .17]); G.leaf.add(CROWN, x, 4 * k, z, [2 * k, 1.8 * k], [.9, .9, .9]); }
  }
  for (const lot of trip.lots) if (own(Math.max(-40, lot.s0) + .01)) {
    const a = path.pt(lot.s0 + .15, lot.lat), b = path.pt(lot.s1 - .15, lot.lat), w = Math.hypot(b[0] - a[0], b[1] - a[1]), t = [(b[0] - a[0]) / w, (b[1] - a[1]) / w], r = [t[1] * lot.side, -t[0] * lot.side];
    house(G, signs, { ...lot, w, at: (x, y) => [a[0] + t[0] * x + r[0] * y, a[1] + t[1] * x + r[1] * y] });
  }
  // 示範路線
  for (let s = Math.max(s0, 0); s < Math.min(s1, length); s += 2) {
    const e = Math.min(s + 2, length), p = carPoint(trip, s), q = carPoint(trip, e), side = x => { const a = carPoint(trip, x - .7), b = carPoint(trip, x + .7), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l * 1.15, -(b[0] - a[0]) / l * 1.15]; }, u = side(s), v = side(e);
    G.guide.quad(V([p[0] - u[0], p[1] - u[1]], .03), V([p[0] + u[0], p[1] + u[1]], .03), V([q[0] + v[0], q[1] + v[1]], .03), V([q[0] - v[0], q[1] - v[1]], .03), UP);
  }
  const group = new THREE.Group();
  for (const [k, g] of Object.entries(G)) if (g.i.length && k !== 'guide') group.add(g.mesh(mats[k], !['asphalt', 'paving', 'paint', 'guide', 'steel'].includes(k)));
  if (G.guide.i.length) group.add(group.guide = G.guide.mesh(mats.guide, false));
  if (signs.geo.i.length) group.add(signs.mesh());
  return group;
}

// 房子：at(沿街, 往內) → 平面座標
function house(G, signs, { at, w, depth, floors, tint, shops }) {
  const col = TINTS[Math.floor(tint * TINTS.length)], shopH = 3.6, H = shopH + floors * 3.2, bays = Math.max(1, Math.round(w / 3.2)), O = at(0, 0), I = at(0, 1), T = at(1, 0);
  const inward = [I[0] - O[0], 0, O[1] - I[1]], along = [T[0] - O[0], 0, O[1] - T[1]], neg = v => v.map(x => -x), dark = [.45, .43, .4];
  G.facade.quad(V(at(0, 0), shopH), V(at(w, 0), shopH), V(at(w, 0), H), V(at(0, 0), H), neg(inward), [0, 0, bays, floors], col);
  for (const [x, f] of [[0, neg(along)], [w, along]]) G.facade.quad(V(at(x, 0), 0), V(at(x, depth), 0), V(at(x, depth), H), V(at(x, 0), H), f, [0, 0, Math.round(depth / 3.2), floors + 1], col.map(v => v * .92));
  G.plain.quad(V(at(0, 0), H), V(at(w, 0), H), V(at(w, depth), H), V(at(0, depth), H), UP, undefined, [.5, .48, .45]);
  G.plain.quad(V(at(0, -.25), H - .1), V(at(w, -.25), H - .1), V(at(w, -.25), H + .8), V(at(0, -.25), H + .8), neg(inward), undefined, col.map(v => v * .8));
  G.plain.quad(V(at(0, 0), shopH - .7), V(at(w, 0), shopH - .7), V(at(w, 0), shopH), V(at(0, 0), shopH), neg(inward), undefined, dark);
  if (tint * 97 % 1 > .35) { const [x, , z] = V(at(w * (.3 + tint * .4), depth * .45)); G.steel.add(TANK, x, H + 1.7, z, [1.5, 1.9], WHITE); G.plain.add(TRUNK, x, H + .4, z, [1.3, .8], [.4, .4, .4]); }
  const sw = w / shops.length;
  shops.forEach((shop, i) => {
    const a = i * sw + .15, b = (i + 1) * sw - .15;
    G[shop ? 'shop' : 'shutter'].quad(V(at(a, .05), 0), V(at(b, .05), 0), V(at(b, .05), shopH - .7), V(at(a, .05), shopH - .7), neg(inward), [0, 0, shop ? 1 : 2, 1]);
    const color = shop && signColor(shop.kind), uv = shop && signs?.draw(shop.name, color); if (!uv) return;
    signs.geo.quad(V(at(a, -.18), shopH - .75), V(at(b, -.18), shopH - .75), V(at(b, -.18), shopH + .55), V(at(a, -.18), shopH + .55), neg(inward), uv[1]);
    const c = new THREE.Color(color), rgb = [c.r, c.g, c.b], y = shopH - .8;                                    // 遮雨棚
    G.plain.quad(V(at(a, 0), y), V(at(b, 0), y), V(at(b, -1.3), y - .5), V(at(a, -1.3), y - .5), UP, undefined, rgb);
    const m = i % 2 ? b - .3 : a + .3, z = 4.6 + (i % 2) * .5, box = [V(at(m, -.3), z), V(at(m, -1.5), z), V(at(m, -1.5), z + 3), V(at(m, -.3), z + 3)];
    for (const face of [neg(along), along]) signs.geo.quad(...box, face, uv[0]);                               // 直式招牌，兩面都是正字
  });
}

function arrow(geo, path, s, lat, glyph, col) {
  const P = (u, v) => V(path.pt(s + u, lat + v), .012), tri = (a, b, c) => geo.quad(P(...a), P(...b), P(...c), P(...a), UP, undefined, col), bar = (a, b, c, d) => geo.quad(P(...a), P(...b), P(...c), P(...d), UP, undefined, col);
  const up = glyph.includes('↑'); bar([-2.5, -.1], [-2.5, .1], [up ? 1.4 : .2, .1], [up ? 1.4 : .2, -.1]);
  if (up) tri([1.4, -.42], [1.4, .42], [3, 0]);
  for (const [g, k] of [['↰', -1], ['↱', 1]]) if (glyph.includes(g)) { bar([-.5, 0], [.2, 0], [.9, k * .75], [.45, k * .75]); tri([1.35, k * .7], [.05, k * .7], [.7, k * 1.4]); }
}

function makeCar() {
  const car = new THREE.Group(), paint = new THREE.MeshPhysicalMaterial({ color: 0xe2571e, metalness: .45, roughness: .32, clearcoat: 1, clearcoatRoughness: .06 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b1016, metalness: .2, roughness: .05, clearcoat: 1 }), rubber = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: .9 }), rim = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 1, roughness: .25 });
  const extrude = (pts, width, bevel, mat) => { const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(...p))), { depth: width - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3 }); g.translate(0, 0, -width / 2 + bevel); const m = new THREE.Mesh(g, mat); m.castShadow = true; car.add(m); };
  extrude([[-2.05, .38], [-2.12, .75], [-2, 1.0], [-1.1, 1.05], [.9, 1.0], [1.9, .82], [2.1, .6], [2.05, .38]], 1.78, .1, paint);
  extrude([[-1.75, 1.02], [-1.25, 1.5], [.1, 1.52], [.95, 1.0]], 1.5, .08, glass);
  extrude([[-1.2, 1.55], [-1.15, 1.6], [0, 1.61], [.1, 1.56]], 1.36, .04, paint);
  for (const x of [-1.32, 1.32]) for (const z of [-.82, .82]) for (const [r, w, m] of [[.34, .24, rubber], [.2, .26, rim]]) { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 20), m); o.rotation.x = Math.PI / 2; o.position.set(x, .34, z); o.castShadow = true; car.add(o); }
  const box = (c, e, w, h, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(.06, h, w), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: e, roughness: .3 })); o.position.set(-2.2, y, z); car.add(o); };
  box(0xff1a10, 1.4, .42, .15, .86, -.62); box(0xff1a10, 1.4, .42, .15, .86, .62); box(0xffffff, .2, .5, .17, .62, 0);
  return { car, paint };
}

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(58, 1, .3, 700), mats = makeMaterials(), chunks = new Map(), { car, paint } = makeCar();
  scene.add(car); scene.fog = new THREE.Fog(0xc9dbe8, 130, 330);

  // 天空：同時當作 PBR 材質的環境反射光源
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 24, 16), new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true, fog: false, depthWrite: false }));
  const pos = sky.geometry.attributes.position, col = [], top = new THREE.Color(0x4f8fd0), low = new THREE.Color(0xc9dbe8), ground = new THREE.Color(0x77756f);
  for (let i = 0; i < pos.count; i++) { const h = pos.getY(i) / 500, c = h < -.02 ? ground : low.clone().lerp(top, Math.min(1, Math.max(0, h) * 1.8)); col.push(c.r, c.g, c.b); }
  sky.geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); scene.add(sky);
  const env = new THREE.Scene(), glow = new THREE.Mesh(new THREE.SphereGeometry(28, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(30, 27, 22) })), sunDir = new THREE.Vector3(-.45, .8, .4).normalize();
  glow.position.copy(sunDir).multiplyScalar(400); 
  const dome = sky.clone(); dome.geometry = sky.geometry.clone(); const dc = dome.geometry.attributes.color;                 // 環境光用較不藍的天空，陰影才不會偏藍
  for (let i = 0; i < dc.count; i++) { const g = (dc.getX(i) + dc.getY(i) + dc.getZ(i)) / 3; dc.setXYZ(i, ...[dc.getX(i), dc.getY(i), dc.getZ(i)].map(v => g + (v - g) * .35)); }
  env.add(dome, glow);
  const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(env, 0, 1, 600).texture; scene.environmentIntensity = .95; pmrem.dispose();
  const sun = new THREE.DirectionalLight(0xfff1dc, 3); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -.0006; sun.shadow.normalBias = .05;
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 220 }); scene.add(sun, sun.target);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(480, 32), new THREE.MeshStandardMaterial({ color: 0x8d8b85, roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -.08; floor.receiveShadow = true; scene.add(floor);

  let trip = null, ratio = Math.min(2, devicePixelRatio || 1), slow = 0, seen = 0, prev = 0;
  const drop = (k, g) => { scene.remove(g); g.traverse(o => { o.geometry?.dispose(); if (o.material?.map?.isCanvasTexture) { o.material.map.dispose(); o.material.dispose(); } }); chunks.delete(k); };
  const api = {
    renderer, chunks,
    resize() { const b = canvas.getBoundingClientRect(); renderer.setPixelRatio(ratio); renderer.setSize(b.width, b.height, false); camera.aspect = b.width / Math.max(1, b.height); camera.fov = camera.aspect < 1 ? 64 : 50; camera.updateProjectionMatrix(); },
    load(t) { for (const [k, g] of [...chunks]) drop(k, g); trip = t; },
    // 畫出里程 s 的畫面；sure = false 時車子變灰，代表車道是推估的
    render(s, sure = true, moving = false) {
      if (!trip) return;
      const first = Math.floor((s - BEHIND) / CHUNK), last = Math.floor(Math.min(s + AHEAD, trip.length + 70) / CHUNK);
      for (const [k, g] of [...chunks]) if (k < first || k > last) drop(k, g);
      let budget = chunks.size ? 1 : 99;                    // 行駛中一個畫面最多蓋一段街，避免卡頓
      for (let k = first; k <= last && budget; k++) if (!chunks.has(k)) { const g = buildChunk(trip, mats, k); chunks.set(k, g); scene.add(g); budget--; }
      for (const [k, g] of chunks) if (g.guide) g.guide.visible = k * CHUNK < s + 150;     // 折返路線的回程綠線先不顯示
      const p = carPoint(trip, s), a = carPoint(trip, s - 1), b = carPoint(trip, s + 1), back = carPoint(trip, s - 10), look = carPoint(trip, s + 14);
      car.position.set(p[0], 0, -p[1]); car.rotation.y = Math.atan2(b[1] - a[1], b[0] - a[0]); paint.color.set(sure ? 0xe2571e : 0x8a8f96);
      const f = Math.hypot(look[0] - back[0], look[1] - back[1]) || 1, u = [(look[0] - back[0]) / f, (look[1] - back[1]) / f];   // 鏡頭跟在車後，轉彎時車子仍在畫面中間
      camera.position.set(p[0] - u[0] * 10.5, 4.6, -p[1] + u[1] * 10.5); camera.lookAt(p[0] + u[0] * 14, 1.1, -p[1] - u[1] * 14);
      sky.position.copy(camera.position); floor.position.x = p[0]; floor.position.z = -p[1];
      sun.target.position.set(look[0], 0, -look[1]); sun.position.copy(sun.target.position).addScaledVector(sunDir, 110);
      renderer.render(scene, camera);
      // 跑不動就自動降畫質：先降解析度，再關陰影
      const now = performance.now(), dt = now - prev; prev = now; if (!moving || dt > 500) { seen = slow = 0; return; }
      seen++; slow += dt; if (seen < 90) return;
      if (slow / seen > 34) { if (ratio > 1) { ratio = Math.max(1, ratio - .5); api.resize(); } else if (sun.castShadow) sun.castShadow = false; }
      seen = slow = 0;
    },
  };
  return api;
}
