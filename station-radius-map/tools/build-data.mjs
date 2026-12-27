// 駅データ(data.js)の作り直し用。
// 使い方: node build-data.mjs <N02駅GeoJSON> <OSM路線JSON(Overpass)> <都道府県GeoJSON> <出力先data.js>
import fs from 'node:fs';
import THROUGH from './through.mjs';
const [stF, osmF, prefF, out] = process.argv.slice(2);
const J = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const dist = (a, b) => { const k = Math.PI / 180, x = (b[1] - a[1]) * k * Math.cos((a[0] + b[0]) / 2 * k), y = (b[0] - a[0]) * k; return Math.hypot(x, y) * 6371008.8; };
const WALK_M = +(process.env.WALK_M ?? 200);
const norm = s => s.normalize('NFKC').replace(/[(〈<\[【].*$/, '').replace(/[\s・]/g, '').replace(/駅$/, '').replace(/[ヶケがガ]/g, 'ケ').replace(/[ッツっ]/g, 'ツ');

// 駅: グループコードでまとめ、同名で500m以内のものは1駅にする
const groups = new Map();
for (const f of J(stF).features) {
  const p = f.properties, c = f.geometry.coordinates;
  if (!groups.has(p.N02_005g)) groups.set(p.N02_005g, { name: p.N02_005, pts: [], edge: [], lines: new Set(), local: new Set() });
  const g = groups.get(p.N02_005g), line = p.N02_004 + '\t' + p.N02_003;
  g.pts.push([c.reduce((s, q) => s + q[1], 0) / c.length, c.reduce((s, q) => s + q[0], 0) / c.length]);
  g.edge.push(...c.map(q => [q[1], q[0]]));
  g.lines.add(line); if (p.N02_002 !== '1') g.local.add(line);
}
const byName = new Map(), st = [];
for (const g of groups.values()) {
  g.pos = [0, 1].map(i => g.pts.reduce((s, q) => s + q[i], 0) / g.pts.length);
  const same = (byName.get(g.name) ?? []).find(o => dist(o.pos, g.pos) < 500);
  if (same) { same.edge.push(...g.edge); g.lines.forEach(l => same.lines.add(l)); g.local.forEach(l => same.local.add(l)); continue; }
  g.id = st.length; g.key = norm(g.name); st.push(g);
  byName.set(g.name, [...(byName.get(g.name) ?? []), g]);
}

// 近くの駅を引くための格子
const cell = p => [Math.floor(p[0] * 100), Math.floor(p[1] * 100)], grid = new Map();
for (const s of st) { const k = cell(s.pos).join(); grid.set(k, [...(grid.get(k) ?? []), s]); }
const near = (p, r) => { const [a, b] = cell(p), o = []; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of grid.get((a + i) + ',' + (b + j)) ?? []) { const d = dist(p, s.pos); if (d <= r) o.push([d, s]); } return o.sort((x, y) => x[0] - y[0]); };

// 同名駅には都道府県を付ける(乗換案内で駅を取り違えないため)
const prefs = J(prefF).features.map(f => { const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates; return { n: f.properties.nam_ja, rings: polys.map(p => { let b = [999, 999, -999, -999]; for (const [x, y] of p[0]) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; return { r: p[0], b }; }) }; });
const inside = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const prefOf = ([y, x]) => prefs.find(p => p.rings.some(({ r, b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inside(x, y, r)))?.n ?? '';
for (const l of byName.values()) if (l.length > 1) for (const s of l) s.pref = prefOf(s.pos);

// 運行系統: OSMの列車系統(有料特急・新幹線は除く)
const els = J(osmF).elements, nodes = new Map(els.filter(e => e.type === 'node').map(e => [e.id, e]));
const paid = /^特急|近鉄特急|スカイライナー|シテイ|成田エクスプレス|SKY|TJライナー|拝島ライナー|新幹線/;
// 列車名だけで登録されている有料特急・新幹線
const paidName = /^(JR)?(スーパー)?(ひたち|おき|はまかぜ|こだま|こうのとり|はやぶさ|つばさ|あずさ|ゆふ|はくたか|しおかぜ|しなの|ひだ|やまびこ|踊り子|南風|うずしお|つがる|ふじかわ|はやて|のぞみ|つばめ|しおさい|あさま|こまち|剣山|ハウステンボス|かもめ|きぬがわ|S-Train|みずほ|つるぎ|みどり|ふじさん|かがやき|しらさぎ|日光|とき|ことぶき|いなば|小江戸|まいづる|きのさき|なすの|たにがわ|さざなみ|えのしま|アテルイ|さがみ|はこね|サンダーバード|ちちぶ|ソニック)(列車|\d+号)?$/;
// 系統名から行き先・上下などの表記を取り除く
const cleanName = raw => {
  let n = raw.normalize('NFKC').replace(/^Subway /, '').replace(/^東京地下鉄の直通運転 - /, '').replace(/\s*[-=.]*[>⇒→⇔↔]+\s*/g, '→').replace(/\s*:.*$/, '');
  n = n.replace(/\s*\((?=.*(→|行|回り|上り|下り|[A-Z]+\d)).*$/, '').replace(/(上り|下り)$/, '');
  if ((n.match(/\(/g) ?? []).length !== (n.match(/\)/g) ?? []).length) n = n.replace(/\s*\([^)]*$/, '').replace(/\)+$/, '');
  return n.replace(/→/g, '〜').trim() || '列車';
};
let miss = 0, hit = 0; const pats = new Map();
const add = (n, ids) => { const u = [...new Set(ids)].sort((a, b) => a - b); if (u.length > 1) pats.set(n + '|' + u, [n, u]); };
for (const r of els) {
  if (r.type !== 'relation' || paid.test(r.tags.name ?? '')) continue;
  const ids = [];
  for (const m of r.members) {
    if (m.type !== 'node' || m.role.startsWith('platform')) continue;
    const n = nodes.get(m.ref); if (!n) continue;
    const c = near([n.lat, n.lon], 800), k = norm(n.tags?.['name:ja'] ?? n.tags?.name ?? '');
    const s = k ? c.find(([, s]) => s.key === k) ?? c.find(([, s]) => s.key.includes(k) || k.includes(s.key)) ?? c.find(([d]) => d < 150) : c.find(([d]) => d < 200);
    if (s) { ids.push(s[1].id); hit++; } else miss++;
  }
  const n = cleanName(r.tags['name:ja'] ?? r.tags.name ?? r.tags.ref ?? '列車');
  if (!paidName.test(n)) add(/^(Train.*|[A-Z])$/.test(n) ? '列車' : n, ids);
}
// 同じ名前でほかに丸ごと含まれるものは省く
let P = [...pats.values()].sort((a, b) => b[1].length - a[1].length); const keep = [];
for (const p of P) if (!keep.some(k => k[0] === p[0] && p[1].every(i => k[1].includes(i)))) keep.push(p);
// OSMで駅がそろわない路線は、国のデータの路線で補う
const L = new Map(); for (const s of st) for (const l of s.local) L.set(l, [...(L.get(l) ?? []), s.id]);
const osmSets = keep.map(p => new Set(p[1])); let filled = 0;
for (const [l, ids] of L) {
  const cov = new Set(); for (const s of osmSets) { const x = ids.filter(i => s.has(i)); if (x.length > 1) x.forEach(i => cov.add(i)); }
  if (cov.size < ids.length && ids.length > 1) { keep.push([l.split('\t')[1], ids]); filled++; }
}
// 直通運転の一覧(through.mjs)を足す
for (const [n, ...segs] of THROUGH) {
  const ids = segs.flatMap(seg => {
    const [l, cond] = seg.split('@'), all = L.get(l.replace('/', '\t'));
    if (!all) throw Error('路線がない: ' + seg);
    return all.filter(i => (cond ? cond.split('&') : []).every(c => {
      if (c[0] === '=') { const names = c.slice(1).split(',').map(norm); return names.includes(st[i].key); }
      const ref = all.map(j => st[j]).find(x => x.key === norm(c.slice(1))); if (!ref) throw Error('駅がない: ' + seg + c);
      if (c[0] === '!') return i !== ref.id;
      const [k, sign] = { N: [0, 1], S: [0, -1], E: [1, 1], W: [1, -1] }[c[0]];
      return (st[i].pos[k] - ref.pos[k]) * sign >= 0;
    }));
  });
  keep.push([n, [...new Set(ids)]]);
}
const walk = []; // 徒歩での乗り換え: ホームの端どうしがWALK_M以内
for (const s of st) for (const [, t] of near(s.pos, 1000)) if (t.id > s.id && Math.min(...s.edge.flatMap(a => t.edge.map(b => dist(a, b)))) <= WALK_M) walk.push([s.id, t.id]);
const lines = [...new Set(st.flatMap(s => [...s.lines]))], li = new Map(lines.map((l, i) => [l, i]));
const data = { lines: lines.map(l => l.split('\t')), stations: st.map(s => [s.name, +s.pos[0].toFixed(5), +s.pos[1].toFixed(5), [...s.lines].map(l => li.get(l)), s.pref ?? '']), patterns: keep, walk };
fs.writeFileSync(out, 'window.STATION_DATA=' + JSON.stringify(data) + ';\n');
const served = new Set(keep.flatMap(p => p[1]));
console.log({ 駅: st.length, 系統: keep.length, 国データで補った路線: filled, 停車駅一致: hit, 不一致: miss, 徒歩: walk.length, 系統なしの駅: st.filter(s => !served.has(s.id)).length, 同名で県不明: st.filter(s => s.pref === '').length, KB: Math.round(fs.statSync(out).size / 1024) });
