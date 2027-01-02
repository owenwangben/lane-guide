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

export const keyOf = e => e.way_id + (e.forward === false ? '-' : '+');   // 每條 way 的每個行進方向
// seen：sight.js 判讀的結果 { n, max, src }，或只有路寬 { width }、沒把握的線數 { weak }。和 OSM 不同時用判讀的；ok：OSM 的數字和哪一種判讀相符
// 雙向道只寫總數時：奇數不知道兩向各幾線；寫 2 的常常其實是每向 2 線（2027-01-02 看航照抽查都市 19 處，錯 7 處）。沒有別的資料相符就標成推估
export function readLanes(edge, tags = {}, seen) {
  const oneway = edge.traversability !== 'both', [way, other] = edge.forward === false ? ['backward', 'forward'] : ['forward', 'backward'];
  const own = tags['lanes:' + way], total = +tags.lanes, vague = !oneway && !own && MAJOR.includes(edge.road_class) && (total === 2 || total % 2 === 1);
  const back = oneway ? undefined : +tags['lanes:' + other] || undefined;      // 對向幾線；沒寫就當成和我方一樣
  const turn = tags['turn:lanes:' + way] ?? (oneway ? tags['turn:lanes'] : undefined);
  const count = +(own ?? (oneway ? total : vague && total !== 2 ? 0 : Math.ceil(total / 2)));
  const bus = (tags['bus:lanes:' + way] ?? tags['bus:lanes'] ?? '').split('|').flatMap((v, i) => v === 'designated' ? [i + 1] : []);
  const fits = n => seen?.n && (n === seen.n || n - bus.length === seen.n) ? seen.src : undefined;
  if (turn) { const arrows = glyphs(turn); return { n: arrows.length, arrows, back, bus, src: 'osm', ok: fits(arrows.length) }; }
  if (count && (fits(count) || !vague && !seen?.n)) return { n: count, back, bus, src: 'count', ok: fits(count) };
  if (count && vague) return { n: seen?.n ?? count, bus, src: 'guess', keep: true };
  return seen?.n ? { n: seen.n, bus: [], src: seen.src } : { n: seen?.weak ?? Math.max(1, edge.lane_count || 1), bus, src: 'guess', width: seen?.width };
}

const VERB = { 9: ['靠右', 1], 10: ['右轉', 1], 11: ['右後方轉彎', 1], 12: ['迴轉', 1], 13: ['迴轉', -1], 14: ['左後方轉彎', -1], 15: ['左轉', -1], 16: ['靠左', -1],
  17: ['上匝道', 0], 18: ['走右側匝道', 1], 19: ['走左側匝道', -1], 20: ['從右側出口離開', 1], 21: ['從左側出口離開', -1], 23: ['靠右', 1], 24: ['靠左', -1], 26: ['進入圓環', 0], 27: ['離開圓環', 0] };

// 沒有資料的路段怎麼猜：量得到路寬就用路寬，不然看同一條路（不分段）附近的線數，再不然看道路等級。仍然標成推估
const trunkName = n => n.replace(/[一二三四五六七八九十]+段$/, '');
function fillGuess(segs) {
  const known = segs.filter(q => q.src !== 'guess' && !q.roundabout), usual = { motorway: 3, trunk: 3, primary: 3, secondary: 3, tertiary: 2 };
  for (const q of segs) if (q.src === 'guess' && !q.keep && !q.roundabout && !q.ramp && MAJOR.includes(q.cls)) {
    const two = o => o.opp === 'line', near = known.filter(o => q.name && trunkName(o.name) === trunkName(q.name) && two(o) === two(q)).sort((a, b) => Math.abs(a.s - q.s) - Math.abs(b.s - q.s)).slice(0, 3).map(o => o.n).sort((a, b) => a - b);
    q.n = q.width ? Math.max(1, Math.round((q.width - .3) / 3.35)) : near[near.length >> 1] ?? (two(q) ? q.n : Math.max(q.n, usual[q.cls]));
  }
}

// label：手標車道 { LINE, SEG, CROSS }，可以給多組；路線經過時優先採用
export function buildTrip({ shape, edges, maneuvers, tags = {}, pois = [], sides = [], levels = [], seen = {} }, label) {
  const path = makePath(shape), length = path.length;
  const between = (s0, s1) => { const a = path.dir(s0), b = path.dir(s1); return Math.atan2(a[1] * b[0] - a[0] * b[1], a[0] * b[0] + a[1] * b[1]) / RAD; };
  let turns = maneuvers.filter(m => VERB[m.type] && path.S[m.i] > 15).map(m => {
    let s = path.S[m.i];
    if (m.type === 26) s = path.S[edges.find(e => e.roundabout && e.begin_shape_index >= m.i)?.begin_shape_index ?? m.i];
    return { type: m.type, s, verb: VERB[m.type][0], dir: VERB[m.type][1], name: m.name, angle: between(s - 14, s + 14),
      on: edges.findLast(e => path.S[e.begin_shape_index] <= Math.max(0, s - 40))?.names ?? [] };                // 轉彎前 40 公尺走的路（跳過路口裡的短連接段）
  });
  turns.forEach((t, i) => {                                 // 圓環：比較進出方向，右轉要先靠外側
    const out = turns[i + 1]; if (t.type !== 26 || out?.type !== 27) return;
    const net = between(t.s - 25, out.s + 25); t.angle = out.angle = 0;
    if (net > 35 && net < 150) { Object.assign(t, { verb: '圓環右轉', dir: 1, name: out.name, exit: out.s }); out.drop = true; } else t.name = '';
  });
  turns = turns.filter(t => !t.drop);

  let segs = edges.map(e => ({
    s: path.S[e.begin_shape_index], ...readLanes(e, tags[e.way_id], seen[keyOf(e)]), cls: e.road_class, ramp: e.use === 'ramp', name: roadName(e.names), roundabout: !!e.roundabout, fast: isFast(e),
    opp: e.traversability === 'both' ? 'line' : MAJOR.includes(e.road_class) && !e.roundabout && e.use !== 'ramp' ? 'median' : 'none',
  }));

  fillGuess(segs);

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
      crosses.push({ a: s - h, b: s + h, left: !straight && rel < 0, right: !straight && rel > 0, major: MAJOR.includes(x.road_class), arms: [{ s, heading: x.begin_heading, half: real ? Math.min(h, real.half + .5) : h, line: real?.line ?? direct(path.at(s), x.begin_heading) }] });
    }
  });

  for (const l of [label ?? []].flat()) ({ segs, crosses } = applyLabel(path, segs, crosses, l));

  crosses = crosses.sort((p, q) => p.a - q.a).reduce((out, c) => {
    const p = out.at(-1);
    if (!p || c.a > p.b + 6 || p.fixed && c.fixed) return [...out, { ...c }];
    if (!p.fixed && !c.fixed) { p.a = Math.min(p.a, c.a); p.b = Math.max(p.b, c.b); } else if (c.fixed) Object.assign(p, { a: c.a, b: c.b, fixed: true, name: c.name });
    p.left ||= c.left; p.right ||= c.right; p.major ||= c.major; p.arms = [...p.arms, ...c.arms];
    return out;
  }, []);
  const crossAt = s => crosses.find(c => s >= c.a && s < c.b);
  turns.forEach((t, i) => {                                 // 同一個大路口連續轉兩次時，第二次用自己的位置
    const c = crossAt(t.s); t.stop = c && !(turns[i - 1]?.stop >= c.a) ? c.a : t.s; if (c && t.dir && !c.name && !t.on.includes(t.name)) c.name = t.name;   // 還在同一條路上就不立路名牌
  });

  // 路段起點對齊路口的停止線，並在每個大路口、轉彎處切開
  const starts = new Map();
  const junction = q => crosses.find(c => q.src === 'label' || c.fixed ? q.s >= c.a && q.s < c.b : q.s >= c.a - 15 && q.s < c.b + 8);   // 路口前後一點點的變化，算在路口
  segs.sort((a, b) => a.s - b.s).forEach(q => { const s = Math.max(0, junction(q)?.a ?? q.s); starts.set(s, { ...q, s }); });
  const active = s => [...starts.values()].filter(q => q.s <= s + 1e-6).sort((a, b) => a.s - b.s).at(-1) ?? { ...segs[0], s: 0 };
  for (const s of [0, ...crosses.filter(c => c.major).map(c => c.a), ...turns.map(t => t.stop)])
    if (s >= 0 && s < length && !starts.has(s)) starts.set(s, { ...active(s), s });
  let spans = [...starts.values()].filter(q => q.s < length).sort((a, b) => a.s - b.s);
  const same = (a, b) => a.n === b.n && a.island === b.island && a.cls === b.cls && a.name === b.name && a.opp === b.opp && a.back === b.back && a.src === b.src && a.ok === b.ok && a.unsure === b.unsure && String(a.arrows) === String(b.arrows);
  // 太短的片段（路口內的連接段）併進下一段
  spans.forEach((q, i) => { const next = spans[i + 1]; if (next && next.s - q.s < (q.src === 'guess' ? 40 : 15) && !turns.some(t => t.dir && t.stop > q.s + 0.5 && t.stop <= next.s + 0.5)) { next.s = q.s; q.drop = true; } });
  spans = spans.filter(q => !q.drop);
  spans = spans.filter((q, i) => !i || crosses.some(c => c.major && c.a === q.s) || turns.some(t => t.stop === q.s) || !same(q, spans[i - 1]));
  spans.forEach((q, i) => {
    q.end = spans[i + 1]?.s ?? length; q.prev = spans[i - 1];
    q.turn = turns.find(t => t.dir && t.stop > q.s + 0.5 && t.stop <= q.end + 0.5);
    q.width = q.n * LW + (q.island ? ISLAND : 0);
    q.back ??= q.n; q.leftWidth = q.opp === 'none' ? 0 : (q.opp === 'line' ? 0 : MEDIAN) + q.back * LW;
  });

  linkSpans(spans, crossAt, joins);
  // OSM 的線畫在單向車道群的正中央：往左移半個路寬，橫向 0 才是內側路緣。路寬改變時慢慢移過去
  const mid = q => q.at ?? (q.opp === 'line' || q.src === 'label' || q.roundabout ? 0 : -q.width / 2), base = new Float32Array(Math.ceil(length) + 2), pt = path.pt;
  for (const q of spans) for (let s = Math.ceil(q.s); s < base.length && s <= q.end + 1; s++) base[s] = q.prev ? mix(mid(q.prev), mid(q), ease((s - q.s) / q.ease)) : mid(q);
  path.shift = s => { s = clamp(s, 0, length); const i = Math.floor(s); return mix(base[i], base[i + 1], s - i); };
  path.pt = (s, lat) => pt(s, lat + path.shift(s));

  // 圓環中央島：用圓環路段的頭、中、尾三點求圓心
  const islands = [], ring = edges.filter(e => e.roundabout);
  for (const e of ring) { const a = path.S[e.begin_shape_index], b = path.S[e.end_shape_index], p = islands.at(-1); if (p && a - p.b < 1) p.b = b; else islands.push({ a, b }); }
  for (const o of islands) {
    const [A, B, C] = [o.a + 4, (o.a + o.b) / 2, o.b - 4].map(s => path.at(s)), d = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1])), q = [A, B, C].map(p => p[0] ** 2 + p[1] ** 2);
    o.c = [(q[0] * (B[1] - C[1]) + q[1] * (C[1] - A[1]) + q[2] * (A[1] - B[1])) / d, (q[0] * (C[0] - B[0]) + q[1] * (A[0] - C[0]) + q[2] * (B[0] - A[0])) / d];
    o.r = Math.hypot(A[0] - o.c[0], A[1] - o.c[1]) - Math.max(3, .4 - path.shift((o.a + o.b) / 2));   // 中央島到最內側車道為止
  }

  planLanes(spans, crossAt);
  const forms = readForms(edges, tags, path);
  const trip = { forms, open: forms.some(f => f.fast || f.form !== 'ground'), path, length, spans, crosses, turns, crossAt, islands: islands.filter(o => o.r > 2 && o.r < 80) };
  // 圓環右轉的曲線會切到中央島時（大圓環），改成沿著圓環開
  for (const t of turns) if (t.exit) for (let s = t.s - 12, end = t.exit + 14; t.exit && s < end; s += 2) { const p = carPoint(trip, s); if (trip.islands.some(o => Math.hypot(p[0] - o.c[0], p[1] - o.c[1]) < o.r + 2)) t.exit = 0; }
  trip.ramps = makeRamps(trip, arms);
  indexRoads(trip);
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
    q.ease = clamp(c ? Math.min(c.b - q.s, c.fixed ? 20 : 40) : p.turn ? 60 : 45, 8, Math.max(8, len * .7));   // 手標的圓環很長，進圓環前就要銜接完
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
export const leftAt = (q, s) => { const t = grown(q, s); return t < 1 && q.opp !== 'none' && q.prev.opp !== 'none' ? mix(q.prev.leftWidth, q.leftWidth, t) : q.leftWidth; };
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
const direct = (o, heading) => makeLine([o, [o[0] + Math.sin(heading * RAD) * 130, o[1] + Math.cos(heading * RAD) * 130]]);   // 沒有真實形狀時的直路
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

// ---- 路面與示範車軌跡的索引：蓋房子、鋪人行道、放東西、開對向車之前都要先查 ----
const CELL = 16, cellOf = (x, y) => Math.floor(x / CELL) + ',' + Math.floor(y / CELL);
function around(map, p, test) { const x = Math.floor(p[0] / CELL), y = Math.floor(p[1] / CELL); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of map.get((x + i) + ',' + (y + j)) ?? []) if (test(o)) return true; return false; }
function indexRoads(trip) {
  const { path, length } = trip, roads = trip.roads = new Map(), track = trip.track = new Map(), put = (map, x, y, o) => { const k = cellOf(x, y); if (!map.has(k)) map.set(k, []); const list = map.get(k); if (list.at(-1) !== o) list.push(o); };
  const add = (c, d, lo, hi, s, from, to) => { const o = [c[0], c[1], d[0], d[1], lo, hi, s, from, to]; for (let v = lo; ; v = Math.min(hi, v + 8)) { put(roads, c[0] + d[1] * v, c[1] - d[0] * v, o); if (v >= hi) break; } };   // 一個橫斷面：中心、方向、左右範圍、里程（側向道路沒有）、同向車道的左右範圍
  for (let s = -80, next; s <= length + 80; s = next) {      // 彎路外側要取密一點，才不會有空隙
    const q = spanAt(trip, s), w = sidewalk(q), d = path.dir(s), e = path.dir(s + 5); next = s + (d[0] * e[0] + d[1] * e[1] < .995 ? 1.5 : 5); add(path.pt(s, 0), d, -leftAt(q, s) - w, rightAt(q, s) + w, s, 0, rightAt(q, s));
  }
  for (const { line, half } of [...trip.crosses.flatMap(c => c.arms), ...trip.ramps]) for (let u = 0; u <= 130; u += 5) { const a = line.at(u, 0), b = line.at(u + 1, 0); add(a, [b[0] - a[0], b[1] - a[1]], -half, half, undefined, -half, half); }
  for (let s = -20; s <= length + 10; s += length > 5e4 ? 2 : 1) { const p = carPoint(trip, s); put(track, p[0], p[1], p); }
}
// p 點半徑 r 內有沒有碰到任何路面：整條路線（含人行道）、側向道路、匝道。r 可以是負的（容許壓到一點）
export const onRoute = (trip, p, r) => around(trip.roads, p, ([x, y, a, b, lo, hi]) => { const u = (p[0] - x) * a + (p[1] - y) * b, v = (p[0] - x) * b - (p[1] - y) * a; return Math.abs(u) <= 2.6 + Math.max(0, r) && v > lo - r && v < hi + r; });
const across = (p, [x, y, a, b]) => Math.abs((p[0] - x) * a + (p[1] - y) * b) <= 2.6 ? (p[0] - x) * b - (p[1] - y) * a : NaN;   // 在這個橫斷面上的橫向位置
// p 點（屬於里程 s）是不是壓到別的路：路線其他段落的車道，或側向道路。人行道要讓開
export const onOther = (trip, p, s) => around(trip.roads, p, o => { if (Math.abs(o[6] - s) < 40) return false; const v = across(p, o); return v > o[7] + .2 && v < o[8] - .2; });
// p 點在路線其他段落的範圍內（含對向與人行道）
const onOtherLanes = (trip, p, s) => around(trip.roads, p, o => { if (!(Math.abs(o[6] - s) > 40)) return false; const v = across(p, o); return v > o[7] + .2 && v < o[8] - .2; });   // 只算那一段的同向車道
const onOtherLeg = (trip, p, s) => around(trip.roads, p, o => { if (!(Math.abs(o[6] - s) > 40)) return false; const v = across(p, o); return v > o[4] && v < o[5]; });
// p 點離示範車會走的軌跡不到 r 公尺
export const nearTrack = (trip, p, r) => around(trip.track, p, o => Math.hypot(o[0] - p[0], o[1] - p[1]) < r);
// 房子的占地有沒有壓到路。at(x, y)：沿正面 x、往後 y；容許壓到人行道 1 公尺（彎路上房子的正面是直的）
export function blocked(trip, at, w, depth) {
  for (let i = 0, n = Math.ceil(w / 3); i <= n; i++) for (let j = 0, m = Math.ceil(depth / 3); j <= m; j++) { const p = at(w * i / n, depth * j / m); if (onRoute(trip, p, -1) || nearTrack(trip, p, 2.2)) return true; }
  return false;
}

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
    const inside = c => (c.a + c.b) / 2 > a && (c.a + c.b) / 2 < b, gone = crosses.filter(inside);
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
// 從里程 s0（橫向 la）到 s1（橫向 lb）的平順曲線：控制點在兩端切線的交點
function arc(path, s, s0, s1, la, lb) {
  const A = path.pt(s0, la), B = path.pt(s1, lb), u = path.dir(s0), v = path.dir(s1), det = u[0] * v[1] - u[1] * v[0], k = Math.abs(det) < 0.2 ? 0 : ((B[0] - A[0]) * v[1] - (B[1] - A[1]) * v[0]) / det;
  const C = k > 0 ? [A[0] + u[0] * k, A[1] + u[1] * k] : [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], w = (s - s0) / (s1 - s0);
  return [0, 1].map(j => (1 - w) ** 2 * A[j] + 2 * w * (1 - w) * C[j] + w * w * B[j]);
}
// 轉彎後的路段是第幾段。起點就在路口前時（停止線在 0 公尺），第一段就是轉彎後
const afterTurn = (spans, t) => t.stop < .5 ? 0 : spans.findIndex(q => q.s >= t.stop - 0.5 && q.s > 0);
// 示範車的位置：轉彎處用曲線接起轉彎前後的車道
export function carPoint(trip, s) {
  const { path } = trip;
  for (const t of trip.turns) {
    if (t.exit && s > t.s - 14 && s < t.exit + 16) return arc(path, s, t.s - 14, t.exit + 16, carLat(trip, t.s - 14), carLat(trip, t.exit + 16));   // 圓環右轉：從入口平順接到出口
    if (!t.dir || !sharp(t) || Math.abs(s - t.s) > 30) continue;
    const i = afterTurn(trip.spans, t), before = trip.spans[Math.max(0, i - 1)], after = trip.spans[i] ?? before;
    const la = laneLat(before, before.lane), lb = after.enter ? laneLat(after, after.enter) : laneLat(after, after.lane);
    const d = Math.min(28, Math.max(t.dir > 0 ? 11 : 14, 6 + t.dir * (la + path.shift(t.s - 20)), 6 + t.dir * (lb + path.shift(t.s + 20))));
    if (Math.abs(s - t.s) >= d) continue;
    return arc(path, s, t.s - d, t.s + d, la, lb);
  }
  return path.pt(s, carLat(trip, s));
}

// ---- 提示 ----
function makeEvents({ path, spans, turns, crosses, length }) {
  const ev = [];
  for (const t of turns) {
    const next = spans[afterTurn(spans, t)];
    const stay = t.on.includes(t.name), where = !t.name || !t.dir && t.type !== 17 ? '' : !stay ? (t.verb.endsWith('轉') ? '進' : '，往') + t.name : t.verb === '迴轉' ? '' : '，繼續走' + t.name;   // 已經在這條路上，就不說「進」
    ev.push({ s: t.stop, order: 0, text: t.verb + where + (t.dir && next?.n > 1 && next.src !== 'guess' ? `，走第 ${next.lane} 車道` : '') });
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
  const t = trip.turns.find(t => t.dir && s > t.stop - (spanAt(trip, t.stop - 1).fast ? 100 : 30) && s < (t.exit || t.s) + 14); if (t) return t.dir;
  for (const q of [spanAt(trip, s), spanAt(trip, s + 20)]) { const c = q.change; if (c && s > c.s - 20 && s < c.s + c.len) return Math.sign(q.lane - c.from); }
  return 0;
}
// ---- 路上的人車（裝飾）：什麼時候、從哪裡出現都是隨機的 ----
// 離場後隔多久再出現：指數分布，常常接連幾個，偶爾很久沒有。c.at：null 是剛開始，Infinity 是離場等待中
const AWAY = { p: [0, 0], d: [1, 0], show: false }, leave = (c, rnd, mean) => { c.at = Infinity; c.wait = -Math.log(1 - rnd()) * mean; return AWAY; };
const gone = c => c.at == null || c.at === Infinity;
const bendsOf = trip => trip.bends ??= trip.turns.filter(t => t.dir && sharp(t)).map(t => ({ s: t.s, stop: t.stop, end: (t.exit || t.s) + 30, b: (trip.crossAt(t.s)?.b ?? t.s + 14) + 8, back: Math.abs(t.angle) > 110 }));
const legAt = (trip, x) => bendsOf(trip).filter(b => b.s <= x).length;

// 對向來車。cars：[{ lane, at }]，at 是里程，往小的方向開。只在示範車的這段直路和下一段出現；下一段的車停在路口等，不跟著路線轉彎
// 回傳每台車的位置、方向、要不要畫。擋在示範車軌跡上的一律不畫，所以不可能對撞
export function stepTraffic(trip, cars, s, dt, rnd) {
  const bends = bendsOf(trip), here = legAt(trip, s);
  return cars.map(c => {
    if (c.wait > 0) { c.wait -= dt; return AWAY; }
    if (!gone(c) && (c.at < s - 30 || c.at > s + 330)) return leave(c, rnd, 7);
    if (gone(c)) { const first = c.at == null; if (first && rnd() < .4) return leave(c, rnd, 7); Object.assign(c, { at: first ? s + 20 + rnd() * 290 : s + 250 + rnd() * 70, lane: rnd() < .5 ? 0 : 1, v: 7 + rnd() * 5 }); }
    const stop = bends.findLast(b => b.s <= c.at)?.b ?? 2, front = Math.max(stop, ...cars.filter(o => o !== c && o.lane === c.lane && o.at != null && o.at < c.at).map(o => o.at + 9));
    c.at = Math.max(front, c.at - (c.v ??= 9) * dt);
    const lat = q => -(q.opp === 'median' ? MEDIAN : 0) - (Math.min(c.lane, q.back - 1) + .5) * LW, q = spanAt(trip, c.at), was = q.prev && q.prev.opp !== 'none' ? q.prev : q;
    const mine = legAt(trip, c.at), p = trip.path.pt(c.at, mix(lat(was), lat(q), q.ease ? ease((c.at - q.s) / q.ease) : 1)), d = trip.path.dir(c.at);
    const show = c.at > 2 && c.at < trip.length - 2 && (mine === here || mine === here + 1 && !bends[here].back) && q.opp !== 'none' && sidewalk(q) > 3 && formAt(trip, c.at).form !== 'tunnel' && !trip.islands.some(o => Math.hypot(p[0] - o.c[0], p[1] - o.c[1]) < o.r + 14) && ![-1.8, 0, 1.8].some(k => { const at = [p[0] + d[0] * k, p[1] + d[1] * k]; return nearTrack(trip, at, 2.3) || onOtherLeg(trip, at, c.at); });
    return { p, d, show };
  });
}

// 同向車。cars：[{ at }]，v：示範車車速。只走示範車不走的車道；要轉彎的路口停在停止線前（不知道別的車要去哪，所以不跟著轉）
// 示範車要換到它的車道、或前面只剩一條車道時，前面的加速、後面的減速讓開；沒有別條車道可走時，沿著示範車的軌跡開在前面
// c.y：離 OSM 線多遠（往右為正）。橫向 0 會隨路寬移動，不能直接記橫向位置
export function stepFlow(trip, cars, s, v, dt, rnd) {
  const { path } = trip, bends = bendsOf(trip), here = legAt(trip, s), track = x => carLat(trip, x) + path.shift(x);
  const halts = trip.halts ??= [...bends.map(b => b.stop), ...trip.islands.map(o => trip.crossAt(o.a)?.a ?? o.a - 6), trip.length + 45].map(h => { const g = spanAt(trip, h - 1).change; return g && g.s + g.len > h - 9 ? g.s - 2 : h; }).sort((a, b) => a - b);   // 示範車在停止線前才切過好幾線時，停更後面；路面只鋪到終點後 80 公尺
  const lanes = x => { const q = spanAt(trip, x), me = track(x), out = []; if (!q.roundabout) for (let i = 1; i <= (q.island || q.n); i++) { const y = laneLat(q, i, x) + path.shift(x); if (!q.bus?.includes(i) && Math.abs(y - me) > 2.4 && (q.island || lineAt(q, i, x) - lineAt(q, i - 1, x) > 2.6)) out.push(y); } return out; };
  const me = carPoint(trip, s), nose = carPoint(trip, s + 1), l = Math.hypot(nose[0] - me[0], nose[1] - me[1]) || 1, u = [(nose[0] - me[0]) / l, (nose[1] - me[1]) / l];
  return cars.map(c => {
    if (c.wait > 0) { c.wait -= dt; return AWAY; }
    if (!gone(c) && (c.at < s - 36 || c.at > s + 340)) return leave(c, rnd, 9);
    if (gone(c)) {                                          // 從後方追上來，或出現在遠處
      const first = c.at == null, behind = !first && rnd() < .5, at = first ? s + 25 + rnd() * 250 : behind ? s - 34 : s + 250 + rnd() * 70, free = lanes(at);
      if (first && rnd() < .5 || !free.length || at < 5 || at > trip.length - 40 || bends.some(b => at > b.stop - 4 && at < b.end) || cars.some(o => o !== c && Math.abs(o.at - at) < 25)) return leave(c, rnd, first ? 9 : 3);
      Object.assign(c, { at, y: free[Math.floor(rnd() * free.length)], v: behind ? 12 + rnd() * 4 : 6.5 + rnd() * 5, lean: 0 }); c.now = c.v;
    }
    const halt = halts.find(h => h > c.at) ?? Infinity, bend = bends.find(b => c.at > b.stop && c.at < b.end), gap = c.at - s, x = Math.min(c.at + (Math.abs(gap) < 12 ? 4 : 22), halt - 1), free = bend ? [] : lanes(x), cross = trip.crossAt(c.at), w = rightAt(spanAt(trip, c.at), c.at), edge = path.shift(c.at);
    const same = free.filter(y => (y > track(x)) === (c.y > track(c.at))), goal = free.length ? (same.length ? same : free).reduce((m, y) => Math.abs(y - c.y) < Math.abs(m - c.y) ? y : m) : track(c.at);   // 盡量留在示範車的同一側
    const to = !free.length ? goal : clamp(goal, edge + 1.7, edge + w - 1.7); let want = c.v + (spanAt(trip, c.at).fast ? 8 : 0);
    if (!bend && !lanes(Math.min(c.at + 75, halt - 1)).length || [0, 15, 30, 45, 60].some(k => { const y = track(s + k); return Math.min(Math.abs(c.y - y), Math.abs(to - y)) < 2.6; })) want = gap > 0 ? gap < 35 ? Math.max(want, v + (35 - gap) * .2) : want : gap > -22 ? Math.min(want, v - 1 - (22 + gap) * .15) : want;
    if (bend) want = Math.max(Math.min(want, 6.5), gap < 45 ? v : 0); else if (free.length || Math.abs(c.y - track(c.at)) > .4) want = Math.min(want, Math.sqrt(5 * Math.max(0, halt - 3.5 - c.at)));
    const lead = cars.filter(o => o !== c && !gone(o) && o.at > c.at && o.at < c.at + 60 && Math.min(Math.abs(o.y - c.y), Math.abs(o.y - to)) < 2.2).sort((a, b) => a.at - b.at)[0]; if (lead) want = Math.min(want, lead.now + (lead.at - c.at - 9) * .5);
    c.now = Math.max(0, c.now + clamp(want - c.now, -6 * dt, 2.5 * dt)); const run = c.now * dt, turn = (cross ? .28 : .17) * run, side = clamp(to - c.y, -turn, turn);
    if (run) c.lean = bend ? 0 : side / run; c.at += run; c.y = bend ? track(c.at) : c.y + side;
    let p, d; const lat = c.y - path.shift(c.at), wide = rightAt(spanAt(trip, c.at), c.at);
    if (!free.length && Math.abs(c.y - track(c.at)) < .4) { p = carPoint(trip, c.at); const n = carPoint(trip, c.at + 1), k = Math.hypot(n[0] - p[0], n[1] - p[1]) || 1; d = [(n[0] - p[0]) / k, (n[1] - p[1]) / k]; } else { p = path.pt(c.at, lat); d = path.dir(c.at); d = [d[0] + d[1] * c.lean, d[1] - d[0] * c.lean]; }
    const o = [p[0] - me[0], p[1] - me[1]]; if (Math.abs(o[0] * u[0] + o[1] * u[1]) < 5.3 && Math.abs(o[0] * u[1] - o[1] * u[0]) < 2.1) return leave(c, rnd, 9);   // 最後防線：會碰到示範車就離場
    const mine = legAt(trip, c.at);
    return { p, d, show: (mine === here || mine === here - 1 && !bends[mine].back || mine === here + 1 && !bends[here].back) && (trip.crossAt(c.at) || lat > .5 && lat < wide - .5) && !onOtherLanes(trip, p, c.at) };
  });
}

// 行人。人行道上離路緣 off 公尺處能不能走：示範車軌跡、匝道口、路線其他段落、隧道和小路都不行
export function walkAt(trip, s, side, off) {
  const q = spanAt(trip, s); if (s < 2 || s > trip.length - 2 || q.fast || q.roundabout || !(sidewalk(q) > 3) || formAt(trip, s).form === 'tunnel' || trip.ramps.some(r => r.side === side && s > r.a && s < r.b)) return null;
  const at = x => trip.path.pt(s, side * ((side > 0 ? rightAt(q, s) : leftAt(q, s)) + x)), p = at(off);
  return [p, at(.2)].some(o => nearTrack(trip, o, 1.9)) || onOtherLeg(trip, p, s) || trip.islands.some(o => Math.hypot(p[0] - o.c[0], p[1] - o.c[1]) < o.r + 14) ? null : p;
}
// walkers：[{ at }]。前面不能走就回頭；up 是腳下高度（人行道比路口高），step 是走過的距離，用來決定跨到哪一步
export function stepWalkers(trip, walkers, s, dt, rnd) {
  return walkers.map(w => {
    if (w.wait > 0) { w.wait -= dt; return AWAY; }
    if (!gone(w) && (w.at < s - 22 || w.at > s + 230)) return leave(w, rnd, 4);
    if (gone(w)) { const first = w.at == null, at = first ? s + 6 + rnd() * 190 : s + 110 + rnd() * 90, side = rnd() < .5 ? 1 : -1, off = 1.8 + rnd() * 1.5; if (first && rnd() < .2 || !walkAt(trip, at, side, off)) return leave(w, rnd, first ? 4 : 1.5); Object.assign(w, { at, side, off, way: rnd() < .5 ? 1 : -1, v: .9 + rnd() * .8, step: rnd() * 2 }); }
    const p = walkAt(trip, w.at, w.side, w.off), go = way => { const o = walkAt(trip, w.at + way, w.side, w.off); return o && p && Math.hypot(o[0] - p[0], o[1] - p[1]) < 1.8; }; if (!p) return leave(w, rnd, 4);
    if (!go(w.way)) { if (!go(-w.way)) return leave(w, rnd, 4); w.way *= -1; }
    w.at += w.way * w.v * dt; w.step += w.v * dt; const d = trip.path.dir(w.at);
    return { p: walkAt(trip, w.at, w.side, w.off) ?? p, d: [d[0] * w.way, d[1] * w.way], up: trip.crossAt(w.at) ? .01 : .15, step: w.step, show: true };
  });
}
// 鏡頭：沿著示範車剛走過的軌跡跟在後面 back 公尺，轉彎時才不會退進路邊的房子。回傳鏡頭位置與看的方向
export function chase(trip, s, back) {
  const p = carPoint(trip, s), ahead = carPoint(trip, s + 9); let c = carPoint(trip, s - back), d = [p[0] - c[0], p[1] - c[1]]; const l = Math.hypot(d[0], d[1]);
  const min = back * .84; if (l < min) { const f = Math.hypot(ahead[0] - c[0], ahead[1] - c[1]) || 1; d = l > 1 ? [d[0] / l, d[1] / l] : [(ahead[0] - c[0]) / f, (ahead[1] - c[1]) / f]; for (let m = min; m > 7; m -= .5) { c = [p[0] - d[0] * m, p[1] - d[1] * m]; if (onRoute(trip, c, -.5)) break; } }   // 急彎或迴轉時軌跡折回來，仍保持一定距離，但不退到路面外
  return { eye: c, look: [mix(p[0], ahead[0], .3), mix(p[1], ahead[1], .3)] };                                                    // 主要看著車，稍微偏向前方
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

// 正面兩端 a、b → 方正的占地座標：沿正面 x、往後 y（side：房子在 a→b 方向的右側 1、左側 -1）
export function plot(a, b, side) {
  const w = Math.hypot(b[0] - a[0], b[1] - a[1]), t = [(b[0] - a[0]) / w, (b[1] - a[1]) / w], r = [t[1] * side, -t[0] * side];
  return { w, at: (x, y) => [a[0] + t[0] * x + r[0] * y, a[1] + t[1] * x + r[1] * y] };
}
export const lotAt = (path, lot) => plot(path.pt(lot.s0 + .06, lot.lat), path.pt(lot.s1 - .06, lot.lat), lot.side);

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
        const mid = s + w / 2, lot = { s0: s, s1: s + w, side, kind: kind[0], corner: [s === begin, g.a - 1 - s - w < 7], slim: !big }; s += w;   // slim：窄巷，門口不擺花台
           // corner：前後兩側是否面對路口
        const qs = [lot.s0, mid, lot.s1].map(x => spanAt(trip, x));
        if (qs.some(x => x.fast) || [lot.s0, mid, lot.s1].some(x => formAt(trip, x).form !== 'ground')) continue;   // 國道、橋上、隧道裡沒有街屋
        lot.lat = side * Math.max(...[lot.s0, mid, lot.s1].map((x, i) => (side > 0 ? rightAt : leftAt)(qs[i], x) + sidewalk(qs[i])));
        lot.depth = 11 + rnd() * 4;
        const spot = x => path.pt(x, lot.lat + side * lot.depth / 2), c = spot(mid), gx = c[0] / 16, gy = c[1] / 16;
        const foot = lotAt(path, lot); if (blocked(trip, foot.at, foot.w, lot.depth)) continue; lot.tight = blocked(trip, foot.at, foot.w, lot.depth + 12);   // tight：後面沒有空間再蓋一棟
                           // 不蓋在任何路面上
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
