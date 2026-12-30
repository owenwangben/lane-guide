// 執行：node check.mjs
import assert from 'node:assert/strict';
import { LINE, SEG, CROSS, ROUTES, carPos, goalLane, inCross, project, readFix, roadWidth, segAt } from './lane.js';

const need = { '-1': '↰', 0: '↑', 1: '↱' };
for (const r of ROUTES) {
  for (let s = 20; s < r.at; s++) {
    const lane = goalLane(r, s), seg = segAt(s), pos = carPos(r, s);
    const changing = r.plan.some(([from, , len]) => from && s >= from && s < from + len);
    assert(pos > 0.4 && (inCross(s) || pos < roadWidth(s) - 0.4), `${r.name} ${s}m 超出路面`);
    if (inCross(s) || changing) continue;
    assert(lane <= seg.n, `${r.name} ${s}m 沒有第 ${lane} 車道`);
    // 這個路口要轉彎就要有轉彎箭頭，否則要有直行箭頭
    const stop = CROSS.find(c => c[0] > s)?.[0] ?? r.at;
    const move = r.at >= stop && r.at < CROSS.find(c => c[0] === stop)[1] ? r.turn : 0;
    assert(seg.arrows[lane - 1].includes(need[move]), `${r.name} ${s}m 第 ${lane} 車道不能 ${need[move]}`);
  }
  for (const [from, , len] of r.plan.slice(1))   // 路口前 20 公尺是實線，不能換車道
    if (!inCross(from)) assert(!CROSS.some(c => from < c[0] && from + len > c[0] - 20), `${r.name} 在實線區換車道`);
  assert(r.events.every((e, i) => !i || e[0] > r.events[i - 1][0]), `${r.name} 提示順序錯誤`);
}
for (const q of SEG) assert.equal(q.arrows.length, q.n);

// GPS：線上的點誤差 < 1 公尺；偏 10 公尺仍可用；反向、太遠、誤差太大要擋
const [lon, lat] = LINE[30], on = project(lon, lat);
assert(on.d < 0.1);
const fix = { longitude: lon, latitude: lat + 10 / 111195, accuracy: 8, heading: 85, speed: 10 };
assert(Math.abs(readFix(fix).s - on.s) < 2);
assert.match(readFix({ ...fix, heading: 265 }).problem, /往西/);
assert.equal(readFix({ ...fix, heading: 265, speed: 0 }).problem, undefined);
assert.match(readFix({ ...fix, latitude: lat + 0.01 }).problem, /不在路線上/);
assert.match(readFix({ ...fix, accuracy: 120 }).problem, /誤差/);
console.log('全部通過');
