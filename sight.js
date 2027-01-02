// 規劃路線時自動判斷每段路有幾線，不限地點。國道用高公局偵測器；其他大路從航照數車道線，看不清楚時用電子地圖量路寬。
// 圖資：國土測繪中心正射影像（PHOTO2、PHOTO2023）與臺灣通用電子地圖（EMAP16）。只在瀏覽器裡讀取判讀，不另存圖檔
import { FREEWAY } from './freeway.js';
import { keyOf, makePath, readLanes } from './nav.js';

const RAD = Math.PI / 180, BIG = ['trunk', 'primary', 'secondary', 'tertiary'];

// ---- 國道：附近偵測器登記的實際車道數 ----
export function freeway({ shape, edges }, path = makePath(shape)) {
  const out = {}, runs = [];
  for (const e of edges) {
    const a = path.S[e.begin_shape_index], b = path.S[e.end_shape_index], r = runs.at(-1);
    if (e.road_class !== 'motorway' || e.use === 'ramp') continue;
    if (r && r.key === keyOf(e) && a - r.b < 1) r.b = b; else runs.push({ key: keyOf(e), a, b, high: (e.names ?? []).some(n => n.includes('高架')), votes: [] });
  }
  if (!runs.length) return out;
  const box = shape.reduce((m, [x, y]) => [Math.min(m[0], x), Math.min(m[1], y), Math.max(m[2], x), Math.max(m[3], y)], [999, 999, -999, -999]);
  for (const [lon, lat, n, dir, high] of FREEWAY) {
    if (lon < box[0] - .001 || lon > box[2] + .001 || lat < box[1] - .001 || lat > box[3] + .001) continue;
    const p = path.project(lon, lat); if (p.d > 35 || Math.cos((p.bearing - dir) * RAD) < .3) continue;
    // 登記的位置可能差 300 公尺，所以靠近路段兩端（車道數改變處）的不用；高架和平面並排，要分開
    runs.find(r => r.high === !!high && p.s > r.a + 150 && p.s < r.b - 150)?.votes.push(n);
  }
  for (const r of runs) if (r.votes.length && r.votes.every(n => n === r.votes[0])) out[r.key] = { n: r.votes[0], max: r.votes[0], src: 'vd' };
  return out;
}

// ---- 航照：找出沿路的細亮線 ----
const Z = 20, WORLD = 256 * 2 ** Z;
const pixel = (lon, lat) => [(lon + 180) / 360 * WORLD, (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2 * WORLD];
function tiles(layer, zoom, read) {
  const cache = new Map();
  return key => {
    if (!cache.has(key)) cache.set(key, new Promise(ok => {
      const i = new Image(), t = setTimeout(() => ok(null), 10000); i.crossOrigin = 'anonymous'; i.onerror = () => { clearTimeout(t); ok(null); };
      i.onload = () => { clearTimeout(t); const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, 256, 256).data, o = new Uint8Array(65536); for (let j = 0; j < 65536; j++) o[j] = read(d[j * 4], d[j * 4 + 1], d[j * 4 + 2]); ok(o); };
      i.src = `https://wmts.nlsc.gov.tw/wmts/${layer}/default/GoogleMapsCompatible/${zoom}/${key}`;
    }));
    return cache.get(key);
  };
}
// 沿路 s ± half、橫向 from～to 的取樣點（以 OSM 線為 0，往右為正），k：縮放倍率
function grid(path, s, half, du, from, to, k) {
  const U = Math.round(2 * half / du) + 1, M = Math.round((to - from) * 10) + 1, X = new Float32Array(U * M), Y = new Float32Array(U * M), [x0, y0] = pixel(...path.lonlat(s)).map(v => Math.floor(v * k / 256)), need = new Set();
  const lat = path.lonlat(s)[1], per = WORLD / (40075016.7 * Math.cos(lat * RAD));
  for (let i = 0; i < U; i++) {
    const u = s - half + i * du, [cx, cy] = pixel(...path.back(path.at(u))), d = path.dir(u);
    for (let j = 0; j < M; j++) { const v = (from + j * .1) * per, x = (cx + d[1] * v) * k - x0 * 256, y = (cy + d[0] * v) * k - y0 * 256; X[i * M + j] = x; Y[i * M + j] = y; need.add(Math.floor(x / 256) + ',' + Math.floor(y / 256)); }
  }
  return { U, M, X, Y, need, x0, y0 };
}
async function fetchTiles(load, { need, x0, y0 }) {
  const T = new Map(); await Promise.all([...need].map(async k => { const [x, y] = k.split(',').map(Number); T.set(x * 4096 + y, await load(y0 + y + '/' + (x0 + x))); }));
  return T;
}
// 回傳每條線的橫向位置 v、看得到的比例 f（虛線約 0.45、實線接近 1）、最長連續長度 g（公尺）
async function findLines(load, path, s, half) {
  const from = -16, du = .25, G = grid(path, s, half, du, from, 18, 1), { U, M, X, Y } = G, T = await fetchTiles(load, G), L = new Float32Array(U * M);
  for (let q = 0; q < U * M; q++) {
    const x = Math.floor(X[q] - .5), y = Math.floor(Y[q] - .5), a = X[q] - .5 - x, b = Y[q] - .5 - y, at = (x, y) => T.get((x >> 8) * 4096 + (y >> 8))?.[(y & 255) * 256 + (x & 255)];
    const p = at(x, y), r = at(x + 1, y) ?? p, t = at(x, y + 1) ?? p, w = at(x + 1, y + 1) ?? p; L[q] = p == null ? 0 : (p * (1 - a) + r * a) * (1 - b) + (t * (1 - a) + w * a) * b;
  }
  // 比兩側各 0.4 公尺都亮；門檻跟著當地亮度，陰影裡也適用
  const raw = new Uint8Array(U * M), K = 4;
  for (let i = 1; i < U - 1; i++) for (let j = K + 1; j < M - K - 1; j++) { const o = i * M + j, g = d => (L[o - M + d] + L[o + d] + L[o + M + d]) / 3, c = g(0), a = g(-K), b = g(K); raw[o] = c - Math.max(a, b) > Math.max(2.2, ((a + b) / 2 + 12) * .055) ? 1 : 0; }
  // OSM 的線和實際的路有小夾角：試幾個角度，取線最集中的
  let tilt = 0, top = -1; const mid = (U - 1) / 2, lean = (i, t) => Math.round((i - mid) * du * t * .1);
  for (let t = -8; t <= 8; t++) { const q = new Float32Array(M); for (let i = 0; i < U; i += 2) { const o = lean(i, t); for (let j = 45; j < M - 45; j++) q[j] += raw[i * M + j + o]; } let e = 0; for (let j = 46; j < M - 46; j++) e += (q[j - 1] + q[j] + q[j + 1]) ** 3; if (e > top * (t ? 1 : .97)) { top = e; tilt = t; } }
  const H = new Uint8Array(U * M); for (let i = 0; i < U; i++) { const o = lean(i, tilt); for (let j = 0; j < M; j++) if (j + o >= 0 && j + o < M) H[i * M + j] = raw[i * M + j + o]; }
  // 每 8 公尺一塊，由中間往兩端逐塊左右微調對齊後加總
  const R = Math.round(8 / du), blocks = []; for (let i = 0; i + R <= U; i += R) { const p = new Float32Array(M); for (let a = i; a < i + R; a++) for (let j = 0; j < M; j++) p[j] += H[a * M + j] / R; blocks.push(p); }
  const half0 = blocks.length >> 1, sum = Float32Array.from(blocks[half0]), shift = { [half0]: 0 }, last = { 1: 0, '-1': 0 };
  for (let d = 1; d < blocks.length; d++) for (const sign of [1, -1]) {
    const b = half0 + d * sign; if (!blocks[b]) continue; let best = -1, sh = last[sign];
    for (let t = last[sign] - 4; t <= last[sign] + 4; t++) { let q = 0; for (let j = 6; j < M - 6; j++) q += (sum[j - 1] * .5 + sum[j] + sum[j + 1] * .5) * (blocks[b][j + t] ?? 0); q *= 1 - Math.abs(t - last[sign]) * .01; if (q > best + 1e-6) { best = q; sh = t; } }
    last[sign] = shift[b] = sh; for (let j = 0; j < M; j++) sum[j] += blocks[b][j + sh] ?? 0;
  }
  const p = sum.map((v, j) => Math.max(v, ((sum[j - 1] ?? 0) + v + (sum[j + 1] ?? 0)) / 1.6) / blocks.length), out = [];
  for (let j = 3; j < M - 3; j++) {
    if (p[j] < .1 || p[j] < p[j - 1] || p[j] <= p[j + 1] || [2, 3].some(d => p[j] < p[j - d] || p[j] < p[j + d])) continue;
    let on = 0, run = 0, long = 0; for (let b = 0; b < blocks.length; b++) for (let a = 0; a < R; a++) { let h = 0; for (let d = -2; d <= 2; d++) { const z = j + shift[b] + d; if (z >= 0 && z < M) h |= H[(b * R + a) * M + z]; } on += h; run = h ? run + 1 : 0; if (run > long) long = run; }
    const f = on / (blocks.length * R); if (f >= .2) out.push({ v: from + j * .1, f, g: long * du });
  }
  return out;
}

// ---- 電子地圖：路緣在哪裡。白色、黃色漸層（省道）、粉紅色（快速道路）是路面，其餘是路緣線和人行道 ----
const isRoad = (r, g, b) => Math.min(r, g, b) >= 251 || r >= 240 && r - b >= 8 && g >= b - 3 && r >= g || r >= 238 && r - g >= 18 && Math.abs(g - b) < 16;
// 沿路 48 公尺一起投票：路緣是連續的，地圖上的文字和箭頭只佔一小段
async function findKerbs(load, path, s) {
  const from = -44, G = grid(path, s, 24, 1.2, from, 28, .5), { U, M, X, Y } = G, T = await fetchTiles(load, G), off = new Float32Array(M);
  for (let j = 0; j < M; j++) { let n = 0; for (let i = 0; i < U; i++) { const x = Math.floor(X[i * M + j]), y = Math.floor(Y[i * M + j]), t = T.get((x >> 8) * 4096 + (y >> 8)); if (t) { n++; off[j] += !t[(y & 255) * 256 + (x & 255)]; } } off[j] = n ? off[j] / n : 1; }
  const wall = j => !(off[j] < .5) && !(off[j + 1] < .5), back = j => !(off[j] < .5) && !(off[j - 1] < .5), zero = -from * 10; let a = -1; for (let k = 0; k < 45 && a < 0; k++) a = off[zero + k] < .5 ? zero + k : off[zero - k] < .5 ? zero - k : -1;
  if (a < 0) return null; let b = a; while (a > 0 && !back(a - 1)) a--; while (b < M - 1 && !wall(b + 1)) b++;
  return { l: from + a * .1, r: from + b * .1 };
}

// ---- 線的位置 → 幾線 ----
// 虛線（一段 4 公尺）是車道線；實線與路緣是邊界，不跨過實線往外數。one：單向道（OSM 線在車道群中央；雙向道則在中央線上）
// n：實線之間的線數；max：再加上實線外側的公車道、慢車道；sure：有沒有把握；clear：兩側邊界都看得到，可以用來推翻 OSM
export function countLanes(lines, kerb, one = true) {
  const K = [], lo = kerb && kerb.l < -3.2 && -kerb.l <= kerb.r + 2.6 ? kerb.l - .9 : -99, hi = kerb?.r > 2 ? kerb.r + .9 : 99, best = {};
  for (const { v, f, g } of lines) { const t = f >= .7 || g >= 14 && f < .58 ? 'S' : f < .27 || g < 3 ? '' : g <= 8.5 ? 'D' : 'A'; if (t && v > lo && v < hi) K.push({ v, t, firm: f > .38 && g >= 4 }); }   // S 實線（含被樹或車遮斷的）、D 虛線、A 都有可能（例如停止線前由虛線變實線）、K 路緣、V 看不到只能推測
  for (let i = K.length; i--;) if (K[i].t !== 'S' && K.some(k => k.t === 'S' && Math.abs(k.v - K[i].v) < 1)) K.splice(i, 1);                                              // 實線旁邊的雜訊
  if (kerb) for (const v of [kerb.l, kerb.r]) if ((v === kerb.l ? v < -3.2 || !one : v > 2) && !K.some(k => Math.abs(k.v - v) < .8 && k.t !== 'D')) K.push({ v, t: 'K' });
  K.sort((a, b) => a.v - b.v); const END = { S: .6, A: .4, K: .5, D: -.4, V: -.5 }, soft = 'AD';
  const score = ch => {
    const L = ch[0], R = ch.at(-1), inner = ch.length - 2, c = (Math.max(L.v, ch[1].v - 3.9) + Math.min(R.v, ch.at(-2).v + 3.9)) / 2; if (L.t === 'V' && R.t === 'V' || (one ? Math.abs(c) > 4 : Math.abs(L.v) > 2.8 || L.t === 'D' || K.some(k => Math.abs(k.v) < Math.abs(L.v) - 1))) return;      // 雙向道：左邊界要是最靠近中央的那條線
    const twin = !one && K.some(k => k.t !== 'D' && Math.abs(2 * L.v - k.v - R.v) < .9);                                               // 雙向道：兩邊對稱
    let n = 0, s = END[L.t] + END[R.t] + (twin ? .5 : 0), seen = 0, vague = false;
    for (let i = 1; i < ch.length; i++) {
      const d = ch[i].v - ch[i - 1].v, side = i === 1 && L.t === 'K' || i === ch.length - 1 && R.t === 'K';
      if (d > 5.6) vague = true; if (d > 5.6 && !side) { n += 2; s -= .7 + Math.abs(d / 2 - 3.25) * .6; } else { n++; s -= Math.max(0, Math.abs(d - 3.25) - .45) * (side && d > 3.25 ? .25 : .9); }          // 到路緣的距離較寬是路肩或停車格
      if (i < ch.length - 1) seen += ch[i].t === 'D' ? 1 : .75;
    }
    s += seen / inner * 1.5 + Math.min(inner, 3) * .15 - (one ? Math.max(0, Math.abs(c) - 1) * .35 : Math.abs(L.v) * .25);
    for (const k of K) if (k.t === 'D' && k.v > L.v + .6 && k.v < R.v - .6 && !ch.some(o => Math.abs(o.v - k.v) < .8)) s -= k.firm ? .8 : .3;       // 有線沒用到
    const out = (e, sign) => K.some(k => (k.t !== 'K' || e.t !== 'A') && (k.v - e.v) * sign > 2.65 && (k.v - e.v) * sign < 4.2);                                       // 邊界外面一個車道寬的地方還有線：太早停
    if (R.t !== 'S' && R.t !== 'K' && out(R, 1)) s -= R.t === 'A' ? .5 : .9; if (one && L.t !== 'S' && L.t !== 'K' && out(L, -1)) s -= L.t === 'A' ? .5 : .9;
    if (kerb && R.t !== 'S' && R.t !== 'K' && kerb.r - R.v > 2.7 && kerb.r - R.v < 12) s -= R.t === 'A' ? .4 : .8;
    let max = n, e = R.v; if (soft.includes(R.t) || R.t === 'S') for (const k of K) if (k.v > e + 2.7 && k.v < e + 5.2 && k.t !== 'D') { max++; e = k.v; }
    if (one && L.t === 'S' && lo > -99 && K.some(k => k.t !== 'D' && k.v < L.v - 2.7 && k.v > L.v - 4.2 && k.v > -9)) max++;
    if (!best[n] || s > best[n].s) best[n] = { n, max, s, vague, clear: L.t !== 'V' && R.t !== 'V' && (one || twin) };
  };
  const grow = ch => {
    const a = ch.at(-1); if (ch.length > 2) score(ch); if (ch.length > 7 || ch.length > 1 && 'SK'.includes(a.t)) return; if (ch.length > 1) score([...ch, { v: a.v + 3.3, t: 'V' }]);
    for (const k of K) {
      const d = k.v - a.v, first = ch.length < 2 && a.t === 'K', last = k.t === 'K';
      if (d >= 2.65 && (d <= (first || last ? last && ch.length > 1 ? 7.4 : 5.45 : 4.5) || d > 5.8 && d < 7.2 && !first && !last)) grow([...ch, k]);      // 6–7 公尺：中間有一條線看不到
    }
  };
  for (const k of K) if (k.v < 4) { grow([k]); if (soft.includes(k.t) && one) grow([{ v: k.v - 3.3, t: 'V' }, k]); }
  const [r, next] = Object.values(best).sort((a, b) => b.s - a.s); return r ? { n: r.n, max: r.max, clear: r.clear, sure: !r.vague && r.n <= 5 && r.s >= 1.6 && r.s - (next?.s ?? 0) >= .3 } : null;
}
// 同一條 way 量了幾處（每處可能有兩個年份）→ 一個結論。osm：OSM 的線數，落在範圍內就當作相符
// 要推翻 OSM：至少兩次說法一致（其中一次要有把握），而且有把握的沒有一次和 OSM 相符
export function settle(found, osm = 0) {
  const ok = found.filter(r => r?.sure), vote = (n, list = ok) => list.filter(r => n >= r.n && n <= r.max).length; if (!ok.length) return null;
  if (osm && vote(osm)) return { n: osm, max: osm };
  const use = osm ? ok.filter(r => r.clear) : ok, all = [...new Set(use.flatMap(r => [r.n, r.max]))].sort((a, b) => vote(b, use) - vote(a, use) || (osm ? Math.abs(a - osm) - Math.abs(b - osm) : a - b)), n = all[0];
  return n && (osm ? vote(n, use) === ok.length && vote(n, use) + found.filter(r => r && !r.sure && r.n === n).length >= 2 : vote(n, use) * 3 >= ok.length * 2) ? { n, max: n } : null;
}

// 一條 way 的判讀結果。雙向道：數線最少會數出 2 線，所以兩側邊線要對稱（clear）、各年份不互相矛盾才算有把握，不然每向 1 線也會看成 2 線；
// 沒看到 2 線、路寬又不到 12 公尺（裝不下 4 線）就是每向 1 線；更寬的每向扣掉約 2.2 公尺的停車格或機車道，拿來猜線數
export function conclude(found, widths, osm, one) {
  const votes = found.filter(q => q?.sure), r = settle(one ? found : found.map(q => q && { ...q, sure: q.sure && q.clear }), osm);
  if (r && (one || votes.every(q => r.n >= q.n && r.n <= q.max))) return { ...r, src: 'photo' };
  if (one) return widths.length ? { width: widths.sort((a, b) => a - b)[widths.length >> 1] } : {};
  if (votes.length) return { weak: votes[0].n };
  const wide = Math.max(...widths); return !widths.length ? {} : wide >= 12 ? { width: wide / 2 - 2.2 } : osm ? {} : { n: 1, max: 1, src: 'map' };
}

// ---- 沿路線判讀 ----
// 要看的地方：同一條 way 裡最長的路段（路口之間）的中央，最多 3 處；照里程排
export function plan({ shape, edges }, path = makePath(shape)) {
  const runs = new Map();
  for (const e of edges) {
    if (!BIG.includes(e.road_class) || e.use === 'ramp' || e.tunnel || e.roundabout) continue;
    const a = path.S[e.begin_shape_index], b = path.S[e.end_shape_index], n = b - a > 260 ? 2 : 1; if (b - a < 44) continue;
    const r = runs.get(keyOf(e)) ?? { key: keyOf(e), edge: e, one: e.traversability !== 'both', at: [] }; runs.set(r.key, r);
    for (let i = 0; i < n; i++) r.at.push({ s: a + (b - a) * (i + .5) / n, half: Math.min(40, (b - a) / n / 2 - 2) });
  }
  return [...runs.values()].map(r => ({ ...r, at: r.at.sort((a, b) => b.half - a.half).slice(0, 3) })).map(r => ({ ...r, s: Math.min(...r.at.map(o => o.s)) })).sort((a, b) => a.s - b.s);
}
let photo, older, map;
const gray = (r, g, b) => (r * 77 + g * 150 + b * 29) >> 8;
export async function look(path, job, osm) {
  photo ??= tiles('PHOTO2', Z, gray); older ??= tiles('PHOTO2023', Z, gray); map ??= tiles('EMAP16', Z - 1, (r, g, b) => +isRoad(r, g, b));
  const found = [], widths = [];
  for (const { s, half } of job.at) {
    const kerb = await findKerbs(map, path, s), see = async load => countLanes(await findLines(load, path, s, half), kerb, job.one), a = await see(photo); found.push(a);
    if (!a?.sure || !job.one && !a.clear || osm && (osm < a.n || osm > a.max)) found.push(await see(older));      // 看不清楚，或和 OSM 不同：再看一次較早拍的
    const w = kerb && kerb.r - kerb.l; if (w > 5 && Math.abs(kerb.l + kerb.r) < 5.2 && (!job.one || w < 18 && -kerb.l <= kerb.r + 2.6)) widths.push(w);
  }
  return conclude(found, widths, osm, job.one);
}
// 看里程 from～to 之間的路，同時最多 3 處，結果寫進 seen，回傳多了幾筆。看過的記在瀏覽器裡，下次走同一條路不用重看；OSM 的數字變了才重看
const MEMO = 'lane-guide-seen-2', recall = () => { try { return JSON.parse(localStorage.getItem(MEMO)) ?? {}; } catch { return {}; } };
export async function inspect(path, jobs, tags, seen, from, to, alive = () => true) {
  const memo = recall(), todo = jobs.filter(j => j.s >= from && j.s < to && !(j.key in seen)); let fresh = 0, added = 0;
  await Promise.all([0, 1, 2].map(async () => {
    for (let j; alive() && (j = todo.shift());) {
      const has = readLanes(j.edge, tags[j.edge.way_id]), osm = has.src === 'guess' ? 0 : has.n; if (has.arrows) continue;      // 有標箭頭的是有人仔細看過的，不用再看
      const old = memo[j.key]; let r = old?.[0] === osm ? old[1] : null; if (!r) { r = await look(path, j, osm).catch(() => null); if (!r) continue; memo[j.key] = [osm, r]; fresh++; }
      seen[j.key] = r; added++;
    }
  }));
  photo = older = map = undefined;                          // 圖磚用完就放掉，手機記憶體才不會一直增加
  if (fresh) try { const all = Object.entries({ ...recall(), ...memo }); localStorage.setItem(MEMO, JSON.stringify(Object.fromEntries(all.slice(-4000)))); } catch { /* 無痕模式或空間不足：不記就好 */ }
  return added;
}
