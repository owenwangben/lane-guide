// 執行：node check.mjs（不用連網，路線資料存在 fixtures.json，© OpenStreetMap contributors）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LINE, LABELS } from './lane.js';
import { fetchRoute, landKind } from './services.js';
import { conclude, countLanes, freeway, plan, settle } from './sight.js';
import { FREEWAY } from './freeway.js';
import { allowedLanes, blocked, buildTrip, chase, cue, carLat, carPoint, formAt, groundAt, laneAt, lineAt, lotAt, makePath, nearTrack, needReroute, onRoute, random, readFix, rightAt, signalAt, simSpeed, skip, spanAt, stepFlow, stepTraffic, stepWalkers, sunAt, walkAt } from './nav.js';

const data = JSON.parse(fs.readFileSync(new URL('fixtures.json', import.meta.url)));
const trips = Object.fromEntries(Object.entries(data).map(([k, d]) => [k, buildTrip(d, LABELS)]));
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
    assert(t.crossAt(s) || lat > 0.5 && lat < rightAt(q, s) - 0.5, `${id} ${s}m 示範車超出路面`);
    assert(Math.hypot(c[0] - p[0], c[1] - p[1]) < 2.5, `${id} ${s}m 示範車跳動`); p = c;
  }
  assert(t.events.every((e, i) => e.text && !/undefined|NaN/.test(e.text) && (!i || e.s >= t.events[i - 1].s)), `${id} 提示錯誤`);
  const spots = t.lots.map(l => [l.s0 + 1, (l.s0 + l.s1) / 2, l.s1 - 1].map(x => t.path.pt(x, l.lat + l.side * l.depth / 2)));
  t.lots.forEach((l, i) => {
    const f = lotAt(t.path, l); assert(!blocked(t, f.at, f.w, l.depth), `${id} 房子蓋在路上`);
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

// 民生東路西向：四段是 2 線（航照），不能照 OSM 的 4 線；三段是 4 線
for (const q of trips.west.spans) { if (q.name === '民生東路四段') assert.equal(q.n, 2, '四段西向 ' + Math.round(q.s)); if (q.name === '民生東路三段') assert.equal(q.n, 4, '三段西向'); }
assert(trips.west.spans.filter(q => q.name === '民生東路四段').reduce((a, q) => a + q.end - q.s, 0) > 550, '四段西向要整段都有'); assert.equal(trips.west.spans.at(-1).src, 'count', '出了手標路段要標示為 OSM');

// 看空照圖數車道（數字是 2027-01-01 從真實航照量到的）：[橫向位置, 看得到的比例, 最長連續公尺]
const L = (...a) => a.map(([v, f, g]) => ({ v, f, g })), see = (lines, l, r, way) => { const q = countLanes(L(...lines), { l, r }, way); return q && [q.n, q.max, q.sure]; };
assert.deepEqual(see([[-7.2, .66, 10], [-4.9, .78, 14], [-1.8, .49, 5], [1.2, .49, 5], [4.2, .96, 46]], -5.1, 8.9), [3, 4, true], '民權東路四段：3 線，外側還有慢車道');
assert.deepEqual(see([[-9.8, .93, 27], [-5.8, 1, 80], [-2.5, .49, 5], [.7, .48, 5], [4, 1, 80], [5, .92, 20]], -6.3, 5.4), [3, 3, true], '嘉義忠孝路：3 線');
assert.deepEqual(see([[-9.2, .43, 5], [-6.1, .98, 63], [-2.8, .51, 5], [.2, .53, 5], [3.8, .79, 20]], -12.8, 3.6), [3, 3, true], '寶山路：不能把實線另一邊的對向車道算進來');
assert.deepEqual(see([[-7.5, .87, 12], [-4, .28, 4], [-.8, .95, 35], [2.6, .44, 5], [6, .68, 17]], -9.1, 10, false)?.[0], 2, '桃園中山路：雙向道每向 2 線');
assert.notEqual(see([[-9.5, .71, 12], [4, .47, 5]], -4.4, 3.7)?.[2], true, '樹蔭遮住，不能說有把握');
const sure = (n, max = n) => ({ n, max, sure: true, clear: true });
assert.equal(settle([sure(2), sure(2)], 4).n, 2, '兩次都看到 2 線，推翻 OSM'); assert.equal(settle([sure(2)], 4), null, '只看到一次，不推翻 OSM'); assert.equal(settle([sure(2), sure(4)], 4).n, 4, '有一次和 OSM 相符就不推翻');
assert.equal(settle([sure(3, 4)], 4).n, 4); assert.equal(settle([sure(3, 4)], 0).n, 3, 'OSM 沒資料就用看到的'); assert.equal(settle([{ n: 2, max: 2, sure: false }], 0), null);
// 判讀結果怎麼用：補缺、更正、相符；沒有資料時看同一條路附近，不再一律當成 1 線
const street = (seen, tags) => buildTrip({ shape: [0, 1, 2, 3].map(i => [121.5 + i * .003, 25]), edges: [0, 1, 2].map(i => ({ ...edge, traversability: 'forward', names: ['測試路' + '一二三'[i] + '段'], way_id: i + 1, begin_shape_index: i, end_shape_index: i + 1 })), maneuvers: [], tags, seen }).spans.map(q => [q.n, q.src, !!q.ok]);
assert.deepEqual(street({ '1+': { n: 3, max: 3, src: 'photo' }, '2+': { n: 2, max: 2, src: 'photo' } }, { 1: { lanes: '3' }, 2: { lanes: '4' } }), [[3, 'count', true], [2, 'photo', false], [3, 'guess', false]]);
assert.deepEqual(street({ '3+': { width: 13.4 } }, { 1: { lanes: '2' } }).at(-1), [4, 'guess', false], '量得到路寬就用路寬猜');
// 雙向道只寫總數 1、2、3 時不可靠，要有別的資料相符才算有資料（光復北路：OSM 寫 1，實際每向 2 線，曾經畫成合計 2 線而且是綠色）
const both = (tags, seen) => { const q = buildTrip({ shape: [0, 1, 2].map(i => [121.5 + i * .003, 25]), edges: [0, 1].map(i => ({ ...edge, names: ['測試路'], way_id: i + 1, begin_shape_index: i, end_shape_index: i + 1 })), maneuvers: [], tags, seen }).spans[0]; return [q.n, q.src, q.ok, q.leftWidth / 3.5]; };
assert.deepEqual(both({ 1: { lanes: '1' }, 2: { lanes: '4' } }), [2, 'guess', undefined, 2], 'OSM 寫 1：看同一條路附近，標成推估');
assert.deepEqual(both({ 1: { lanes: '2' }, 2: { lanes: '4' } }), [1, 'guess', undefined, 1], 'OSM 寫 2、沒有佐證：標成推估');
assert.deepEqual(both({ 1: { lanes: '2' } }, { '1+': { n: 1, max: 1, src: 'map' } }), [1, 'count', 'map', 1], 'OSM 寫 2、路寬相符：有資料');
assert.deepEqual(both({ 1: { lanes: '2' } }, { '1+': { n: 2, max: 2, src: 'photo' } }), [2, 'guess', undefined, 2], 'OSM 和空照圖矛盾：用空照圖的線數，標成推估');
assert.deepEqual(both({ 1: { lanes: '3', 'lanes:forward': '1', 'lanes:backward': '2' } }), [1, 'count', undefined, 2], '兩向線數不同時，對向照對向的畫');
// 雙向道的空照圖：兩側要對稱才算數；年份互相矛盾不算；路寬裝不下 4 線就是每向 1 線
const half = (n, clear) => ({ n, max: n, sure: true, clear });
assert.deepEqual(conclude([half(2, true)], [16], 0, false), { n: 2, max: 2, src: 'photo' }); assert.deepEqual(conclude([half(2, false)], [15], 0, false), { weak: 2 }); assert.deepEqual(conclude([half(3, false), half(2, true)], [23], 0, false), { weak: 3 });
assert.deepEqual(conclude([null, null], [8, 11.4], 0, false), { n: 1, max: 1, src: 'map' }); assert.deepEqual(conclude([null], [8], 2, false), {}, 'OSM 寫每向 2 線時，不能只用路寬推翻'); assert(conclude([null], [18.6], 0, false).width > 6, '寬的路用路寬猜');
// 國道偵測器：要在同一個方向、同一層（平面或高架）的路上才算
const [vLon, vLat, vN, vDir] = FREEWAY.find(v => v[3] === 180 && !v[4]), drive = (way, names) => freeway({ shape: [[vLon, vLat - .004 * way], [vLon, vLat], [vLon, vLat + .004 * way]], edges: [0, 1].map(i => ({ ...edge, traversability: 'forward', road_class: 'motorway', names, begin_shape_index: i, end_shape_index: i + 1 })) });
assert.equal(vDir, 180); assert.equal(drive(-1, ['國道1號'])['1+']?.n, vN); assert.deepEqual(drive(1, ['國道1號']), {}, '反方向的偵測器不能用'); assert.deepEqual(drive(-1, ['五股楊梅高架道路']), {}, '平面的偵測器不能用在高架');
// 判讀的線數怎麼變，示範車都要在車道內、不跳動
for (const [id, d] of Object.entries(data)) { const dice = random(3), t = buildTrip({ ...d, seen: Object.fromEntries(plan(d).map(j => { const n = 1 + Math.floor(dice() * 5); return [j.key, { n, max: n, src: 'photo' }]; })) }, LABELS); for (let s = 0, p = carPoint(t, 0); s < t.length; s++) { const c = carPoint(t, s); assert(Math.hypot(c[0] - p[0], c[1] - p[1]) < 2.5, `${id} ${s}m 換了線數後示範車跳動`); p = c; } }
for (const d of Object.values(data)) for (const j of plan(d)) assert(j.at.length > 0 && j.at.length <= 3 && j.at.every(o => o.half >= 20 && o.half <= 40));

// 高低型態：高架、隧道、平面照標籤分開；高架下的地面比路面低，隧道上方有山；市區短橋當平面
const road = (list, kind = 'motorway') => buildTrip({ shape: list.concat(0).map((_, i) => [121.5 + i * .005, 25]), edges: list.map((x, i) => ({ ...edge, traversability: 'forward', road_class: kind, way_id: i + 1, begin_shape_index: i, end_shape_index: i + 1, ...x })), maneuvers: [], tags: { 4: { embankment: 'yes' } } });
const high = road([{ bridge: true }, {}, { tunnel: true }, {}]), mid = i => (high.forms[i].s + high.forms[i].end) / 2;
assert.deepEqual(high.forms.map(f => f.form), ['bridge', 'ground', 'tunnel', 'bank']); assert(high.open && high.lots.length === 0, '國道旁沒有街屋');
assert(groundAt(high, mid(0)).h < -10 && groundAt(high, mid(2)).h > 15 && groundAt(high, mid(3)).h < -4); assert.equal(formAt(high, mid(2)).form, 'tunnel');
assert(!road([{}, {}], 'primary').open, '一般市區路線不受影響');
// 土地利用顏色：阿里山與雪山是森林，不能判成農地
for (const [c, kind] of [[[58, 122, 42], 'forest'], [[44, 124, 10], 'forest'], [[198, 230, 150], 'farm'], [[158, 202, 255], 'water'], [[255, 244, 41], 'built'], [[230, 0, 0], 'open']]) assert.equal(landKind(...c), kind, '土地利用 ' + c);

// 民權東路三段（真實資料）：車道在哪一側增加、路緣要平順展開，不能突然多一塊
const mq = trips.mq, pocket = mq.spans.find(q => q.arrows?.[0] === '↰' && q.shift === 1);
assert.equal(pocket.grow, -1, '左轉專用道是左側多出來'); assert.equal(pocket.lane, pocket.prev.lane + 1, '左側多 1 線，車不動，編號加 1'); assert(!pocket.change); assert(says('mq', /左側多 1 線/));
assert(mq.crosses.flatMap(c => c.arms).filter(m => m.line).length > 20, '側向道路要用真實形狀');
for (const [id, t] of Object.entries(trips)) for (const q of t.spans) if (q.taper) {
  near(rightAt(q, q.s), q.prev.width, .01, id + ' 漸變起點'); near(rightAt(q, q.s + q.taper), q.width, .01, id + ' 漸變終點');
  for (let s = q.s; s < q.s + q.taper; s++) { assert(Math.abs(rightAt(q, s + 1) - rightAt(q, s)) < 1.2, `${id} ${Math.round(s)}m 路緣斷開`); for (let j = 1; j <= q.n; j++) assert(lineAt(q, j, s) >= lineAt(q, j - 1, s) - .01, id + ' 車道線交叉'); }
}
// 匝道：從右側匯入時右側多 1 線；接上主線時，主線在左側，車道編號要往後推
const ramp = (x, n) => buildTrip({ shape: [[121.5, 25], [121.505, 25], [121.51, 25]], edges: [0, 1].map(i => ({ ...edge, traversability: 'forward', road_class: 'motorway', way_id: i + 1, begin_shape_index: i, end_shape_index: i + 1, ...!i && { end_node: { intersecting_edges: [{ driveability: 'backward', road_class: 'motorway', ...x }] } } })), maneuvers: [], tags: { 1: { lanes: String(n[0]) }, 2: { lanes: String(n[1]) } } }).spans[1];
let on = ramp({ begin_heading: 285, use: 'ramp' }, [2, 3]); assert.deepEqual([on.shift, on.grow], [1, -1], '左後方匯入'); on = ramp({ begin_heading: 255, use: 'ramp' }, [2, 3]); assert.deepEqual([on.shift, on.grow], [0, 1], '右後方匯入');
// 方向燈與快進快退
const right = trips.p2, bend = right.turns.find(t => t.dir > 0); assert.deepEqual([bend.stop - 60, bend.stop - 20, bend.s, bend.s + 20].map(s => signalAt(right, s)), [0, 1, 1, 0], '右轉方向燈');
assert.equal(signalAt(trips.p1, trips.p1.turns[0].stop - 10), -1, '左轉方向燈');
near(skip(right, 200, 10), 300, 1, '快進 10 秒'); near(skip(right, skip(right, 400, 10), -10), 400, 3, '快進再快退'); assert.equal(skip(right, 5, -10), 0); assert.equal(skip(right, right.length - 3, 10), right.length);

// 不能撞：對向車不碰到示範車、不上圓環中央島；鏡頭一直在路面上方，不退進房子
for (const [id, t] of Object.entries(trips)) {
  const cars = Array.from({ length: 7 }, (_, i) => ({ lane: i % 2, at: null })), dice = random(99); let met = 0;
  for (let s = 0; s < t.length - 1; s += simSpeed(t, s) * .2) {
    const me = carPoint(t, s);
    for (const { p, show } of stepTraffic(t, cars, s, .2, dice)) if (show) { met++; assert(Math.hypot(p[0] - me[0], p[1] - me[1]) > 2.6, `${id} ${Math.round(s)}m 和對向車對撞`); assert(!t.islands.some(o => Math.hypot(p[0] - o.c[0], p[1] - o.c[1]) < o.r), id + ' 對向車開上中央島'); }
    const { eye } = chase(t, s, 14.5); assert(onRoute(t, eye, .5) || nearTrack(t, eye, 1), `${id} ${Math.round(s)}m 鏡頭離開路面`); assert(Math.hypot(eye[0] - me[0], eye[1] - me[1]) > 6.9, `${id} ${Math.round(s)}m 鏡頭太近`);
    assert(!t.islands.some(o => Math.hypot(me[0] - o.c[0], me[1] - o.c[1]) < o.r + 1), `${id} ${Math.round(s)}m 示範車開上中央島`);
  }
  if (t.length > 1500) assert(met > 0, id + ' 完全沒有對向車');
}

// 同向車與行人：隨機出現，不碰到示範車、彼此不重疊、不瞬移；行人只走在能走的地方，而且真的有在移動
const flowSeen = [];
for (const [id, t] of Object.entries(trips)) {
  const cars = Array.from({ length: 4 }, () => ({ at: null })), people = Array.from({ length: 18 }, () => ({ at: null })), dice = random(7), dt = .2; let was = [], old = [], v = 0, walked = 0, shown = false;
  for (let s = 0; s < Math.min(t.length - 1, 3000);) {
    v += Math.max(-.6, Math.min(.4, simSpeed(t, s) - v)); s += v * dt; const me = carPoint(t, s), n = carPoint(t, s + 1), l = Math.hypot(n[0] - me[0], n[1] - me[1]) || 1, at = `${id} ${Math.round(s)}m`;
    const now = stepFlow(t, cars, s, v, dt, dice), walk = stepWalkers(t, people, s, dt, dice), gap = (a, b) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]);
    now.forEach((c, i) => {
      if (!c.show) return; const x = [c.p[0] - me[0], c.p[1] - me[1]], along = Math.abs(x[0] * (n[0] - me[0]) + x[1] * (n[1] - me[1])) / l, side = Math.abs(x[0] * (n[1] - me[1]) - x[1] * (n[0] - me[0])) / l;
      assert(along > 5.2 || side > 2, `${at} 同向車碰到示範車`); assert(!was[i]?.show || gap(c, was[i]) < 6, `${at} 同向車瞬移`); now.forEach((o, j) => assert(j <= i || !o.show || gap(c, o) > 2.4, `${at} 同向車重疊`));
    });
    walk.forEach((w, i) => { if (!w.show) return; assert(walkAt(t, people[i].at, people[i].side, people[i].off) || old[i]?.show, at + ' 行人走到不能走的地方'); assert(!nearTrack(t, w.p, 1.6), at + ' 行人在示範車的路上'); if (old[i]?.show) { const d = gap(w, old[i]); assert(d < 1, at + ' 行人瞬移'); walked += d; } });
    if (now.some(c => c.show) !== shown) { shown = !shown; if (shown) flowSeen.push(s); } was = now; old = walk;
  }
  if (t.length > 1500) assert(walked > 300, id + ' 行人沒有在走');
}
const waits = flowSeen.slice(1).map((s, i) => s - flowSeen[i]).filter(d => d > 0); assert(waits.length > 5 && Math.max(...waits) > 2.5 * Math.min(...waits), '同向車出現的間隔不能固定');

// 同一條路轉彎不說「進」；直行上匝道也要提示。復北地下道 → 濱江街 → 國道 1 號的實際情況
const binjiang = buildTrip({ shape: [[121.5443, 25.0705], [121.5443, 25.0723], [121.5363, 25.0726], [121.5356, 25.0731], [121.5347, 25.0731], [121.5320, 25.0739]],
  edges: [['復北地下道'], ['濱江街'], ['濱江街'], ['濱江街'], ['圓山交流道']].map((names, i) => ({ ...edge, names, way_id: 90 + i, begin_shape_index: i, end_shape_index: i + 1, use: i === 4 ? 'ramp' : 'road' })),
  maneuvers: [{ type: 1, i: 0, name: '' }, { type: 15, i: 1, name: '濱江街' }, { type: 15, i: 3, name: '濱江街' }, { type: 17, i: 4, name: '國道1號' }] }), bend3 = binjiang.events.map(e => e.text);
assert.equal(bend3.filter(t => t.includes('左轉進濱江街')).length, 1, '濱江街只能轉進一次：' + bend3); assert(bend3.some(t => t.includes('左轉，繼續走濱江街'))); assert(bend3.some(t => t.includes('上匝道，往國道1號'))); assert.equal(binjiang.crosses.filter(c => c.name === '濱江街').length, 1, '濱江街的路名牌只立一次');

// 轉彎路名：後面會換段名時，中文路名只在 begin_street_names；真的沒有路名就留空白，不拿後面的路來充數
const online = globalThis.fetch, m4 = [[['忠孝東路四段', '5', '台5線'], ['5', '台5線']], [undefined, ['濱江街']], [['天祥街二段', '苗1'], ['苗1']], [undefined, undefined]];
globalThis.fetch = async url => Response.json(url.endsWith('/route') ? { trip: { legs: [{ shape: '', maneuvers: m4.map(([begin_street_names, street_names]) => ({ type: 15, begin_shape_index: 0, begin_street_names, street_names })) }] } } : { edges: [] });
assert.deepEqual((await fetchRoute({}, {})).maneuvers.map(m => m.name), ['忠孝東路四段', '濱江街', '天祥街二段', '']); globalThis.fetch = online;
assert(says('g0', /左轉進忠孝東路四段/)); assert(says('g1', /左轉進南大路/));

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
