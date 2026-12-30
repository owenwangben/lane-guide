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
    if (found.length) return found;
  } catch (e) { console.warn('ArcGIS', e); }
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
const EDGE = ['names', 'way_id', 'lane_count', 'road_class', 'use', 'traversability', 'forward', 'roundabout', 'begin_shape_index', 'end_shape_index', 'end_heading'];
const ATTRS = [...EDGE.map(a => 'edge.' + a), ...['begin_heading', 'driveability', 'road_class', 'use'].map(a => 'node.intersecting_edge.' + a)];
export async function fetchRoute(from, to) {
  const { trip } = await get(VALHALLA + 'route', JSON.stringify({ locations: [from, to].map(({ lon, lat, heading }) => ({ lon, lat, ...heading != null && { heading: (Math.round(heading) % 360 + 360) % 360, heading_tolerance: 60 } })), costing: 'auto' }));
  const { shape, maneuvers } = trip.legs[0];
  const { edges } = await get(VALHALLA + 'trace_attributes', JSON.stringify({ encoded_polyline: shape, costing: 'auto', shape_match: 'edge_walk', filters: { attributes: ATTRS, action: 'include' } }));
  return { shape: decode(shape), edges, maneuvers: maneuvers.map(m => ({ type: m.type, i: m.begin_shape_index, name: m.street_names?.find(n => /[一-鿿]/.test(n) && !/^[台臺]\d/.test(n)) ?? '' })) };
}

// 路上每條 way 的標籤（車道數、箭頭）和沿路 40 公尺內有名字的店家
export async function fetchStreet({ shape, edges }) {
  const step = Math.max(1, Math.ceil(shape.length / 120)), line = shape.filter((_, i) => i % step === 0 || i === shape.length - 1);
  const ids = [...new Set(edges.map(e => e.way_id))];
  const q = `[out:json][timeout:20];way(id:${ids});out tags;node(around:40,${line.map(p => p[1].toFixed(5) + ',' + p[0].toFixed(5))})[name][~"^(shop|amenity|office|craft|healthcare|tourism)$"~"."];out qt 600;`;
  const { elements } = await get('https://overpass-api.de/api/interpreter', new URLSearchParams({ data: q }), 25000);
  return {
    tags: Object.fromEntries(elements.filter(e => e.type === 'way').map(e => [e.id, e.tags])),
    pois: elements.filter(e => e.type === 'node').map(({ lon, lat, tags: t }) => ({ lon, lat, name: t.name, kind: t.shop ?? t.amenity ?? t.healthcare ?? t.tourism ?? t.craft ?? 'office' })),
  };
}
