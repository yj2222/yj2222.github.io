(() => {
  const D = window.STATION_DATA, $ = id => document.getElementById(id);
  const ST = D.stations.map(([name, lat, lng, lines, pref], id) => ({ id, name, lat, lng, lines, pref, pats: [], walk: [] }));
  D.patterns.forEach(([, ids], p) => ids.forEach(i => ST[i].pats.push(p)));
  D.walk.forEach(([a, b]) => { ST[a].walk.push(b); ST[b].walk.push(a); });
  const label = s => s.pref ? `${s.name}(${s.pref})` : s.name;

  const saved = (() => { try { return JSON.parse(localStorage.getItem('station-radius-map')) || {}; } catch { return {}; } })();
  const S = Object.assign({ lat: 35.68124, lng: 139.76712, radius: 3, pins: true, mode: 'all', counts: [0, 1, 2, 3], names: true, base: null, dir: 'to' }, saved);
  const save = () => { try { localStorage.setItem('station-radius-map', JSON.stringify(S)); } catch { /* 保存できなくても動く */ } };

  // ---- 距離と乗り換え回数 ----
  const meters = (a, b) => L.CRS.Earth.distance(a, b);
  const nearest = () => ST.reduce((m, s) => { const d = meters(S, s); return d < m[0] ? [d, s] : m; }, [Infinity, null])[1];
  const baseStation = () => (S.base !== null && ST[S.base]) || nearest();
  let routeCache = { id: -1 };
  // 基準の駅から、乗り換え回数が少ない順に全国の駅へ広げる
  function routes(from) {
    if (routeCache.id === from) return routeCache.via;
    const via = new Map([[from, { n: 0, cost: 0 }]]), used = new Set();
    const far = (a, b) => Math.hypot(ST[a].lat - ST[b].lat, (ST[a].lng - ST[b].lng) * .82);
    // 徒歩で移れる駅も乗り場に加える（歩く分は距離を3倍に数える）
    const withWalk = ids => ids.flatMap(i => [{ at: i, prev: i, cost: via.get(i).cost }, ...ST[i].walk.map(w => ({ at: w, prev: i, cost: via.get(i).cost + far(i, w) * 3 }))]);
    let front = withWalk([from]);
    for (let n = 0; front.length; n++) {
      const boards = new Map(), got = new Map();
      for (const f of front) for (const p of ST[f.at].pats) if (!used.has(p)) boards.has(p) ? boards.get(p).push(f) : boards.set(p, [f]);
      for (const [p, fs] of boards) {
        used.add(p);
        for (const i of D.patterns[p][1]) {
          if (via.has(i)) continue;
          // 回数が同じなら、移動距離の短い乗り換え方を選ぶ
          for (const f of fs) { const cost = f.cost + far(f.at, i); if (!(got.get(i)?.cost <= cost)) got.set(i, { n, p, board: f.at, prev: f.prev, cost }); }
        }
      }
      got.forEach((v, i) => via.set(i, v));
      front = withWalk([...got.keys()]);
    }
    routeCache = { id: from, via };
    return via;
  }
  function pathText(via, id, from) {
    const legs = [];
    for (let i = id; i !== from;) { const v = via.get(i); legs.unshift({ line: D.patterns[v.p][0], a: v.board, b: i, walk: v.prev !== v.board ? v.prev : null }); i = v.prev; }
    if (S.dir === 'to') return legs.reverse().map(l => `${ST[l.b].name} →（${l.line}）→ ${ST[l.a].name}` + (l.walk !== null ? ` → 徒歩 → ${ST[l.walk].name}` : ''));
    return legs.map(l => (l.walk !== null ? `${ST[l.walk].name} → 徒歩 → ` : '') + `${ST[l.a].name} →（${l.line}）→ ${ST[l.b].name}`);
  }
  const query = s => label(s).replace(/[〈<].*?[〉>]/g, '');
  function transitUrl(s, base) {
    const [a, b] = S.dir === 'to' ? [s, base] : [base, s];
    return 'https://transit.yahoo.co.jp/search/result?' + new URLSearchParams({ from: query(a), to: query(b) });
  }

  // ---- 地図 ----
  const map = L.map('map', { zoomControl: false }).setView([S.lat, S.lng], 13);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false, position: 'topleft' }).addTo(map);
  const gsi = (id, maxNativeZoom) => L.tileLayer(`https://cyberjapandata.gsi.go.jp/xyz/${id}/{z}/{x}/{y}.${id === 'seamlessphoto' ? 'jpg' : 'png'}`, { minZoom: 5, maxZoom: 18, maxNativeZoom, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">地理院タイル</a>｜駅: 国土数値情報（国土交通省）を加工｜運行系統: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
  const pale = gsi('pale', 18).addTo(map);
  L.control.layers({ '淡い地図': pale, '標準地図': gsi('std', 18), '航空写真': gsi('seamlessphoto', 18) }, null, { position: 'topright' }).addTo(map);
  const circle = L.circle([S.lat, S.lng], { radius: S.radius * 1000, color: '#dc2626', weight: 2, fillOpacity: .06, interactive: false }).addTo(map);
  const center = L.marker([S.lat, S.lng], { draggable: true, zIndexOffset: 5000, title: '中心（動かせます）', icon: L.divIcon({ className: 'center-dot', iconSize: [20, 20] }) }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  let markers = new Map(), shown = [];

  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const cls = n => n === undefined ? 'cx' : 'c' + Math.min(n, 3);
  const nText = n => n === undefined ? '不明' : n === 0 ? '乗り換えなし' : `乗り換え${n}回`;
  const link = (s, base, text, className = '') => el('a', { href: transitUrl(s, base), target: '_blank', rel: 'noopener', textContent: text, className });

  function popup({ s, d, n }) {
    const base = baseStation(), via = routes(base.id), box = el('div', { className: 'pop' });
    box.append(el('b', { textContent: s.name }), el('p', { textContent: `中心から ${(d / 1000).toFixed(2)}km` }));
    box.append(el('p', { textContent: [...new Set(s.lines.map(i => D.lines[i].join(' ')))].join('、') }));
    if (s === base) { box.append(el('p', { textContent: '基準の駅です' })); return box; }
    box.append(el('span', { className: 'badge ' + cls(n), style: 'margin:0', textContent: nText(n) }));
    if (n !== undefined) pathText(via, s.id, base.id).forEach(t => box.append(el('p', { textContent: t })));
    const copy = el('button', { type: 'button', className: 'copy', textContent: 'URLをコピー' });
    copy.onclick = async () => {
      const url = transitUrl(s, base);
      try { await navigator.clipboard.writeText(url); }
      catch { const t = el('textarea', { value: url }); document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
      copy.textContent = 'コピーしました';
    };
    const open = link(s, base, '乗換案内を開く', 'open'); open.style.color = '#fff';
    box.append(el('div', { className: 'row' }, open, copy));
    const setBase = el('button', { type: 'button', className: 'copy', textContent: 'この駅を基準にする' });
    setBase.onclick = () => { S.base = s.id; map.closePopup(); draw(); };
    box.append(el('div', { className: 'row' }, setBase));
    return box;
  }

  function draw() {
    const base = baseStation(), via = routes(base.id), filter = S.mode === 'transfer';
    circle.setLatLng([S.lat, S.lng]).setRadius(S.radius * 1000); center.setLatLng([S.lat, S.lng]);
    const inside = ST.map(s => ({ s, d: meters(S, s), n: via.get(s.id)?.n })).filter(x => x.d <= S.radius * 1000).sort((a, b) => a.d - b.d);
    shown = !S.pins ? [] : filter ? inside.filter(x => x.s !== base && x.n !== undefined && S.counts.includes(Math.min(x.n, 3))) : inside;

    layer.clearLayers(); markers = new Map();
    for (const x of shown) {
      const t = filter ? x.n : '';
      const m = L.marker([x.s.lat, x.s.lng], { title: x.s.name, icon: L.divIcon({ className: 'pin ' + (filter ? cls(x.n) : 'plain'), iconSize: [24, 32], iconAnchor: [12, 31], popupAnchor: [0, -28], html: `<svg width="24" height="32" viewBox="0 0 24 32"><path d="M12 31C10 25 1.5 19 1.5 11.500a10.500 10.500 0 0 1 21 0C22.500 19 14 25 12 31Z"/>${filter ? `<text x="12" y="16">${t}</text>` : '<circle cx="12" cy="11.500" r="4" fill="#fff"/>'}</svg>${S.names ? `<span class="name">${x.s.name}</span>` : ''}` }) });
      m.bindPopup(() => popup(x), { maxWidth: Math.min(300, map.getSize().x - 120), autoPanPaddingTopLeft: [10, 10], autoPanPaddingBottomRight: [60, 10] });
      m.addTo(layer); markers.set(x.s.id, m);
    }
    fitNames();

    $('count').textContent = S.pins ? `ピンの駅 ${shown.length}件（円の中は${inside.length}駅）` : `円の中は${inside.length}駅（ピンは非表示）`;
    $('list').replaceChildren(...shown.map(x => {
      const b = el('button', { type: 'button', textContent: x.s.name });
      if (filter) b.append(el('span', { className: 'badge ' + cls(x.n), textContent: x.n === 0 ? 'なし' : x.n + '回' }));
      b.onclick = () => { map.panTo([x.s.lat, x.s.lng]); markers.get(x.s.id).openPopup(); };
      return el('li', {}, b, el('span', { className: 'km', textContent: (x.d / 1000).toFixed(1) + 'km' }), x.s === base ? el('span', { className: 'km', textContent: '基準' }) : link(x.s, base, '乗換案内'));
    }));
    $('base').value = label(base);
    $('baseNote').textContent = S.base === null ? '中心にいちばん近い駅を自動で使っています。' : '指定した駅です。空欄で「変更」を押すと、いちばん近い駅に戻ります。';
    $('radius').value = S.radius; $('radiusRange').value = S.radius;
    $('pinOptions').hidden = !S.pins; $('transferBox').hidden = !filter;
    save();
  }
  // 駅名が重なるところは、中心に近い駅を優先して残りを隠す
  function fitNames() {
    const put = [];
    for (const x of shown) {
      const e = markers.get(x.s.id)?.getElement()?.querySelector('.name'); if (!e) continue;
      const p = map.latLngToLayerPoint([x.s.lat, x.s.lng]), w = x.s.name.length * 6.5 + 5, r = [p.x - w, p.y, p.x + w, p.y + 22];
      const hit = put.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
      e.style.visibility = hit ? 'hidden' : ''; if (!hit) put.push(r);
    }
  }
  map.on('zoomend', fitNames);
  const fit = () => map.invalidateSize({ pan: false }).fitBounds(L.latLng(S.lat, S.lng).toBounds(S.radius * 2000), { padding: [10, 10] });
  const move = (lat, lng) => { S.lat = lat; S.lng = lng; map.closePopup(); draw(); };

  // ---- 操作 ----
  map.on('click', e => { const p = e.latlng.wrap(); move(p.lat, p.lng); });
  center.on('drag', e => circle.setLatLng(e.latlng));
  center.on('dragend', () => { const p = center.getLatLng(); move(p.lat, p.lng); });

  let seq = 0;
  $('searchForm').onsubmit = async e => {
    e.preventDefault();
    const q = $('search').value.trim(), box = $('results'), my = ++seq; if (!q) { box.hidden = true; return; }
    const pick = (text, lat, lng) => { const b = el('button', { type: 'button', textContent: text }); b.onclick = () => { box.hidden = true; move(lat, lng); fit(); }; return el('li', {}, b); };
    const k = q.replace(/駅$/, ''), hits = ST.filter(s => s.name.includes(k) || label(s) === k).sort((a, b) => a.name.length - b.name.length).slice(0, 8);
    const rows = hits.map(s => pick(label(s) + '駅', s.lat, s.lng)), wait = el('li', { className: 'msg', textContent: '住所を検索中…' });
    box.hidden = false; box.replaceChildren(...rows, wait);
    try {
      const r = await fetch('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(q)); if (!r.ok) throw 0;
      const j = await r.json(); if (my !== seq) return;
      wait.remove(); box.append(...j.slice(0, 8).map(a => pick(a.properties.title, a.geometry.coordinates[1], a.geometry.coordinates[0])));
      if (!box.children.length) box.append(el('li', { className: 'msg', textContent: '見つかりません。駅名か住所で検索してください。' }));
    } catch { if (my === seq) wait.textContent = '住所検索につながりません。'; }
  };
  const setRadius = v => { v = +v; if (!(v > 0)) { $('radius').value = S.radius; return; } S.radius = Math.min(30, Math.max(.1, v)); draw(); fit(); };
  $('radiusRange').oninput = e => { $('radius').value = e.target.value; circle.setRadius(e.target.value * 1000); };
  $('radiusRange').onchange = $('radius').onchange = e => setRadius(e.target.value);
  $('pins').checked = S.pins; $('pins').onchange = e => { S.pins = e.target.checked; draw(); };
  $('names').checked = S.names; $('names').onchange = e => { S.names = e.target.checked; draw(); };
  for (const r of document.getElementsByName('mode')) { r.checked = r.value === S.mode; r.onchange = () => { S.mode = r.value; draw(); }; }
  for (const r of document.getElementsByName('dir')) { r.checked = r.value === S.dir; r.onchange = () => { S.dir = r.value; map.closePopup(); draw(); }; }
  const cs = [...document.getElementsByName('count')];
  for (const c of cs) { c.checked = S.counts.includes(+c.value); c.onchange = () => { S.counts = cs.filter(x => x.checked).map(x => +x.value); draw(); }; }
  $('stationNames').append(...ST.map(s => el('option', { value: label(s) })));
  $('base').onfocus = e => e.target.select();
  $('baseForm').onsubmit = e => {
    e.preventDefault();
    const q = $('base').value.trim().replace(/駅$/, '');
    if (!q) { S.base = null; return draw(); }
    // 同名駅は中心に近いほうを使う
    const m = ST.filter(s => label(s) === q || s.name === q).sort((a, b) => meters(S, a) - meters(S, b))[0];
    if (!m) { $('baseNote').textContent = `「${q}」という駅が見つかりません。候補から選んでください。`; return; }
    S.base = m.id; map.closePopup(); draw();
  };

  draw(); fit();
})();
