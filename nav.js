// 路線幾何、車道計畫、提示、沿街建地。純計算，不碰畫面與網路，可用 node check.mjs 測試。
const RAD = Math.PI / 180;
export const LW = 3.5, ISLAND = 2.6, MEDIAN = 3;           // 車道寬、快慢分隔島寬、中央分隔島寬（公尺）
const turnAngle = a => ((a + 540) % 360) - 180;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mix = (a, b, t) => a + (b - a) * t;
const ease = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

export function makePath(coords) {
  const [lon0, lat0] = coords[0], kx = Math.cos(lat0 * RAD) * 111320, ky = 111195;
  const xy = (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * ky];
  const S = [0], P = [xy(...coords[0])], T = [0];           // S：每個原始點的里程；P、T：去掉重複點後的座標與里程
  for (const c of coords.slice(1)) {
    const p = xy(...c), d = Math.hypot(p[0] - P.at(-1)[0], p[1] - P.at(-1)[1]);
    if (d > 0.05) { P.push(p); T.push(T.at(-1) + d); }
    S.push(T.at(-1));
  }
  const raw = s => {                                        // 超出頭尾時沿直線延伸
    let lo = 1, hi = P.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (T[m] >= s) hi = m; else lo = m + 1; }
    const a = P[lo - 1], b = P[lo], t = (s - T[lo - 1]) / (T[lo] - T[lo - 1]);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const at = s => { let x = 0, y = 0; for (let k = -8; k <= 8; k += 2) { const p = raw(s + k); x += p[0]; y += p[1]; } return [x / 9, y / 9]; };
  const dir = s => { const a = at(s - 2), b = at(s + 2), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const pt = (s, lat) => { const p = at(s), d = dir(s); return [p[0] + d[1] * lat, p[1] - d[0] * lat]; };  // lat：往右為正
  // GPS → 里程 s、離路線 d、在路線右側 (+1) 或左側 (-1)。near：上一個里程，路線重複經過同一處時選近的
  const project = (lon, lat, near) => {
    const [x, y] = xy(lon, lat); let best = { score: Infinity };
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], dx = P[i][0] - a[0], dy = P[i][1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
      const ex = x - a[0] - t * dx, ey = y - a[1] - t * dy, d = Math.hypot(ex, ey), s = T[i - 1] + t * (T[i] - T[i - 1]);
      const score = d + (near == null ? 0 : Math.abs(s - near) * 0.02);
      if (score < best.score) best = { score, d, s, side: dx * ey - dy * ex > 0 ? -1 : 1, bearing: (Math.atan2(dx, dy) / RAD + 360) % 360 };
    }
    return best;
  };
  return { S, length: T.at(-1), at, dir, pt, project, xy, back: ([x, y]) => [lon0 + x / kx, lat0 + y / ky], lonlat: s => { const p = raw(s); return [lon0 + p[0] / kx, lat0 + p[1] / ky]; } };
}

// ---- OSM / Valhalla → 路段 ----
const MAJOR = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const HALF = { motorway: 12, trunk: 12, primary: 12, secondary: 10, tertiary: 8, unclassified: 5, residential: 4 };
const GLYPH = { left: '↰', slight_left: '↰', sharp_left: '↰', reverse: '↰', through: '↑', right: '↱', slight_right: '↱', sharp_right: '↱' };
const glyphs = v => v.split('|').map(l => ['↰', '↑', '↱'].filter(g => l.split(';').some(x => GLYPH[x] === g)).join(''));

const roadName = names => names?.find(n => /[一-鿿]/.test(n) && !/^[台臺]\d/.test(n)) ?? '';   // 不要「5」「台5線」這種編號

function readLanes(edge, tags = {}) {
  const oneway = edge.traversability !== 'both', way = edge.forward === false ? 'backward' : 'forward';
  const turn = tags['turn:lanes:' + way] ?? (oneway ? tags['turn:lanes'] : undefined);
  const count = +(tags['lanes:' + way] ?? (oneway ? tags.lanes : Math.ceil(tags.lanes / 2)));
  const bus = (tags['bus:lanes:' + way] ?? tags['bus:lanes'] ?? '').split('|').flatMap((v, i) => v === 'designated' ? [i + 1] : []);
  if (turn) { const arrows = glyphs(turn); return { n: arrows.length, arrows, bus, src: 'osm' }; }
  return count ? { n: count, bus, src: 'count' } : { n: Math.max(1, edge.lane_count || 1), bus, src: 'guess' };
}

const VERB = { 9: ['靠右', 1], 10: ['右轉', 1], 11: ['右後方轉彎', 1], 12: ['迴轉', 1], 13: ['迴轉', -1], 14: ['左後方轉彎', -1], 15: ['左轉', -1], 16: ['靠左', -1],
  18: ['走右側匝道', 1], 19: ['走左側匝道', -1], 20: ['從右側出口離開', 1], 21: ['從左側出口離開', -1], 23: ['靠右', 1], 24: ['靠左', -1], 26: ['進入圓環', 0], 27: ['離開圓環', 0] };

// label：{ LINE, SEG, CROSS } 手標車道，路線經過時優先採用
export function buildTrip({ shape, edges, maneuvers, tags = {}, pois = [], sides = [], levels = [] }, label) {
  const path = makePath(shape), length = path.length;
  const between = (s0, s1) => { const a = path.dir(s0), b = path.dir(s1); return Math.atan2(a[1] * b[0] - a[0] * b[1], a[0] * b[0] + a[1] * b[1]) / RAD; };
  let turns = maneuvers.filter(m => VERB[m.type] && path.S[m.i] > 15).map(m => {
    let s = path.S[m.i];
    if (m.type === 26) s = path.S[edges.find(e => e.roundabout && e.begin_shape_index >= m.i)?.begin_shape_index ?? m.i];
    return { type: m.type, s, verb: VERB[m.type][0], dir: VERB[m.type][1], name: m.name, angle: between(s - 14, s + 14) };
  });
  turns.forEach((t, i) => {                                 // 圓環：比較進出方向，右轉要先靠外側
    const out = turns[i + 1]; if (t.type !== 26 || out?.type !== 27) return;
    const net = between(t.s - 25, out.s + 25); t.angle = out.angle = 0;
    if (net > 35 && net < 150) { Object.assign(t, { verb: '圓環右轉', dir: 1, name: out.name }); out.drop = true; } else t.name = '';
  });
  turns = turns.filter(t => !t.drop);

  let segs = edges.map(e => ({
    s: path.S[e.begin_shape_index], ...readLanes(e, tags[e.way_id]), cls: e.road_class, name: roadName(e.names), roundabout: !!e.roundabout, fast: isFast(e),
    opp: e.traversability === 'both' ? 'line' : MAJOR.includes(e.road_class) && !e.roundabout && e.use !== 'ramp' ? 'median' : 'none',
  }));

  const arms = readSides(path, sides), joins = [];           // joins：斜向匯入（into）或分出的支線在哪一側
  let crosses = turns.filter(t => t.dir && Math.abs(t.angle) > 35).map(t => ({ a: t.s - 16, b: t.s + 16, left: true, right: true, major: true, arms: [] }));
  edges.slice(0, -1).forEach(e => {
    const s = path.S[e.end_shape_index];
    for (const x of e.end_node?.intersecting_edges ?? []) {
      if (!x.driveability || x.driveability === 'none') continue;
      const rel = turnAngle(x.begin_heading - e.end_heading), h = HALF[x.road_class] ?? 3, side = rel > 0 ? 1 : -1;
      if (x.driveability === 'backward' && Math.abs(rel) > 140) joins.push({ s, side, into: true });
      if (x.driveability === 'forward' && Math.abs(rel) < 40) joins.push({ s, side, into: false });
      if (x.use === 'ramp' || isFast(e) && Math.abs(rel) < 40) continue;                                    // 匝道與主線分岔不是路口
      if (Math.abs(rel) > 150) continue;                     // 對向車道
      const straight = Math.abs(rel) < 30;
      const real = arms.find(m => !m.used && Math.abs(m.s - s) < 3 && Math.abs(turnAngle(m.heading - x.begin_heading)) < 30); if (real) real.used = true;   // 有真實形狀就照著畫
      crosses.push({ a: s - h, b: s + h, left: !straight && rel < 0, right: !straight && rel > 0, major: MAJOR.includes(x.road_class), arms: [{ s, heading: x.begin_heading, half: real ? Math.min(h, real.half + .5) : h, line: real?.line }] });
    }
  });

  if (label) ({ segs, crosses } = applyLabel(path, segs, crosses, label));

  crosses = crosses.sort((p, q) => p.a - q.a).reduce((out, c) => {
    const p = out.at(-1);
    if (!p || c.a > p.b + 6 || p.fixed && c.fixed) return [...out, { ...c }];
    if (!p.fixed && !c.fixed) { p.a = Math.min(p.a, c.a); p.b = Math.max(p.b, c.b); } else if (c.fixed) Object.assign(p, { a: c.a, b: c.b, fixed: true, name: c.name });
    p.left ||= c.left; p.right ||= c.right; p.major ||= c.major; p.arms = [...p.arms, ...c.arms];
    return out;
  }, []);
  const crossAt = s => crosses.find(c => s >= c.a && s < c.b);
  turns.forEach((t, i) => {                                 // 同一個大路口連續轉兩次時，第二次用自己的位置
    const c = crossAt(t.s); t.stop = c && !(turns[i - 1]?.stop >= c.a) ? c.a : t.s; if (c && t.dir && !c.name) c.name = t.name;
  });

  // 路段起點對齊路口的停止線，並在每個大路口、轉彎處切開
  const starts = new Map();
  const junction = q => crosses.find(c => q.src === 'label' || c.fixed ? q.s >= c.a && q.s < c.b : q.s >= c.a - 15 && q.s < c.b + 8);   // 路口前後一點點的變化，算在路口
  segs.sort((a, b) => a.s - b.s).forEach(q => { const s = Math.max(0, junction(q)?.a ?? q.s); starts.set(s, { ...q, s }); });
  const active = s => [...starts.values()].filter(q => q.s <= s + 1e-6).sort((a, b) => a.s - b.s).at(-1) ?? { ...segs[0], s: 0 };
  for (const s of [0, ...crosses.filter(c => c.major).map(c => c.a), ...turns.map(t => t.stop)])
    if (s >= 0 && s < length && !starts.has(s)) starts.set(s, { ...active(s), s });
  let spans = [...starts.values()].filter(q => q.s < length).sort((a, b) => a.s - b.s);
  const same = (a, b) => a.n === b.n && a.island === b.island && a.cls === b.cls && a.name === b.name && a.opp === b.opp && a.src === b.src && a.unsure === b.unsure && String(a.arrows) === String(b.arrows);
  // 太短的片段（路口內的連接段）併進下一段
  spans.forEach((q, i) => { const next = spans[i + 1]; if (next && next.s - q.s < (q.src === 'guess' ? 40 : 15) && !turns.some(t => t.dir && t.stop > q.s + 0.5 && t.stop <= next.s + 0.5)) { next.s = q.s; q.drop = true; } });
  spans = spans.filter(q => !q.drop);
  spans = spans.filter((q, i) => !i || crosses.some(c => c.major && c.a === q.s) || turns.some(t => t.stop === q.s) || !same(q, spans[i - 1]));
  spans.forEach((q, i) => {
    q.end = spans[i + 1]?.s ?? length; q.prev = spans[i - 1];
    q.turn = turns.find(t => t.dir && t.stop > q.s + 0.5 && t.stop <= q.end + 0.5);
    q.width = q.n * LW + (q.island ? ISLAND : 0);
    q.leftWidth = q.opp === 'none' ? 0 : q.opp === 'line' ? q.n * LW : MEDIAN + q.n * LW;
  });

  linkSpans(spans, crossAt, joins);
  // OSM 的線畫在單向車道群的正中央：往左移半個路寬，橫向 0 才是內側路緣。路寬改變時慢慢移過去
  const mid = q => q.opp === 'line' || q.src === 'label' || q.roundabout ? 0 : -q.width / 2, base = new Float32Array(Math.ceil(length) + 2), pt = path.pt;
  for (const q of spans) for (let s = Math.ceil(q.s); s < base.length && s <= q.end + 1; s++) base[s] = q.prev ? mix(mid(q.prev), mid(q), ease((s - q.s) / q.ease)) : mid(q);
  path.shift = s => { s = clamp(s, 0, length); const i = Math.floor(s); return mix(base[i], base[i + 1], s - i); };
  path.pt = (s, lat) => pt(s, lat + path.shift(s));

  // 圓環中央島：用圓環路段的頭、中、尾三點求圓心
  const islands = [], ring = edges.filter(e => e.roundabout);
  for (const e of ring) { const a = path.S[e.begin_shape_index], b = path.S[e.end_shape_index], p = islands.at(-1); if (p && a - p.b < 1) p.b = b; else islands.push({ a, b }); }
  for (const o of islands) {
    const [A, B, C] = [o.a + 4, (o.a + o.b) / 2, o.b - 4].map(s => path.at(s)), d = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1])), q = [A, B, C].map(p => p[0] ** 2 + p[1] ** 2);
    o.c = [(q[0] * (B[1] - C[1]) + q[1] * (C[1] - A[1]) + q[2] * (A[1] - B[1])) / d, (q[0] * (C[0] - B[0]) + q[1] * (A[0] - C[0]) + q[2] * (B[0] - A[0])) / d];
    o.r = Math.hypot(A[0] - o.c[0], A[1] - o.c[1]) - 3;
  }

  planLanes(spans, crossAt);
  const forms = readForms(edges, tags, path);
  const trip = { forms, open: forms.some(f => f.fast || f.form !== 'ground'), path, length, spans, crosses, turns, crossAt, islands: islands.filter(o => o.r > 2 && o.r < 80) };
  trip.ramps = makeRamps(trip, arms);
  trip.events = makeEvents(trip);
  trip.lots = makeLots(trip, pois, levels);
  return trip;
}

// ---- 相鄰路段怎麼接 ----
const isFast = e => ['motorway', 'trunk'].includes(e.road_class) || e.use === 'ramp';
const sharp = t => Math.abs(t?.angle ?? 0) >= 35;            // 真的轉彎；小於這個角度是岔路
const leftOnly = arrows => { let k = 0; while (arrows?.[k] === '↰') k++; return k; };
// shift：左側多出（負數為少掉）幾線，原本第 k 線變成第 k + shift 線。grow：確定從哪一側增加（1 右、-1 左），不確定就沒有
// ease：銜接長度。taper：路口以外的寬度漸變長度，0 代表在路口內改變，不畫漸變
function linkSpans(spans, crossAt, joins) {
  spans.forEach((q, i) => {
    const p = spans[i - 1]; q.shift = q.taper = q.ease = 0; if (!p) return;
    const c = crossAt(q.s), dn = q.n - p.n, len = q.end - q.s, near = joins.filter(j => Math.abs(j.s - q.s) < 30 && j.into === dn > 0).map(j => j.side), only = d => near.length > 0 && near.every(x => x === d);
    q.ease = clamp(c ? c.b - q.s : p.turn ? 60 : 45, 8, Math.max(8, len * .7));
    if (sharp(p.turn)) return;
    if (dn > 0) {
      const left = clamp(leftOnly(q.arrows) - leftOnly(p.arrows), 0, dn);
      if (left) { q.shift = left; if (left === dn) q.grow = -1; } else if (only(-1)) { q.shift = dn; q.grow = -1; } else if (only(1) || q.arrows?.at(-1) === '↱' && p.arrows?.at(-1) !== '↱') q.grow = 1;
    } else if (dn < 0) q.shift = p.turn ? p.turn.dir > 0 ? dn : 0 : c ? -Math.min(leftOnly(p.arrows), -dn) : only(-1) ? dn : 0;   // 右側出口靠右對齊；左轉專用道到路口結束
    if (!c && !p.island && !q.island) q.taper = q.ease;
  });
}
// 路面右緣、左緣（含對向）、第 j 條車道線（0 是內側路緣）在里程 s 的橫向位置
const grown = (q, s) => q.taper && s < q.s + q.taper ? ease((s - q.s) / q.taper) : 1;
export const rightAt = (q, s) => { const t = grown(q, s); return t < 1 ? mix(q.prev.width, q.width, t) : q.width; };
export const leftAt = (q, s) => { const t = grown(q, s); return t < 1 && q.prev.opp === q.opp ? mix(q.prev.leftWidth, q.leftWidth, t) : q.leftWidth; };
export const lineAt = (q, j, s) => { const t = grown(q, s); return t < 1 ? mix(clamp(j - q.shift, 0, q.prev.n) * LW, j * LW, t) : j * LW; };

// OSM 的支線 → 從接上路線的那一點往外 130 公尺的真實形狀。flow：in 匯入、out 分出、both 雙向
function readSides(path, sides) {
  const out = [];
  for (const { g, oneway, lanes, link } of sides) g.forEach(([lon, lat], k) => {
    const at = path.project(lon, lat); if (at.d > .5) return;
    for (const d of [1, -1]) {
      const pts = []; let n = 0; for (let i = k; g[i] && n < 130; i += d) { if (pts.length) n += Math.hypot((g[i][0] - g[i - d][0]) * 100800, (g[i][1] - g[i - d][1]) * 111195); pts.push(g[i]); }
      if (n < 8) continue; const line = makeLine(pts.map(p => path.xy(...p))), a = line.at(0, 0), b = line.at(Math.min(12, line.length), 0);
      out.push({ s: at.s, line, link, lanes, half: lanes * LW / 2, flow: !oneway ? 'both' : oneway * d > 0 ? 'out' : 'in', heading: (Math.atan2(b[0] - a[0], b[1] - a[1]) / RAD + 360) % 360 });
    }
  });
  return out;
}
// 折線：沿線 u 公尺、往右 v 公尺的位置；超過終點沿直線延伸
function makeLine(P) {
  const T = [0]; for (let i = 1; i < P.length; i++) T.push(T[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const raw = u => { let i = 1; while (i < P.length - 1 && T[i] < u) i++; const t = (u - T[i - 1]) / (T[i] - T[i - 1] || 1); return [mix(P[i - 1][0], P[i][0], t), mix(P[i - 1][1], P[i][1], t)]; };
  return { length: T.at(-1), at: (u, v) => { const a = raw(u - 3), b = raw(u + 3), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, p = raw(u); return [p[0] + (b[1] - a[1]) / l * v, p[1] - (b[0] - a[0]) / l * v]; } };
}
// 斜向匯入或分出的支線：每 5 公尺一點，記住里程和離路緣多遠。[a, b]：護欄與人行道要讓開的里程；[la, lb]：不能蓋房子的里程
function makeRamps(trip, arms) {
  const { path } = trip, ramps = [];
  for (const m of arms) {
    const d = path.dir(m.s), rel = Math.abs(turnAngle(m.heading - Math.atan2(d[0], d[1]) / RAD)); if (m.used || !(m.flow === 'out' && rel < 40 || m.flow === 'in' && rel > 140)) continue;
    const pts = []; for (let u = 0; u <= Math.min(130, m.line.length); u += 5) { const p = m.line.at(u, 0), q = path.project(...path.back(p), m.s); pts.push({ u, p, s: q.s, d: q.d, x: q.side * q.d - path.shift(q.s) }); }
    const far = pts.at(-1); if (far.d < 4) continue;         // 重新規劃後，舊支線可能就是新路線本身
    const side = far.x > rightAt(spanAt(trip, far.s), far.s) / 2 ? 1 : -1;
    for (const o of pts) { const q = spanAt(trip, o.s); o.gap = side > 0 ? o.x - rightAt(q, o.s) : -o.x - leftAt(q, o.s); o.ok = side > 0 || q.opp === 'none'; }
    const end = pts.findIndex(o => !o.ok && o.u > 0), list = end < 0 ? pts : pts.slice(0, end); if (list.length < 3 || !list.some(o => o.gap > -m.half)) continue;
    const range = far => { const S = list.filter(o => o.gap + m.half > -.5 && o.gap - m.half < far).map(o => o.s); return S.length ? [Math.min(...S) - 4, Math.max(...S) + 4] : [m.s, m.s]; };
    const [a, b] = range(4.5), [la, lb] = range(20); ramps.push({ s: m.s, side, line: m.line, half: m.half, lanes: m.lanes, link: m.link, flow: m.flow, pts: list, a, b, la, lb });
  }
  return ramps;
}
export const onRamp = (trip, p, r) => trip.ramps.some(m => m.pts.some(o => Math.hypot(o.p[0] - p[0], o.p[1] - p[1]) < m.half + r));

// 路面和地面的高低：bridge 高架或橋、tunnel 隧道、bank 路堤、cut 路塹、ground 平面。資料來自 OSM 標籤
function readForms(edges, tags, path) {
  const yes = v => v && v !== 'no', raw = edges.map(e => { const t = tags[e.way_id] ?? {}, fast = isFast(e);
    return { s: path.S[e.begin_shape_index], end: path.S[e.end_shape_index], fast, lit: t.lit === 'yes', form: e.tunnel || yes(t.tunnel) ? 'tunnel' : e.bridge || yes(t.bridge) ? 'bridge' : fast && yes(t.embankment) ? 'bank' : fast && yes(t.cutting) ? 'cut' : 'ground' }; });
  const join = list => list.reduce((out, f) => { const p = out.at(-1); if (p && p.form === f.form && p.fast === f.fast && p.lit === f.lit) p.end = f.end; else out.push({ ...f }); return out; }, []);
  let out = join(raw); out.forEach((f, i) => { if (f.form === 'bridge' && !f.fast && f.end - f.s < 40) f.form = 'ground'; if (f.form !== 'bridge' && f.form !== 'tunnel' && f.fast && f.end - f.s < 60 && out[i - 1]?.form === 'bridge' && out[i + 1]?.form === 'bridge') f.form = 'bridge'; });   // 市區小橋當平面；兩段高架間的短空隙併入高架
  return join(out);
}
export const formAt = (trip, s) => trip.forms.findLast(f => s >= f.s) ?? trip.forms[0];
// 路旁地面比路面高多少（公尺，前後 40 公尺平滑），bridge：0–1 有多少比例是高架
export function groundAt(trip, s) {
  let h = 0, bridge = 0; for (let k = -3; k <= 3; k++) { const f = formAt(trip, s + k * 13); h += { bridge: f.fast ? -11 : -6, tunnel: 17, bank: -5, cut: 5.5, ground: f.fast ? -1.3 : 0 }[f.form] / 7; bridge += (f.form === 'bridge') / 7; }
  return { h, bridge };
}

function applyLabel(path, segs, crosses, { LINE, SEG, CROSS }) {
  const lp = makePath(LINE), runs = [];
  for (let s = 0; s <= path.length; s += 5) {
    const q = lp.project(...path.lonlat(s)), d = path.dir(s), ok = q.d < 15 && d[0] * Math.sin(q.bearing * RAD) + d[1] * Math.cos(q.bearing * RAD) > 0.8 && q.s > 0 && q.s < lp.length;
    const r = runs.at(-1);
    if (ok && r?.open) { r.b = s; r.lb = q.s; } else if (ok) runs.push({ a: s, b: s, la: q.s, lb: q.s, open: true }); else if (r) r.open = false;
  }
  for (const { a, b, la, lb } of runs.filter(r => r.b - r.a > 40)) {
    const to = x => a + (x - la) * (b - a) / (lb - la), was = s => segs.findLast(q => q.s <= s + 1e-6) ?? segs[0], before = segs;
    segs = [...segs.filter(q => q.s < a || q.s >= b), { ...was(b), s: b }];
    SEG.forEach((q, i) => {
      const from = Math.max(q.s, la), end = SEG[i + 1]?.s ?? Infinity;
      if (from < Math.min(end, lb)) segs.push({ ...before.findLast(o => o.s <= to(from) + 1e-6) ?? before[0], ...q, s: to(from), src: 'label' });
    });
    segs.sort((p, q) => p.s - q.s);
    const inside = c => c.b > a && c.a < b, gone = crosses.filter(inside);
    crosses = [...crosses.filter(c => !inside(c)), ...CROSS.filter(c => c[0] > la && c[0] < lb).map(([x, y, name]) => {
      const c = { a: to(x), b: to(y), name, major: true, fixed: true, left: true, right: true };
      return { ...c, arms: gone.filter(g => g.b > c.a - 8 && g.a < c.b + 8).flatMap(g => g.arms) };
    })];
  }
  return { segs, crosses };
}

// ---- 車道計畫：在箭頭允許的範圍內，讓換車道次數最少 ----
export function allowedLanes({ n, arrows, turn, bus = [] }) {
  let all = Array.from({ length: n }, (_, i) => i + 1); const dir = turn?.dir ?? 0;
  if (bus.length && bus.length < n) all = all.filter(l => !bus.includes(l));
  if (arrows?.some(a => a)) { const ok = all.filter(l => !arrows[l - 1] || arrows[l - 1].includes({ '-1': '↰', 0: '↑', 1: '↱' }[dir])); if (ok.length) return ok; }
  return dir < 0 ? [all[0]] : dir > 0 ? [all.at(-1)] : all;               // 沒有箭頭資料：左轉走最內側、右轉走最外側
}
function planLanes(spans, crossAt) {
  let prev = [];
  spans.forEach((q, i) => {
    const p = spans[i - 1], ok = allowedLanes(q), dir = q.turn?.dir ?? 0, len = q.end - q.s;
    const like = dir < 0 ? 1 : dir > 0 ? q.n : q.island ?? (q.n <= 2 ? q.n : q.n - 1), pull = dir ? 12 : len / 300;
    prev = q.costs = Array.from({ length: q.n }, (_, k) => {
      const lane = k + 1, own = (ok.includes(lane) ? 0 : 1000) + Math.abs(lane - like) * pull;
      if (!p) return { cost: own };
      if (sharp(p.turn)) {                                  // 轉進新路：右轉進最外側、左轉進最內側
        const enter = p.turn.dir > 0 ? q.n : 1, best = prev.reduce((m, c, j) => c.cost < m.cost ? { cost: c.cost, from: j } : m, { cost: Infinity });
        return { cost: best.cost + own + 10 * Math.abs(lane - enter), from: best.from, enter };
      }
      return prev.reduce((m, c, j) => {
        const from = clamp(j + 1 + q.shift, 1, q.n), moves = Math.abs(lane - from), cost = c.cost + own + moves * 10 + (moves && len < 60 && !q.island ? 8 : 0);
        return cost < m.cost ? { cost, from: j } : m;
      }, { cost: Infinity });
    });
  });
  let k = prev.reduce((m, c, j) => c.cost < prev[m].cost ? j : m, 0);
  for (let i = spans.length - 1; i >= 0; i--) { const q = spans[i], c = q.costs[k]; q.lane = k + 1; q.enter = c.enter; k = c.from ?? 0; delete q.costs; }
  spans.forEach((q, i) => {
    const p = spans[i - 1], from = p && (sharp(p.turn) ? q.enter : clamp(p.lane + q.shift, 1, q.n));
    if (!p || from === q.lane) return;
    const cross = crossAt(q.s), split = q.island && (from <= q.island) !== (q.lane <= q.island);
    let s = split || !cross ? q.s : cross.b;                // 路口內不換車道；要跨分隔島只能在開口處
    if (q.turn && !split) s = Math.max(s, q.end - 380);     // 為了轉彎而換車道，不用太早換
    if (!split) s = clamp(s, q.s, Math.max(q.s, q.end - 15));      // 很短的路段也要在結束前換完
    q.change = { s, len: split ? (cross ? cross.b - cross.a : 25) : Math.max(15, Math.min(60, (q.end - 20 - s) * 0.7)), from };
  });
}

export const spanAt = (trip, s) => trip.spans.findLast(q => s >= q.s) ?? trip.spans[0];
export const laneAt = (trip, s) => { const q = spanAt(trip, s); return q.change && s < q.change.s ? q.change.from : q.lane; };
export const laneLat = (q, lane, s) => s < q.s + q.taper ? (lineAt(q, lane - 1, s) + lineAt(q, lane, s)) / 2 : (lane - 0.5) * LW + (q.island && lane > q.island ? ISLAND : 0);
export function carLat(trip, s) {
  const q = spanAt(trip, s), p = q.prev, to = laneLat(q, q.lane, s), c = q.change;
  const lat = c && s < c.s + c.len ? mix(laneLat(q, c.from, s), to, ease((s - c.s) / c.len)) : to;
  if (!p || s > q.s + q.ease) return lat; const was = laneLat(p, p.lane);
  if (sharp(p.turn)) return s < p.turn.s ? was : lat;       // 轉彎由 carPoint 的曲線銜接
  return q.taper && (c?.from ?? q.lane) - q.shift === p.lane ? lat : mix(was, lat, ease((s - q.s) / q.ease));   // 路段交界平滑銜接
}
// 示範車的位置：轉彎處用曲線接起轉彎前後的車道
export function carPoint(trip, s) {
  const { path } = trip;
  for (const t of trip.turns) {
    if (!t.dir || !sharp(t) || Math.abs(s - t.s) > 30) continue;
    const i = trip.spans.findIndex(q => q.s >= t.stop - 0.5 && q.s > 0), before = trip.spans[Math.max(0, i - 1)], after = trip.spans[i] ?? before;
    const la = laneLat(before, before.lane), lb = after.enter ? laneLat(after, after.enter) : laneLat(after, after.lane);
    const d = Math.min(28, Math.max(t.dir > 0 ? 11 : 14, 6 + t.dir * (la + path.shift(t.s - 20)), 6 + t.dir * (lb + path.shift(t.s + 20))));
    if (Math.abs(s - t.s) >= d) continue;
    const A = path.pt(t.s - d, la), B = path.pt(t.s + d, lb), u = path.dir(t.s - d), v = path.dir(t.s + d);
    const det = u[0] * v[1] - u[1] * v[0], k = Math.abs(det) < 0.2 ? 0 : ((B[0] - A[0]) * v[1] - (B[1] - A[1]) * v[0]) / det;
    const C = k > 0 ? [A[0] + u[0] * k, A[1] + u[1] * k] : [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], w = (s - t.s + d) / (2 * d);
    return [0, 1].map(j => (1 - w) ** 2 * A[j] + 2 * w * (1 - w) * C[j] + w * w * B[j]);
  }
  return path.pt(s, carLat(trip, s));
}

// ---- 提示 ----
function makeEvents({ path, spans, turns, crosses, length }) {
  const ev = [];
  for (const t of turns) {
    const next = spans.find(q => q.s >= t.stop - 0.5 && q.s > 0);
    ev.push({ s: t.stop, order: 0, text: t.verb + (t.dir && t.name ? (t.verb.endsWith('轉') ? '進' : '，往') + t.name : '') + (t.dir && next?.n > 1 && next.src !== 'guess' ? `，走第 ${next.lane} 車道` : '') });
  }
  spans.forEach((q, i) => {
    const p = spans[i - 1]; if (!p || p.turn) return;
    const notes = [], ok = allowedLanes(q), shut = l => q.arrows && !ok.includes(l), was = l => p.arrows && !allowedLanes(p).includes(l);
    if (q.n !== p.n && q.src !== 'guess' && p.src !== 'guess') notes.push(q.grow ? `${q.grow > 0 ? '右' : '左'}側多 ${q.n - p.n} 線` : `路面變 ${q.n} 線`);
    if (!q.turn && shut(1) && !was(1)) notes.push('內側只能左轉');
    if (!q.turn && q.n > 1 && shut(q.n) && !(q.n === p.n && was(q.n))) notes.push('最外側只能右轉');
    const why = q.turn && q.turn.stop - q.s < 800 ? `，準備${q.turn.verb}` : '';
    if (q.change) ev.push({ s: q.change.s, order: 1, text: [...notes, `換到第 ${q.lane} 車道${why}`].join('，') });
    else if (notes.length) ev.push({ s: q.s, order: 1, text: [...notes, `走第 ${q.lane} 車道${why}`].join('，') });
  });
  for (let s = 20; s < Math.min(150, length - 20); s += 5) {  // 路線一開始就折返（只會發生在起點附近），要明確提示
    const a = path.dir(s - 15), b = path.dir(s + 15);
    if (a[0] * b[0] + a[1] * b[1] < -0.8 && !turns.some(t => Math.abs(t.s - s) < 40)) { ev.push({ s: s, order: 0, text: '請在安全的地方迴轉' }); break; }
  }
  for (const c of crosses) if (c.name === '民生圓環' && !turns.some(t => t.stop === c.a)) ev.push({ s: c.a, order: 0, text: '進入民生圓環，靠右繞行' });
  ev.push({ s: length, order: 0, text: '到達目的地' });
  return ev.sort((a, b) => a.s - b.s || a.order - b.order).reduce((out, e) => {
    const p = out.at(-1);
    if (p && e.s - p.s < 20 && !p.text.includes('車道')) { p.text += '，' + e.text; return out; }
    return [...out, e];
  }, []);
}

export function readFix({ longitude, latitude, accuracy, heading, speed }, trip, near) {
  const p = trip.path.project(longitude, latitude, near);
  if (accuracy > 50) return { problem: `GPS 誤差太大（±${Math.round(accuracy)} 公尺）` };
  if (p.d > 40) return { off: true, problem: `已離開路線（約 ${p.d < 1000 ? Math.round(p.d) + ' 公尺' : Math.round(p.d / 1000) + ' 公里'}）` };
  if (speed > 2 && heading != null && Math.cos((heading - p.bearing) * RAD) < -0.3) return { off: true, problem: '行進方向和路線相反' };
  return { s: p.s, speed: speed ?? 0 };
}

// 要不要重新規劃。st 由呼叫端保存：{ since, last, at }
// 連續離開 2 秒才算數（濾掉 GPS 飄移）；至少隔 10 秒；離上次重算的位置要超過 30 公尺（停在原地不重算）
export function needReroute(st, fix, { longitude, latitude }, now) {
  if (!fix.off) { if (!fix.problem) st.since = 0; return false; }
  st.since ||= now;
  if (now - st.since < 2000 || now - (st.last ?? -Infinity) < 10000) return false;
  if (st.at && Math.hypot((st.at.longitude - longitude) * 100800, (st.at.latitude - latitude) * 111195) < 30) return false;
  st.last = now; st.at = { longitude, latitude };
  return true;
}

// ---- 模擬車速與語音時機 ----
// 模擬的目標車速（公尺/秒）：平常時速 36 公里，轉彎與圓環約 20 公里，快到終點時慢下來
export function simSpeed(trip, s) {
  const slow = trip.turns.some(t => t.dir && s > t.stop - 28 && s < t.s + 14) || trip.islands.some(o => s > o.a - 25 && s < o.b);
  return Math.min(slow ? 5.6 : 10, Math.max(1.5, (trip.length - s) / 3));
}
// 快轉：從 s 照模擬車速往前（或往後）開 sec 秒會到哪裡
export function skip(trip, s, sec) { for (let t = Math.abs(sec); t > .05; t -= .1) s += simSpeed(trip, s) * Math.sign(sec) * .1; return clamp(s, 0, trip.length); }
// 方向燈：-1 左、1 右、0 不打。轉彎前 30 公尺（國道 100 公尺）打到轉完；換車道時從 20 公尺前打到換完
export function signalAt(trip, s) {
  const t = trip.turns.find(t => t.dir && s > t.stop - (spanAt(trip, t.stop - 1).fast ? 100 : 30) && s < t.s + 14); if (t) return t.dir;
  for (const q of [spanAt(trip, s), spanAt(trip, s + 20)]) { const c = q.change; if (c && s > c.s - 20 && s < c.s + c.len) return Math.sign(q.lane - c.from); }
  return 0;
}
// 離提示點 d 公尺時該說什麼：pre 預告（約 7–15 秒前）、now 即將到達（約 4 秒前）
export const cue = (d, speed) => d <= Math.max(25, speed * 4) ? 'now' : d <= Math.max(150, speed * 13) && d > Math.max(60, speed * 7) ? 'pre' : null;

// ---- 沿街建地與店面：同一條路每次產生的結果都一樣 ----
export function random(seed) { let a = seed | 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const GENERIC = ['早餐店', '小吃', '咖啡', '藥局', '便利商店', '麵包店', '髮廊', '五金行', '文具行', '水果行', '洗衣店', '診所', '麵館', '飲料店', '眼鏡行', '機車行', '書店', '花店', '自行車行', '寵物店', '牙醫', '熱炒', '茶行', '服飾店'];
// 建地類型：[名稱, 大路權重, 小路權重, 最小寬, 最大寬, 可用牆面]。牆面編號見 materials.js 的 FACADES
const KINDS = [
  ['shophouse', 34, 34, 8, 13, [0, 3, 5, 4]], ['apartment', 18, 32, 12, 18, [3, 0, 2, 4]], ['office', 20, 3, 16, 24, [1, 2, 6, 4]],
  ['lowrise', 11, 14, 9, 15, [5, 2]], ['park', 6, 8, 14, 24, [0]], ['parking', 6, 4, 14, 20, [0]], ['mural', 5, 5, 11, 17, [5]],
];
export const sidewalk = q => MAJOR.includes(q.cls) ? 3.6 : 1.4;

// p 點半徑 r 內有沒有碰到路線經過的路面（含人行道）
export function onRoute(trip, p, r, s) {
  for (let x = Math.max(0, Math.ceil((s - 500) / 8) * 8); x < Math.min(trip.length, s + 500); x += 8) {
    const q = spanAt(trip, x), R = rightAt(q, x), L = leftAt(q, x), c = trip.path.pt(x, (R - L) / 2);
    if (Math.hypot(c[0] - p[0], c[1] - p[1]) < (R + L) / 2 + sidewalk(q) + r) return true;
  }
  return false;
}

function makeLots(trip, pois, levels) {
  const { path, length, crosses } = trip, lots = [], rnd = random(Math.round(path.lonlat(0)[0] * 1e5) ^ Math.round(path.lonlat(0)[1] * 1e5));
  const marks = pois.map(p => ({ ...p, ...path.project(p.lon, p.lat) })).filter(p => p.d < 45).sort((a, b) => a.s - b.s);
  const real = levels.map(b => ({ n: b.n, ...path.project(b.lon, b.lat) })).filter(b => b.d < 50);          // OSM 有登記樓層的真實建物
  const cells = new Map(), cell = (x, y) => Math.round(x) + ',' + Math.round(y);   // 已蓋房子的位置，折返路線不重複蓋
  const phase = rnd() * 9, skyline = s => .5 + .32 * Math.sin(s / 170 + phase) + .18 * Math.sin(s / 61 + phase * 2);   // 高樓群與低矮區交錯
  const pick = (list, avoid) => { const ok = list.filter(x => !avoid.includes(x)); return (ok.length ? ok : list)[Math.floor(rnd() * (ok.length || list.length))]; };
  for (const side of [1, -1]) {
    const recent = { kind: [], style: [], tint: [], shop: [] }, remember = (k, v, n) => { recent[k] = [v, ...recent[k]].slice(0, n); return v; };
    const gaps = [...crosses.filter(c => side > 0 ? c.right : c.left), ...trip.ramps.filter(r => r.side === side).map(r => ({ a: r.la, b: r.lb })), { a: length + 40, b: length + 40 }].sort((p, q) => p.a - q.a);
    let s = -40;
    for (const g of gaps) {
      const begin = s;
      while (g.a - 1 - s >= 7) {
        const left = g.a - 1 - s, here = spanAt(trip, s + 6), big = MAJOR.includes(here.cls), shop = marks.find(m => m.side === side && !m.used && m.s >= s && m.s < s + 12);
        // 類型：不和前兩棟相同；有真實店家的位置一定蓋有店面的房子
        const open = KINDS.filter(k => k[3] <= left && !recent.kind.includes(k[0]) && !(shop && ['park', 'parking', 'mural'].includes(k[0]))), list = open.length ? open : [KINDS[0]];
        let roll = rnd() * list.reduce((a, k) => a + k[big ? 1 : 2], 0); const kind = list.find(k => (roll -= k[big ? 1 : 2]) <= 0) ?? list[0];
        let w = kind[3] + rnd() * (kind[4] - kind[3]); if (left - w < 7) w = Math.min(left, kind[4] + 7);
        const mid = s + w / 2, lot = { s0: s, s1: s + w, side, kind: kind[0], corner: [s === begin, g.a - 1 - s - w < 7] }; s += w;   // corner：前後兩側是否面對路口
        const qs = [lot.s0, mid, lot.s1].map(x => spanAt(trip, x));
        if (qs.some(x => x.fast) || [lot.s0, mid, lot.s1].some(x => formAt(trip, x).form !== 'ground')) continue;   // 國道、橋上、隧道裡沒有街屋
        lot.lat = side * Math.max(...[lot.s0, mid, lot.s1].map((x, i) => (side > 0 ? rightAt : leftAt)(qs[i], x) + sidewalk(qs[i])));
        lot.depth = 11 + rnd() * 4;
        const spot = x => path.pt(x, lot.lat + side * lot.depth / 2), c = spot(mid), gx = c[0] / 16, gy = c[1] / 16;
        if ([lot.s0 + 1, mid, lot.s1 - 1].some(x => onRoute(trip, spot(x), lot.depth / 2 - 1.5, mid))) continue;   // 不蓋在路線的其他路段上
        if ([-1, 0, 1].some(i => [-1, 0, 1].some(j => cells.get(cell(gx + i, gy + j))?.some(o => Math.hypot(o[0] - c[0], o[1] - c[1]) < 9)))) continue;
        cells.set(cell(gx, gy), [...cells.get(cell(gx, gy)) ?? [], c]);
        const h = skyline(mid);
        lot.floors = { shophouse: 2 + Math.floor(rnd() * 3 + h * 2), apartment: 4 + Math.floor(rnd() * 4 + h * 4), office: 7 + Math.floor(rnd() * 6 + h * 9), lowrise: Math.floor(rnd() * 1.6) }[lot.kind] ?? 0;
        if (!big && lot.kind !== 'office') lot.floors = Math.min(lot.floors, 6);
        const built = lot.floors > 1 && real.find(b => b.side === side && Math.abs(b.s - mid) < w / 2 + 3); if (built) lot.floors = clamp(built.n, 1, 30);
        remember('kind', lot.kind, 2);
        lot.style = remember('style', pick(kind[5], recent.style), 2); lot.tint = remember('tint', pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], recent.tint), 4); lot.seed = Math.floor(rnd() * 1e6); lot.shops = [];
        if (['park', 'parking', 'mural'].includes(lot.kind)) { lots.push(lot); continue; }
        const slots = lot.kind === 'office' ? 2 : Math.max(1, Math.round(w / 6)), named = marks.filter(m => m.side === side && !m.used && m.s >= lot.s0 && m.s < lot.s1);
        for (let k = 0; k < slots; k++) {
          const m = named.find(r => !r.used && Math.floor((r.s - lot.s0) / w * slots) <= k);
          if (m) { m.used = true; lot.shops.push({ name: m.name, kind: m.kind, real: true }); continue; }
          const name = remember('shop', pick(GENERIC, recent.shop), 8);
          lot.shops.push(rnd() < (big ? .72 : .35) ? { name, kind: name } : null);          // null：鐵捲門或住家大門
        }
        lots.push(lot);
      }
      s = Math.max(s, g.b + 1);
    }
  }
  return lots;
}

// 太陽位置（度）：高度角 alt、方位角 az（北 0、東 90）
export function sunAt(date, lon, lat) {
  const d = date / 864e5 + 2440587.5 - 2451545, sin = a => Math.sin(a * RAD), cos = a => Math.cos(a * RAD), g = 357.529 + .98560028 * d, L = 280.459 + .98564736 * d + 1.915 * sin(g) + .02 * sin(2 * g);
  const ra = Math.atan2(cos(23.439) * sin(L), cos(L)) / RAD, dec = Math.asin(sin(23.439) * sin(L)) / RAD, H = (18.697374558 + 24.06570982441908 * d) * 15 + lon - ra;
  const alt = Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(H)) / RAD;
  return { alt, az: (Math.atan2(-sin(H), Math.tan(dec * RAD) * cos(lat) - sin(lat) * cos(H)) / RAD + 360) % 360 };
}
