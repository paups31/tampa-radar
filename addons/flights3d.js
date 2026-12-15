/* Add-on: live flights inside the 3D storm clouds view (addons/storm3d.js).
 * Every aircraft the community ADS-B network hears near the view, drawn at its true height on the same stretched
 * height scale as the clouds, so you can see which storms planes are flying over, around or through.
 *   Data: adsb.fi open data (community ADS-B / MLAT receivers; fallback adsb.lol, ODbL), relayed and shared by the
 *         WeatherBoy flight relay (relay/flights-worker.js on Cloudflare), refreshed every 10 s.
 *         Routes: adsbdb.com callsign schedules, checked against the plane's actual direction before use.
 *   Accuracy: GPS altitude (corrected to sea level) when the plane reports it, else pressure altitude; positions are
 *         moved forward from each report by speed, track and turn rate for at most 60 s, and each plane shows how
 *         old its last position is. Path ahead = where the plane gets if it keeps its current speed, turn and climb.
 * Options (side panel): show flights, path ahead (off / 5 / 10 / 15 min), line to destination, trail, labels,
 * height lines, planes on the ground, filter. Tap a plane for details, its route and "Follow".
 */
'use strict';
(() => {
  const S = window.Storm3D;
  if (!S) return;
  // Address of the deployed Cloudflare relay. A test relay can be set with localStorage 'flights3d.relay'.
  const DEFAULT_RELAY = 'https://weatherboy-flights.logansroe.workers.dev';
  const RELAY = (() => { try { return localStorage.getItem('flights3d.relay') || DEFAULT_RELAY; } catch { return DEFAULT_RELAY; } })().replace(/\/$/, '');
  const REFRESH_MS = 10e3, MAX_DR_S = 60, DROP_S = 90, STALE_S = 30;
  const GEOID_FT = 90;          // Florida: WGS84 ellipsoid is ~27 m above sea level, so GPS (ellipsoid) altitude + 90 ft = height above sea level
  const KT = 0.514444;          // m/s per knot
  const KEY = 'flights3d.v1', RKEY = 'flights3d.routes.v1';
  let prefs = { on: true, ahead: 10, dest: true, trail: true, labels: true, stems: true, gnd: false, filter: 'all' };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* ignore */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ } };

  const ALT_STOPS = [[0, [120, 230, 120]], [5000, [200, 240, 90]], [10000, [255, 225, 60]], [20000, [255, 150, 40]], [30000, [255, 90, 150]], [40000, [190, 110, 255]]];
  function altColor(ft) {
    if (ft <= 0) return ALT_STOPS[0][1];
    for (let i = 1; i < ALT_STOPS.length; i++) if (ft <= ALT_STOPS[i][0]) {
      const [a0, c0] = ALT_STOPS[i - 1], [a1, c1] = ALT_STOPS[i], t = (ft - a0) / (a1 - a0);
      return c0.map((v, k) => Math.round(v + (c1[k] - v) * t));
    }
    return ALT_STOPS[ALT_STOPS.length - 1][1];
  }
  const ICON = { url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><path fill="#fff" d="M32 2c2.2 0 3.6 2.4 3.6 5.2V24l22.4 13v6L35.6 36v14.4l7.2 5.2V60L32 57l-10.8 3v-4.4l7.2-5.2V36L6 43v-6l22.4-13V7.2C28.4 4.4 29.8 2 32 2z"/></svg>'),
    width: 64, height: 64, mask: true };
  const COS = d => Math.cos(d * Math.PI / 180);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = n => Math.round(n).toLocaleString('en-US');
  const nmBetween = (la1, lo1, la2, lo2) => {
    const r = Math.PI / 180, a = Math.sin((la2 - la1) * r / 2) ** 2 + COS(la1) * COS(la2) * Math.sin((lo2 - lo1) * r / 2) ** 2;
    return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(a)));
  };
  const bearing = (la1, lo1, la2, lo2) => {
    const r = Math.PI / 180, y = Math.sin((lo2 - lo1) * r) * COS(la2);
    const x = COS(la1) * Math.sin(la2 * r) - Math.sin(la1 * r) * COS(la2) * Math.cos((lo2 - lo1) * r);
    return (Math.atan2(y, x) / r + 360) % 360;
  };
  const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  // Move a point dist metres along a heading (small steps; fine for the distances used here).
  const move = (lat, lon, hdg, m) => [lat + (m * Math.cos(hdg * Math.PI / 180)) / 111320, lon + (m * Math.sin(hdg * Math.PI / 180)) / (111320 * COS(lat))];
  const isAirline = cs => /^[A-Z]{3}\d/.test(cs || '');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------- side panel ----------------
  const grp = document.createElement('div');
  grp.className = 's3-grp';
  grp.id = 'f3Grp';
  grp.innerHTML = `
    <div class="s3-h">Live flights</div>
    <label><input type="checkbox" data-f="on"> <span class="s3-dot f3-dot"></span>Show live aircraft</label>
    <div class="f3-row"><span>Path ahead</span>
      <div class="s3-seg f3-seg" role="group">${[0, 5, 10, 15].map(m => `<button type="button" data-ahead="${m}">${m ? m + ' min' : 'Off'}</button>`).join('')}</div></div>
    <label><input type="checkbox" data-f="dest"> <span class="s3-dot" style="background:#78c8ff"></span>Line to destination (scheduled route)</label>
    <label><input type="checkbox" data-f="trail"> <span class="s3-dot" style="background:#9aa4b2"></span>Where it has been (trail)</label>
    <label><input type="checkbox" data-f="labels"> <span class="s3-dot" style="background:#fff"></span>Flight labels</label>
    <label><input type="checkbox" data-f="stems"> <span class="s3-dot" style="background:#6e7681"></span>Height lines to the ground</label>
    <label><input type="checkbox" data-f="gnd"> <span class="s3-dot" style="background:#8b949e"></span>Include planes on the ground</label>
    <label class="s3-row">Show <select id="f3Filter">
      <option value="all">All aircraft</option><option value="airline">Airline flights</option>
      <option value="low">Below 10,000 ft</option><option value="high">10,000 ft and up</option></select></label>
    <div id="f3Status" class="f3-status"></div>
    <div id="f3Card" class="f3-card" hidden></div>
    <div class="s3-note">Flights: <a href="https://adsb.fi" target="_blank" rel="noopener">adsb.fi</a> community ADS-B/MLAT receivers
      (backup <a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a>, ODbL) via the WeatherBoy relay, every 10 s.
      Routes: <a href="https://www.adsbdb.com" target="_blank" rel="noopener">adsbdb.com</a> schedules, shown only when they match where the
      plane is heading. Path ahead assumes it keeps its current speed, turn and climb. Not for navigation.</div>`;
  S.side.appendChild(grp);
  const $ = q => grp.querySelector(q);
  function renderSide() {
    grp.querySelectorAll('[data-f]').forEach(cb => { cb.checked = !!prefs[cb.dataset.f]; if (cb.dataset.f !== 'on') cb.disabled = !prefs.on; });
    grp.querySelectorAll('[data-ahead]').forEach(b => { b.classList.toggle('on', +b.dataset.ahead === prefs.ahead); b.disabled = !prefs.on; });
    $('#f3Filter').value = prefs.filter; $('#f3Filter').disabled = !prefs.on;
    S.bottom.innerHTML = prefs.on && RELAY ? `<span class="f3-leg">Aircraft height <i style="background:linear-gradient(90deg,${ALT_STOPS.map(s => `rgb(${s[1].join(',')})`).join(',')})"></i>
      ${ALT_STOPS.filter((_, i) => i % 1 === 0).map(s => s[0] ? `${s[0] / 1000}k` : '0').join(' · ')} ft</span>` : '';
  }

  // ---------------- data ----------------
  const planes = new Map();     // hex -> plane state
  let lastFetch = 0, lastNow = 0, src = '', err = '', timer = null, follow = null, selected = null, busy = false;

  function regionQuery() {
    const m = S.map(), r = S.region();
    const c = m ? m.getCenter() : { lat: (r.n + r.s) / 2, lng: (r.e + r.w) / 2 };
    const halfLat = r ? (r.n - r.s) / 2 : 1.5, halfLon = r ? (r.e - r.w) / 2 : 1.8;
    const dist = clamp(Math.hypot(halfLat * 60, halfLon * 60 * COS(c.lat)) * 1.1, 40, 250);
    return { lat: c.lat, lon: c.lng, dist };
  }

  async function fetchFlights() {
    if (!RELAY || !prefs.on || busy || !S.isOpen() || document.hidden) return;
    busy = true;
    try {
      const q = regionQuery();
      const r = await fetch(`${RELAY}/flights?lat=${q.lat.toFixed(3)}&lon=${q.lon.toFixed(3)}&dist=${Math.round(q.dist)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`relay ${r.status}`);
      const j = await r.json();
      if (j.error) throw new Error(j.error);
      ingest(j);
      err = '';
    } catch (e) {
      err = e.message || 'unavailable';
    } finally {
      busy = false;
      status();
      S.render();
    }
  }

  function ingest(j) {
    const now = j.now || Date.now();
    lastNow = now; lastFetch = Date.now(); src = j.src || 'adsb.fi';
    const skew = Date.now() - now;            // feed clock vs this device's clock
    const seen = new Set();
    for (const a of j.ac || []) {
      if (!a.hex || typeof a.lat !== 'number') continue;
      seen.add(a.hex);
      const fixT = now - (a.seen_pos || 0) * 1000 + skew;      // when this position was measured, on our clock
      const ground = a.alt_baro === 'ground';
      const altFt = ground ? 0 : typeof a.alt_geom === 'number' ? a.alt_geom + GEOID_FT : typeof a.alt_baro === 'number' ? a.alt_baro : null;
      if (altFt === null) continue;
      let p = planes.get(a.hex);
      if (!p) { p = { hex: a.hex, trail: [] }; planes.set(a.hex, p); }
      const moved = !p.fixT || fixT > p.fixT + 500;
      Object.assign(p, {
        a, ground, altFt, altSrc: ground ? 'ground' : typeof a.alt_geom === 'number' ? 'gps' : 'pressure',
        lat: a.lat, lon: a.lon, fixT, gs: a.gs || 0, trk: a.track ?? a.true_heading ?? a.nav_heading ?? 0,
        turn: typeof a.track_rate === 'number' ? clamp(a.track_rate, -4, 4) : 0,
        vs: typeof a.geom_rate === 'number' ? a.geom_rate : typeof a.baro_rate === 'number' ? a.baro_rate : 0,
        sel: typeof a.nav_altitude_mcp === 'number' ? a.nav_altitude_mcp : null,
        cs: (a.flight || '').trim(), mlat: a.type === 'mlat' || (Array.isArray(a.mlat) && a.mlat.length > 0), lastHeard: Date.now(),
      });
      if (moved) {
        const t = p.trail, last = t[t.length - 1];
        if (!last || nmBetween(last[1], last[0], a.lat, a.lon) > 0.15) t.push([a.lon, a.lat, altFt, fixT]);
        while (t.length > 60 || (t.length && fixT - t[0][3] > 15 * 60e3)) t.shift();
      }
    }
    for (const [hex, p] of planes) if (!seen.has(hex) && Date.now() - p.lastHeard > DROP_S * 1000) planes.delete(hex);
    if (selected && !planes.has(selected)) { selected = null; follow = null; card(); }
    lookupRoutes();
  }

  // Dead reckoning: where the plane is at time t (ms), moving at its reported speed, turn rate and climb rate.
  function stateAt(p, t, maxS = MAX_DR_S) {
    const dt = clamp((t - p.fixT) / 1000, 0, maxS);
    if (p.ground || p.gs < 30 || dt === 0) return { lat: p.lat, lon: p.lon, altFt: p.altFt, trk: p.trk };
    let lat = p.lat, lon = p.lon, trk = p.trk, alt = p.altFt;
    const steps = Math.max(1, Math.ceil(dt / 5)), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      [lat, lon] = move(lat, lon, trk + p.turn * h / 2, p.gs * KT * h);
      trk += p.turn * h;
      if (i * h < 30) alt = climbTo(alt, p.vs, p.sel, Math.min(h, 30 - i * h));   // climb/descent extrapolated for at most 30 s
    }
    return { lat, lon, altFt: Math.max(0, alt), trk: (trk + 360) % 360 };
  }
  function climbTo(alt, vs, sel, s) {
    const next = alt + vs / 60 * s;
    if (sel !== null && Math.abs(vs) > 100 && ((vs > 0 && alt <= sel && next > sel) || (vs < 0 && alt >= sel && next < sel))) return sel;   // levels off at the selected altitude
    return next;
  }
  // Path ahead: turn rate fades out over the first 2 minutes (pilots roll out of turns), climb stops at the selected altitude.
  function pathAhead(p, cur, minutes) {
    let { lat, lon, trk, altFt: alt } = cur;
    const pts = [[lon, lat, alt]];
    for (let s = 10; s <= minutes * 60; s += 10) {
      const turn = p.turn * Math.max(0, 1 - s / 120);
      [lat, lon] = move(lat, lon, trk + turn * 5, p.gs * KT * 10);
      trk += turn * 10;
      alt = Math.max(0, climbTo(alt, p.vs, p.sel, 10));
      pts.push([lon, lat, alt]);
    }
    return pts;
  }

  // ---------------- routes (where it is going) ----------------
  let routes = {};
  try { routes = JSON.parse(localStorage.getItem(RKEY) || '{}'); } catch { routes = {}; }
  for (const k in routes) if (Date.now() - routes[k].at > 6 * 3600e3) delete routes[k];
  const saveRoutes = () => { try { localStorage.setItem(RKEY, JSON.stringify(routes)); } catch { /* ignore */ } };
  const routeQueue = new Set(); let routeBusy = 0;
  function lookupRoutes() {
    if (!prefs.dest && !selected) return;
    const cand = [...planes.values()].filter(p => isAirline(p.cs) && !p.ground && !routes[p.cs]);
    cand.sort((a, b) => (b.hex === selected) - (a.hex === selected));
    for (const p of cand.slice(0, 12)) routeQueue.add(p.cs);
    pumpRoutes();
  }
  function pumpRoutes() {
    while (routeBusy < 3 && routeQueue.size) {
      const cs = routeQueue.values().next().value; routeQueue.delete(cs);
      routeBusy++;
      fetch(`${RELAY}/route?cs=${encodeURIComponent(cs)}`).then(r => r.ok ? r.json() : null).then(j => {
        routes[cs] = { at: Date.now(), r: j && !j.none && !j.error && j.destination ? j : null };
        saveRoutes();
      }).catch(() => { /* try again next refresh */ }).finally(() => { routeBusy--; pumpRoutes(); if (selected) card(); S.render(); });
    }
  }
  // Use a scheduled route only if it fits what the plane is actually doing.
  function routeFor(p, cur) {
    const r = routes[p.cs]?.r;
    if (!r?.destination?.lat) return null;
    const d = r.destination, o = r.origin;
    const toDest = nmBetween(cur.lat, cur.lon, d.lat, d.lon), brg = bearing(cur.lat, cur.lon, d.lat, d.lon);
    const nearOrigin = o?.lat ? nmBetween(cur.lat, cur.lon, o.lat, o.lon) < 40 : false;
    const ok = toDest < 35 || angDiff(brg, cur.trk) <= 50 || (nearOrigin && p.vs > 300);
    return { r, ok, toDest, brg };
  }
  // Great-circle line to the destination with a typical 3-to-1 descent (3 nm per 1,000 ft) into the airport.
  function destPath(cur, d, toDest) {
    const n = clamp(Math.round(toDest / 8), 8, 80), pts = [];
    const r = Math.PI / 180, la1 = cur.lat * r, lo1 = cur.lon * r, la2 = d.lat * r, lo2 = d.lon * r;
    const del = 2 * Math.asin(Math.sqrt(Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2)) || 1e-9;
    for (let i = 0; i <= n; i++) {
      const f = i / n, A = Math.sin((1 - f) * del) / Math.sin(del), B = Math.sin(f * del) / Math.sin(del);
      const x = A * Math.cos(la1) * Math.cos(lo1) + B * Math.cos(la2) * Math.cos(lo2);
      const y = A * Math.cos(la1) * Math.sin(lo1) + B * Math.cos(la2) * Math.sin(lo2);
      const z = A * Math.sin(la1) + B * Math.sin(la2);
      const left = toDest * (1 - f);
      pts.push([Math.atan2(y, x) / r, Math.atan2(z, Math.hypot(x, y)) / r, Math.min(cur.altFt, left / 3 * 1000)]);
    }
    return pts;
  }

  // ---------------- what to draw ----------------
  function visible(t) {
    const out = [];
    for (const p of planes.values()) {
      if (p.ground && !prefs.gnd) continue;
      if (prefs.filter === 'airline' && !isAirline(p.cs)) continue;
      if (prefs.filter === 'low' && (p.ground || p.altFt >= 10000)) continue;
      if (prefs.filter === 'high' && p.altFt < 10000) continue;
      const age = (t - p.fixT) / 1000;
      if (age > DROP_S) continue;
      const cur = stateAt(p, t);
      out.push({ p, cur, age, stale: age > STALE_S, emerg: ['7500', '7600', '7700'].includes(p.a.squawk) || (p.a.emergency && p.a.emergency !== 'none') });
    }
    return out;
  }

  S.hooks.layers.push(({ vex }) => {
    if (!prefs.on || !RELAY || !planes.size) return [];
    const t = Date.now(), vis = visible(t), z = ft => ft * 0.3048 * vex, L = [];
    const color = (v, a) => v.emerg ? [255, 60, 60, a] : v.p.ground ? [150, 156, 166, a] : [...altColor(v.cur.altFt), a];
    if (prefs.trail) {
      L.push(new deck.PathLayer({ id: 'f3-trail', data: vis.filter(v => v.p.trail.length > 1), widthUnits: 'pixels', getWidth: v => v.p.hex === selected ? 2.5 : 1.2,
        getPath: v => [...v.p.trail.map(q => [q[0], q[1], z(q[2])]), [v.cur.lon, v.cur.lat, z(v.cur.altFt)]],
        getColor: v => v.p.hex === selected ? [255, 255, 255, 200] : [190, 198, 210, 95], jointRounded: true, capRounded: true }));
    }
    if (prefs.ahead) {
      const ext = deck.PathStyleExtension ? [new deck.PathStyleExtension({ dash: true })] : [];
      const ahead = vis.filter(v => !v.p.ground && v.p.gs > 60 && !v.stale).map(v => ({ v, path: pathAhead(v.p, v.cur, prefs.ahead) }));
      L.push(new deck.PathLayer({ id: 'f3-ahead', data: ahead, widthUnits: 'pixels', getWidth: d => d.v.p.hex === selected ? 3 : 1.6,
        getPath: d => d.path.map(q => [q[0], q[1], z(q[2])]), getColor: d => color(d.v, d.v.p.hex === selected ? 255 : 170),
        extensions: ext, getDashArray: [5, 4], dashJustified: true, capRounded: true }));
      L.push(new deck.ScatterplotLayer({ id: 'f3-ahead-end', data: ahead, getPosition: d => { const q = d.path[d.path.length - 1]; return [q[0], q[1], z(q[2])]; },
        getRadius: 500, radiusMinPixels: 2.5, getFillColor: d => color(d.v, 230) }));
    }
    if (prefs.dest || selected) {
      const lines = [];
      for (const v of vis) {
        if (!prefs.dest && v.p.hex !== selected) continue;
        const rf = !v.p.ground && routeFor(v.p, v.cur);
        if (rf && rf.ok && rf.toDest > 3) lines.push({ v, rf, path: destPath(v.cur, rf.r.destination, rf.toDest) });
      }
      L.push(new deck.PathLayer({ id: 'f3-dest', data: lines, widthUnits: 'pixels', getWidth: d => d.v.p.hex === selected ? 2.5 : 1,
        getPath: d => d.path.map(q => [q[0], q[1], z(q[2])]), getColor: d => d.v.p.hex === selected ? [120, 200, 255, 235] : [120, 200, 255, 70] }));
      const apts = new Map();
      for (const d of lines) if (d.v.p.hex === selected || lines.length < 40) apts.set(d.rf.r.destination.icao, d.rf.r.destination);
      L.push(new deck.TextLayer({ id: 'f3-dest-apt', data: [...apts.values()], getPosition: a => [a.lon, a.lat, 0], getText: a => `▼ ${a.iata || a.icao}`,
        characterSet: 'auto', getSize: 12, getColor: [140, 210, 255, 255], fontWeight: 700, outlineWidth: 3, outlineColor: [13, 17, 23, 255],
        fontSettings: { sdf: true }, fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', parameters: { depthCompare: 'always' } }));
    }
    if (prefs.stems) {
      L.push(new deck.LineLayer({ id: 'f3-stems', data: vis.filter(v => !v.p.ground), widthUnits: 'pixels', getWidth: 1,
        getSourcePosition: v => [v.cur.lon, v.cur.lat, 0], getTargetPosition: v => [v.cur.lon, v.cur.lat, z(v.cur.altFt)], getColor: v => color(v, 80) }));
    }
    const sel = vis.find(v => v.p.hex === selected);
    if (sel) L.push(new deck.ScatterplotLayer({ id: 'f3-sel', data: [sel], getPosition: v => [v.cur.lon, v.cur.lat, z(v.cur.altFt)], billboard: true,
      getRadius: 1, radiusMinPixels: 17, stroked: true, filled: false, lineWidthUnits: 'pixels', getLineWidth: 2, getLineColor: [255, 255, 255, 255],
      parameters: { depthCompare: 'always' } }));
    L.push(new deck.IconLayer({ id: 'f3-planes', data: vis, getIcon: () => ICON, billboard: false, sizeUnits: 'meters',
      getSize: v => v.p.hex === selected ? 4200 : v.p.ground ? 1400 : 3000, sizeMinPixels: 18, sizeMaxPixels: 38,
      getPosition: v => [v.cur.lon, v.cur.lat, z(v.cur.altFt) + 20], getAngle: v => -v.cur.trk, getColor: v => color(v, v.stale ? 120 : 255),
      pickable: true, alphaCutoff: 0.05 }));
    if (prefs.labels || sel) {
      const metric = !!window.WBUnits?.metric;
      // Label the 40 planes nearest the middle of the view (plus the selected one) so labels stay readable.
      const c = S.map()?.getCenter();
      const near = v => c ? nmBetween(c.lat, c.lng, v.cur.lat, v.cur.lon) : 0;
      const lab = prefs.labels ? vis.filter(v => !v.p.ground || v.p.hex === selected).sort((a, b) => near(a) - near(b)).slice(0, 40) : [];
      if (sel && !lab.includes(sel)) lab.push(sel);
      L.push(new deck.TextLayer({ id: 'f3-labels', data: lab, characterSet: 'auto',
        getPosition: v => [v.cur.lon, v.cur.lat, z(v.cur.altFt)], getPixelOffset: [0, -18],
        getText: v => `${v.p.cs || v.p.a.r || v.p.hex.toUpperCase()}${v.p.ground ? '' : ` · ${metric ? fmt(Math.round(v.cur.altFt * 0.3048 / 10) * 10) + ' m' : fmt(Math.round(v.cur.altFt / 100) * 100) + ' ft'}`}${v.emerg ? ' · EMERGENCY' : ''}`,
        getSize: v => v.p.hex === selected ? 13 : 10.5, getColor: v => v.emerg ? [255, 110, 110, 255] : [235, 240, 247, 235], fontWeight: 600,
        outlineWidth: 3, outlineColor: [13, 17, 23, 255], fontSettings: { sdf: true }, fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
        parameters: { depthCompare: 'always' } }));
    }
    return L;
  });

  // ---------------- details ----------------
  function stormNear(cur) {
    let best = null;
    const shapes = S.shapes();
    for (const s of S.storms()) {
      const nm = nmBetween(cur.lat, cur.lon, s.lat, s.lon), R = (shapes?.get(s.id)?.R || 4) / 1.852;
      if (nm < R + 10 && (!best || nm - R < best.gap)) best = { s, nm, gap: Math.max(0, nm - R), inside: nm < R && cur.altFt * 0.3048 / 1000 < (shapes?.get(s.id)?.top || 10) };
    }
    return best;
  }
  function details(v, full) {
    const p = v.p, a = p.a, cur = v.cur;
    const mph = p.gs * 1.15078;
    const vs = Math.abs(p.vs) < 200 ? 'level' : `${p.vs > 0 ? 'climbing' : 'descending'} ${fmt(Math.abs(p.vs))} ft/min`;
    const altLine = p.ground ? 'on the ground' : `${fmt(cur.altFt)} ft ${p.altSrc === 'gps' ? '(GPS)' : '(pressure)'}` +
      (p.altSrc === 'gps' && typeof a.alt_baro === 'number' ? ` · ${fmt(a.alt_baro)} ft pressure` : '');
    const rf = !p.ground && routeFor(p, cur);
    const route = rf ? `${esc(rf.r.origin?.iata || rf.r.origin?.icao || '?')} → <b>${esc(rf.r.destination.iata || rf.r.destination.icao)}</b> ${esc(rf.r.destination.city || '')}` +
      (rf.ok ? ` · ${fmt(rf.toDest * 1.15078)} mi to go` : ' <span style="color:#d29922">(scheduled route does not match where it is heading)</span>') : '';
    const st = !p.ground && stormNear(cur);
    const storm = st ? (st.inside ? `<b style="color:#ff8c1e">Flying in a ${st.s.dbz} dBZ storm</b>` : `${fmt(st.gap * 1.15078)} mi from a ${st.s.dbz} dBZ storm`) : '';
    const lines = [
      `<b>${esc(p.cs || a.r || p.hex.toUpperCase())}</b>${a.ownOp ? ` <span style="color:#8b949e">${esc(a.ownOp)}</span>` : ''}`,
      [a.desc || a.t, a.r].filter(Boolean).map(esc).join(' · '),
      route,
      altLine + (p.ground ? '' : ` · ${vs}`),
      p.sel && !p.ground && Math.abs(p.sel - cur.altFt) > 300 ? `heading for ${fmt(p.sel)} ft (autopilot setting)` : '',
      p.ground && p.gs < 30 ? '' : `${fmt(mph)} mph (${fmt(p.gs)} kt) toward ${S.compass(cur.trk)} (${Math.round(cur.trk)}°)`,
      storm,
      v.emerg ? `<b style="color:#ff5b5b">Emergency squawk ${esc(a.squawk || '')} ${esc(a.emergency && a.emergency !== 'none' ? a.emergency : '')}</b>` : full && a.squawk ? `squawk ${esc(a.squawk)}` : '',
      `<span style="color:#8b949e">position ${v.age < 1.5 ? 'just now' : Math.round(v.age) + ' s old'}${p.mlat ? ' · located by multilateration (less exact)' : ''} · ${esc(src)}</span>`,
      full ? `<span style="color:#8b949e">${S.fromTampa(cur.lat, cur.lon)}</span>` : '',
    ];
    return lines.filter(Boolean).join('<br>');
  }
  S.hooks.tips.push(o => (o && o.p && o.cur ? details(o, false) : null));
  S.hooks.click.push(info => {
    const o = info.object;
    if (o && o.p && o.cur) { selected = o.p.hex; card(); lookupRoutes(); S.render(); return true; }
    if (!o && selected && info.layer == null) { /* clicked empty map: keep selection (use Clear) */ }
    return false;
  });
  function card() {
    const el = $('#f3Card');
    const p = selected && planes.get(selected);
    if (!p) { el.hidden = true; el.innerHTML = ''; return; }
    const t = Date.now(), cur = stateAt(p, t);
    el.hidden = false;
    el.innerHTML = details({ p, cur, age: (t - p.fixT) / 1000, emerg: ['7500', '7600', '7700'].includes(p.a.squawk) }, true) +
      `<div class="s3-btns"><button type="button" id="f3Follow">${follow ? 'Stop following' : 'Follow'}</button><button type="button" id="f3Clear">Clear</button></div>`;
    el.querySelector('#f3Follow').onclick = () => { follow = follow ? null : selected; card(); if (follow) followTick(true); };
    el.querySelector('#f3Clear').onclick = () => { selected = null; follow = null; card(); S.render(); };
  }
  function followTick(first) {
    const p = follow && planes.get(follow), m = S.map();
    if (!p || !m) return;
    const cur = stateAt(p, Date.now());
    m.easeTo({ center: [cur.lon, cur.lat], duration: first ? 1200 : 950, ...(first ? { zoom: Math.max(m.getZoom(), 8.8) } : {}) });
  }

  function status() {
    const el = $('#f3Status');
    if (!RELAY) { el.innerHTML = '<span style="color:#d29922">Flight relay not set up yet.</span>'; return; }
    if (!prefs.on) { el.textContent = ''; return; }
    const n = visible(Date.now()).length;
    const age = lastNow ? Math.round((Date.now() - lastFetch) / 1000) : null;
    el.innerHTML = err ? `<span style="color:#d29922">Flights unavailable: ${esc(err)}</span>` :
      lastNow ? `<b>${n}</b> aircraft shown · updated ${age < 2 ? 'just now' : age + ' s ago'} · ${esc(src)}` : 'Loading flights…';
  }

  // ---------------- events ----------------
  grp.querySelectorAll('[data-f]').forEach(cb => cb.addEventListener('change', () => {
    prefs[cb.dataset.f] = cb.checked; save(); renderSide();
    if (cb.dataset.f === 'on' && cb.checked) fetchFlights();
    if (cb.dataset.f === 'dest') lookupRoutes();
    status(); S.render();
  }));
  grp.querySelectorAll('[data-ahead]').forEach(b => b.addEventListener('click', () => { prefs.ahead = +b.dataset.ahead; save(); renderSide(); S.render(); }));
  $('#f3Filter').addEventListener('change', e => { prefs.filter = e.target.value; save(); status(); S.render(); });
  let ui = null;
  S.element.addEventListener('s3open', () => {
    renderSide(); status(); fetchFlights();
    clearInterval(timer); timer = setInterval(fetchFlights, REFRESH_MS);
    clearInterval(ui); ui = setInterval(() => {
      status(); if (selected) card(); if (follow) followTick(false);
      if (!S.animating()) S.render();                 // keep planes moving once a second when animation is off
    }, 1000);
    const m = S.map();
    if (m && !m.__f3drag) { m.__f3drag = true; m.on('dragstart', () => { if (follow) { follow = null; card(); } }); }
  });
  S.element.addEventListener('s3close', () => { clearInterval(timer); clearInterval(ui); timer = ui = null; follow = null; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.isOpen()) fetchFlights(); });
  renderSide(); status();
  window.Flights3D = { count: () => planes.size, relay: RELAY,
    list: () => [...planes.values()].map(p => ({ hex: p.hex, cs: p.cs, altFt: Math.round(p.altFt), ground: p.ground, lat: p.lat, lon: p.lon, trk: p.trk })),
    select: hex => { selected = planes.has(hex) ? hex : null; card(); lookupRoutes(); S.render(); return !!selected; } };
})();
