// 執行：node check.mjs（不用連網，路線資料存在 fixtures.json，© OpenStreetMap contributors）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LINE, SEG, CROSS } from './lane.js';
import { landKind } from './services.js';
import { allowedLanes, buildTrip, cue, carLat, carPoint, formAt, groundAt, laneAt, makePath, needReroute, onRoute, readFix, simSpeed, spanAt, sunAt } from './nav.js';

const data = JSON.parse(fs.readFileSync(new URL('fixtures.json', import.meta.url)));
const trips = Object.fromEntries(Object.entries(data).map(([k, d]) => [k, buildTrip(d, { LINE, SEG, CROSS })]));
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}：${a} 應接近 ${b}`);

for (const [id, t] of Object.entries(trips)) {
  t.spans.forEach((q, i) => {
    const at = `${id} ${Math.round(q.s)}m`;
    assert(q.lane >= 1 && q.lane <= q.n, `${at} 沒有第 ${q.lane} 車道`);
    assert(allowedLanes(q).includes(q.lane), `${at} 第 ${q.lane} 車道不能走要去的方向`);
    assert.equal(q.s, i ? t.spans[i - 1].end : 0, `${at} 路段不連續`);
    if (q.change) assert(q.change.s >= q.s && q.change.s + q.change.len <= Math.max(q.end, q.change.s + 25), `${at} 換車道超出路段`);
  });
  for (let s = 0, p = carPoint(t, 0); s < t.length; s++) {
    const q = spanAt(t, s), lat = carLat(t, s), c = carPoint(t, s);
    assert(t.crossAt(s) || lat > 0.5 && lat < q.width - 0.5, `${id} ${s}m 示範車超出路面`);
    assert(Math.hypot(c[0] - p[0], c[1] - p[1]) < 8, `${id} ${s}m 示範車跳動`); p = c;
  }
  assert(t.events.every((e, i) => e.text && !/undefined|NaN/.test(e.text) && (!i || e.s >= t.events[i - 1].s)), `${id} 提示錯誤`);
  const spots = t.lots.map(l => [l.s0 + 1, (l.s0 + l.s1) / 2, l.s1 - 1].map(x => t.path.pt(x, l.lat + l.side * l.depth / 2)));
  t.lots.forEach((l, i) => {
    assert(!spots[i].some(p => onRoute(t, p, l.depth / 2 - 2.5, l.s0)), `${id} 房子蓋在路上`);
    assert(!spots.some((o, j) => j < i && Math.hypot(o[1][0] - spots[i][1][0], o[1][1] - spots[i][1][1]) < 8.9), `${id} 房子重疊`);
  });
}

// 民生東路：自動算出來的車道要和 2024 航照手標的結論一致（里程從敦化北路起算，路線起點在 12 公尺處）
const lane = (id, s) => laneAt(trips[id], s), says = (id, re) => trips[id].events.find(e => re.test(e.text));
near(says('p0', /內側只能左轉/).s, 518 - 12, 5, '光復北路前的提示');
for (const s of [100, 540, 900, 1320, 1700]) assert.equal(lane('p0', s), 2, `直行 ${s}m`);
assert.equal(lane('p1', 550), 1, '光復北路左轉走左轉專用道'); assert.equal(lane('p2', 550), 2, '光復北路右轉');
assert.equal(lane('p3', 1100), 2); assert.equal(lane('p3', 1320), 4, '三民路右轉走最外側'); assert(says('p3', /圓環右轉進三民路/));
assert.equal(lane('p4', 1670), 1, '新東街左轉');
for (const id of ['p0', 'p3']) assert.equal(trips[id].islands.length, 1, '民生圓環中央島');
assert(trips.back.length > 200, '折返路線');
const uturn = buildTrip({ shape: [[121.55, 25.05], [121.55, 25.0505], [121.55, 25.048]], edges: [{ way_id: 1, lane_count: 1, road_class: 'tertiary', use: 'road', traversability: 'both', forward: true, begin_shape_index: 0, end_shape_index: 2, end_heading: 180 }], maneuvers: [] });
assert(uturn.events.some(e => /迴轉/.test(e.text)), '一開始就折返要提示迴轉');
assert(!Object.values(trips).some(t => t.events.some(e => /安全的地方迴轉/.test(e.text))), '正常路線不應該提示迴轉');
 assert.equal(lane('g1', 3000), 2, '離右轉還很遠，不用先換'); assert.equal(lane('g1', 4200), 3, '右轉前換到最外側');

// 標籤判讀：雙向道取一半、公車專用道不走、沒有資料要標成推估
const edge = { way_id: 1, lane_count: 1, road_class: 'primary', use: 'road', traversability: 'both', forward: true, begin_shape_index: 0, end_shape_index: 1, end_heading: 90 };
const one = tags => buildTrip({ shape: [[121.5, 25], [121.51, 25]], edges: [{ ...edge, ...tags.oneway && { traversability: 'forward' } }], maneuvers: [], tags: { 1: tags } }).spans[0];
assert.equal(one({ lanes: '4' }).n, 2); assert.equal(one({}).src, 'guess');
assert.notEqual(one({ oneway: 'yes', lanes: '3', 'bus:lanes': 'yes|designated|yes' }).lane, 2);
assert.deepEqual(one({ oneway: 'yes', 'turn:lanes': 'left|through|through;right' }).arrows, ['↰', '↑', '↑↱']);

// 高低型態：高架、隧道、平面照標籤分開；高架下的地面比路面低，隧道上方有山；市區短橋當平面
const road = (list, kind = 'motorway') => buildTrip({ shape: list.concat(0).map((_, i) => [121.5 + i * .005, 25]), edges: list.map((x, i) => ({ ...edge, traversability: 'forward', road_class: kind, way_id: i + 1, begin_shape_index: i, end_shape_index: i + 1, ...x })), maneuvers: [], tags: { 4: { embankment: 'yes' } } });
const high = road([{ bridge: true }, {}, { tunnel: true }, {}]), mid = i => (high.forms[i].s + high.forms[i].end) / 2;
assert.deepEqual(high.forms.map(f => f.form), ['bridge', 'ground', 'tunnel', 'bank']); assert(high.open && high.lots.length === 0, '國道旁沒有街屋');
assert(groundAt(high, mid(0)).h < -10 && groundAt(high, mid(2)).h > 15 && groundAt(high, mid(3)).h < -4); assert.equal(formAt(high, mid(2)).form, 'tunnel');
assert(!road([{}, {}], 'primary').open, '一般市區路線不受影響');
// 土地利用顏色：阿里山與雪山是森林，不能判成農地
for (const [c, kind] of [[[58, 122, 42], 'forest'], [[44, 124, 10], 'forest'], [[198, 230, 150], 'farm'], [[158, 202, 255], 'water'], [[255, 244, 41], 'built'], [[230, 0, 0], 'open']]) assert.equal(landKind(...c), kind, '土地利用 ' + c);

// GPS
const t = trips.p0, path = makePath(LINE), [lon, lat] = LINE[30], fix = { longitude: lon, latitude: lat + 10 / 111195, accuracy: 8, heading: 85, speed: 10 };
near(readFix(fix, t).s, path.project(lon, lat).s - 12, 6, 'GPS 對位');
assert.match(readFix({ ...fix, heading: 265 }, t).problem, /相反/); assert.equal(readFix({ ...fix, heading: 265, speed: 1 }, t).problem, undefined);
assert.match(readFix({ ...fix, latitude: lat + 0.01 }, t).problem, /已離開路線/); assert.match(readFix({ ...fix, accuracy: 120 }, t).problem, /誤差/);

// 自動重算：飄移、太頻繁、停在原地都不觸發
const c = m => ({ longitude: lon, latitude: lat + m / 111195 }), off = { off: true, problem: 'x' }, st = {};
assert(!needReroute(st, off, c(50), 1000)); assert(!needReroute(st, { s: 1 }, c(0), 2000)); assert(!needReroute(st, off, c(50), 3500), '飄移一下就回來，要重新計時');
assert(needReroute(st, off, c(60), 5600), '連續離開 2 秒要重算'); assert(!needReroute(st, off, c(160), 9000), '10 秒內不重複');
assert(!needReroute(st, off, c(70), 60000), '停在原地不重算'); assert(needReroute(st, off, c(100), 61000), '又移動 30 公尺以上要重算');
assert(readFix({ ...fix, latitude: lat + 0.01 }, t).off && !readFix({ ...fix, accuracy: 120 }, t).off, 'GPS 誤差大不算離開路線');
// 街景變化：同側相鄰的建地不能同類型、同牆面、同顏色；一條路要看得到多種類型
for (const [id, t] of Object.entries(trips)) for (const side of [1, -1]) {
  const row = t.lots.filter(l => l.side === side);
  row.forEach((l, i) => { const p = row[i - 1]; if (p) assert(l.kind !== p.kind && l.tint !== p.tint || l.s1 - l.s0 < 14, `${id} ${Math.round(l.s0)}m 相鄰建地重複`); });
  if (row.length > 60) assert(new Set(row.map(l => l.kind)).size >= 6, `${id} 建地類型太少`);
}
// 太陽：台北 2026-12-30 正午約 42 度、在正南方；晚上七點在地平線下
const noon = sunAt(Date.UTC(2026, 11, 30, 4), 121.55, 25.06); near(noon.alt, 41.7, 1, '正午太陽高度'); near(noon.az, 180, 5, '正午太陽方位');
assert(sunAt(Date.UTC(2026, 11, 30, 11), 121.55, 25.06).alt < -15);
// 語音跟得上模擬車速：照頁面的規則播放（上一句沒說完就等），每個提示都要在到達前開始說
for (const [id, t] of Object.entries(trips)) {
  let v = 0, until = 0, clock = 0, said = ''; const heard = new Map();
  for (let s = 0; s < t.length - 1 && clock < 9e4; clock += .1) {
    v += Math.max(-.3, Math.min(.2, simSpeed(t, s) - v)); s += v * .1; assert(v <= 10.01, '模擬車速過快');
    const e = t.events.find(x => x.s > s + .5), k = e && cue(e.s - s, v); if (!k || said === e.s + k || clock < until) continue;
    said = e.s + k; until = clock + .6 + (e.text.length + (k === 'pre' ? 8 : 0)) * .21; if (!heard.has(e)) heard.set(e, e.s - s);
  }
  for (const e of t.events) if (e.s > 30) assert(heard.get(e) > 3, `${id} ${Math.round(e.s)}m「${e.text}」來不及說`);
}
console.log(`全部通過（${Object.keys(trips).length} 條路線，${Math.round(Object.values(trips).reduce((a, t) => a + t.length, 0) / 1000)} 公里）`);
