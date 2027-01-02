// 3D 街景主體：天空與日夜光線、沿路線一段一段產生道路與街道、鏡頭與自動降畫質
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
import { LW, ISLAND, MEDIAN, blocked, carPoint, chase, formAt, groundAt, laneLat, leftAt, lineAt, lotAt, nearTrack, onOther, onRamp, onRoute, plot, random, rightAt, sidewalk, signalAt, spanAt, stepFlow, stepTraffic, stepWalkers, sunAt } from './nav.js';
import { canvas, makeMaterials, street } from './materials.js';
import * as props from './props.js';
import { Geo, STRIDE, Signs, UP, V, WHITE, block, buildLot, contact, heroCar, person, post, vehicle } from './props.js';

const CHUNK = 60, AHEAD = 300, BEHIND = 60;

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

// 依高低型態再切開
const cutForms = (trip, a, b) => { const out = []; for (const f of trip.forms) { const x = f === trip.forms[0] ? a : Math.max(a, f.s), y = f === trip.forms.at(-1) ? b : Math.min(b, f.end); if (y - x > .05) out.push([x, y, f]); } return out; };
// 路旁土地類型：ring 0 近（約 45 公尺）、1 遠（約 100 公尺）。沒有資料時每 360 公尺換一種
const landAt = (trip, s, side, ring) => trip.land?.[Math.max(0, Math.round(s / 60))]?.[(side > 0 ? 0 : 2) + ring] ?? ['forest', 'farm', 'built', 'farm', 'forest', 'open'][Math.floor(random(Math.floor(s / 360) * 13 + side * 5 + ring + Math.round(trip.length))() * 6)];

// 產生器：每完成一小部分就 yield，讓呼叫端把工作分散到多個畫面
function* buildChunk(trip, mats, index, night) {
  const { path, crosses, spans, length } = trip, s0 = index * CHUNK, s1 = s0 + CHUNK, rnd = random(index * 7919 + 17 + Math.round(length));
  const G = Object.fromEntries(Object.keys(mats).map(k => [k, new Geo()])), signs = new Signs(), wires = [];
  const KIND = ['shophouse', 'apartment', 'office', 'lowrise'], own = s => s >= s0 && s < s1, W = [.86, .86, .83], Y = [.85, .58, .08], KERB = [.7, .69, .66], ry = s => { const d = path.dir(s); return Math.atan2(d[1], d[0]); };
  // 橫向位置可以是數字，或隨里程變化的函式（車道漸變處）；off：再往旁邊移 x 公尺
  const lat1 = (lat, s) => lat.call ? lat(s) : lat, pt = (s, lat) => path.pt(s, lat1(lat, s)), off = (lat, x) => lat.call ? s => lat(s) + x : lat + x;
  // 路邊的東西：會擋到示範車的就不放
  const [tree, lamp, pole, furniture] = [['tree', 1.9], ['lamp', 1.7], ['pole', 1.7], ['furniture', 2.2]].map(([k, r]) => (G, p, ...rest) => { if (!nearTrack(trip, [p[0], -p[2]], r)) props[k](G, p, ...rest); });
  // 示範車會壓到、或別的路經過的地方（路口轉角、圓環、路線自己交會）不鋪人行道和分隔島，改鋪柏油。lats：這條帶狀物的幾個橫向位置
  const offTrack = (a, b, lats) => { const x0 = Math.max(a, s0 - 4), x1 = Math.min(b, s1 + 4), out = []; if (x1 <= x0) return [[a, b]]; let from = a, hit = false; for (let s = x0, step; s < x1; s += step) { const d = path.dir(s), e = path.dir(s + 2), bent = d[0] * e[0] + d[1] * e[1] < .985, v = lats.map(l => lat1(l, s)); step = bent ? .5 : 2;   // 急彎外側掃過的範圍大，要查密一點
      const now = (bent ? v.concat(v.slice(1).map((x, i) => (x + v[i]) / 2)) : v).some(l => { const p = pt(s, l); return nearTrack(trip, p, 1.6) || onOther(trip, p, s); }); if (now && !hit) { if (s - from > .5) out.push([from, s]); hit = true; } if (now) from = Math.min(b, s + step); else hit = false; if (now) strip(G.asphalt, s, Math.min(b, s + step), lats[0], lats.at(-1), -.008); } if (b - from > .5) out.push([from, b]); return out; };
  // 支線匯入或分出的地方，護欄、人行道和路邊的東西要讓開
  const openRuns = (a, b, d) => { let out = [[a, b]]; for (const r of trip.ramps) if (r.side === d && r.b > r.a) out = out.flatMap(([x, y]) => [[x, Math.min(y, r.a)], [Math.max(x, r.b), y]].filter(([m, n]) => n - m > .5)); return out; };
  // 一段路切幾份：直路每 max 公尺一份，彎路每 2 公尺一份，路緣才不會切進車道
  const parts = (a, b, max) => { let bent = false; for (let s = a, d = path.dir(a); s < b && !bent; s += 8) { const e = path.dir(Math.min(b, s + 8)); bent = d[0] * e[0] + d[1] * e[1] < .998; d = e; } return Math.max(1, Math.ceil((b - a) / (bent ? 2 : max))); };
  const strip = (geo, a, b, l, r, h, col, tile = 4) => {    // 沿路的一條帶狀面；l、r 是橫向位置
    a = Math.max(a, s0); b = Math.min(b, s1); if (b - a < .05) return;
    const k = parts(a, b, 5);
    for (let i = 0; i < k; i++) { const x = a + (b - a) * i / k, y = a + (b - a) * (i + 1) / k; geo.quad(V(pt(x, l), h), V(pt(x, r), h), V(pt(y, r), h), V(pt(y, l), h), UP, [lat1(l, x) / tile, x / tile, lat1(r, x) / tile, y / tile], col); }
  };
  const kerb = (a, b, lat, h, col = KERB, h0 = 0, g = G.plain) => { a = Math.max(a, s0); b = Math.min(b, s1); if (b <= a) return; const k = parts(a, b, 8); for (let i = 0; i < k; i++) { const x = a + (b - a) * i / k, y = a + (b - a) * (i + 1) / k, p = pt(x, lat), c = pt(x, lat1(lat, x) > 0 ? off(lat, -1) : off(lat, 1)); g.quad(V(p, h0), V(pt(y, lat), h0), V(pt(y, lat), h), V(p, h), [c[0] - p[0], 0, p[1] - c[1]], [x / 3, h0 / 3, y / 3, h / 3], col); } };
  const spot = (geo, s, lat, w, l, uv, h = .006, col = WHITE) => geo.quad(V(pt(s, off(lat, -w / 2)), h), V(pt(s, off(lat, w / 2)), h), V(pt(s + l, off(lat, w / 2)), h), V(pt(s + l, off(lat, -w / 2)), h), UP, uv, col);
  const edgeShade = (a, b, lat, w, h) => { a = Math.max(a, s0); b = Math.min(b, s1); if (b - a < .05) return; const k = Math.ceil((b - a) / 8); for (let i = 0; i < k; i++) { const x = a + (b - a) * i / k, y = a + (b - a) * (i + 1) / k; G.shade.quad(V(pt(x, lat), h), V(pt(y, lat), h), V(pt(y, off(lat, w)), h), V(pt(x, off(lat, w)), h), UP, [.53, 0, .99, 1]); } };   // 路緣旁的柔和暗影
  const side = (s, lat) => { const c = pt(s, lat), d = pt(s, off(lat, lat1(lat, s) > 0 ? -1 : 1)); return [d[0] - c[0], c[1] - d[1]]; };   // 指向路面
  const clear = s => !crosses.some(c => s > c.a - 5 && s < c.b + 5);
  const species = s => ['round', 'palm', 'round', 'bloom'][Math.floor(random(Math.floor(s / 150) * 31 + Math.round(length))() * 4)];   // 每 150 公尺換一種行道樹


  // ---- 國道、快速道路與橋：護欄、隔音牆、橋下或坡下的地面。地面高低看 OSM 標籤，景物看國土利用現況 ----
  const CONC = [.7, .69, .65], RAIL = [.62, .64, .66], each = (a, b, step, f, off = 0) => { for (let s = Math.ceil(a / step) * step + off; s < b; s += step) if (own(s)) f(s); };
  const parapet = (a, b, lat, d) => { kerb(a, b, lat, .92, CONC); strip(G.plain, a, b, lat, off(lat, d * .28), .92, CONC); kerb(a, b, off(lat, d * .12), 1.28, RAIL, 1.18, G.steel); each(a, b, 3, s => post(G, V(pt(s, off(lat, d * .14)), .92), .32, .06, RAIL)); };
  const guard = (a, b, lat, d) => { kerb(a, b, lat, .78, RAIL, .46, G.steel); each(a, b, 4, s => post(G, V(pt(s, off(lat, d * .1))), .8, .11, [.5, .52, .54])); };
  // 中央：高架是兩道水泥護欄；平面是修剪過的矮樹籬，或水泥護欄加防眩板
  const centre = (a, b, form) => {
    strip(G.asphalt, a, b, -.75, 0, 0, undefined, 12); strip(G.asphalt, a, b, -MEDIAN, -MEDIAN + .6, 0, undefined, 12);
    if (form.form === 'bridge') { parapet(a, b, -.8, -1); strip(G.plain, a, b, -MEDIAN + .6, -1.08, .02, [.05, .05, .055]); kerb(a, b, -MEDIAN + .75, .92, CONC); strip(G.plain, a, b, -MEDIAN + .5, -MEDIAN + .75, .92, CONC); return; }
    if (random(Math.floor(a / 600) * 7 + 3)() < .6) { guard(a, b, -.8, -1); strip(G.grass, a, b, -MEDIAN + .6, -.8, .04, [.9, .9, .8], 3); const h = 1.05; kerb(a, b, -1.1, h, [.62, .78, .5], .04, G.grass); strip(G.grass, a, b, -MEDIAN + .95, -1.1, h, [.8, 1, .62], 3); }
    else { kerb(a, b, -1.35, .9, CONC); strip(G.plain, a, b, -1.7, -1.35, .9, CONC); strip(G.plain, a, b, -MEDIAN + .6, -.75, .015, [.5, .5, .48]); each(a, b, 1.1, s => block(G.plain, V(pt(s, -1.52), .9), ry(s) + .5, .04, .62, .26, [.12, .36, .26])); }
  };
  const near = (s, side) => { let n = 0; for (const k of [-60, 0, 60]) n += landAt(trip, s + k, side, 0) === 'forest'; return n / 3; };
  // 離護欄 x 公尺處的地面高度
  const land = (s, side, x) => { const { h, bridge } = groundAt(trip, s), wild = near(s, side), wave = 9 + 7 * Math.sin(s / 140 + side) + 4 * Math.sin(s / 53 + side * 2), y0 = h < 0 ? -.05 * (1 - bridge) + h * bridge : -.05, P = [[.3, y0], [11, h], [42, h + wave * .3 * wild], [135, h + wave * 1.7 * wild]]; for (let i = 1; i < 4; i++) if (x <= P[i][0]) { const t = Math.max(0, (x - P[i - 1][0]) / (P[i][0] - P[i - 1][0])); return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t; } return P[3][1]; };
  const SOIL = { forest: [.62, .74, .5], open: [1.05, 1, .8], farm: [[.95, 1.35, .55], [1.5, 1.4, .62], [1.05, .82, .55], [.8, 1.12, .55], [1.25, 1.3, .7]] };
  const lifted = (y, f) => { for (const g of Object.values(G)) g.y = y; f(); for (const g of Object.values(G)) g.y = 0; };
  // d：右側 1、左側 -1；e：護欄的橫向位置；fast：1 國道、0 市區的橋
  const roadside = (a, b, q, form, d, e, fast) => {
    const at = x => off(e, d * x), bridge = form.form === 'bridge', x0 = Math.max(a, s0), x1 = Math.min(b, s1); for (const [m, n] of openRuns(a, b, d)) { if (bridge || !fast) parapet(m, n, e, d); else guard(m, n, e, d); edgeShade(m, n, e, -d * .8, .008); }
    if (bridge) each(a, b, 45, s => strip(G.plain, s, s + .22, 0, e, .013, [.07, .07, .075]));                                   // 伸縮縫
    if (form.lit && fast) each(a, b, 42, s => { if (d > 0 && !onRamp(trip, pt(s, at(.45)), .5)) lamp(G, V(pt(s, at(.45))), side(s, at(.45)), night); });
    // 隔音牆：旁邊是建地時，部分路段才有
    if (fast) for (let s = Math.floor(x0 / 60) * 60; s < x1; s += 60) if (landAt(trip, s + 30, d, 0) === 'built' && random(Math.floor(s / 240) * 11 + d)() < .62) for (const [A, B] of openRuns(Math.max(a, s), Math.min(b, s + 60), d)) { const tone = [[.62, .72, .68], [.78, .77, .72], [.55, .64, .72]][Math.floor(random(Math.floor(s / 240))() * 3)]; kerb(A, B, at(.35), 2.5, tone, .3, G.sheet); kerb(A, B, at(.36), 3.7, [.5, .62, .66], 2.5, G.gloss); each(A, B, 4, k => post(G, V(pt(k, at(.3))), 3.8, .16, [.5, .54, .54])); }
    if (x1 - x0 < .05) return;
    for (let s = x0; s < x1; s = Math.min(x1, s + 15)) {
      const n = Math.min(x1, s + 15), m = (s + n) / 2, R = [.3, 11, 42, 135];
      for (let i = 0; i < 3; i++) {
        const kind = i ? landAt(trip, m, d, i - 1) : 'slope', c = x => [V(pt(s, at(x)), land(s, d, x)), V(pt(n, at(x)), land(n, d, x))], [p, r] = c(R[i]), [u, v] = c(R[i + 1]), geo = kind === 'built' ? G.wall : kind === 'water' ? G.water : G.grass, parcel = random(Math.floor(m / 45) * 17 + i * 5 + d)();
        geo.quad(p, r, v, u, UP, [s / 4, R[i] / 4, n / 4, R[i + 1] / 4], kind === 'farm' ? SOIL.farm[Math.floor(parcel * 5)] : kind === 'built' ? [.6, .58, .55] : kind === 'slope' ? [.95, .98, .82] : SOIL[kind] ?? WHITE);
      }
    }
    each(a, b, 9, s => { for (const ring of [0, 1]) { const kind = landAt(trip, s, d, ring), lo = ring ? 46 : 15, x = lo + rnd() * (ring ? 40 : 24), n = kind === 'forest' ? 2 : rnd() < (kind === 'farm' ? .1 : kind === 'open' ? .28 : .14) ? 1 : 0; for (let i = 0; i < n; i++) { const o = x + i * (6 + rnd() * 8), p = pt(s + rnd() * 6, at(o)); if (onRoute(trip, p, 3)) continue; tree(G, V(p, land(s, d, o)), rnd() < .85 ? 'round' : 'bloom', (kind === 'forest' ? 1.5 : 1.1) + rnd() * .9, rnd); } } });   // 樹都在護欄外 15 公尺以上
    let last = -1; for (const [ring, off] of [[0, 17], [0, 37], [1, 62]]) each(a, b, 19, s => { const kind = landAt(trip, s, d, ring), p = pt(s, at(off + 7)); if (!(kind === 'built' ? rnd() < .82 : kind === 'farm' && rnd() < .05) ) return; let k = Math.floor(rnd() * 4); if (k === last) k = (k + 1) % 4; last = k; const w = 11 + rnd() * 6, A = pt(s, at(off)), B = pt(s + w, at(off)), lot = plot(A, B, d); if (blocked(trip, lot.at, lot.w, 11)) return;
      lifted(land(s + w / 2, d, off + 5) - .1, () => buildLot(G, null, { kind: kind === 'farm' ? 'lowrise' : KIND[k], style: Math.floor(rnd() * 7), tint: Math.floor(rnd() * 12), floors: kind === 'farm' ? 1 : [2, 4, 7, 1][k] + Math.floor(rnd() * 4), depth: 11, seed: Math.floor(rnd() * 99), shops: [null], corner: [true, true], tight: blocked(trip, lot.at, lot.w, 23) }, lot.at, lot.w, rnd, night)); }, ring * 7 + off % 9);
  };
  // 隧道：淺色側牆、拱頂、兩排燈；入口有洞門和山坡
  const tube = (a, b, w, form, twoWay) => {
    const L = -1.2, W1 = w + 1.6, c = (L + W1) / 2, r = (W1 - L) / 2, arc = [[L, 0], [L, 3]]; for (let i = 0; i <= 8; i++) { const t = Math.PI * (1 - i / 8); arc.push([c + r * Math.cos(t), 3 + 3.6 * Math.sin(t)]); } arc.push([W1, 3], [W1, 0]);
    strip(G.asphalt, a, b, L, 0, 0, undefined, 12); strip(G.asphalt, a, b, w, W1, 0, undefined, 12); const P = (s, [x, y]) => V(pt(s, x), y);
    for (let s = Math.max(a, s0); s < Math.min(b, s1); s += 6) { const n = Math.min(b, s1, s + 6), mid = P((s + n) / 2, [c, 2.5]); for (let i = 0; i < arc.length - 1; i++) { const p = P(s, arc[i]), u = P(n, arc[i]), v = P(n, arc[i + 1]), q = P(s, arc[i + 1]), low = arc[i][1] < 3.01 && arc[i + 1][1] < 3.01; G.wall.quad(p, u, v, q, [mid[0] - p[0], mid[1] - p[1], mid[2] - p[2]], [s / 4, i / 2, n / 4, (i + 1) / 2], low ? [.98, .97, .9] : [.42, .42, .42]); } }
    each(a, b, 7, s => { for (const k of [-.55, .55]) { const x = c + r * k, e = Math.min(b, s + 4.2); G.light.quad(P(s, [x - .16, 5.75]), P(s, [x + .16, 5.75]), P(e, [x + .16, 5.75]), P(e, [x - .16, 5.75]), [0, -1, 0], undefined, [2.6, 2.2, 1.6]); } });
    if (own(form.s) && Math.abs(a - form.s) < 1) { const f = path.dir(a), back = [-f[0], 0, f[1]], T = 9.4, F = (x, y) => P(a, [x, y]); for (let i = 1; i < arc.length - 2; i++) G.wall.quad(F(...arc[i]), F(...arc[i + 1]), F(arc[i + 1][0], T), F(arc[i][0], T), back, undefined, [.72, .7, .65]); for (const [x, y] of [[L - 26, L], [W1, W1 + 26]]) G.wall.quad(F(x, -.5), F(y, -.5), F(y, T), F(x, T), back, [0, 0, 6, 2], [.72, .7, .65]); if (twoWay) { const M = (x, y) => P(a - .08, [-MEDIAN - x, y]); for (let i = 2; i < arc.length - 3; i++) G.plain.quad(M(...arc[i]), M(...arc[i + 1]), M(arc[i + 1][0], 0), M(arc[i][0], 0), back, undefined, [.05, .05, .055]); }
      for (const [x, y] of [[L - 70, L - 26], [W1 + 26, W1 + 70]]) G.grass.quad(F(x, -.5), F(y, -.5), F(y, T), F(x, T), back, [0, 0, 9, 2], [.62, .74, .5]);
      const up = x => V(pt(a + 70, x), 34); G.grass.quad(F(L - 70, T), F(W1 + 70, T), up(W1 + 70), up(L - 70), UP, [0, 0, 30, 14], [.62, .74, .5]); for (let s = a + 3; s < a + 68; s += 7) for (let i = 0; i < 6; i++) { const x = L - 60 + (i + rnd()) / 6 * (W1 - L + 120); tree(G, V(pt(s, x), T + (s - a) / 70 * (34 - T)), 'round', 1.5 + rnd(), rnd); } }   // 山坡上的樹林
  };
  // 門架標誌：出口前 600 與 150 公尺；每 2.2 公里一座 ETC 門架
  const gantry = (s, text) => {
    const q = spanAt(trip, s); if (!own(s) || !q.fast || formAt(trip, s).form === 'tunnel') return; const l = q.opp === 'median' ? -1.5 : -1, r = q.width + 2.7, f = path.dir(s), P = (x, y) => V(pt(s, x), y), back = [-f[0], 0, f[1]], ry0 = Math.atan2(f[1], f[0]);
    for (const x of [l, r]) post(G, P(x, 0), 7.4, .34, [.56, .58, .6]); for (const y of [6.3, 7.2]) { const m = P((l + r) / 2, y); block(G.steel, m, ry0, .22, .2, r - l, [.56, .58, .6]); } for (let x = l; x < r; x += 1.4) block(G.steel, P(x, 6.3), ry0, .1, 1, .1, [.56, .58, .6]);
    const uv = text && signs.draw(text, '', '#0b6b4f'); if (uv) { const F = (x, y) => V(pt(s - .3, x), y); signs.geo.quad(F(r - 6.4, 5.7), F(r - .4, 5.7), F(r - .4, 7.95), F(r - 6.4, 7.95), back, uv[1]); } else if (!text) for (let i = 0; i < q.n; i++) block(G.plain, P(laneLat(q, i + 1), 5.8), ry0, .5, .45, .7, [.85, .86, .86]);
  };
  for (const t of trip.turns) if (t.dir) for (const [d, tail] of [[600, ' 600m'], [150, t.dir > 0 ? ' ↗' : ' ↖']]) if (!trip.turns.some(o => o.stop < t.stop && o.stop > t.stop - d)) gantry(t.stop - d, (t.name || '出口') + tail);   // 中間還有別的轉彎時不立，免得主線上出現匝道後的路名
  for (let s = 1100; s < length; s += 2200) if (!trip.turns.some(t => Math.abs(t.stop - s) < 900)) gantry(s);

  // 道路：路口之間的路段
  const blocks = []; let from = -80;
  for (const c of [...crosses, { a: length + 80, b: length + 80 }]) { if (c.a > from) blocks.push([from, c.a, c]); from = Math.max(from, c.b); }
  for (const [ba, bb, next] of blocks) {
    if (bb < s0 || ba > s1) continue;
    for (const q of spans) {
      const a0 = Math.max(ba, q === spans[0] ? -80 : q.s), b0 = Math.min(bb, q === spans.at(-1) ? length + 80 : q.end); if (b0 <= a0 || b0 < s0 || a0 > s1) continue;
      const sw = sidewalk(q), flat = s => s >= q.s + q.taper, w = q.taper ? s => rightAt(q, s) : q.width, L = q.taper ? s => -leftAt(q, s) : -q.leftWidth, line = j => q.taper ? s => lineAt(q, j, s) : j * LW + (q.island && j > q.island ? ISLAND : 0), wide = sw > 3, tone = .9 + random(Math.round(q.s) + 3)() * .16, road = [tone, tone, tone * 1.01];
      for (const [a, b, twin, form] of twinRuns(trip, q, a0, b0).flatMap(([a, b, t]) => cutForms(trip, a, b).map(([x, y, f]) => [x, y, t, f]))) {
        if (b < s0 || a > s1) continue;
        const tunnel = form.form === 'tunnel', open = q.fast || form.form !== 'ground', stop = next.major && Math.abs(b - bb) < .1, left = twin === 2 || tunnel ? 'none' : q.opp;
        if (left !== 'none') strip(G.asphalt, a, b, L, 0, 0, road, 12); if (q.taper) strip(G.asphalt, a, Math.min(b, q.s + q.taper), 0, w, -.004, road, 12); if (q.island) strip(G.asphalt, a, b, q.island * LW, q.island * LW + ISLAND, 0, road, 12);
        const worn = [[0, 1.08], [.45, .92], [.85, .76], [1.2, .9], [1.75, 1.05], [2.3, .9], [2.65, .76], [3.05, .92], [LW, 1.08]];   // 車道內兩條車輪壓過的暗痕
        for (let i = 1; i <= q.n; i++) for (let j = 0; j < worn.length - 1; j++) { const x = k => q.taper ? s => { const u = lineAt(q, i - 1, s); return u + (lineAt(q, i, s) - u) * k / LW; } : laneLat(q, i) - LW / 2 + k, m = road.map(v => v * worn[j][1]), n = road.map(v => v * worn[j + 1][1]); strip(G.asphalt, a, b, x(worn[j][0]), x(worn[j + 1][0]), 0, [m, n, n, m], 12); }
        if (tunnel) tube(a, b, q.width, form, q.opp === 'median');
        if (left === 'median' && open) centre(a, b, form);
        if (left === 'median' && !open) for (const [a1, b1] of offTrack(a, b, [-MEDIAN, -MEDIAN / 2, 0])) { const [a, b] = [a1, b1];
          strip(G.grass, a, b, -MEDIAN + .25, -.25, .2, [1.05, 1.05, .95], 3); kerb(a, b, -.02, .2); edgeShade(a, b, 0, .6, .008); edgeShade(a, b, -MEDIAN, -.6, .008); for (const x of [-MEDIAN, -.25]) strip(G.plain, a, b, x, x + .25, .2, KERB); kerb(a, b, -MEDIAN, .2);
          for (let s = Math.ceil(a / 9) * 9; s < b - 6; s += 9) if (own(s) && !q.fast) { if (s / 9 % 2) tree(G, V(pt(s, -MEDIAN / 2), .18), 'shrub', .8 + rnd() * .35, rnd); else tree(G, V(pt(s, -MEDIAN / 2), .18), species(s + 75), .74 + rnd() * .22, rnd); }
        }
        if (q.island) { const x = q.island * LW; strip(G.grass, a, b, x + .5, x + ISLAND - .5, .2, WHITE, 3); for (const k of [x + .25, x + ISLAND - .5]) strip(G.plain, a, b, k, k + .25, .2, KERB); kerb(a, b, x + .25, .2); for (let s = Math.ceil(a / 12) * 12; s < b - 6; s += 12) if (own(s)) tree(G, V(pt(s, x + ISLAND / 2), .18), 'palm', .95 + rnd() * .2, rnd); }
        for (const d of [1, -1]) {
          if (tunnel || d < 0 && twin) continue;
          const e = d > 0 ? w : L, at = x => off(e, d * x);
          if (q.fast) { strip(G.asphalt, a, b, e, at(2.4), 0, road, 12); roadside(a, b, q, form, d, at(2.4), 1); continue; }
          if (open) roadside(a, b, q, form, d, at(sw), 0);
          const whole = [a, b]; for (const [a, b] of openRuns(...whole, d).flatMap(([x, y]) => offTrack(x, y, [e, at(sw / 2), at(sw)]))) {
          strip(G.paving, a, b, at(.18), d > 0 ? s => Math.max(lat1(w, s), q.width) + sw : s => Math.min(lat1(L, s), -q.leftWidth) - sw, .15, WHITE, 4); strip(G.plain, a, b, e, at(.18), .15, KERB); kerb(a, b, e, .15);
          edgeShade(a, b, e, -d * .7, .008); strip(G.wall, a, b, e, at(-.13), .004, [.72, .71, .68], 3);          // 側溝與路緣陰影
          for (let s = Math.ceil(a / 14) * 14 + 9; s < b - 3; s += 14) if (own(s)) for (let i = 0; i < 6; i++) spot(G.plain, s + i * .11, at(-.2), .3, .06, undefined, .012, [.06, .06, .065]);          // 排水孔
          if (wide) strip(G.plain, a, b, at(2.3), at(2.62), .154, [.62, .43, .1]);          // 導盲磚
          if (wide && !open) for (let s = Math.ceil(a / 15) * 15 + 6; s < b - 7; s += 15) if (own(s) && rnd() < .85) { const p = V(pt(s, at(.95)), .15); tree(G, p, species(s), .66 + rnd() * .24, rnd); spot(G.grass, s - .55, at(.95), 1.1, 1.1, [0, 0, .3, .3], .158, [.7, .62, .5]); }
          // 路燈（大路）或電線桿（小路）
          if (wide) { for (let s = Math.ceil(a / 26) * 26 + (d > 0 ? 0 : 13); s < b; s += 26) if (own(s) && clear(s)) lamp(G, V(pt(s, at(.5)), .15), side(s, at(.5)), night); }
          else if (!open && (d < 0 || q.opp === 'none')) { const poles = x => V(pt(x, at(.5))); for (let s = Math.ceil(a / 32) * 32; s < b; s += 32) if (own(s)) { pole(G, poles(s), ry(s)); if (night) lamp(G, poles(s), side(s, at(.5)), night); const A = poles(s), B = poles(s + 32); if (s + 32 < length) for (const [h, o] of [[8.15, -.8], [8.15, .8], [7.35, -.5], [7.35, .6], [6.4, 0]]) { const r = side(s, at(.5)); for (let i = 0; i < 6; i++) for (const t of [i / 6, (i + 1) / 6]) wires.push(A[0] + (B[0] - A[0]) * t + r[0] * o, h - 2.6 * t * (1 - t), A[2] + (B[2] - A[2]) * t + r[1] * o); } } }
          for (let s = Math.ceil(a / 11) * 11 + 2; s < b - 5; s += 11) if (!open && own(s) && clear(s) && rnd() < (wide ? .75 : .4)) furniture(G, V(pt(s, at(wide ? 1.05 : .75)), .15), ry(s), rnd);
          if (d < 0 && q.opp === 'line' && !wide && !open) for (let s = Math.ceil(a / 7) * 7; s < b - 8; s += 7) if (own(s) && clear(s) && rnd() < .4) vehicle(G, V(pt(s, off(L, 1.05))), ry(s) + Math.PI, rnd);
          }
        }
        // 標線：車道虛線（停止線前 25 公尺改實線）、中央線、邊線
        const open2 = (i, s) => flat(s) || Math.min(lineAt(q, i, s) - lineAt(q, i - 1, s), lineAt(q, i + 1, s) - lineAt(q, i, s)) > LW * .55;   // 漸變處：車道夠寬了才開始畫線
        const dash = i => { const lat = line(i), solid = stop ? b - 25 : b; for (let s = Math.ceil(a / 10) * 10; s < solid; s += 10) if (open2(i, s)) strip(G.paint, s, Math.min(s + 4, solid), off(lat, -.06), off(lat, .06), .01, W); if (stop) strip(G.paint, Math.max(a, solid), b - .5, off(lat, -.06), off(lat, .06), .01, W); };
        for (let i = 1; i < q.n; i++) if (i !== q.island) dash(i);
        if (left !== 'none') for (let i = 1; i < q.back; i++) for (let s = Math.ceil(a / 10) * 10; s < b; s += 10) if (i < q.back - 1 || flat(s)) strip(G.paint, s, Math.min(s + 4, b), -(q.opp === 'median' ? MEDIAN : 0) - i * LW - .06, -(q.opp === 'median' ? MEDIAN : 0) - i * LW + .06, .01, W);
        if (left === 'line') for (const x of [-.17, .05]) strip(G.paint, a, b, x, x + .12, .01, Y); else strip(G.paint, a, b, off(line(0), .15), off(line(0), .27), .01, left === 'median' ? Y : W);
        for (const [m, n] of openRuns(a, b, 1)) strip(G.paint, m, n, off(w, -.27), off(w, -.15), .01, W);
        // 路面痕跡：補丁、人孔蓋、裂縫、水窪
        for (let s = Math.ceil(a / 8) * 8 + 3; s < b - 6; s += 8) if (own(s) && rnd() < .5) { const i = 1 + Math.floor(rnd() * q.n), c = laneLat(q, i, s), r = rnd(); if (r < .3) spot(G.decal, s, c + rnd() - .5, .8, .8, [.505, .505, .995, .995], .008); else if (r < .62) spot(G.decal, s, c, 1 + rnd() * 1.6, 2 + rnd() * 4, [.01, .51, .49, .99], .006); else spot(G.decal, s, c + rnd() * 1.6 - .8, 2.2, 5, [.01, .01, .49, .49], .006); }
        if (own(a + 14) || rnd() < .3) { const s = Math.max(a + 6, s0 + rnd() * 40); if (s < b - 8 && own(s)) { const c = pt(s, off(w, -.75)), d = path.dir(s), at = k => { const r = 1 + .28 * Math.sin(k * 3 + s) + .15 * Math.sin(k * 5); return V([c[0] + d[0] * Math.cos(k) * 2.6 * r + d[1] * Math.sin(k) * .5 * r, c[1] + d[1] * Math.cos(k) * 2.6 * r - d[0] * Math.sin(k) * .5 * r], .012); }; for (let i = 0; i < 14; i++) G.puddle.quad(V(c, .012), at(i / 14 * 6.283), at((i + 1) / 14 * 6.283), V(c, .012), UP); } }
        if (stop) {
          strip(G.paint, bb - .5, bb, .3, off(w, -.3), .01, W);
          for (let x = (left === 'none' ? 0 : -q.leftWidth) + .5; x < q.width - .5; x += 1) if (!(left === 'median' && x > -MEDIAN - .3 && x < 0)) strip(G.paint, bb + 1.2, bb + 4, x, x + .5, .01, W);
        }
        if (q.arrows) for (const s of [b - 14, b - 48]) if (s > a + 6 && own(s)) q.arrows.forEach((g, i) => arrow(G.paint, path, s, laneLat(q, i + 1, s), g, W));   // 路面箭頭：只畫有資料的
      }
    }
  }
  // 支線匯入或分出：照真實形狀鋪路面、畫邊線；離開主線後兩側有護欄（國道）或路緣
  for (const r of trip.ramps) for (let i = 0; i < r.pts.length - 1; i++) {
    const m = r.pts[i], n = r.pts[i + 1]; if (!own((m.s + n.s) / 2)) continue;
    const q = spanAt(trip, m.s), f = formAt(trip, m.s); if (f.form === 'tunnel') continue;
    const high = o => { const g = q.fast && o.gap > 0 ? land(o.s, r.side, Math.max(.3, o.gap - 2.4)) : 0; return Math.max(g > 0 ? g + .12 : -.02, r.link && q.fast ? Math.max(-6, -(Math.max(0, o.u - 45)) * .04) : -.02); }, y0 = high(m), y1 = high(n), P = (o, v, y) => V(r.line.at(o.u, v), y), h = r.half + (q.fast ? .9 : .3);
    const quad = (geo, v0, v1, up, col, uv) => geo.quad(P(m, v0, y0 + up), P(m, v1, y0 + up), P(n, v1, y1 + up), P(n, v0, y1 + up), UP, uv, col);
    quad(G.asphalt, -h, h, 0, WHITE, [0, m.u / 12, h / 6, n.u / 12]); if (Math.max(m.gap, n.gap) < r.half * .6) continue;
    for (const v of [-r.half + .15, r.half - .27]) quad(G.paint, v, v + .12, .012, W);
    if (i % 2) for (let k = 1; k < r.lanes; k++) quad(G.paint, -r.half + k * LW - .06, -r.half + k * LW + .06, .012, W);
    if (Math.min(m.gap, n.gap) - h < 3.2) continue;
    for (const e of [-1, 1]) { const v = e * h, top = q.fast ? .85 : .15, c = r.line.at(m.u, v), t = r.line.at(m.u, v - e), inn = [t[0] - c[0], 0, c[1] - t[1]]; for (const k of [1, -1]) G.plain.quad(P(m, v, y0 - (k < 0 && q.fast ? 1.1 : .05)), P(n, v, y1 - (k < 0 && q.fast ? 1.1 : .05)), P(n, v, y1 + top), P(m, v, y0 + top), inn.map(x => x * k), undefined, q.fast ? CONC : KERB); quad(G.plain, v, v + e * .25, top, q.fast ? CONC : KERB); }
  }
  if (trip.open) for (const [a, b, f] of cutForms(trip, s0, s1)) if (!f.fast && f.form === 'ground') strip(G.plain, a, b, -95, 95, -.1, [.5, .48, .45]);   // 有高架的路線，市區段自己鋪地面
  yield;
  // 路口鋪面、橫向道路與它旁邊的房子
  for (const c of crosses) {
    if (c.b < s0 || c.a > s1) continue;
    const q = spanAt(trip, c.a - 1), q2 = spanAt(trip, c.b + 1), L = Math.max(q.leftWidth, q2.leftWidth), R = Math.max(q.width, q2.width), sw = sidewalk(q);
    strip(G.asphalt, c.a, c.b, c.left ? -L - sw : -L, c.right ? R + sw : R, -.005, WHITE, 12);
    if (!q.fast) for (const [open, x, y] of [[c.left, -L, -L - sw], [c.right, R, R + sw]]) if (!open) for (const [a, b] of offTrack(c.a, c.b, [x, (x + y) / 2, y])) { strip(G.paving, a, b, x, y, .15, WHITE, 4); kerb(a, b, x, .15); }
    for (const arm of c.arms) {
      if (!own(Math.max(c.a, Math.min(c.b - .01, arm.s)))) continue;
      const at = arm.line.at, h = arm.half;
      for (let u = 0; u < 130; u += 10) G.asphalt.quad(V(at(u, -h), -.03), V(at(u, h), -.03), V(at(u + 10, h), -.03), V(at(u + 10, -h), -.03), UP, [0, u / 12, h / 6, (u + 10) / 12]);
      if (h >= 5) for (let u = 26; u < 125; u += 10) G.paint.quad(V(at(u, -.07)), V(at(u, .07)), V(at(u + 4, .07)), V(at(u + 4, -.07)), UP, undefined, W);
      if (!c.major || q.fast) continue;
      for (const e of [1, -1]) { let last = -1; for (let u = Math.max(L, R) + 18; u < 112;) { const w = 10 + rnd() * 8; const lot = plot(at(u, e * (h + 2)), at(u + w - .3, e * (h + 2)), e); if (!blocked(trip, lot.at, lot.w, 12)) { let k = Math.floor(rnd() * 4); if (k === last) k = (k + 1) % 4; last = k; buildLot(G, null, { kind: KIND[k], style: Math.floor(rnd() * 7), tint: Math.floor(rnd() * 12), floors: [3, 6, 11, 0][k] + Math.floor(rnd() * 5), depth: 12, seed: Math.floor(rnd() * 99), shops: [rnd() < .5 ? { name: '', kind: 'x' } : null, null], corner: [true, false], tight: blocked(trip, lot.at, lot.w, 24) }, lot.at, lot.w, rnd, night); } u += w; } }
    }
    yield;
    if (c.name && own(c.a)) {                               // 路名牌
      const uv = signs.draw(c.name, '', '#0b6b4f'); if (!uv) continue;
      const p = pt(c.a, R + .9), f = path.dir(c.a), r = [f[1], -f[0]], at = x => [p[0] + r[0] * x, p[1] + r[1] * x], z = V(p);
      G.steel.add(new THREE.CylinderGeometry(.5, .5, 1, 8), { x: z[0], y: 4, z: z[2], sx: .16, sz: .16, sy: 8 }, [.55, .57, .6]); signs.geo.quad(V(at(-4.2), 6.5), V(at(0), 6.5), V(at(0), 8), V(at(-4.2), 8), [-f[0], 0, f[1]], uv[1]);
    }
  }
  for (const o of trip.islands) if (own((o.a + o.b) / 2)) { // 圓環中央島
    const at = (r, k) => [o.c[0] + r * Math.cos(k), o.c[1] + r * Math.sin(k)], N = 40;
    for (let i = 0; i < N; i++) { const a = i / N * 2 * Math.PI, b = (i + 1) / N * 2 * Math.PI, m = at(1, (a + b) / 2); G.grass.quad(V(o.c, .25), V(at(o.r, a), .25), V(at(o.r, b), .25), V(o.c, .25), UP, [0, 0, o.r / 3, 1], WHITE); G.plain.quad(V(at(o.r, a)), V(at(o.r, b)), V(at(o.r, b), .25), V(at(o.r, a), .25), [m[0] - o.c[0], 0, o.c[1] - m[1]], undefined, KERB); }
    for (let i = 0; i < o.r * 1.3; i++) tree(G, V(at(o.r * Math.sqrt(rnd()) * .86, rnd() * 6.283), .22), ['round', 'palm', 'bloom', 'shrub', 'shrub'][Math.floor(rnd() * 5)], 1.1 + rnd() * .6, rnd);
    // 圓環外圍：避開各個路口，補上人行道、樹、路燈和房子
    const q = spanAt(trip, (o.a + o.b) / 2), R0 = o.r + 3 + Math.max(q.width, 9) + 2.5, arms = crosses.filter(c => c.b > o.a - 20 && c.a < o.b + 20).flatMap(c => c.arms).map(m => ({ o: path.at(m.s), t: m.heading * Math.PI / 180, half: m.half }));
    const free = (p, gap) => !arms.some(m => { const x = p[0] - m.o[0], y = p[1] - m.o[1], u = x * Math.sin(m.t) + y * Math.cos(m.t), v = Math.abs(x * Math.cos(m.t) - y * Math.sin(m.t)); return u > 0 && v < m.half + gap; });
    const step = 6 / R0, bare = k => [.3, 3, 5.7].some(r => [0, .5, 1].some(x => { const p = at(R0 + r, k + step * x); return onRoute(trip, p, -3.4) || nearTrack(trip, p, 1.6); })); for (let k = 0; k < 6.283 - step / 2; k += step) { if (!free(at(R0 + 3, k + step / 2), 5) || bare(k)) continue; const a = at(R0, k), b = at(R0, k + step), c = at(R0 + 6, k + step), d = at(R0 + 6, k); G.paving.quad(V(a, .15), V(b, .15), V(c, .15), V(d, .15), UP, [0, 0, 1.5, 1.5]); G.plain.quad(V(a), V(b), V(b, .15), V(a, .15), [o.c[0] - a[0], 0, a[1] - o.c[1]], undefined, KERB); const i = Math.round(k / step); if (i % 2) tree(G, V(at(R0 + 1.3, k), .15), i % 4 === 1 ? 'palm' : 'round', .95 + rnd() * .3, rnd); else if (i % 4 === 0) { const p = V(at(R0 + .6, k), .15), l = Math.hypot(o.c[0] - at(R0, k)[0], o.c[1] - at(R0, k)[1]); lamp(G, p, [(o.c[0] - at(R0, k)[0]) / l, -(o.c[1] - at(R0, k)[1]) / l], night); } }
    const turn = 15 / (R0 + 6); let last = 0; for (let k = 0; k < 6.283 - turn / 2; k += turn) { const m = at(R0 + 13, k + turn / 2); if (!free(m, 5)) continue; const a = at(R0 + 6.2, k), b = at(R0 + 6.2, k + turn), w = Math.hypot(b[0] - a[0], b[1] - a[1]) - .3, t = [(b[0] - a[0]) / w, (b[1] - a[1]) / w], n = at(1, k + turn / 2).map((v, j) => v - o.c[j]); if (blocked(trip, (x, y) => [a[0] + t[0] * x + n[0] * y, a[1] + t[1] * x + n[1] * y], w, 25)) continue; last = (last + 1 + Math.floor(rnd() * 3)) % 4; buildLot(G, null, { kind: KIND[last], style: Math.floor(rnd() * 7), tint: Math.floor(rnd() * 12), floors: [4, 7, 12, 1][last] + Math.floor(rnd() * 5), depth: 13, seed: 1, shops: [{ name: '', kind: 'x' }, null], corner: [true, true] }, (x, y) => [a[0] + t[0] * x + n[0] * y, a[1] + t[1] * x + n[1] * y], w, rnd, night); }
  }
  for (const lot of trip.lots) if (own(Math.max(-40, lot.s0) + .01)) {
    const { at, w } = lotAt(path, lot); buildLot(G, signs, lot, at, w, random(lot.seed), night); yield;
  }
  // 示範路線
  const edge = x => { const a = carPoint(trip, x - .7), b = carPoint(trip, x + .7), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, p = carPoint(trip, x), n = [(b[1] - a[1]) / l * 1.5, -(b[0] - a[0]) / l * 1.5]; return [[p[0] - n[0], p[1] - n[1]], [p[0] + n[0], p[1] + n[1]]]; };
  for (let s = Math.max(s0, 0); s < Math.min(s1, length); s += 2) { const e = Math.min(s + 2, length), [a, b] = edge(s), [d, c] = edge(e); G[spanAt(trip, s).src === 'guess' ? 'guess' : 'guide'].quad(V(a, .035), V(b, .035), V(c, .035), V(d, .035), UP, [0, s / 8, 1, e / 8]);
    if (trip.turns.some(t => Math.abs(t.s - s) < 40)) G.asphalt.quad(V(a, -.012), V(b, -.012), V(c, -.012), V(d, -.012), UP, [0, s / 12, .25, e / 12]); }   // 轉彎的軌跡下方一定是柏油

  yield;
  const group = new THREE.Group(), ground = ['asphalt', 'paving', 'paint', 'grass', 'decal', 'puddle', 'pool', 'light', 'shade'];
  for (const [k, g] of Object.entries(G)) if (g.i.length && k !== 'guide' && k !== 'guess') { const m = g.mesh(mats[k], !ground.includes(k), !['pool', 'light', 'shade'].includes(k)); if (k === 'pool') m.renderOrder = 3; if (k === 'shade') m.renderOrder = 1; group.add(m); if (g.p.length > 9000) yield; }
  group.guide = new THREE.Group(); group.add(group.guide); for (const k of ['guide', 'guess']) if (G[k].i.length) { const m = G[k].mesh(mats[k], false, false); m.renderOrder = 2; group.guide.add(m); }
  if (signs.geo.i.length) group.add(signs.mesh(night));
  if (wires.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)); group.add(new THREE.LineSegments(g, mats.wire ??= new THREE.LineBasicMaterial({ color: 0x1a1b1d }))); }
  return group;
}

function arrow(geo, path, s, lat, glyph, col) {
  const P = (u, v) => V(path.pt(s + u, lat + v), .012), tri = (a, b, c) => geo.quad(P(...a), P(...b), P(...c), P(...a), UP, undefined, col), bar = (a, b, c, d) => geo.quad(P(...a), P(...b), P(...c), P(...d), UP, undefined, col);
  const up = glyph.includes('↑'); bar([-2.5, -.1], [-2.5, .1], [up ? 1.4 : .2, .1], [up ? 1.4 : .2, -.1]);
  if (up) tri([1.4, -.42], [1.4, .42], [3, 0]);
  for (const [g, k] of [['↰', -1], ['↱', 1]]) if (glyph.includes(g)) { bar([-.5, 0], [.2, 0], [.9, k * .75], [.45, k * .75]); tri([1.35, k * .7], [.05, k * .7], [.7, k * 1.4]); }
}

// ---- 天空：漸層、雲層、太陽，同時當作材質的環境反射光源 ----
const SKY = {
  vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `varying vec3 d; uniform vec3 top, low, ground, sunCol, sunDir, cloudHi, cloudLo; uniform float disc, cloud;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * n(p); p = p * 2.03 + 7.1; a *= .5; } return v; }
void main(){
  vec3 r = normalize(d); float y = max(r.y, 0.), s = max(dot(r, sunDir), 0.);
  vec3 c = mix(low, top, pow(y, .5)); c += sunCol * (pow(s, 1800.) * disc + pow(s, 60.) * .22 + pow(s, 6.) * .1);
  if (r.y > .015) { vec2 p = r.xz / (r.y + .2) * 1.3; float f = smoothstep(.5, .76, fbm(p + 4.)), l = fbm(p * 1.7 + sunDir.xz * .5); c = mix(c, mix(cloudLo, cloudHi, smoothstep(.28, .7, l)), f * cloud * smoothstep(.015, .2, r.y)); }
  c = mix(c, ground, smoothstep(0., -.06, r.y)); gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
};
function backdrop() {                                       // 遠方天際線：剪影一張、窗燈一張
  const A = canvas(2048, 256), B = canvas(2048, 256), a = A.getContext('2d'), b = B.getContext('2d'), rnd = random(21);
  for (const [n, lo, hi, al] of [[120, 26, 92, .34], [120, 18, 70, .58], [130, 10, 44, .85]]) for (let i = 0; i < n; i++) { const w = 18 + rnd() * 34, h = lo + rnd() * rnd() * (hi - lo) * 1.6, x = rnd() * 2048; a.clearRect(x, 256 - h, w, h); b.clearRect(x, 256 - h, w, h); a.fillStyle = `rgba(255,255,255,${al})`; a.fillRect(x, 256 - h, w, h); if (rnd() < .3) a.fillRect(x + w * .3, 256 - h - 7, w * .4, 7); for (let u = x + 2; u < x + w - 2; u += 4) for (let v = 256 - h + 4; v < 254; v += 5) if (rnd() < .26) { b.fillStyle = `rgba(255,${190 + rnd() * 50 | 0},${120 + rnd() * 90 | 0},${(.2 + rnd() * .45) * al})`; b.fillRect(u, v, 1.4, 1.6); } }
  const g = new THREE.CylinderGeometry(440, 440, 128, 48, 1, true), mk = (c, o) => { const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, transparent: true, depthWrite: false, fog: false, ...o })); m.renderOrder = -1; return m; };
  // 遠山：三層稜線
  const M = canvas(2048, 256), m = M.getContext('2d'); for (const [base, amp, al] of [[96, 52, .32], [66, 40, .5], [36, 26, .72]]) { const p = [rnd() * 6, rnd() * 6, rnd() * 6], f = u => base + amp * (.5 * Math.sin(u * 3 + p[0]) + .3 * Math.sin(u * 7 + p[1]) + .2 * Math.sin(u * 17 + p[2])) + 3 * Math.sin(u * 61); m.fillStyle = `rgba(255,255,255,${al})`; m.beginPath(); m.moveTo(0, 256); for (let x = 0; x <= 2048; x += 4) m.lineTo(x, 256 - f(x / 2048 * 6.28319)); m.lineTo(2048, 256); m.fill(); }
  const H = mk(M, {}); H.scale.set(1.03, 1, 1.03); H.renderOrder = -1.5;
  return [mk(A, {}), mk(B, { blending: THREE.AdditiveBlending }), H];
}
const LIGHT = {                                             // 白天低角度偏暖、高角度偏白；夜晚
  low: { top: 0x4f79ad, low: 0xf1c795, sun: 0xff9a4a, power: 6.4, env: .7, fill: .46, haze: 0xd2b49c, far: 0x9d98a3 }, high: { top: 0x1552ae, low: 0x9fc6ea, sun: 0xffe9c8, power: 7.2, env: .7, fill: .5, haze: 0xa9c3dc, far: 0x8ba2b8 },
  night: { top: 0x040a1e, low: 0x26304c, sun: 0x9db4e6, power: .75, env: .8, fill: .85, haze: 0x141b30, far: 0x141b30 },
};

// ---- 後製：亮部光暈、飽和度、暗角。畫到半浮點貼圖再合成；不支援的裝置直接畫 ----
function makePost(renderer) {
  if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) return null;
  const rt = o => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...o }), main = rt({ samples: 4, depthBuffer: true }), [a, b, c, d] = [rt(), rt(), rt(), rt()];
  const mat = (body, uniforms) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, px: { value: new THREE.Vector2() }, ...uniforms }, vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'varying vec2 u; uniform sampler2D t; uniform vec2 px; ' + body });
  const bright = mat('uniform float cut; void main(){ vec3 c = (texture2D(t, u + px * vec2(-1., -1.)).rgb + texture2D(t, u + px * vec2(1., -1.)).rgb + texture2D(t, u + px * vec2(-1., 1.)).rgb + texture2D(t, u + px).rgb) * .25; float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(min(c * smoothstep(cut, cut * 2., l), vec3(5.)), 1.); }', { cut: { value: 1 } });
  const blur = mat('void main(){ vec3 c = texture2D(t, u).rgb * .227; c += (texture2D(t, u + px * 1.385).rgb + texture2D(t, u - px * 1.385).rgb) * .316; c += (texture2D(t, u + px * 3.231).rgb + texture2D(t, u - px * 3.231).rgb) * .0703; gl_FragColor = vec4(c, 1.); }');
  const mix = mat(`uniform sampler2D near, wide; uniform float glow, sat, vig; void main(){ vec3 c = texture2D(t, u).rgb + (texture2D(near, u).rgb * .5 + texture2D(wide, u).rgb * .8) * glow; float l = dot(c, vec3(.2126, .7152, .0722)); c = max(mix(vec3(l), c, sat), 0.); c *= mix(vec3(.9, .98, 1.12), vec3(1.05, 1., .93), smoothstep(.02, .7, l)); c *= mix(1., smoothstep(-.12, .5, l) * .5 + .62, .55); vec2 q = u - .5; c *= 1. - vig * dot(q, q); gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += (fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .0058)))) - .5) / 255.; }`, { near: { value: a.texture }, wide: { value: c.texture }, glow: { value: 0 }, sat: { value: 1.08 }, vig: { value: .35 } });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mix), cam = new THREE.Camera(); quad.frustumCulled = false;
  const pass = (m, from, to, x, y) => { m.uniforms.t.value = from.texture; m.uniforms.px.value.set(x, y); quad.material = m; renderer.setRenderTarget(to); renderer.render(quad, cam); };
  return {
    size(w, h) { main.setSize(w, h); for (const [r, k] of [[a, 4], [b, 4], [c, 8], [d, 8]]) r.setSize(Math.max(1, w / k | 0), Math.max(1, h / k | 0)); },
    look(night) { bright.uniforms.cut.value = night ? .75 : 1.6; mix.uniforms.glow.value = night ? .8 : .28; mix.uniforms.vig.value = night ? .55 : .32; mix.uniforms.sat.value = night ? 1.12 : 1.1; },
    draw(scene, camera) {
      renderer.setRenderTarget(main); renderer.render(scene, camera); const update = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
      pass(bright, main, a, 1 / main.width, 1 / main.height); pass(blur, a, b, 1 / a.width, 0); pass(blur, b, a, 0, 1 / a.height); pass(blur, a, c, 1.6 / a.width, 0); pass(blur, c, d, 0, 1.6 / c.height); pass(blur, d, c, 2.6 / c.width, 0);
      pass(mix, main, null, 0, 0); renderer.shadowMap.autoUpdate = update;
    },
  };
}

export function createScene(cv) {
  const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  let level = navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 900 ? 1 : 0;   // 畫質：0 電腦、1 手機、2 省略後製並降解析度、3 不算陰影
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(58, 1, .3, 900), mats = makeMaterials(renderer, level ? 1.5 : 2), post = makePost(renderer), chunks = new Map(), { car, tail, plate, blink } = heroCar();
  scene.add(car); scene.fog = new THREE.Fog(0xb7cbdc, 55, 400);
  const U = Object.fromEntries(['top', 'low', 'ground', 'sunCol', 'cloudHi', 'cloudLo'].map(k => [k, { value: new THREE.Color() }])); Object.assign(U, { sunDir: { value: new THREE.Vector3(0, 1, 0) }, disc: { value: 0 }, cloud: { value: 0 } });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 20), new THREE.ShaderMaterial({ ...SKY, uniforms: U, side: THREE.BackSide, depthWrite: false })); sky.renderOrder = -2;
  const envScene = new THREE.Scene(); envScene.add(sky.clone()); const [far, farLights, hills] = backdrop(); scene.add(sky, hills, far, farLights); envScene.add(far.clone(), farLights.clone()); for (const o of envScene.children.slice(1)) o.position.y = 40;   // 玻璃也反射得到天際線
  const sun = new THREE.DirectionalLight(0xffffff, 3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0004; sun.shadow.normalBias = .04; sun.shadow.radius = 2.5;
  Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 1, far: 260 }); scene.add(sun, sun.target);
  const fill = new THREE.HemisphereLight(0xffffff, 0xffffff, .5); scene.add(fill);           // 補光：讓陰影裡仍看得到材質
  const floor = new THREE.Mesh(new THREE.CircleGeometry(520, 40), new THREE.MeshStandardMaterial({ color: 0x8f8c84, roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -.09; floor.receiveShadow = true; scene.add(floor);
  const flat = (w, l, m) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(l, w).rotateX(-Math.PI / 2), m); car.add(o); return o; }, glow = c => new THREE.MeshBasicMaterial({ map: mats.pool.map, color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
  const under = flat(3, 5.9, new THREE.MeshBasicMaterial({ map: mats.pool.map, color: 0x000000, transparent: true, depthWrite: false, opacity: .8 })); under.position.y = .045; under.renderOrder = 3;       // 車底陰影
  const beams = [-.62, .62].map(z => { const o = flat(4.6, 20, glow(0x5c5644)); o.position.set(14.5, .06, z * 1.5); return o; }), rear = flat(3, 3.6, glow(0x4a0803)); rear.position.set(-3.4, .05, 0); for (const o of [...beams, rear]) o.renderOrder = 3;
  const flares = [-1, 1].flatMap(d => [[-2.6, .78, .76], [.62, .99, 1.06]].map(([x, y, z]) => { const o = new THREE.Sprite(new THREE.SpriteMaterial({ map: mats.pool.map, color: 0xff8a00, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false })); o.position.set(x, y, z * d); o.scale.setScalar(x < 0 ? 1.1 : .6); o.userData.side = d; car.add(o); return o; }));   // 方向燈光暈

  // 車燈移動時留下的光帶：離車越遠越淡，車速越快越長。示範車的沿著走過的軌跡彎，其他車的是直的
  const tape = (() => { const c = canvas(64, 32), x = c.getContext('2d'), d = x.createImageData(64, 32); for (let i = 0; i < 64; i++) for (let j = 0; j < 32; j++) { const k = (j * 64 + i) * 4, v = Math.abs(j - 15.5) / 15.5, a = (1 - i / 63) ** 1.7 * (Math.exp(-v * v * 26) + .3 * Math.exp(-v * v * 4)) * Math.min(1, (1 - v) * 6); d.data[k] = d.data[k + 1] = d.data[k + 2] = 255; d.data[k + 3] = 255 * Math.min(1, a); } x.putImageData(d, 0, 0); return new THREE.CanvasTexture(c); })();
  const ray = color => new THREE.MeshBasicMaterial({ map: tape, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const redTape = ray(0xff1a0c), wetTape = ray(0xff1a0c), TN = 16, ribbons = [[-.6, .78, .17, redTape, 2.5], [.6, .78, .17, redTape, 2.5], [-.6, .04, .5, wetTape, 1], [.6, .04, .5, wetTape, 1]].map(([x, y, w, m, from]) => {
    const g = new THREE.BufferGeometry(), uv = [], idx = []; for (let i = 0; i <= TN; i++) { uv.push(i / TN, 0, i / TN, 1); if (i < TN) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((TN + 1) * 6), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 4; o.visible = false; scene.add(o); return { o, x, y, w, from };
  });
  let pace = 0;
  const trail = (s, v, moving) => {
    pace += ((moving ? Math.min(v, 25) : 0) - pace) * (moving ? .12 : 1); const len = pace * .72; for (const r of ribbons) r.o.visible = len > .8; if (len <= .8) return;
    const at = from => Array.from({ length: TN + 1 }, (_, i) => { const u = s - from - len * i / TN, a = carPoint(trip, u - .4), b = carPoint(trip, u + .4), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [carPoint(trip, u), (b[1] - a[1]) / l, -(b[0] - a[0]) / l]; });
    const line = { 2.5: at(2.5), 1: at(1) };                  // 車尾燈從車尾開始；地面的紅光從車底開始
    for (const { o, x, y, w, from } of ribbons) { const p = o.geometry.attributes.position; line[from].forEach(([c, nx, ny], i) => [-w, w].map(k => k * (1 - .55 * i / TN)).forEach((k, j) => p.setXYZ(i * 2 + j, c[0] + nx * (x + k), y, -(c[1] + ny * (x + k))))); p.needsUpdate = true; }
  };
  const flatTape = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(-.5, 0, 0), carTape = ray(0xff2412), beam = new THREE.MeshBasicMaterial({ map: mats.pool.map, color: 0x6b6350, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
  const addTape = c => { c.tapes = [-.6, .6].map(z => { const o = new THREE.Mesh(flatTape, carTape); o.position.set(-2.1, .78, z); o.renderOrder = 4; c.group.add(o); return o; }); if (night) { const o = new THREE.Mesh(new THREE.PlaneGeometry(11, 3.4).rotateX(-Math.PI / 2), beam); o.position.set(7, .05, 0); o.renderOrder = 3; c.group.add(o); } };

  let pending = null; const shadowAt = new THREE.Vector3(1e9, 0, 0);
  const quality = () => { const still = level > 0; car.traverse(o => { if (o.userData.solid ??= o.castShadow) o.castShadow = !still; }); renderer.shadowMap.autoUpdate = !still; sun.castShadow = level < 3; shadowAt.x = 1e9; const size = level > 1 ? 1024 : 2048; if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); sun.shadow.map?.dispose(); sun.shadow.map = null; } };
  // 對向車、同向車、行人：純粹是裝飾，隨機出現，每次都不一樣
  const extra = n => Array.from({ length: n }, () => ({ group: new THREE.Group(), at: null })), traffic = extra(7), flow = extra(4), walkers = extra(level ? 16 : 28), actors = [...traffic, ...flow, ...walkers];
  const makeTraffic = () => [...traffic, ...flow].forEach((c, i) => { c.group.traverse(o => o.geometry?.dispose()); c.group.clear(); const G = Object.fromEntries(['gloss', 'plain', 'steel', 'light', 'shade'].map(k => [k, new Geo()])); vehicle(G, [0, 0, 0], 0, random(i * 53 + 5), night); for (const [k, g] of Object.entries(G)) if (g.i.length) c.group.add(g.mesh(mats[k], k === 'gloss' && level === 0, k !== 'light' && k !== 'shade')); addTape(c); scene.add(c.group); });
  // 行人的一步分成 16 個姿勢，走路時輪流換；8 種長相，用到才產生
  const looks = Array.from({ length: 8 }, () => []), pose = (look, k) => looks[look][k] ??= (() => { const G = { plain: new Geo(), shade: new Geo() }; person(G, [0, 0, 0], 0, random(look * 37 + 11), k / 16); return G.plain.mesh(mats.plain).geometry; })();
  const feet = new Geo(); contact({ shade: feet }, [0, 0, 0], .42, .32); const foot = feet.mesh(mats.shade).geometry;
  walkers.forEach((w, i) => { w.look = i % 8; w.body = new THREE.Mesh(pose(w.look, 0), mats.plain); w.body.castShadow = level === 0; w.body.receiveShadow = true; w.group.add(w.body, new THREE.Mesh(foot, mats.shade)); w.group.visible = false; scene.add(w.group); });
  let lastS = 0;
  const drive = (s, dt) => {
    const jump = Math.abs(s - lastS) > 60, v = dt && !jump ? Math.max(0, (s - lastS) / dt) : 0; trail(s, v, dt > 0); if (jump) for (const c of actors) c.at = null; lastS = s;
    const place = (list, back) => ({ p, d, show, up = .01, step }, i) => { const c = list[i]; c.group.visible = show; if (!show) return; c.group.position.set(p[0], up, -p[1]); c.group.rotation.y = Math.atan2(d[1], d[0]) + back; if (c.tapes) for (const o of c.tapes) o.scale.set(Math.max(.01, dt ? (c.now ?? c.v ?? 0) * .7 : o.scale.x), 1, .36); if (c.body) c.body.geometry = pose(c.look, Math.floor(step / STRIDE * 16) % 16); };
    stepTraffic(trip, traffic, s, dt, Math.random).forEach(place(traffic, Math.PI)); stepFlow(trip, flow, s, v, dt, Math.random).forEach(place(flow, 0)); stepWalkers(trip, walkers, s, dt, Math.random).forEach(place(walkers, 0));
  };
  let trip = null, slow = 0, seen = 0, prev = 0, night = false, envMap = null; const sunDir = new THREE.Vector3(0, 1, 0);
  const drop = (k, g) => { scene.remove(g); g.traverse(o => { o.geometry?.dispose(); if (o.material?.map?.isCanvasTexture && !Object.values(mats).includes(o.material)) { o.material.map.dispose(); o.material.dispose(); } }); chunks.delete(k); };
  const clear = () => { pending = null; for (const [k, g] of [...chunks]) drop(k, g); };
  const api = {
    renderer, chunks, get level() { return level; },
    resize() { const b = cv.getBoundingClientRect(); if (!b.width || !b.height) return; renderer.setPixelRatio(Math.min([2, 2, 1.25, 1][level], devicePixelRatio || 1)); renderer.setSize(b.width, b.height, false); post?.size(cv.width, cv.height); camera.aspect = b.width / Math.max(1, b.height); camera.fov = camera.aspect < 1 ? 62 : 48; camera.updateProjectionMatrix(); },
    load(t) { clear(); trip = t; for (const c of actors) c.at = null; },
    // mode：auto 依現在時間與地點、day、night。回傳實際用的是不是夜晚
    light(mode, { lon, lat }) {
      const now = sunAt(Date.now(), lon, lat); night = mode === 'night' || mode === 'auto' && now.alt < 1;
      const alt = night ? 38 : mode === 'day' && now.alt < 14 ? 40 : Math.max(11, now.alt), az = night ? 230 : mode === 'day' && now.alt < 14 ? 215 : now.az, k = Math.min(1, Math.max(0, (alt - 8) / 26)), r = Math.PI / 180;
      const C = key => { const c = new THREE.Color(night ? LIGHT.night[key] : LIGHT.low[key]); return night ? c : c.lerp(new THREE.Color(LIGHT.high[key]), k); }, num = key => night ? LIGHT.night[key] : LIGHT.low[key] + (LIGHT.high[key] - LIGHT.low[key]) * k;
      sunDir.set(Math.sin(az * r) * Math.cos(alt * r), Math.sin(alt * r), -Math.cos(az * r) * Math.cos(alt * r)); U.sunDir.value.copy(sunDir);
      U.top.value.copy(C('top')); U.low.value.copy(C('low')); U.sunCol.value.copy(C('sun')); street.rsTop.value.copy(U.top.value); street.rsLow.value.copy(U.low.value); street.rsSun.value.copy(C('sun')); street.rsKey.value.copy(sunDir); street.rsNight.value = night ? 1 : 0; U.ground.value.set(night ? 0x1a1a20 : 0x77746c); U.cloudHi.value.set(night ? 0x2b2c40 : 0xffffff); U.cloudLo.value.set(night ? 0x11131f : 0x9fb0c2); U.cloud.value = night ? .5 : .88;
      sun.color.copy(C('sun')); sun.intensity = num('power'); scene.fog.color.copy(C('haze')); far.material.color.copy(C('far')); hills.material.color.copy(C('far')).lerp(new THREE.Color(night ? 0x0b1420 : 0x5f8a86), .45); farLights.visible = night; renderer.toneMappingExposure = night ? 1.4 : 1;
      fill.color.set(night ? 0x56648f : 0xe6edf4); fill.groundColor.set(night ? 0x9a6030 : 0xc4b8a2); fill.intensity = num('fill');
      const keep = [U.top.value.clone(), U.low.value.clone()]; for (const c of [U.top.value, U.low.value]) { const g = c.r * .3 + c.g * .59 + c.b * .11; c.lerp(new THREE.Color(g, g, g), night ? .2 : .55); }   // 環境光用較中性的天空，陰影不偏藍
      U.disc.value = 0; const pm = new THREE.PMREMGenerator(renderer); envMap?.dispose(); envMap = pm.fromScene(envScene, 0, 1, 1000); scene.environment = envMap.texture; scene.environmentIntensity = num('env'); pm.dispose(); U.top.value.copy(keep[0]); U.low.value.copy(keep[1]); U.disc.value = night ? 0 : 26;
      for (const m of Object.values(mats)) if (m.userData?.glow) m.emissiveIntensity = m.userData.glow[night ? 1 : 0];
      envScene.children[2].visible = night; post?.look(night); mats.asphalt.roughness = night ? .62 : 1; mats.pool.visible = night; tail.emissiveIntensity = night ? 1.5 : .6; plate.emissiveIntensity = night ? .5 : .05; under.material.opacity = night ? .7 : .9; redTape.color.set(0xff1a0c).multiplyScalar(night ? 1.15 : .5); wetTape.color.set(0xff1a0c).multiplyScalar(night ? .32 : .05); carTape.color.set(0xff2412).multiplyScalar(night ? .9 : .22); for (const o of [...beams, rear]) o.visible = night;
      makeTraffic(); clear(); return night;
    },
    // 畫出里程 s 的畫面。路上的線：綠色是有車道資料，黃色是推估；sure = false（離開路線）時全部變黃
    render(s, sure = true, moving = false) {
      if (!trip || !cv.clientWidth) return;
      const first = Math.floor((s - BEHIND) / CHUNK), last = Math.floor(Math.min(s + AHEAD, trip.length + 70) / CHUNK);
      for (const [k, g] of [...chunks]) if (k < first || k > last) drop(k, g);
      // 第一次一口氣蓋完；行駛中每個畫面最多花 5 毫秒，一段街分幾個畫面蓋好，避免卡頓
      const begin = performance.now(), rush = !chunks.size || !moving;
      if (pending && (pending.k < first || pending.k > last)) pending = null;
      for (let k = first; k <= last; k++) {
        if (chunks.has(k)) continue; if (pending?.k !== k) { if (pending && !rush) k = pending.k; else pending = { k, work: buildChunk(trip, mats, k, night) }; }
        let r; do r = pending.work.next(); while (!r.done && (rush || performance.now() - begin < 5));
        if (!r.done) break; chunks.set(pending.k, r.value); scene.add(r.value); pending = null; shadowAt.x = 1e9; if (!rush) break;
      }
      for (const [k, g] of chunks) g.guide.visible = k * CHUNK < s + 150;     // 折返路線的回程綠線先不顯示
      const p = carPoint(trip, s), a = carPoint(trip, s - 1), b = carPoint(trip, s + 1);
      car.position.set(p[0], 0, -p[1]); car.rotation.y = Math.atan2(b[1] - a[1], b[0] - a[0]); mats.guide.map = mats.guide.userData.maps[sure ? 0 : 1]; street.rsO.value.copy(car.position); street.rsF.value.set(b[0] - a[0], 0, a[1] - b[1]).normalize(); street.rsGo.value = s;
      const turn = sure ? signalAt(trip, s) : 0, lit = !moving || performance.now() % 720 < 400; for (const d of [-1, 1]) blink[d].emissiveIntensity = turn === d && lit ? 2.6 : 0; for (const o of flares) o.visible = turn === o.userData.side && lit;
      const { eye, look } = chase(trip, s, camera.aspect < 1 ? 12.6 : 10.8), f = Math.hypot(look[0] - eye[0], look[1] - eye[1]) || 1, u = [(look[0] - eye[0]) / f, (look[1] - eye[1]) / f];   // 鏡頭在車後上方，看得到車道兩側和前方路況
      camera.position.set(eye[0], 3.9, -eye[1]); camera.lookAt(eye[0] + u[0] * 30, 1.5, -eye[1] - u[1] * 30);
      for (const o of [sky, far, farLights]) o.position.set(camera.position.x, o === sky ? camera.position.y : 58, camera.position.z); hills.position.set(camera.position.x, 60, camera.position.z); const wild = trip.open ? Math.min(1, [0, 80, 160].filter(k => spanAt(trip, s + k).fast).length / 2) : 0; far.material.opacity = 1 - .75 * wild; floor.position.y = trip.open ? Math.min(-.09, groundAt(trip, s).h - .5, groundAt(trip, s + 150).h - .5) : -.09; floor.position.x = p[0]; floor.position.z = -p[1];
      sun.target.position.set(p[0] + u[0] * 26, 0, -p[1] - u[1] * 26); sun.position.copy(sun.target.position).addScaledVector(sunDir, 130);
      if (level > 0 && shadowAt.distanceTo(sun.target.position) > 2.5) { shadowAt.copy(sun.target.position); renderer.shadowMap.needsUpdate = true; } else if (level > 0) { sun.target.position.copy(shadowAt); sun.position.copy(shadowAt).addScaledVector(sunDir, 130); }
      const tick = performance.now(); drive(s, moving ? Math.min(.1, (tick - prev) / 1000) : 0);
      if (post && level < 2) post.draw(scene, camera); else { renderer.setRenderTarget(null); renderer.render(scene, camera); }
      // 跑不動就自動降一級畫質
      const now = performance.now(), dt = now - prev; prev = now; if (!moving || dt > 500) { seen = slow = 0; return; }
      seen++; slow += dt; if (seen < 60) return;
      if (slow / seen > 40 && level < 3) { level++; quality(); api.resize(); }
      seen = slow = 0;
    },
  };
  quality(); api.light('auto', { lon: 121.55, lat: 25.06 }); return api;
}
