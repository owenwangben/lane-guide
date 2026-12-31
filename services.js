// 對外服務：地址搜尋、路線、街道資料。都是免費公開服務，只在使用者按下規劃時呼叫。
const get = async (url, body, ms = 15000) => {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw Error(`${new URL(url).host} 回應 ${r.status}`);
  return r.json();
};

export const meters = (a, b) => Math.hypot((a.lon - b.lon) * 100800, (a.lat - b.lat) * 111195);

// 地址或地標 → 候選地點。OSM 沒有台灣門牌，所以先用 ArcGIS；失敗或沒有夠像的結果才用 OSM
export async function geocode(text, near) {
  try {
    const q = new URLSearchParams({ f: 'json', SingleLine: text, countryCode: 'TWN', langCode: 'ZH', maxLocations: 5, ...near && { location: `${near.lon.toFixed(3)},${near.lat.toFixed(3)}` } });
    const { candidates } = await get('https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?' + q);
    const found = (candidates ?? []).filter(c => c.score >= 80).map(c => ({ name: c.address.replace(/, \d+$/, ''), lon: c.location.x, lat: c.location.y }))
      .filter((c, i, all) => !all.slice(0, i).some(o => meters(o, c) < 60));   // 60 公尺內當作同一個地點
    // 唯一的結果在 50 公里外，又不是門牌：可能是別的縣市的同名地點，再查一次，列出來給人選
    if (near && found.length === 1 && !/\d/.test(text) && meters(near, found[0]) > 5e4) {
      const more = await places(text).catch(() => []);
      return [...more, ...found].filter((c, i, all) => !all.slice(0, i).some(o => meters(o, c) < 1000)).sort((a, b) => meters(near, a) - meters(near, b));
    }
    if (found.length) return found;
  } catch (e) { console.warn('ArcGIS', e); }
  return places(text);
}
async function places(text) {
  const q = new URLSearchParams({ format: 'jsonv2', q: text, countrycodes: 'tw', limit: 5, 'accept-language': 'zh-TW' });
  return (await get('https://nominatim.openstreetmap.org/search?' + q)).map(c => ({ name: c.display_name, lon: +c.lon, lat: +c.lat }));
}

function decode(t) {
  const out = []; let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, s = 0, b; do { b = t.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < t.length) { lat += next(); lon += next(); out.push([lon / 1e6, lat / 1e6]); }
  return out;
}

// 把目前位置接到路線最前面（重算時起點設在前方，中間這段要補上）
export function prepend(route, point) {
  route.shape.unshift(point); route.maneuvers.forEach(m => { if (m.i) m.i++; });
  route.edges.forEach((e, i) => { if (i) e.begin_shape_index++; e.end_shape_index++; });
  return route;
}

const VALHALLA = 'https://valhalla1.openstreetmap.de/';
const EDGE = ['names', 'way_id', 'lane_count', 'road_class', 'use', 'traversability', 'forward', 'roundabout', 'bridge', 'tunnel', 'begin_shape_index', 'end_shape_index', 'end_heading'];
const ATTRS = [...EDGE.map(a => 'edge.' + a), ...['begin_heading', 'driveability', 'road_class', 'use'].map(a => 'node.intersecting_edge.' + a)];
export async function fetchRoute(from, to) {
  const { trip } = await get(VALHALLA + 'route', JSON.stringify({ locations: [from, to].map(({ lon, lat, heading }) => ({ lon, lat, ...heading != null && { heading: (Math.round(heading) % 360 + 360) % 360, heading_tolerance: 60 } })), costing: 'auto' }));
  const { shape, maneuvers } = trip.legs[0];
  const { edges } = await get(VALHALLA + 'trace_attributes', JSON.stringify({ encoded_polyline: shape, costing: 'auto', shape_match: 'edge_walk', filters: { attributes: ATTRS, action: 'include' } }));
  // 轉進的路後面會換段名時，street_names 只剩整段共用的編號（5、台5線），剛轉進去的路名在 begin_street_names
  return { shape: decode(shape), edges, maneuvers: maneuvers.map(m => ({ type: m.type, i: m.begin_shape_index, name: [...m.begin_street_names ?? [], ...m.street_names ?? []].find(n => /[一-鿿]/.test(n) && !/^[台臺]\d/.test(n)) ?? '' })) };
}

// 國土利用現況圖（國土測繪中心，免申請）：圖磚顏色 → farm 農地、forest 樹林、water 水面與魚塭、built 建地與公共建築、open 道路、公園與其他
// 顏色是 2026-12 用全台 40 張圖磚逐色比對官方 9 個分類圖層得到的；沒列到的取最接近的顏色
const LAND = Object.entries({
  farm: 'abdc61 c6e696 63c03b 70864f 6b904b 4d6539 b9e17c', forest: '38a800 3a7a2a 2c7c0a 4aa225 4fbe0f 046c1f', water: '9ecaff a4d7f5 a6cdd5 7ad8fa 46d4ce 8affda',
  built: 'fff429 ffc23d e4b419 e43e6a d8053d c500ff a58144 828282 d18809 ba6849 ecc153 f2d421 cab21a e47942 eb6c5a da81ff ff9f29 e39eff 93a1e8 a18bf6 d165eb a4afe8 f9e0a5 d88d67 ebbaff 7b9994 94acb0',
  open: 'c0ae54 bc923e b0d326 c9ad89 9a8969 93ff2f acacf7 e9e984 cdcd5d f6abab e794a3 5f4c77 e60000 ff7878 ff14a5 a3708d c58298 815e82 e977d2 8151d4 d76d78 875777 b0579e af6278 a3263c 9c9c9c cccccc',
}).flatMap(([kind, list]) => list.split(' ').map(h => [kind, ...[0, 2, 4].map(k => parseInt(h.slice(k, k + 2), 16))]));
export function landKind(r, g, b) { let best = 'open', min = 1e9; for (const [kind, x, y, z] of LAND) { const e = (x - r) ** 2 + (y - g) ** 2 + (z - b) ** 2; if (e < min) { min = e; best = kind; } } return best; }
export async function landUse(points) {
  const n = 2 ** 16, tiles = new Map(), out = points.map(() => null); let miss = 0;
  points.forEach(([lon, lat], i) => { const X = (lon + 180) / 360 * n, Y = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n, x = Math.floor(X), y = Math.floor(Y), key = y + '/' + x; if (!tiles.has(key)) tiles.set(key, []); tiles.get(key).push([i, (Math.floor((Y - y) * 256) * 256 + Math.floor((X - x) * 256)) * 4]); });
  const load = key => new Promise(ok => { const i = new Image(), t = setTimeout(() => ok(null), 12000); i.crossOrigin = 'anonymous'; i.onload = () => { clearTimeout(t); const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); ok(g.getImageData(0, 0, 256, 256).data); }; i.onerror = () => { clearTimeout(t); ok(null); }; i.src = 'https://wmts.nlsc.gov.tw/wmts/LUIMAP/default/GoogleMapsCompatible/16/' + key; });
  const jobs = [...tiles];                                  // 同時最多 8 張，讀完就放掉；失敗超過 8 張就不再試
  await Promise.all(Array.from({ length: 8 }, async () => { for (let job; miss <= 8 && (job = jobs.shift());) { const d = await load(job[0]); if (!d) miss++; else for (const [i, k] of job[1]) out[i] = d[k + 3] < 128 ? 'open' : landKind(d[k], d[k + 1], d[k + 2]); } }));
  return out;
}

// 路上每條 way 的標籤（車道數、箭頭）和沿路 40 公尺內有名字的店家
export async function fetchStreet({ shape, edges }) {
  const step = Math.max(1, Math.ceil(shape.length / 120)), line = shape.filter((_, i) => i % step === 0 || i === shape.length - 1);
  const ids = [...new Set(edges.map(e => e.way_id))];
  const q = `[out:json][timeout:20];way(id:${ids})->.r;.r out tags;node(w.r)->.n;way(bn.n)[highway~"^((motorway|trunk|primary|secondary|tertiary)(_link)?|unclassified|residential|living_street)$"]->.b;(way.b; - way.r;);out tags geom qt 900;way(around:32,${line.map(p => p[1].toFixed(5) + ',' + p[0].toFixed(5))})[building]["building:levels"];out tags center qt 600;node(around:40,${line.map(p => p[1].toFixed(5) + ',' + p[0].toFixed(5))})[name][~"^(shop|amenity|office|craft|healthcare|tourism)$"~"."];out qt 600;`;
  const { elements } = await get('https://overpass-api.de/api/interpreter', new URLSearchParams({ data: q }), 25000);
  return {
    tags: Object.fromEntries(elements.filter(e => e.type === 'way' && !e.geometry && !e.center).map(e => [e.id, e.tags])),
    // 接上路線的真實道路形狀，和有登記樓層的建物
    sides: elements.filter(e => e.geometry).map(({ geometry, tags: t }) => ({ g: geometry.map(p => [p.lon, p.lat]), oneway: t.oneway === '-1' ? -1 : t.oneway === 'yes' || /^motorway/.test(t.highway) || t.junction === 'roundabout' ? 1 : 0, lanes: +t.lanes || (t.oneway === 'yes' || /_link$/.test(t.highway) ? 1 : 2), link: /_link$/.test(t.highway) })),
    levels: elements.filter(e => e.center && +e.tags['building:levels'] > 0).map(({ center, tags: t }) => ({ ...center, n: +t['building:levels'] })),
    pois: elements.filter(e => e.type === 'node').map(({ lon, lat, tags: t }) => ({ lon, lat, name: t.name, kind: t.shop ?? t.amenity ?? t.healthcare ?? t.tourism ?? t.craft ?? 'office' })),
  };
}
