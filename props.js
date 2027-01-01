// 幾何工具與街上的東西：房子、樹、車、路燈、電線桿、招牌。全部寫進 Geo，同材質合併成一個網格以減少繪製次數
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
import { canvas, reflectStreet } from './materials.js';
import { random } from './nav.js';

export const V = (p, h = 0) => [p[0], h, -p[1]];          // 平面座標（東、北）→ three.js（x、上、-北）
export const UP = [0, 1, 0], WHITE = [1, 1, 1];
const mul = (c, k) => c.map(v => v * k), neg = v => v.map(x => -x);

export class Geo {
  p = []; n = []; u = []; c = []; i = []; y = 0;            // y：之後加入的東西整批抬高多少（路旁地面比路面低或高時用）
  // face：希望面向的方向；col：一個顏色，或四個角各一個
  quad(a, b, c, d, face, uv = [0, 0, 1, 1], col = WHITE, normals) {
    const e = b.map((x, k) => x - a[k]), f = (d.every((x, k) => x === a[k]) ? c : d).map((x, k) => x - a[k]);   // d 和 a 同一點時是三角形
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; const l = Math.hypot(...n) || 1, flip = n[0] * face[0] + n[1] * face[1] + n[2] * face[2] < 0;
    n = n.map(x => x / l * (flip ? -1 : 1)); const k = this.p.length / 3; if (flip) uv = [uv[2], uv[1], uv[0], uv[3]];   // 反向的面把貼圖左右對調，招牌才不會反字
    for (const v of [a, b, c, d]) this.p.push(v[0], v[1] + this.y, v[2]); if (normals) this.n.push(...normals.flat()); else this.n.push(...n, ...n, ...n, ...n);
    this.u.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]); if (Array.isArray(col[0])) this.c.push(...col.flat()); else this.c.push(...col, ...col, ...col, ...col);
    this.i.push(...(flip ? [k, k + 2, k + 1, k, k + 3, k + 2] : [k, k + 1, k + 2, k, k + 2, k + 3]));
  }
  add(g, { x, y, z, ry = 0, sx = 1, sy = 1, sz = 1 }, col) { // 併入現成的幾何
    const k = this.p.length / 3, P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv?.array, C = Math.cos(ry), S = Math.sin(ry);
    for (let j = 0; j < P.length; j += 3) {
      const a = P[j] * sx, b = P[j + 2] * sz, na = N[j] / sx, nb = N[j + 2] / sz, ny = N[j + 1] / sy, l = Math.hypot(na, nb, ny) || 1;
      this.p.push(a * C + b * S + x, P[j + 1] * sy + y + this.y, -a * S + b * C + z); this.n.push((na * C + nb * S) / l, ny / l, (-na * S + nb * C) / l); this.c.push(...col); this.u.push(U ? U[j / 3 * 2] : 0, U ? U[j / 3 * 2 + 1] : 0);
    }
    if (g.index) for (const v of g.index.array) this.i.push(k + v); else for (let j = 0; j < P.length / 3; j++) this.i.push(k + j);
  }
  tube(pts, radii, col, N = 7) {                            // 沿曲線的圓管（棕櫚樹幹）
    const base = this.p.length / 3; pts.forEach((p, j) => { for (let i = 0; i <= N; i++) { const a = i / N * 6.28319; this.p.push(p[0] + Math.cos(a) * radii[j], p[1] + this.y, p[2] + Math.sin(a) * radii[j]); this.n.push(Math.cos(a), 0, Math.sin(a)); this.u.push(i / N, j); this.c.push(...(Array.isArray(col[0]) ? col[j % col.length] : col)); } });
    for (let j = 0; j < pts.length - 1; j++) for (let i = 0; i < N; i++) { const a = base + j * (N + 1) + i, b = a + N + 1; this.i.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  mesh(mat, cast, receive = true) {
    const g = new THREE.BufferGeometry(), set = (n, a, s) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s));
    set('position', this.p, 3); set('normal', this.n, 3); set('uv', this.u, 2); set('color', this.c, 3); g.setIndex(this.i);
    const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = receive; return m;
  }
}

const BOX = new THREE.BoxGeometry(1, 1, 1), ROD = new THREE.CylinderGeometry(.5, .5, 1, 8), TAPER = new THREE.CylinderGeometry(.34, .5, 1, 7), TANK = new THREE.CylinderGeometry(.5, .5, 1, 14), BALL = new THREE.SphereGeometry(.5, 8, 6);

// 接觸陰影：物體腳下的柔和暗影，讓東西看起來「站在」地上
export function contact(G, [x, y, z], rx, rz, ry = 0) { const C = Math.cos(ry), S = Math.sin(ry), at = (a, b) => [x + a * C + b * S, y + .014, z - a * S + b * C]; G.shade.quad(at(-rx, -rz), at(rx, -rz), at(rx, rz), at(-rx, rz), UP, [.005, .01, .495, .99]); }

// ---- 樹 ----
const CELL = { round: [0, .5, .5, 1], bloom: [.5, .5, 1, 1], shrub: [.5, 0, 1, .5] };
export function tree(G, [x, y, z], type, size, rnd) {
  contact(G, [x, y, z], size * (type === 'shrub' ? .95 : .8), size * (type === 'shrub' ? .95 : .8));
  if (type === 'palm') {
    const h = 5.6 * size + rnd() * 1.8, lx = rnd() * 1.4 - .7, lz = rnd() * 1.4 - .7, S = [0, .06, .2, .4, .6, .8, .93, 1];
    G.plain.tube(S.map(t => [x + lx * t * t, y + h * t, z + lz * t * t]), S.map(t => (.24 - .1 * t + (t < .05 ? .07 : 0) + (t > .9 ? .03 : 0)) * size), S.map((t, i) => mul([.3, .26, .21], .85 + (i % 2) * .2)));
    const top = [x + lx, y + h, z + lz], n = 13;
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.283 + rnd() * .3, d = [Math.cos(a), Math.sin(a)], s = [-d[1], d[0]], len = (2.6 + rnd() * .7) * size, lift = .75 - (i % 3) * .5, k = .85 + rnd() * .4, w = .75 * size;
      const P = [[0, 0], [.45, lift * .8], [.8, lift * .55 - .35], [1, lift * .1 - .95]].map(([t, u]) => [top[0] + d[0] * len * t, top[1] + u, top[2] + d[1] * len * t]), at = (p, e, dip) => [p[0] + s[0] * w * e, p[1] - dip, p[2] + s[1] * w * e], U = [0, .22, .4, .5];
      for (let j = 0; j < 3; j++) for (const e of [-1, 1]) G.leaf.quad(at(P[j], 0, 0), at(P[j + 1], 0, 0), at(P[j + 1], e, .28), at(P[j], e, .28), UP, [U[j], .25, U[j + 1], .25 + e * .18], [k, k, k], Array(4).fill([d[0] * .3, .9, d[1] * .3]));
    }
    return;
  }
  const shrub = type === 'shrub', h = shrub ? 0 : (3 + rnd() * .8) * size, R = shrub ? .8 * size : (1.55 + rnd() * .35) * size, cy = y + (shrub ? .5 * size : h + R * .72), n = shrub ? 5 : 14, uv = CELL[type];
  if (!shrub) { G.plain.add(TAPER, { x, y: y + h * .55, z, sx: .3 * size, sz: .3 * size, sy: h * 1.1 }, [.17, .13, .095]); for (let i = 0; i < 3; i++) { const a = rnd() * 6.28; G.plain.add(TAPER, { x: x + Math.cos(a) * .32 * size, y: y + h + .35 * size, z: z + Math.sin(a) * .32 * size, sx: .15 * size, sz: .15 * size, sy: 1.3 * size }, [.15, .115, .085]); } }
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + rnd(), v = shrub ? 0 : (rnd() * 1.5 - .7), r = R * .62 * Math.sqrt(rnd()), c = [x + Math.cos(a) * r, cy + v * R * .62, z + Math.sin(a) * r], b = rnd() * 6.283, tilt = shrub ? 0 : rnd() * 1.1 - .55, hs = R * (.78 + rnd() * .24);
    const right = [Math.cos(b) * hs, 0, Math.sin(b) * hs], up = [-Math.sin(b) * Math.sin(tilt) * hs, Math.cos(tilt) * hs, Math.cos(b) * Math.sin(tilt) * hs], k = (.95 + .5 * (v + .7) / 1.4) * (.9 + rnd() * .3);
    const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => c.map((o, j) => o + right[j] * p + up[j] * q)), N = pts.map(p => { const d = [p[0] - x, (p[1] - cy) + R * .5, p[2] - z], l = Math.hypot(...d) || 1; return d.map(o => o / l); });
    G.leaf.quad(...pts, [0, 0, 1], uv, [k, k, k], N);
  }
}

// ---- 車：沿車長放樣出流線車身 ----
function loft(st, N = 18, pw = 4.5) {                       // st：[x, 半寬, 底, 頂]
  const pos = [], idx = [], sg = (v, e) => Math.sign(v) * Math.abs(v) ** e;
  for (const [x, w, a, b] of st) for (let i = 0; i < N; i++) { const t = i / N * 6.28319; pos.push(x, (a + b) / 2 + (b - a) / 2 * sg(Math.sin(t), 2 / pw), w * sg(Math.cos(t), 2 / pw)); }
  for (let s = 0; s < st.length - 1; s++) for (let i = 0; i < N; i++) { const a = s * N + i, b = s * N + (i + 1) % N, c = a + N, d = b + N; idx.push(a, c, b, b, c, d); }
  for (const [s, f] of [[0, 1], [st.length - 1, 0]]) { const k = pos.length / 3, [x, , a, b] = st[s]; pos.push(x, (a + b) / 2, 0); for (let i = 0; i < N; i++) { const p = s * N + i, q = s * N + (i + 1) % N; idx.push(...(f ? [k, p, q] : [k, q, p])); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const MODELS = [                                            // 轎車、休旅車、小車、廂型車
  { body: loft([[-2.2, .7, .42, .82], [-2.1, .84, .32, .95], [-1.4, .9, .24, 1], [.7, .9, .24, .96], [1.6, .88, .26, .86], [2.05, .8, .32, .74], [2.2, .62, .42, .64]], 14, 5.5), top: loft([[-1.7, .6, .9, .98], [-1.1, .7, .9, 1.38], [.1, .7, .9, 1.4], [.9, .64, .86, .98]], 12), roof: loft([[-1.2, .6, 1.3, 1.36], [-1, .685, 1.28, 1.415], [.05, .685, 1.3, 1.43], [.25, .6, 1.3, 1.365]], 10), x: 2.13, y: .74 },
  { body: loft([[-2.1, .8, .45, 1.0], [-2, .9, .34, 1.12], [1, .92, .32, 1.12], [1.8, .9, .34, 1.0], [2.15, .72, .46, .8]], 14, 5.5), top: loft([[-2, .72, 1.05, 1.5], [-1.7, .78, 1.05, 1.72], [.4, .77, 1.05, 1.7], [1.15, .7, 1.02, 1.12]], 12), roof: loft([[-1.85, .66, 1.6, 1.66], [-1.6, .765, 1.58, 1.75], [.3, .755, 1.58, 1.73], [.5, .66, 1.6, 1.66]], 10), x: 2.06, y: .88 },
  { body: loft([[-1.75, .72, .4, .95], [-1.65, .82, .3, 1.05], [.8, .83, .28, 1], [1.5, .78, .32, .84], [1.7, .6, .42, .7]], 14, 5.5), top: loft([[-1.65, .62, 1, 1.3], [-1.3, .68, 1, 1.5], [.2, .68, .98, 1.5], [1, .6, .92, 1]], 12), roof: loft([[-1.45, .58, 1.4, 1.45], [-1.2, .665, 1.38, 1.53], [.15, .665, 1.38, 1.53], [.3, .58, 1.4, 1.46]], 10), x: 1.7, y: .8 },
  { body: loft([[-2.3, .86, .45, 1.3], [-2.2, .9, .35, 1.5], [1.6, .9, .35, 1.4], [2.1, .82, .4, 1.0], [2.25, .7, .5, .85]], 14, 6), top: loft([[-2.2, .78, 1.4, 1.9], [-2, .82, 1.4, 2], [1.1, .8, 1.35, 1.98], [1.75, .74, 1.3, 1.42]], 12), roof: loft([[-2.15, .76, 1.86, 1.95], [-1.95, .805, 1.85, 2.04], [1, .79, 1.85, 2.02], [1.2, .7, 1.87, 1.95]], 10), x: 2.22, y: .9 },
];
const PAINTS = [[.82, .83, .85], [.06, .07, .08], [.42, .45, .48], [.36, .03, .03], [.05, .11, .27], [.72, .7, .64], [.09, .2, .16], [.85, .55, .04], [.9, .9, .9], [.2, .21, .23]];
// on：車燈亮（夜間行駛中的車）
export function vehicle(G, [x, y, z], ry, rnd, on = false) {
  const m = MODELS[Math.floor(rnd() * MODELS.length)], c = PAINTS[Math.floor(rnd() * PAINTS.length)], C = Math.cos(ry), S = Math.sin(ry), at = (a, b, h) => ({ x: x + a * C + b * S, y: y + h, z: z - a * S + b * C, ry });
  contact(G, [x, y, z], 2.75, 1.35, ry); G.gloss.add(m.body, at(0, 0, 0), c); G.gloss.add(m.top, at(0, 0, 0), [.02, .025, .03]); G.gloss.add(m.roof, at(0, 0, 0), c);
  const w = m.x * .62; for (const a of [-w, w]) for (const b of [-1, 1]) { G.plain.add(TANKX, { ...at(a, b * .8, .36), sx: .8, sy: .78, sz: .2 }, [.015, .015, .015]); G.plain.add(TANKX, { ...at(a, b * .83, .33), sx: .66, sy: .66, sz: .2 }, [.035, .035, .037]); G.steel.add(TANKX, { ...at(a, b * .845, .33), sx: .4, sy: .4, sz: .2 }, [.72, .73, .75]); }
  for (const b of [-.6, .6]) { G[on ? 'light' : 'gloss'].add(BOX, { ...at(-m.x - .02, b, m.y), sx: .09, sy: .13, sz: .34 }, on ? [1.6, .05, .03] : [.42, .015, .015]); G[on ? 'light' : 'steel'].add(BOX, { ...at(m.x - .02, b * .95, m.y - .06), sx: .1, sy: .13, sz: .32 }, on ? [3.4, 3.1, 2.5] : [.85, .87, .9]); G.gloss.add(BALL, { ...at(.55, b * 1.55, m.y + .26), sx: .2, sy: .16, sz: .2 }, c); }
  for (const e of [-1, 1]) G.plain.add(BOX, { ...at(e * (m.x + .05), 0, m.y - .28), sx: .04, sy: .15, sz: .4 }, [.8, .8, .78]);
}
const TANKX = new THREE.CylinderGeometry(.5, .5, 1, 14); TANKX.rotateX(Math.PI / 2);
const SCOOT = { back: loft([[-.8, .08, .52, .66], [-.66, .16, .44, .76], [-.2, .175, .38, .76], [.04, .12, .34, .56]], 9, 3.4), seat: loft([[-.7, .09, .75, .82], [-.5, .15, .75, .9], [-.12, .14, .73, .85], [.04, .08, .73, .79]], 9, 4), shield: loft([[.3, .1, .3, .52], [.4, .2, .28, .98], [.5, .19, .36, 1.04], [.6, .09, .5, .96]], 9, 3.2) };
export function scooter(G, [x, y, z], ry, rnd) {
  contact(G, [x, y, z], 1.05, .42, ry);
  const c = PAINTS[Math.floor(rnd() * PAINTS.length)], C = Math.cos(ry), S = Math.sin(ry), at = (a, h) => ({ x: x + a * C, y: y + h, z: z - a * S, ry });
  for (const [k, g, col] of [['back', G.gloss, c], ['seat', G.plain, [.04, .04, .045]], ['shield', G.gloss, c]]) g.add(SCOOT[k], at(0, 0), col);
  for (const a of [-.56, .66]) G.steel.add(TANKX, { ...at(a, .25), sx: .24, sy: .24, sz: .115 }, [.6, .62, .64]);
  for (const a of [-.56, .66]) G.plain.add(TANKX, { ...at(a, .25), sx: .5, sy: .5, sz: .1 }, [.04, .04, .04]);
  G.plain.add(BOX, { ...at(.18, .33), sx: .42, sy: .06, sz: .3 }, [.1, .1, .1]); G.gloss.add(BALL, { ...at(.68, .42), sx: .42, sy: .18, sz: .16 }, c); G.steel.add(BOX, { ...at(.42, 1.07), sx: .05, sy: .05, sz: .62 }, [.12, .12, .13]); G.steel.add(BALL, { ...at(.6, .86), sx: .08, sy: .15, sz: .2 }, [.85, .87, .9]); G.gloss.add(BOX, { ...at(-.8, .66), sx: .05, sy: .08, sz: .18 }, [.42, .015, .015]); G.plain.add(BOX, { ...at(-.84, .48), sx: .03, sy: .16, sz: .24 }, [.75, .75, .72]);
  for (const b of [-.26, .26]) { const p = at(.4, 1.24); G.plain.add(BALL, { ...p, x: p.x + b * S, z: p.z + b * C, sx: .04, sy: .1, sz: .14 }, [.05, .05, .05]); }
}

// 行人：衣服和膚色有變化。t：走到一步循環的哪裡（0–1）；同一個 rnd 種子畫出同一個人
export const STRIDE = 1.3;                                  // 左右腳各跨一步共走幾公尺
export function person(G, [x, y, z], ry, rnd, t = 0) {
  const C = Math.cos(ry), S = Math.sin(ry), k = .93 + rnd() * .14, at = (a, b, h) => [x + a * C + b * S, y + h * k, z - a * S + b * C], pick = l => l[Math.floor(rnd() * l.length)];
  const top = pick([[.75, .74, .7], [.1, .16, .3], [.45, .08, .07], [.12, .3, .26], [.05, .05, .06], [.68, .5, .2], [.35, .42, .5]]), low = pick([[.06, .07, .12], [.1, .1, .1], [.42, .37, .3], [.2, .25, .34]]), skin = pick([[.72, .5, .38], [.62, .42, .31], [.78, .58, .46]]), hair = pick([[.03, .025, .02], [.08, .05, .03], [.3, .29, .28]]), sleeve = rnd() < .5 ? top : skin, bag = rnd() < .4 && pick([[.1, .1, .12], [.3, .12, .1], [.12, .22, .3]]);
  contact(G, [x, y, z], .42, .32, ry);
  for (const e of [-1, 1]) {
    const a = (t + (e > 0 ? .5 : 0)) * 6.28319, f = Math.sin(a) * .32, up = Math.max(0, Math.cos(a)) * .13, foot = at(f + .06, e * .09, .04 + up);      // 往前擺的那隻腳離地、膝蓋彎曲
    G.plain.tube([foot, at(f * .55 + up * .9, e * .09, .46 + up * .5), at(0, e * .085, .88)], [.055, .06, .085], low, 6); G.plain.add(BOX, { x: foot[0], y: foot[1], z: foot[2], ry, sx: .25, sy: .08, sz: .1 }, [.05, .05, .05]);
    G.plain.tube([at(-f * .85 + .05, e * .23, .84), at(-f * .4 - .03, e * .235, 1.1), at(0, e * .19, 1.4)], [.035, .042, .055], sleeve, 5);
  }
  G.plain.tube([at(0, 0, .82), at(0, 0, 1), at(0, 0, 1.25), at(0, 0, 1.42), at(0, 0, 1.5)], [.15, .14, .17, .16, .06], top, 8); G.plain.tube([at(0, 0, 1.46), at(.01, 0, 1.56)], [.05, .05], skin, 6);
  const h = at(.02, 0, 1.66), q = at(-.02, 0, 1.7); G.plain.add(BALL, { x: h[0], y: h[1], z: h[2], ry, sx: .21, sy: .25, sz: .18 }, skin); G.plain.add(BALL, { x: q[0], y: q[1], z: q[2], ry, sx: .23, sy: .23, sz: .2 }, hair);
  if (bag) { const b = at(-.17, 0, 1.2); G.plain.add(BOX, { x: b[0], y: b[1], z: b[2], ry, sx: .15, sy: .4, sz: .28 }, bag); }
}

// ---- 示範車：奧迪 RS7 Sportback 的樣子（程式畫的，不是原廠模型）。車頭朝 +x，車長 5 公尺 ----
// 通過各點的平滑曲線：[[x, 值], …]
const curve = P => x => {
  let i = 1; while (i < P.length - 1 && x > P[i][0]) i++; const [a, b] = [P[i - 1], P[i]], h = b[0] - a[0], t = Math.min(1, Math.max(0, (x - a[0]) / h)), m = j => { const l = P[Math.max(0, j - 1)], r = P[Math.min(P.length - 1, j + 1)]; return (r[1] - l[1]) / (r[0] - l[0]); };
  return (2 * t ** 3 - 3 * t * t + 1) * a[1] + (t ** 3 - 2 * t * t + t) * h * m(i - 1) + (3 * t * t - 2 * t ** 3) * b[1] + (t ** 3 - t * t) * h * m(i);
};
// 曲面：每個 x 有一排 [z, y]。both：左右各做一份。caps：頭尾封起來
function skin(x0, x1, n, row, { both, caps } = {}) {
  const pos = [], idx = [];
  for (const d of both ? [1, -1] : [1]) {
    const base = pos.length / 3, m = row(x0).length; for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n; for (const [z, y] of row(x)) pos.push(x, y, z * d); }
    for (let i = 0; i < n; i++) for (let j = 0; j < m - 1; j++) { const a = base + i * m + j, b = a + m; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    if (caps) for (const [i, x] of [[0, x0], [n, x1]]) { const r = row(x), k = pos.length / 3; pos.push(x, (r[0][1] + r[m >> 1][1]) / 2, 0); for (const [z, y] of r) pos.push(x, y, z * d); for (let j = 0; j < m - 1; j++) idx.push(k, k + 1 + j, k + 2 + j); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const mirror = half => [...half, ...half.slice(0, -1).reverse().map(([z, y]) => [-z, y])];   // 半邊輪廓（底 → 車頂中央）接成一圈
export function heroCar() {
  const car = new THREE.Group(), std = o => new THREE.MeshStandardMaterial(o), two = { side: THREE.DoubleSide };
  const paint = new THREE.MeshPhysicalMaterial({ color: 0x4a4a45, metalness: .5, roughness: .36, clearcoat: 1, clearcoatRoughness: .04, ...two }), glass = new THREE.MeshPhysicalMaterial({ color: 0x07090b, roughness: .04, metalness: .15, clearcoat: 1, clearcoatRoughness: .02, ...two });
  const black = std({ color: 0x0b0b0c, roughness: .38, metalness: .2, ...two }), chrome = std({ color: 0xe4e7ea, metalness: 1, roughness: .14 }), rubber = std({ color: 0x101011, roughness: .92 }), alloy = std({ color: 0x8d9095, metalness: .9, roughness: .28 });
  const tail = std({ color: 0x5c0505, toneMapped: false, emissive: 0xff0a06, emissiveIntensity: .9, roughness: .25 }), plate = std({ color: 0xf2f2ee, roughness: .5, emissive: 0xffffff, emissiveIntensity: .05 }), blue = std({ color: 0x1746a8, roughness: .5 }), red = std({ color: 0xc4100c, roughness: .4 }), lamp = std({ color: 0xf4f6f8, roughness: .15, emissive: 0xffffff, emissiveIntensity: .25 });
  reflectStreet(paint, .09, 1.5); reflectStreet(glass, .2, 0);
  const X0 = -2.505, parts = new Map(), put = (m, g, o = {}) => { if (!parts.has(m)) parts.set(m, new Geo()); parts.get(m).add(g, { x: 0, y: 0, z: 0, ...o }, WHITE); }, box = (m, x, y, z, sx, sy, sz) => put(m, BOX, { x, y, z, sx, sy, sz });   // 同材質合併，減少繪製次數
  // 車身：寬度在前後輪上方鼓起，車尾上緣翹起
  const W = curve([[-2.5, .8], [-2.4, .9], [-2.05, .945], [-1.45, .965], [-.6, .915], [.5, .915], [1.45, .955], [2.05, .9], [2.35, .76], [2.5, .56]]), low = curve([[-2.5, .44], [-2.3, .32], [-1.9, .22], [1.9, .2], [2.3, .22], [2.5, .3]]), side = curve([[-2.5, .9], [-2.3, .95], [-1.45, .945], [0, .9], [1.4, .87], [2, .78], [2.5, .58]]), deck = curve([[-2.5, 1.015], [-2.36, 1.045], [-2.1, 1.02], [-1, .98], [.95, .975], [1.5, .93], [2.1, .82], [2.5, .62]]);
  put(paint, skin(-2.5, 2.5, 60, x => { const w = W(x), y = low(x), h = side(x), t = Math.max(h + .012, deck(x)); return mirror([[0, y], [w * .86, y], [w * .965, y + .07], [w * .985, y + (h - y) * .45], [w * .97, h - .16], [w, h - .09], [w * .985, h - .025], [w * .93, h + .008], [w * .68, t - .02], [0, t]]); }, { caps: true }));
  // 車艙：車頂往後一路斜到車尾（Sportback）；整個先做成玻璃，再蓋上車頂與後柱的板件
  const roof = curve([[-2.26, 1.03], [-1.75, 1.17], [-1.05, 1.335], [-.3, 1.415], [.2, 1.395], [.78, 1.19], [1.24, .96]]), base = curve([[-2.26, .6], [-1.75, .71], [-1, .76], [0, .765], [.75, .74], [1.24, .7]]), half = x => { const b = base(x), r = roof(x), k = Math.min(1, Math.max(0, (r - .95) / .42)), t = b * (1 - .2 * k); return [[b, .9], [b * .99, .97], [t * 1.045, Math.max(.975, r - .1)], [t * .97, Math.max(.98, r - .03)], [t * .8, r - .008], [0, r]]; };
  const grow = (row, d) => row.map(([z, y]) => [z + d, y + d]);
  put(glass, skin(-2.26, 1.24, 44, x => mirror(half(x))));
  put(paint, skin(-1.22, .3, 20, x => mirror(grow(half(x).slice(2), .007))));                                       // 車頂
  put(paint, skin(-2.26, -1.2, 14, x => { const h = grow(half(x), .007), [a, b] = [h[4], h[5]], k = .42; return [...h.slice(0, 5), [a[0] + (b[0] - a[0]) * k * .3, a[1] + (b[1] - a[1]) * k * .3]]; }, { both: true })); put(paint, skin(.28, 1.24, 12, x => grow(half(x).slice(2, 5), .007), { both: true }));   // 後柱、前柱
  put(paint, BALL, { x: -1.02, y: 1.36, sx: .2, sy: .1, sz: .05 });   // 鯊魚鰭天線
  // 接縫與飾條：車窗下緣、後擋下緣、行李廂線、保險桿線、側裙。細黑線讓曲面有層次
  const seam = (x0, x1, n, f, r = .007) => put(black, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: n + 1 }, (_, i) => new THREE.Vector3(...f(x0 + (x1 - x0) * i / n)))), n * 2, r, 5));
  for (const d of [-1, 1]) {
    seam(-1.25, 1.1, 12, x => [x, .955, d * (base(x) + .012)], .012); seam(-2.3, 2.2, 20, x => [x, side(x) - .2, d * (W(x) + .001)], .004);      // 窗下緣、腰線
    seam(0, 1, 6, t => [-.55, .3 + t * .62, d * (W(-.55) + .002)], .005); seam(0, 1, 6, t => [.72, .3 + t * .6, d * (W(.72) + .002)], .005);        // 車門縫
    put(black, loft([[-1, .05, .17, .27], [1.02, .05, .16, .26]], 10, 4), { z: d * .9 });                                                          // 側裙
  }
  seam(-1, 1, 12, t => [-2.26 - .02 * (1 - t * t), 1.035, t * .58], .011); seam(-1, 1, 14, t => [-2.506, .69 - .06 * (1 - t * t) + .05, t * .8], .004);   // 後擋下緣、行李廂線
  box(black, X0 - .004, .53, 0, .012, .012, 1.66);                                                                                               // 保險桿線
  // 輪子：輪拱、胎、雙輻鋁圈
  const arch = new THREE.CylinderGeometry(.43, .43, .1, 32).rotateX(Math.PI / 2), tyre = new THREE.CylinderGeometry(.365, .365, .27, 32).rotateX(Math.PI / 2), dish = new THREE.CylinderGeometry(.285, .285, .275, 28).rotateX(Math.PI / 2), hub = new THREE.CylinderGeometry(.05, .05, .3, 12).rotateX(Math.PI / 2);
  for (const x of [-1.45, 1.47]) for (const z of [-1, 1]) { put(black, arch, { x, y: .4, z: z * .915 }); put(rubber, tyre, { x, y: .365, z: z * .845 }); put(black, dish, { x, y: .365, z: z * .846 }); put(chrome, hub, { x, y: .365, z: z * .846 }); for (let i = 0; i < 10; i++) { const a = Math.floor(i / 2) * 1.2566 + (i % 2 ? .13 : -.13); put(alloy, new THREE.BoxGeometry(.24, .032, .28).translate(.15, 0, 0).rotateZ(a), { x, y: .365, z: z * .85 }); } }
  // 車尾：黑色飾條裡的貫穿式尾燈、四環、RS 銘牌、車牌、黑色下擾流和兩支大橢圓排氣管
  const X = X0; box(black, X, .775, 0, .03, .15, 1.6); box(tail, X - .012, .838, 0, .03, .018, 1.5);
  for (const d of [-1, 1]) for (let i = 0; i < 7; i++) box(tail, X - .014, .778, d * (.4 + i * .05), .03, .085 - i * .004, .03);
  for (let i = 0; i < 4; i++) put(chrome, new THREE.TorusGeometry(.058, .0095, 8, 28).rotateY(Math.PI / 2), { x: X - .012, y: .925, z: (i - 1.5) * .086 });
  box(red, X - .008, .925, -.62, .02, .035, .05); box(chrome, X - .008, .925, -.555, .02, .035, .055);
  box(plate, X - .012, .625, 0, .025, .13, .5); box(blue, X - .016, .625, -.23, .025, .13, .04);
  put(black, loft([[-2.53, .74, .28, .43], [-2.51, .85, .24, .47], [-2.2, .88, .22, .47]], 20, 6)); for (const z of [-.3, -.1, .1, .3]) box(black, -2.51, .31, z, .08, .12, .018);
  const pipe = new THREE.CylinderGeometry(.5, .5, 1, 28).rotateZ(Math.PI / 2); for (const z of [-.62, .62]) { put(chrome, pipe, { x: -2.52, y: .35, z, sx: .12, sy: .135, sz: .225 }); put(rubber, pipe, { x: -2.525, y: .35, z, sx: .12, sy: .1, sz: .185 }); }
  // 車頭：黑色大水箱罩與頭燈；黑色後視鏡
  put(black, loft([[2.3, .5, .26, .56], [2.5, .47, .27, .57], [2.525, .4, .3, .53]], 20, 5)); for (const d of [-1, 1]) { put(lamp, BOX, { x: 2.27, y: .67, z: d * .66, ry: d * .5, sx: .2, sy: .05, sz: .26 }); put(black, BALL, { x: .74, y: 1.0, z: d * 1.0, sx: .2, sy: .14, sz: .22 }); box(black, .78, .95, d * .9, .05, .03, .14); }
  // 方向燈：左 -1、右 1，尾燈外側、後視鏡、車頭各一
  const blink = Object.fromEntries([-1, 1].map(d => { const m = std({ color: 0x5a2a06, toneMapped: false, emissive: 0xff8a00, emissiveIntensity: 0, roughness: .3 }); box(m, X - .014, .775, d * .755, .03, .07, .05); box(m, .66, .99, d * 1.02, .03, .025, .14); put(m, BOX, { x: 2.31, y: .62, z: d * .62, ry: d * .5, sx: .1, sy: .025, sz: .22 }); return [d, m]; }));
  for (const [m, g] of parts) car.add(g.mesh(m, true, false));
  return { car, tail, plate, blink };
}

// ---- 招牌：一段街一張貼圖，前半直式（面向來車）、後半橫式（店面上方）----
const HUE = [[/restaurant|food|小吃|早餐|麵館|熱炒/, ['#b3261e', '#d9480f', '#7a1f1a']], [/cafe|coffee|bakery|咖啡|麵包|茶行/, ['#4a3222', '#2f3b35', '#8a5a34']], [/pharmacy|clinic|doctor|dentist|hospital|藥局|診所|牙醫/, ['#0b7a4b', '#f4f6f5', '#1c6ea4']], [/convenience|supermarket|便利/, ['#0a6b8f', '#e9f1f2', '#d9680b']], [/bank|office|estate|書店/, ['#1f3b73', '#26292e', '#ece7db']], [/clothes|beauty|hairdresser|髮廊|jewel|服飾|眼鏡/, ['#1d1d20', '#f5efe9', '#8a2465']], [/fruit|水果|beverages|tea|飲料|花店/, ['#e08a00', '#2f7d3a', '#f7e9b0']], [/car|motorcycle|hardware|機車|五金|自行車/, ['#3a3f47', '#c3201f', '#e8c400']]];
export class Signs {
  constructor() { this.cv = canvas(1024); this.x = this.cv.getContext('2d'); this.k = 0; this.geo = new Geo(); }
  draw(name, kind, plain) {                                 // 回傳 [直式 uv, 橫式 uv]，滿了回傳 null
    if (this.k >= 16) return null;
    const { x } = this, rnd = random([...name].reduce((h, c) => h * 31 + c.codePointAt(0) | 0, 7)), k = this.k++,   // 同一家店的招牌樣式固定
      vx = k % 8 * 128, vy = Math.floor(k / 8) * 320, hx = k % 4 * 256, hy = 640 + Math.floor(k / 4) * 96, chars = [...name.replace(/[（(].*/, '').trim()], pal = HUE.find(([r]) => r.test(kind))?.[1] ?? ['#2b4a3f', '#efe9dc', '#50336b', '#8c1d3f'];
    const bg = plain ?? pal[Math.floor(rnd() * pal.length)], light = parseInt(bg.slice(1, 3), 16) * .3 + parseInt(bg.slice(3, 5), 16) * .59 + parseInt(bg.slice(5, 7), 16) * .11 > 150, ink = light ? ['#1c1c1c', '#a3211a', '#0c5a3a'][Math.floor(rnd() * 3)] : ['#ffffff', '#ffe9a8', '#ffffff'][Math.floor(rnd() * 3)], look = plain ? 0 : Math.floor(rnd() * 4), font = ['system-ui', 'Georgia,"Noto Serif TC",serif', 'system-ui'][Math.floor(rnd() * 3)] + ',"Noto Sans TC","Microsoft JhengHei",sans-serif';
    for (const [a, b, w, h] of [[vx, vy, 128, 320], [hx, hy, 256, 96]]) { x.fillStyle = bg; x.fillRect(a, b, w, h); x.fillStyle = ink; if (look === 1) { x.globalAlpha = .9; w < h ? x.fillRect(a, b + h - 34, w, 34) : x.fillRect(a, b + h - 14, w, 14); } if (look === 2) { x.globalAlpha = .16; x.beginPath(); x.arc(a + w * .8, b + h * .25, Math.min(w, h) * .6, 0, 7); x.save(); x.clip(); x.fillRect(a, b, w, h); x.restore(); } x.globalAlpha = 1; if (look === 0) { x.strokeStyle = ink; x.lineWidth = 4; x.strokeRect(a + 7, b + 7, w - 14, h - 14); } }
    x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle'; const vh = look === 1 ? 278 : 300;
    if (/^[\x20-\x7e]+$/.test(name)) { x.save(); x.translate(vx + 64, vy + vh / 2 + 6); x.rotate(Math.PI / 2); x.font = `700 58px ${font}`; x.fillText(name, 0, 4, vh - 26); x.restore(); }
    else { const t = chars.slice(0, 6), size = Math.min(88, (vh - 24) / t.length); x.font = `700 ${size * .9}px ${font}`; t.forEach((c, i) => x.fillText(c, vx + 64, vy + vh / 2 + 6 + (i - (t.length - 1) / 2) * size)); }
    x.font = `700 52px ${font}`; x.fillText(chars.join('').slice(0, 14), hx + 128, hy + (look === 1 ? 43 : 50), 222);
    const uv = (a, b, w, h) => [(a + 1) / 1024, 1 - (b + h - 1) / 1024, (a + w - 1) / 1024, 1 - (b + 1) / 1024]; return [uv(vx, vy, 128, 320), uv(hx, hy, 256, 96)];
  }
  mesh(night) {
    const map = new THREE.CanvasTexture(this.cv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    return this.geo.mesh(new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: night ? .85 : .06, roughness: .42, metalness: 0 }), true, false);
  }
}

// ---- 建地 ----
const TINTS = [[1, .97, .9], [.86, .74, .6], [.8, .86, .9], [.98, .84, .74], [.66, .52, .44], [.95, .95, .94], [.93, .84, .66], [.74, .82, .74], [.62, .64, .68], [.88, .8, .84], [.7, .78, .86], [.82, .58, .48]];
const FRONT = [[/便利|convenience|supermarket|藥局/, 0], [/咖啡|cafe|coffee|麵包|bakery|茶|書店/, 1], [/診所|clinic|doctor|dentist|牙醫|藥|bank|office/, 2], [/小吃|麵|restaurant|food|早餐|熱炒/, 3], [/服飾|clothes|髮廊|beauty|眼鏡|jewel/, 4], [/水果|花|fruit|greengrocer|五金|hardware/, 5]];
// at(沿街, 往內) → 平面座標；night：夜間才加光暈
export function buildLot(G, signs, lot, at, w, rnd, night) {
  const O = at(0, 0), I = at(0, 1), T = at(1, 0), inward = [I[0] - O[0], 0, O[1] - I[1]], along = [T[0] - O[0], 0, O[1] - T[1]], out = neg(inward), P = (u, v, h) => V(at(u, v), h), ry = Math.atan2(-along[2], along[0]), tint = TINTS[lot.tint % TINTS.length], D = lot.depth;
  const box = (g, u0, u1, v0, v1, h0, h1, col, tile = 3.2, top = true) => {   // 前、兩側、上
    g.quad(P(u0, v0, h0), P(u1, v0, h0), P(u1, v0, h1), P(u0, v0, h1), out, [u0 / tile, h0 / tile, u1 / tile, h1 / tile], col);
    g.quad(P(u0, v0, h0), P(u0, v1, h0), P(u0, v1, h1), P(u0, v0, h1), neg(along), [v0 / tile, h0 / tile, v1 / tile, h1 / tile], col); g.quad(P(u1, v0, h0), P(u1, v1, h0), P(u1, v1, h1), P(u1, v0, h1), along, [v0 / tile, h0 / tile, v1 / tile, h1 / tile], col);
    if (top) g.quad(P(u0, v0, h1), P(u1, v0, h1), P(u1, v1, h1), P(u0, v1, h1), UP, [u0 / tile, v0 / tile, u1 / tile, v1 / tile], col);
  };
  const windows = (style, u0, u1, v, h0, floors, col, fh = 3.2) => {   // 正面：隨機起始格，同樣牆面的兩棟樓窗戶也不同；底部稍暗，模擬環境遮蔽
    const bays = Math.max(1, Math.round((u1 - u0) / 3.2)), a = Math.floor(rnd() * 4) / 4, b = Math.floor(rnd() * 4) / 4, lo = mul(col, .8), h1 = h0 + floors * fh;
    G['facade' + style].quad(P(u0, v, h0), P(u1, v, h0), P(u1, v, h1), P(u0, v, h1), out, [a, b, a + bays / 4, b + floors / 4], [lo, lo, col, col]);
    const bw = (u1 - u0) / bays, x = bw / 3.2, near = Math.min(floors, 4), pale = mul(col, 1.04);           // 立體的窗台、格柵、橫帶、壁柱
    if (style === 6) for (let i = 0; i < bays * 2; i++) box(G.plain, u0 + (i + .5) * bw / 2 - .08, u0 + (i + .5) * bw / 2 + .08, v - .3, v, h0, h1, [.8, .79, .76]);
    if (style === 4) for (let i = 0; i <= bays; i++) box(G.wall, Math.max(u0, u0 + i * bw - .14), Math.min(u1, u0 + i * bw + .14), v - .16, v, h0, h1, pale);
    if (style === 2) for (let i = 0; i < floors; i++) box(G.wall, u0, u1, v - .2, v, h0 + i * fh + .52, h0 + i * fh + .76, pale);
    if (style === 1) for (let i = 0; i <= floors; i++) box(G.steel, u0, u1, v - .1, v, h0 + i * fh - .06, h0 + i * fh + .05, [.62, .65, .68]);
    if (style === 0 || style === 5) for (let i = 0; i < near; i++) for (let j = 0; j < bays; j++) box(G.wall, u0 + j * bw + (style ? .7 : .52) * x, u0 + j * bw + (style ? 2.4 : 2.68) * x, v - .18, v, h0 + i * fh + .78, h0 + i * fh + .88, pale);
  };
  const face = [0, 1].map(i => lot.corner?.[i]);            // 面對路口的側面
  const tower = (style, u0, u1, v0, v1, h0, floors, col, glassSides) => {
    const h1 = h0 + floors * 3.2; if (floors <= 0) return h1; windows(style, u0, u1, v0, h0, floors, col);
    for (const [u, f, i] of [[u0, neg(along), 0], [u1, along, 1]]) { const open = glassSides || face[i] || rnd() < .42, g = open ? G['facade' + style] : G.wall, n = open ? [0, 0, Math.round((v1 - v0) / 3.2) / 4, floors / 4] : [0, h0 / 6.4, (v1 - v0) / 6.4, h1 / 6.4]; g.quad(P(u, v0, h0), P(u, v1, h0), P(u, v1, h1), P(u, v0, h1), f, n, mul(col, .92)); }
    G.wall.quad(P(u0, v0, h1), P(u1, v0, h1), P(u1, v1, h1), P(u0, v1, h1), UP, [0, 0, 2, 2], [.62, .6, .57]); return h1;
  };
  const roof = (u0, u1, v0, v1, h, col) => {                // 屋頂：女兒牆加一到三樣東西
    const W = u1 - u0, M = v1 - v0; box(G.wall, u0, u1, v0, v0 + .22, h, h + .95, mul(col, .9)); for (const u of [u0, u1 - .2]) box(G.wall, u, u + .2, v0, v1, h, h + .95, mul(col, .86));
    const things = [() => { const p = P(u0 + W * .3, v0 + M * .55, 0); G.steel.add(TANK, { x: p[0], y: h + 1.9, z: p[2], sx: 1.5, sz: 1.5, sy: 1.9 }, [.78, .8, .82]); for (const d of [-.5, .5]) G.plain.add(ROD, { x: p[0] + d, y: h + .5, z: p[2], sx: .1, sz: .1, sy: 1 }, [.3, .3, .3]); }, () => box(G.wall, u0 + W * .55, u0 + W * .9, v0 + M * .4, v0 + M * .85, h, h + 2.7, mul(col, .95)),
      () => { const c = [[.42, .56, .46], [.62, .3, .26], [.4, .5, .62], [.8, .8, .78]][Math.floor(rnd() * 4)], a = u0 + W * .08, b = u0 + W * .92; box(G.wall, a, b, v0 + 1.4, v1, h, h + 2.3, mul(col, .8), 3.2, false); G.sheet.quad(P(a - .4, v0 + .9, h + 2.2), P(b + .4, v0 + .9, h + 2.2), P(b + .4, v1, h + 3.1), P(a - .4, v1, h + 3.1), UP, [0, 0, W / 3, M / 3], c); },
      () => { for (let k = 0; k < 3; k++) box(G.plain, u0 + W * (.2 + k * .22), u0 + W * (.2 + k * .22) + 1.1, v0 + M * .3, v0 + M * .3 + .8, h, h + 1.1, [.72, .73, .72]); }];
    const a = Math.floor(rnd() * 4); things[a](); if (rnd() < .6) things[(a + 1 + Math.floor(rnd() * 3)) % 4]();
  };
  const billboard = (u0, u1, v, h0, H, mural) => { const k = Math.floor(rnd() * 4), uv = [mural ? .502 : .002, .752 - k * .25 + .001, mural ? .998 : .498, .998 - k * .25]; G.poster.quad(P(u0, v, h0), P(u1, v, h0), P(u1, v, h0 + H), P(u0, v, h0 + H), out, uv); };
  const shops = (v, h, y = .16) => lot.shops.forEach((shop, i) => {   // 一樓店面與招牌
    const n = lot.shops.length, a = i * w / n + .12, b = (i + 1) * w / n - .12, k = shop ? FRONT.find(([r]) => r.test(shop.kind))?.[1] ?? Math.floor(rnd() * 6) : rnd() < .5 ? 6 : 7, uv = [k % 4 / 4 + .002, k < 4 ? .502 : .002, k % 4 / 4 + .248, k < 4 ? .998 : .498];
    G.shop.quad(P(a, v, y), P(b, v, y), P(b, v, h), P(a, v, h), out, uv);
    if (night && shop) { const c = [[.5, .55, .6], [.6, .4, .2], [.4, .55, .5], [.65, .35, .15], [.5, .45, .4], [.55, .5, .3]][k] ?? [.4, .4, .4], m = (a + b) / 2, r = (b - a) * .75; G.pool.quad(P(m - r, v - 3.6, .17), P(m + r, v - 3.6, .17), P(m + r, v + .4, .17), P(m - r, v + .4, .17), UP, undefined, mul(c, .55)); }
    const s = shop && signs?.draw(shop.name, shop.kind); if (!s) return;
    const y0 = h + .1, tall = .95 + rnd() * .35; box(G.plain, a, b, -.16, .05, y0, y0 + tall, [.2, .2, .2]); signs.geo.quad(P(a, -.17, y0), P(b, -.17, y0), P(b, -.17, y0 + tall), P(a, -.17, y0 + tall), out, s[1]);
    if (shop.real || rnd() < .55) {                         // 直式招牌：大小、高度、位置都有變化
      const u = i % 2 ? b - .25 : a + .25, H = 2.1 + rnd() * 1.5, W = H * .4, z = y0 + tall + .25 + rnd() * 1.2;
      for (const [d, f] of [[-.09, neg(along)], [.09, along]]) signs.geo.quad(P(u + d, -.25, z), P(u + d, -.25 - W, z), P(u + d, -.25 - W, z + H), P(u + d, -.25, z + H), f, s[0]);
      G.plain.quad(P(u - .09, -.25 - W, z), P(u + .09, -.25 - W, z), P(u + .09, -.25 - W, z + H), P(u - .09, -.25 - W, z + H), out, undefined, [.35, .35, .36]); G.plain.quad(P(u - .09, -.25, z + H), P(u + .09, -.25, z + H), P(u + .09, -.25 - W, z + H), P(u - .09, -.25 - W, z + H), UP, undefined, [.35, .35, .36]);
    } else if (rnd() < .5) { const c = [[.5, .12, .1], [.12, .3, .24], [.75, .72, .65], [.14, .2, .34], [.6, .42, .12]][Math.floor(rnd() * 5)]; G.sheet.quad(P(a, -.1, y0 - .02), P(b, -.1, y0 - .02), P(b, -1.35, y0 - .5), P(a, -1.35, y0 - .5), UP, [0, 0, 2, 1], c); G.sheet.quad(P(a, -1.35, y0 - .5), P(b, -1.35, y0 - .5), P(b, -1.35, y0 - .75), P(a, -1.35, y0 - .75), out, [0, 0, 2, .2], c); }
  });
  const arcade = h => {                                     // 騎樓：店面往內退，前面有柱子
    const c = mul(tint, .95); for (const u of [0, w - .5]) box(G.wall, u, u + .5, 0, .55, .14, h, c); G.paving.quad(P(0, 0, .16), P(w, 0, .16), P(w, 2.6, .16), P(0, 2.6, .16), UP, [0, 0, w / 4, .65], [.82, .82, .82]);
    G.plain.quad(P(0, 0, h - .05), P(w, 0, h - .05), P(w, 2.6, h - .05), P(0, 2.6, h - .05), [0, -1, 0], undefined, [.3, .29, .27]); for (const [u, f] of [[.02, along], [w - .02, neg(along)]]) G.wall.quad(P(u, .5, .14), P(u, 2.6, .14), P(u, 2.6, h), P(u, .5, h), f, undefined, mul(c, .6));
    G.shade.quad(P(0, 2.55, .175), P(w, 2.55, .175), P(w, .2, .175), P(0, .2, .175), UP, [.53, 0, .99, 1]);
    G.wall.quad(P(0, 2.62, .14), P(w, 2.62, .14), P(w, 2.62, h), P(0, 2.62, h), out, undefined, mul(c, .5)); shops(2.55, h - .15);
  };
  G.shade.quad(P(0, 0, .165), P(w, 0, .165), P(w, -1.5, .165), P(0, -1.5, .165), UP, [.53, 0, .99, 1]);   // 牆腳陰影
  const cornerWall = h => [[0, neg(along)], [w, along]].forEach(([u, f], i) => {   // 轉角一樓側面：彩繪牆或櫥窗
    if (!face[i]) return; const o = u ? .04 : -.04, a = 3, b = D - .6, art = rnd() < .5, k = Math.floor(rnd() * 4), g = art ? G.poster : G.shop, uv = art ? [.502, .753 - k * .25, .998, .998 - k * .25] : [k / 4 + .002, .502, k / 4 + .248, .998];
    if (art) return g.quad(P(u + o, a, .3), P(u + o, b, .3), P(u + o, b, h), P(u + o, a, h), f, uv); for (let v = a; v + 3.6 < b; v += 3.9) g.quad(P(u + o, v, .16), P(u + o, v + 3.6, .16), P(u + o, v + 3.6, h), P(u + o, v, h), f, uv);
  });
  const behind = () => { if (lot.tight) return; const n = 4 + Math.floor(rnd() * 7), c = TINTS[(lot.tint + 5) % 12], v = D + 2; roof(1, w - 1, v, v + 10, tower([0, 2, 3, 5][Math.floor(rnd() * 4)], 1, w - 1, v, v + 10, 0, n, c), c); };

  if (lot.kind === 'shophouse' || lot.kind === 'apartment') {
    const h = 3.7, deep = lot.kind === 'shophouse' ? rnd() < .8 : rnd() < .35;
    if (deep) arcade(h - .5); else { box(G.wall, 0, w, 0, .1, .1, h - .1, mul(tint, .8), 3.2, false); shops(-.03, h - .6); }
    for (const [u, f] of [[0, neg(along)], [w, along]]) G.wall.quad(P(u, deep ? 2.6 : 0, 0), P(u, D, 0), P(u, D, h), P(u, deep ? 2.6 : 0, h), f, [0, 0, 1.5, .6], mul(tint, .85));
    { const p = P(.3, -.1, 0); G.steel.add(ROD, { x: p[0], y: (h + h + lot.floors * 3.2) / 2, z: p[2], sx: .13, sz: .13, sy: lot.floors * 3.2 }, [.55, .56, .55]); }
    cornerWall(h - .75); box(G.wall, 0, w, -.12, .2, h - .55, h, mul(tint, .92)); const H = tower(lot.style, 0, w, 0, D, h, lot.floors, tint);
    if (lot.style === 3 || lot.kind === 'apartment' && rnd() < .4) { const c = mul(tint, 1.02), a = rnd() < .5 ? .4 : w * .5, b = Math.min(w - .4, a + w * (rnd() < .5 ? .45 : .9)); for (let i = 0; i < lot.floors; i++) { const y = h + i * 3.2; box(G.wall, a, b, -1.05, 0, y - .12, y + .06, c); box(rnd() < .5 ? G.wall : G.steel, a, b, -1.05, -.98, y + .06, y + 1, rnd() < .5 ? c : [.75, .77, .8]); } }
    else if (lot.style !== 1) for (let i = 0; i < lot.floors; i++) for (let k = 0; k < Math.round(w / 3.2); k++) if (rnd() < .28) { const u = k * 3.2 + 1.9, y = h + i * 3.2 + .35; box(G.plain, u, u + .8, -.42, 0, y, y + .55, [.78, .78, .75]); }
    roof(0, w, 0, D, H, tint); if (rnd() < .14) billboard(w * .12, w * .88, .6, H + 1.6, (w * .76) / 4);
  } else if (lot.kind === 'office') {
    const pod = 1 + Math.floor(rnd() * 2), c = lot.style === 1 ? [[.8, .92, 1], [.78, 1, .94], [1, .93, .84], [.9, .93, 1]][lot.tint % 4] : tint, h = 4.6, set = 1 + rnd() * 2.2;
    box(G.wall, 0, w, .3, D, 0, h, mul(tint, .85)); shops(.27, h - 1.35, .1); cornerWall(h - 1.2); box(G.steel, w * .1, w * .9, -1.5, .3, h - .35, h - .12, [.55, .57, .6]);
    let y = tower(lot.style, 0, w, 0, D, h, pod, c, true); box(G.wall, 0, w, 0, .25, y, y + .8, mul(tint, .9));
    const n = lot.floors - pod, cut = n > 9 && rnd() < .6 ? Math.floor(n * .65) : n; y = tower(lot.style, set, w - set, set, D, y, cut, c, true); if (cut < n) { box(G.wall, set, w - set, set, set + .2, y, y + .6, tint); y = tower(lot.style, set + 1.8, w - set - 1.8, set + 1.8, D, y, n - cut, c, true); roof(set + 1.8, w - set - 1.8, set + 1.8, D, y, tint); } else roof(set, w - set, set, D, y, tint);
    if (night && rnd() < .5) { const col = [[.3, .8, 1], [1, .5, .8], [1, .8, .45]][Math.floor(rnd() * 3)]; G.light.quad(P(set, set - .05, y + .95), P(w - set, set - .05, y + .95), P(w - set, set - .05, y + 1.15), P(set, set - .05, y + 1.15), out, undefined, col); }
    for (let u = 1.5; u < w - 1; u += 4.5) if (rnd() < .7 && !lot.slim) { box(G.wall, u, u + 1.6, -1.1, -.4, .14, .6, [.7, .69, .66]); tree(G, P(u + .8, -.75, .5), 'shrub', .75, rnd); }
  } else if (lot.kind === 'lowrise') {
    const h = 3.9; box(G.wall, 0, w, .06, D, 0, h, mul(tint, .9)); shops(0, h - .9); cornerWall(h - .6); let y = h; if (lot.floors) y = tower(lot.style, 0, w, 0, D, h, lot.floors, tint); const c = [[.5, .62, .56], [.66, .34, .28], [.45, .53, .62], [.84, .82, .78]][lot.seed % 4];
    if (rnd() < .5) { box(G.wall, 0, w, 0, .2, y, y + 1.3, mul(tint, .95)); G.sheet.quad(P(0, .2, y + .9), P(w, .2, y + .9), P(w, D, y + .1), P(0, D, y + .1), UP, [0, 0, w / 3, D / 3], c); } else roof(0, w, 0, D, y, tint);
    if (rnd() < .4) { const u = w * .5, p = P(u, 3, 0); for (const d of [-1.8, 1.8]) { const q = P(u + d, 3, 0); G.steel.add(ROD, { x: q[0], y: y + 1.6, z: q[2], sx: .18, sz: .18, sy: 3.4 }, [.4, .42, .44]); } billboard(u - 4, u + 4, 2.9, y + 2.4, 2.1); G.plain.quad(P(u - 4, 3, y + 2.4), P(u + 4, 3, y + 2.4), P(u + 4, 3, y + 4.5), P(u - 4, 3, y + 4.5), inward, undefined, [.3, .31, .33]); } behind();
  } else if (lot.kind === 'park') {
    G.grass.quad(P(0, 0, .16), P(w, 0, .16), P(w, D, .16), P(0, D, .16), UP, [0, 0, w / 3, D / 3], [1.15, 1.15, 1.05]); G.paving.quad(P(w * .42, 0, .18), P(w * .58, 0, .18), P(w * .58, D, .18), P(w * .42, D, .18), UP, [0, 0, w * .04, D / 4]);
    const kinds = ['round', 'bloom', 'palm']; for (let k = 0; k < Math.round(w / 3); k++) tree(G, P((k + .5) * 3 + rnd(), 2 + rnd() * (D - 3), .16), kinds[Math.floor(rnd() * 3)], .95 + rnd() * .45, rnd);
    for (let u = .6; u < w; u += 1.5) if (Math.abs(u - w / 2) > w * .1) tree(G, P(u, .5, .1), 'shrub', .8 + rnd() * .3, rnd); box(G.plain, w * .2, w * .2 + 1.7, 1.7, 2.2, .5, .58, [.46, .32, .2]); box(G.plain, w * .2 + .1, w * .2 + 1.6, 1.8, 2.1, .16, .5, [.3, .3, .3]); behind();
  } else if (lot.kind === 'parking') {
    G.asphalt.quad(P(0, -.1, .15), P(w, -.1, .15), P(w, D, .15), P(0, D, .15), UP, [0, 0, w / 8, D / 8], [.86, .86, .88]);
    for (let u = 1; u < w - 1.5; u += 2.7) { G.paint.quad(P(u - .05, 4, .16), P(u + .05, 4, .16), P(u + .05, 9, .16), P(u - .05, 9, .16), UP, undefined, [.85, .85, .82]); if (rnd() < .72) vehicle(G, P(u + 1.35, 6.5, .16), ry + Math.PI / 2 * (rnd() < .5 ? 1 : -1), rnd); }
    for (let u = 0; u <= w; u += w / 5) { const p = P(u, .1, 0); G.steel.add(ROD, { x: p[0], y: .65, z: p[2], sx: .08, sz: .08, sy: 1.1 }, [.7, .7, .7]); } box(G.steel, 0, w * .62, .06, .12, 1.05, 1.13, [.7, .7, .7]);
    for (const u of [w * .3, w * .7]) { const p = P(u, D - .6, 0); G.steel.add(ROD, { x: p[0], y: 3, z: p[2], sx: .26, sz: .26, sy: 6 }, [.42, .44, .46]); } billboard(w * .12, w * .88, D - .9, 4.4, (w * .76) / 4); behind();
  } else {                                                  // mural：彩繪圍牆，後面有樹和舊樓
    box(G.wall, 0, w, 0, .3, 0, 3.5, mul(tint, .9)); billboard(.1, w - .1, -.02, .2, 3.1, true); for (let k = 0; k < 3; k++) tree(G, P(w * (.2 + k * .3), 3 + rnd() * 2, 0), k % 2 ? 'palm' : 'round', 1.25 + rnd() * .3, rnd); behind();
  }
}

// ---- 路邊設施 ----
export const post = (G, [x, y, z], h, w, col, geo = G.steel) => geo.add(ROD, { x, y: y + h / 2, z, sx: w, sz: w, sy: h }, col);
export const block = (geo, [x, y, z], ry, sx, sy, sz, col) => geo.add(BOX, { x, y: y + sy / 2, z, ry, sx, sy, sz }, col);
export function lamp(G, p, toRoad, night) {                 // toRoad：指向路面的水平單位向量
  contact(G, p, .38, .38);
  const [x, , z] = p, [a, b] = toRoad, H = 7.6, reach = 2; G.steel.add(TAPER, { x, y: H / 2, z, sx: .17, sz: .17, sy: H }, [.5, .52, .54]);
  G.steel.quad([x - b * .05, H - .05, z + a * .05], [x + b * .05, H - .05, z - a * .05], [x + a * reach + b * .05, H + .3, z + b * reach - a * .05], [x + a * reach - b * .05, H + .3, z + b * reach + a * .05], UP, undefined, [.36, .38, .4]); G.steel.add(BOX, { x: x + a * reach, y: H + .32, z: z + b * reach, ry: Math.atan2(-b, a), sx: .8, sy: .1, sz: .28 }, [.4, .42, .44]);
  G.light.add(BOX, { x: x + a * reach, y: H + .25, z: z + b * reach, ry: Math.atan2(-b, a), sx: .62, sy: .05, sz: .2 }, night ? [3.2, 2.1, 1] : [.75, .75, .72]); if (!night) return;
  const c = [x + a * 3, z + b * 3], r = 9; G.pool.quad([c[0] - r, .27, c[1] - r], [c[0] + r, .27, c[1] - r], [c[0] + r, .27, c[1] + r], [c[0] - r, .27, c[1] + r], UP, undefined, [.5, .22, .055]);
  const m = [x + a * 2.6, z + b * 2.6]; G.pool.quad([m[0] - a * .8 - b * 9, .05, m[1] - b * .8 + a * 9], [m[0] + a * .8 - b * 9, .05, m[1] + b * .8 + a * 9], [m[0] + a * .8 + b * 9, .05, m[1] + b * .8 - a * 9], [m[0] - a * .8 + b * 9, .05, m[1] - b * .8 - a * 9], UP, undefined, [.22, .115, .045]);   // 路面上拉長的反光
  const g = [x + a * reach, H + .22, z + b * reach]; for (const [u, v] of [[a, b], [-b, a]]) G.pool.quad([g[0] - u * 1.1, g[1] - 1.1, g[2] - v * 1.1], [g[0] + u * 1.1, g[1] - 1.1, g[2] + v * 1.1], [g[0] + u * 1.1, g[1] + 1.1, g[2] + v * 1.1], [g[0] - u * 1.1, g[1] + 1.1, g[2] - v * 1.1], [v, 0, -u], undefined, [.85, .46, .16]);
}
export function pole(G, [x, y, z], ry) { contact(G, [x, y, z], .42, .42); G.plain.add(TAPER, { x, y: 4.4, z, sx: .3, sz: .3, sy: 8.8 }, [.52, .5, .47]); for (const y of [8.1, 7.3]) G.plain.add(BOX, { x, y, z, ry, sx: .1, sy: .1, sz: 1.9 }, [.4, .37, .33]); if (Math.abs(x * 7 + z) % 3 < 1) G.plain.add(TANK, { x: x + .35, y: 6.5, z, sx: .5, sz: .5, sy: .9 }, [.6, .61, .6]); }
export function furniture(G, p, ry, rnd) {                  // 人行道上的小東西
  const [x, y, z] = p, C = Math.cos(ry), S = Math.sin(ry), k = rnd(), at = (a, b, h) => [x + a * C + b * S, y + h, z - a * S + b * C]; if (k >= .42 && k < .66) contact(G, p, k < .55 ? .95 : 1.35, .6, ry);
  if (k < .42) { const n = 2 + Math.floor(rnd() * 4); for (let i = 0; i < n; i++) scooter(G, at(i * .85 - n * .4, 0, 0), ry + Math.PI / 2 + .25 + rnd() * .1, rnd); }
  else if (k < .55) { const [a, b, c] = at(0, 0, .7); G.plain.add(BOX, { x: a, y: b, z: c, ry, sx: 1.5, sy: 1.4, sz: .6 }, [.3, .42, .36]); }
  else if (k < .66) { const [a, b, c] = at(0, 0, .3); G.wall.add(BOX, { x: a, y: b, z: c, ry, sx: 2.2, sy: .6, sz: .8 }, [.72, .7, .66]); for (const d of [-.6, .1, .7]) tree(G, at(d, 0, .5), 'shrub', .7 + rnd() * .3, rnd); }
  else if (k < .78) { const [a, b, c] = at(0, 0, .5); G.gloss.add(TANK, { x: a, y: b, z: c, sx: .5, sz: .5, sy: 1 }, [.12, .3, .2]); }
}
