/* Add-on: 3D storm clouds.
 * Opens a tilted 3D satellite map and builds a 3D cloud for every active storm in the region:
 *   - Storms: NEXRAD/TDWR storm-cell attributes from the Iowa Environmental Mesonet (position, max dBZ, echo top,
 *     VIL, motion, hail, rotation). Each storm becomes a cumulonimbus: tower from the cloud base up to the echo top,
 *     an anvil blown downwind by the upper-level wind when the storm is tall, and an overshooting dome for the strongest.
 *   - Rain clouds and falling rain: the NEXRAD national reflectivity mosaic (IEM n0q), Marshall-Palmer rain rate.
 *   - Wind flow: model winds (Open-Meteo, current hour) at 850 / 700 / 500 / 300 mb, drawn as moving streamlines.
 * Cloud shapes are an estimate built from radar numbers, not a picture of the real cloud.
 * Side options: solid / see-through clouds, cloud opacity, falling rain, wind levels, storm paths, radar on the
 * ground, labels, animation, height exaggeration, storms near Tampa.
 * Purely additive: its own panel section, its own overlay; shares the 3D libraries with addons/rain3d.js.
 */
'use strict';
(() => {
  const LIBS = {
    css: 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.css',
    maplibre: 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.js',
    deck: 'https://unpkg.com/deck.gl@9.0.38/dist.min.js',
  };
  const CELLS_URL = 'https://mesonet.agron.iastate.edu/geojson/nexrad_attr.geojson';
  const N0Q = 'https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi';
  // IEM n0q palette (same table as addons/rain3d.js): index i -> dBZ = i * 0.5 - 32.
  const PAL = ('000000,85718f,85728f,86738d,87758b,87768b,887789,897987,897a87,8a7b85,8b7d84,8b7e84,8c7f82,8d8180,8d8280,8e837e,8f847c,8f857c,90877b,918879,918979,928b77,938d75,969153,989457,9b975b,9d9a60,a09d64,a3a068,a5a36d,a8a671,aaa976,adac7a,b0af7e,b2b283,b7b88c,babb90,bdbe94,bfc199,c2c49d,c4c7a2,c7caa6,cacdaa,ccd0af,d2d4b4,cfd2b4,c9ccb4,c6c9b4,c3c7b4,c0c4b4,bdc1b4,b9beb4,b6bbb4,b3b9b4,b0b6b4,adb3b4,aab0b4,a4abb4,a0a8b4,9da5b4,9aa2b4,97a0b4,949db4,919ab4,949bb5,9098b4,8c95b3,8892b2,808cb0,7c89af,7886ae,7483ac,7080ab,6c7daa,6779a9,6376a8,5f73a7,5b70a6,576da4,4f67a2,4b64a1,4761a0,435e9f,415b9e,4361a2,4568a6,486faa,4a76ae,4d7db2,4f84b6,518bbb,5699c3,599fc7,5ba6cb,5eadcf,60b4d4,62bbd8,65c2dc,67c9e0,6ad0e4,6fd6e8,68d6d7,59d6b3,52d6a2,4bd690,43d67e,3cd66d,35d65b,11d518,11d117,10cd17,10c816,10c416,0fbc15,0fb714,0eb314,0eaf13,0eab13,0da612,0da212,0d9e11,0c9911,0c9510,0c9110,0b880f,0b840e,0a800e,0a7c0d,0a770d,09730c,096f0c,096b0b,08660b,08620a,095e09,327308,467d08,5b8807,6f9207,849d06,98a806,adb205,c1bd05,d6c704,ead204,ffe200,ffd800,ffd300,ffce00,ffc900,ffc400,ffc000,ffbb00,ffb600,ffb100,ffac00,ffa700,ffa200,ff9900,ff9400,ff8f00,ff8a00,ff8500,ff8000,ff0000,f80000,f10000,ea0000,e30000,d50000,cd0000,c60000,bf0000,b80000,b10000,aa0000,a30000,9b0000,940000,8d0000,7f0000,780000,710000,ffffff,fff5ff,ffeaff,ffdfff,ffd4ff,ffc9ff,ffbeff,ffb3ff,ff9dff,ff92ff,ff75ff,fc6bfd,f960fa,f656f7,f34bf4,f040f1,ed36ef,ea2bec,e720e9,e10be3,b200ff,ac00fc,a400f7,9b00f4,9300ef,8800ea,8300e8,7900e2,7200dd,6900db').split(',');
  const COLOR_DBZ = new Map();
  PAL.forEach((hex, i) => { if (i > 0 && !COLOR_DBZ.has(hex)) COLOR_DBZ.set(hex, i * 0.5 - 32); });

  // Wind levels (same request as addons/windshear.js so its 30-minute cache can be reused).
  const WLEVELS = [
    { key: '10m', label: 'Surface', km: 0.3, color: [235, 245, 255] },
    { key: '850hPa', label: '850 mb · ~5,000 ft', km: 1.5, color: [80, 220, 120] },
    { key: '700hPa', label: '700 mb · ~10,000 ft', km: 3.0, color: [255, 225, 60] },
    { key: '500hPa', label: '500 mb · ~18,000 ft', km: 5.6, color: [255, 140, 30] },
    { key: '300hPa', label: '300 mb · ~30,000 ft', km: 9.2, color: [235, 70, 200] },
  ];
  const WGRID = { lat0: 24.5, lat1: 31.0, lon0: -87.5, lon1: -79.5, step: 1.0 };
  const FL = { s: 23.0, n: 32.5, w: -89.0, e: -78.0 };
  const BASE_KM = 1.1;                  // typical Florida summer/winter convective cloud base
  const RAIN_P = 1.6, WIND_P = 7, ROT_P = 2.4;   // animation loop lengths (s)
  // Rotation highlight levels: radar tornado vortex signature, strong mesocyclone (strength rank 5+), weaker rotation.
  const ROT = [null,
    { label: 'Weak rotation', color: [255, 214, 80] },
    { label: 'Strong rotation (mesocyclone)', color: [255, 140, 30] },
    { label: 'Tornado vortex signature', color: [255, 55, 75] }];
  const rotLevel = s => s.tvs ? 3 : s.mesoRank >= 5 ? 2 : s.meso ? 1 : 0;
  const KEY = 'storm3d.v1', WCACHE = 'storm3d.wind.v1', WS_CACHE = 'windshear.data.v1';

  let prefs = { clouds: 'solid', opSolid: 92, opSee: 30, rain: true, wind: true, lv: { '850hPa': true, '700hPa': false, '500hPa': true, '300hPa': true },
    tracks: true, ground: true, labels: true, animate: true, vex: 3, rot: true, fade: false };
  try { const p = JSON.parse(localStorage.getItem(KEY) || '{}'); Object.assign(prefs, p, { lv: { ...prefs.lv, ...(p.lv || {}) } }); } catch { /* ignore */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ } };
  const hooks = { layers: [], tips: [], click: [] };   // filled by other add-ons through window.Storm3D.hooks

  // ---------------- panel section ----------------
  const sec = document.createElement('section');
  sec.id = 'storm3dSec';
  sec.innerHTML = `
    <h2>3D storm clouds <span id="s3Pill" class="pill">off</span></h2>
    <div class="checks"><label><input type="checkbox" id="s3On"> <span class="sw s3-sw"></span>3D clouds of active storms</label></div>
    <div class="muted small">Builds a 3D cloud for every storm the radars are tracking, with falling rain and wind flow at
      several heights. Options on the side switch to see-through clouds. Shapes are estimated from radar data.</div>`;
  const r3 = document.getElementById('rain3dSec');
  if (r3) r3.after(sec);
  else (document.getElementById('lightningSec') || document.querySelector('#panel footer')).before(sec);
  const $s = q => sec.querySelector(q);

  // ---------------- overlay ----------------
  const wrap = document.getElementById('mapWrap');
  const ov = document.createElement('div');
  ov.id = 's3d';
  ov.hidden = true;
  ov.innerHTML = `
    <div id="s3dMap"></div>
    <div class="s3-top">
      <div class="s3-title">3D storm clouds <span id="s3Time" class="muted"></span></div>
      <button type="button" id="s3Opt" class="s3-optbtn" title="Show or hide the options">Options</button>
      <button type="button" id="s3Close" class="s3-close" title="Close 3D view (Esc)">&times;</button>
    </div>
    <aside class="s3-side" id="s3Side">
      <div class="s3-grp">
        <div class="s3-h">Clouds</div>
        <div class="s3-seg" role="group">
          <button type="button" data-cl="solid">Solid</button>
          <button type="button" data-cl="see">See-through</button>
        </div>
        <label class="s3-row">Cloud opacity <input id="s3Op" type="range" min="8" max="100"></label>
      </div>
      <div class="s3-grp">
        <div class="s3-h">Show</div>
        <label><input type="checkbox" data-p="rain"> <span class="s3-dot" style="background:#8fb8ff"></span>Falling rain</label>
        <label><input type="checkbox" data-p="wind"> <span class="s3-dot s3-wdot"></span>Wind flow</label>
        <div class="s3-levels" id="s3Levels"></div>
        <label><input type="checkbox" data-p="tracks"> <span class="s3-dot" style="background:#ffb347"></span>Storm paths (next 30 min)</label>
        <label><input type="checkbox" data-p="ground"> <span class="s3-dot" style="background:linear-gradient(90deg,#2fbf71,#ffe84d,#e8213a)"></span>Radar on the ground</label>
        <label><input type="checkbox" data-p="labels"> <span class="s3-dot" style="background:#fff"></span>Storm labels</label>
        <label><input type="checkbox" data-p="animate"> <span class="s3-dot" style="background:#58a6ff"></span>Animate rain &amp; wind</label>
      </div>
      <div class="s3-grp">
        <div class="s3-h">Rotation</div>
        <label><input type="checkbox" data-p="rot"> <span class="s3-dot" style="background:linear-gradient(90deg,#ffd650,#ff8c1e,#ff374b)"></span>Highlight areas of rotation</label>
        <label><input type="checkbox" data-p="fade"> <span class="s3-dot" style="background:#6e7681"></span>Fade storms without rotation</label>
        <div id="s3RotList" class="s3-list"></div>
      </div>
      <div class="s3-grp">
        <label class="s3-row">Height &times;<b id="s3VexV"></b> <input id="s3Vex" type="range" min="1" max="6" step="0.5"></label>
        <div class="s3-btns">
          <button type="button" id="s3Tampa">Fly to Tampa</button>
          <button type="button" id="s3Reset">Reset tilt</button>
          <button type="button" id="s3Here" title="Reload rain, clouds and wind for the area on screen">Load this area</button>
        </div>
      </div>
      <div id="s3Ext" class="s3-ext"></div>
      <div class="s3-grp">
        <div class="s3-h">Storms near Tampa</div>
        <div id="s3List" class="s3-list"></div>
      </div>
      <div class="s3-note">Cloud shapes are estimated from radar (storm height, strength, motion) and are not a photo.
        Wind is model data (Open-Meteo, this hour). Heights are stretched so storms are easy to see.</div>
    </aside>
    <div class="s3-bottom">
      <div id="s3Stats" class="s3-stats"></div>
      <div id="s3WLeg" class="s3-wleg"></div>
      <div id="s3RotLeg" class="s3-wleg"></div>
      <div id="s3ExtBottom" class="s3-wleg"></div>
    </div>
    <div id="s3Busy" class="s3-busy" hidden>Loading…</div>`;
  wrap.appendChild(ov);
  const $ = q => ov.querySelector(q);

  $('#s3Levels').innerHTML = WLEVELS.slice(1).map(l =>
    `<label><input type="checkbox" data-lv="${l.key}"> <span class="s3-dot" style="background:rgb(${l.color.join(',')})"></span>${l.label}</label>`).join('');
  if (matchMedia('(max-width: 760px)').matches) ov.classList.add('s3-folded');

  // ---------------- helpers ----------------
  const COS = lat => Math.cos(lat * Math.PI / 180);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const tfmt = t => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(t));
  const compass = deg => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  const ft = km => Math.round(km * 3280.84 / 1000) * 1000;
  const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); });
  const waitFor = (fn, ms) => new Promise((res, rej) => { const t0 = Date.now(); (function poll() { if (fn()) res(); else if (Date.now() - t0 > ms) rej(new Error('timeout')); else setTimeout(poll, 100); })(); });
  function fromTampa(lat, lon) {
    const mi = Math.hypot((lat - HOME.lat) * 69, (lon - HOME.lon) * 69 * COS(HOME.lat));
    if (mi < 3) return 'over Tampa';
    const brg = (Math.atan2((lon - HOME.lon) * COS(HOME.lat), lat - HOME.lat) * 180 / Math.PI + 360) % 360;
    return `${Math.round(mi)} mi ${compass(brg)} of Tampa`;
  }
  const miFromTampa = (lat, lon) => Math.hypot((lat - HOME.lat) * 69, (lon - HOME.lon) * 69 * COS(HOME.lat));
  const offset = (lat, lon, xKm, yKm) => [lon + xKm / (111.32 * COS(lat)), lat + yKm / 111.32];
  const rateInHr = dbz => dbz < 15 ? 0 : Math.pow(Math.pow(10, Math.min(dbz, 55) / 10) / 200, 1 / 1.6) / 25.4;
  function rng(seedStr) {           // small seeded random so each storm keeps its shape between refreshes
    let h = 2166136261;
    for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
    return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const toUV = (spd, dir) => { const r = dir * Math.PI / 180; return [-spd * Math.sin(r), -spd * Math.cos(r)]; };   // wind FROM dir -> u (east), v (north)

  // Unit sphere mesh (icosphere, 80 faces), unindexed, for the cloud puffs.
  const SPHERE = (() => {
    const t = (1 + Math.sqrt(5)) / 2;
    let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    const nrm = p => { const l = Math.hypot(...p); return p.map(x => x / l); };
    v = v.map(nrm);
    let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    let tris = f.map(([a, b, c]) => [v[a], v[b], v[c]]);
    const mid = (p, q) => nrm(p.map((x, i) => (x + q[i]) / 2));
    const passes = matchMedia('(max-width: 760px)').matches ? 1 : 2;   // phones: 80 faces; computers: 320 faces, round up close
    for (let pass = 0; pass < passes; pass++) {
      tris = tris.flatMap(([a, b, c]) => { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]; });
    }
    const pos = new Float32Array(tris.length * 9);
    tris.forEach((tr, i) => tr.forEach((p, j) => pos.set(p, i * 9 + j * 3)));
    return { positions: { value: pos, size: 3 }, normals: { value: new Float32Array(pos), size: 3 } };
  })();

  // ---------------- data: storms ----------------
  async function loadStorms() {
    const j = await (await fetch(CELLS_URL, { cache: 'no-store' })).json();
    const raw = [];
    let newest = 0;
    for (const f of j.features || []) {
      const [lon, lat] = f.geometry?.coordinates || [];
      if (!(lat > FL.s && lat < FL.n && lon > FL.w && lon < FL.e)) continue;
      const p = f.properties, t = Date.parse(p.valid);
      newest = Math.max(newest, t);
      raw.push({ p, lat, lon, t });
    }
    const fresh = raw.filter(r => r.t >= newest - 25 * 60e3).sort((a, b) => b.p.max_dbz - a.p.max_dbz);
    // Airport TDWRs scan only low angles, so their echo tops read too low: use the tallest top any radar saw
    // for the same storm, and for a TDWR-only storm at least a typical top for its strength.
    const TDWR = new Set(['TPA', 'MCO', 'MIA', 'FLL', 'PBI']);
    const typicalTop = dbz => dbz >= 55 ? 10 : dbz >= 50 ? 8.5 : dbz >= 45 ? 7 : dbz >= 40 ? 5.5 : 4;
    // The same storm is often seen by 2-3 radars: keep one cell per storm (the strongest reading within 6 km).
    const kept = [];
    for (const r of fresh) {
      const top = (r.p.top || 0) * 0.3048;
      const dup = kept.find(k => Math.hypot((k.lat - r.lat) * 111.32, (k.lon - r.lon) * 111.32 * COS(r.lat)) < 6);
      if (dup) {
        if (!TDWR.has(r.p.nexrad) && top > dup.topKm) dup.topKm = top;
        // Rotation seen by any radar counts for the storm.
        if (r.p.tvs && r.p.tvs !== 'NONE') dup.tvs = true;
        if (r.p.meso && r.p.meso !== 'NONE') { dup.meso = true; dup.mesoRank = Math.max(dup.mesoRank, parseInt(r.p.meso, 10) || 1); }
        continue;
      }
      const p = r.p;
      kept.push({
        id: `${p.nexrad}-${p.storm_id}`, radar: p.nexrad, sid: p.storm_id, lat: r.lat, lon: r.lon, t: r.t,
        dbz: p.max_dbz, topKm: TDWR.has(p.nexrad) ? Math.max(top, typicalTop(p.max_dbz)) : top, vil: p.vil || 0, poh: p.poh || 0, posh: p.posh || 0, hail: p.max_size || 0,
        meso: !!p.meso && p.meso !== 'NONE', tvs: !!p.tvs && p.tvs !== 'NONE',
        mesoRank: p.meso && p.meso !== 'NONE' ? (parseInt(p.meso, 10) || 1) : 0,
        mph: (p.sknt || 0) * 1.15078, toDeg: ((p.drct || 0) + 180) % 360,
      });
    }
    return { storms: kept, at: newest || Date.now() };
  }

  // ---------------- data: wind (model) ----------------
  async function loadWind() {
    for (const k of [WS_CACHE, WCACHE]) {
      try { const c = JSON.parse(localStorage.getItem(k) || 'null'); if (c && Date.now() - c.at < 30 * 60e3 && c.cells?.length) return c; } catch { /* ignore */ }
    }
    const pts = [];
    for (let la = WGRID.lat0; la <= WGRID.lat1 + 1e-6; la += WGRID.step) for (let lo = WGRID.lon0; lo <= WGRID.lon1 + 1e-6; lo += WGRID.step) pts.push([+la.toFixed(2), +lo.toFixed(2)]);
    const vars = WLEVELS.flatMap(l => [`wind_speed_${l.key}`, `wind_direction_${l.key}`]).join(',');
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${pts.map(p => p[0]).join(',')}&longitude=${pts.map(p => p[1]).join(',')}` +
      `&hourly=${vars}&forecast_hours=2&wind_speed_unit=kn&timezone=GMT`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(r.status === 429 ? 'wind model busy, try again in a few minutes' : 'wind model ' + r.status);
    let arr = await r.json(); if (!Array.isArray(arr)) arr = [arr];
    const nowKey = new Date().toISOString().slice(0, 13) + ':00';
    const cells = arr.map((loc, i) => {
      const h = loc.hourly; let k = h.time.indexOf(nowKey); if (k < 0) k = 0;
      return { lat: pts[i][0], lon: pts[i][1], lv: WLEVELS.map(l => ({ spd: h[`wind_speed_${l.key}`][k], dir: h[`wind_direction_${l.key}`][k] })) };
    });
    const out = { at: Date.now(), cells };
    try { localStorage.setItem(WCACHE, JSON.stringify(out)); } catch { /* ignore */ }
    return out;
  }
  // Bilinear wind (u, v in kt) at a point for level index li; null outside the model grid.
  function windAt(w, li, lat, lon) {
    if (!w) return null;
    const lats = w.lats, lons = w.lons;
    const fi = (lat - lats[0]) / (lats[1] - lats[0]), fj = (lon - lons[0]) / (lons[1] - lons[0]);
    if (fi < -0.6 || fj < -0.6 || fi > lats.length - 0.4 || fj > lons.length - 0.4) return null;
    const i0 = clamp(Math.floor(fi), 0, lats.length - 2), j0 = clamp(Math.floor(fj), 0, lons.length - 2);
    const ti = clamp(fi - i0, 0, 1), tj = clamp(fj - j0, 0, 1);
    const g = (i, j) => w.uv[li][i * lons.length + j];
    const a = g(i0, j0), b = g(i0, j0 + 1), c = g(i0 + 1, j0), d = g(i0 + 1, j0 + 1);
    if (!a || !b || !c || !d) return null;
    return [0, 1].map(k => lerp(lerp(a[k], b[k], tj), lerp(c[k], d[k], tj), ti));
  }
  function indexWind(raw) {
    const lats = [...new Set(raw.cells.map(c => c.lat))].sort((a, b) => a - b);
    const lons = [...new Set(raw.cells.map(c => c.lon))].sort((a, b) => a - b);
    const uv = WLEVELS.map(() => new Array(lats.length * lons.length).fill(null));
    for (const c of raw.cells) {
      const i = lats.indexOf(c.lat), j = lons.indexOf(c.lon);
      c.lv.forEach((l, li) => { if (l.spd != null && l.dir != null) uv[li][i * lons.length + j] = toUV(l.spd, l.dir); });
    }
    return { lats, lons, uv, at: raw.at };
  }

  // ---------------- data: radar grid (rain + rain clouds) ----------------
  async function loadGrid(b) {
    const latC = (b.s + b.n) / 2;
    const wKm = (b.e - b.w) * 111.32 * COS(latC), hKm = (b.n - b.s) * 111.32;
    const cellKm = Math.max(wKm, hKm) / 72;
    const nx = Math.max(1, Math.round(wKm / cellKm)), ny = Math.max(1, Math.round(hKm / cellKm));
    const px = 5, W = nx * px, H = ny * px;
    const url = `${N0Q}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=nexrad-n0q-900913&STYLES=&SRS=EPSG:4326` +
      `&BBOX=${b.w},${b.s},${b.e},${b.n}&WIDTH=${W}&HEIGHT=${H}&FORMAT=image/png&TRANSPARENT=true&_=${Math.floor(Date.now() / 120000)}`;
    const img = await new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => rej(new Error('radar mosaic unavailable')); i.src = url; });
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;
    const hex = (r, gg, bb) => ((1 << 24) | (r << 16) | (gg << 8) | bb).toString(16).slice(1);
    const dLat = (b.n - b.s) / ny, dLon = (b.e - b.w) / nx;
    const cells = [];
    for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
      let sum = 0, maxDbz = -99, n = 0;
      for (let y = cy * px; y < (cy + 1) * px; y++) for (let x = cx * px; x < (cx + 1) * px; x++) {
        const i = (y * W + x) * 4;
        if (d[i + 3] < 128) continue;
        const dbz = COLOR_DBZ.get(hex(d[i], d[i + 1], d[i + 2]));
        if (dbz === undefined) continue;
        sum += rateInHr(dbz); n++; if (dbz > maxDbz) maxDbz = dbz;
      }
      if (maxDbz < 18 || n < px) continue;                  // ignore specks and clutter
      cells.push({ lat: b.n - (cy + 0.5) * dLat, lon: b.w + (cx + 0.5) * dLon, rate: sum / (px * px), dbz: maxDbz });
    }
    return { b, cellKm, dLat, dLon, cells, url, at: Date.now() };
  }

  // ---------------- build the scene ----------------
  // Cumulonimbus from storm-cell numbers. Sizes in km; z = height above ground in km.
  function stormPuffs(s, wind) {
    const r = rng(s.id);
    const R = clamp(2.2 + s.vil * 0.3 + Math.max(0, s.dbz - 30) * 0.12, 2.2, 13);
    const top = clamp(Math.max(s.topKm + 1.0, 3.5), 3.5, 16.5);       // echo top sits a little below the cloud top
    const deep = top >= 8.5;
    const towerTop = deep ? top - 1.3 : top;
    const up = windAt(wind, 4, s.lat, s.lon) || [40, 0];            // 300 mb wind blows the anvil downwind
    const upSpd = Math.hypot(up[0], up[1]) || 1, ax = up[0] / upSpd, ay = up[1] / upSpd;
    const strong = s.dbz >= 55 || s.vil >= 35 || s.meso || s.tvs || s.poh >= 50;
    const puffs = [];
    const add = (x, y, z, sx, sz, c) => { const [lon, lat] = offset(s.lat, s.lon, x, y); puffs.push({ lon, lat, z, sx, sy: sx * (0.85 + r() * 0.3), sz, c, s }); };
    const shade = f => { const k = clamp(f, 0, 1); const g0 = strong ? 112 : 138; return [Math.round(lerp(g0, 246, k)), Math.round(lerp(g0 + 5, 247, k)), Math.round(lerp(g0 + 16, 251, k))]; };
    // Tower: rings of puffs from the base up, narrowing and leaning a little downshear with height.
    const step = clamp(R * 0.42, 0.8, 2.0);
    for (let h = BASE_KM + 0.4; h < towerTop; h += step) {
      const f = (h - BASE_KM) / Math.max(0.5, towerTop - BASE_KM);
      const ringR = R * (0.8 - 0.32 * f);
      const lean = f * R * 0.3;
      const cx = ax * lean, cy = ay * lean;
      add(cx, cy, h, ringR * 0.75, Math.min(step * 0.9, ringR * 0.6), shade(f));
      const n = 3 + Math.round(R / 2.2);
      for (let k = 0; k < n; k++) {
        const ang = r() * Math.PI * 2, rr = ringR * (0.35 + 0.5 * r());
        const size = ringR * (0.42 + 0.28 * r());
        add(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr, h + (r() - 0.5) * step * 0.5, size, Math.min(size * 0.8, step * 0.9), shade(f + (r() - 0.5) * 0.15));
      }
    }
    // Rounded cauliflower top for towers that do not reach the anvil level.
    if (!deep) add(ax * R * 0.3, ay * R * 0.3, towerTop, R * 0.45, R * 0.32, shade(1));
    // Anvil: flat, wide, spreading downwind from the tower top.
    if (deep) {
      const L = R * (1.4 + Math.min(upSpd, 110) / 55);
      const z = top - 0.7;
      const nAlong = 4 + Math.round(L / 4);
      for (let i = 0; i <= nAlong; i++) {
        const t = i / nAlong, along = lerp(-R * 0.35, L, t), wid = R * lerp(0.85, 1.7, t);
        const across = 2 + Math.round(wid / 4);
        for (let k = 0; k < across; k++) {
          const off = across === 1 ? 0 : lerp(-wid * 0.6, wid * 0.6, k / (across - 1)) + (r() - 0.5) * 1.2;
          const x = ax * along - ay * off, y = ay * along + ax * off;
          const size = wid * (0.42 + 0.2 * r()) / Math.sqrt(across / 2);
          add(x, y, z + (r() - 0.5) * 0.5, Math.max(size, 1.2), lerp(0.75, 0.45, t), [236, 238, 243]);
        }
      }
      // Overshooting top: a dome above the updraft of the strongest storms.
      if (strong) add(ax * R * 0.3, ay * R * 0.3, top + 0.2, R * 0.4, 1.1, [250, 251, 253]);
    }
    return { puffs, R, top };
  }

  let m3 = null, overlay = null, raf = 0, lastFrame = 0, animT = 0;
  let stormData = null, wind = null, windErr = '', grid = null, region = null, scene = null, loading = false, timer = null, moveTimer = null;

  function buildScene() {
    if (!stormData) return;
    const puffs = [], shapes = new Map();
    const reg = region || FL;
    const near = s => s.lat > reg.s - 1.5 && s.lat < reg.n + 1.5 && s.lon > reg.w - 1.5 && s.lon < reg.e + 1.5;
    const storms = stormData.storms.filter(near);
    for (const s of storms) { const sh = stormPuffs(s, wind); shapes.set(s.id, sh); puffs.push(...sh.puffs); }
    const inStorm = (lat, lon, pad) => storms.find(s => Math.hypot((s.lat - lat) * 111.32, (s.lon - lon) * 111.32 * COS(lat)) < shapes.get(s.id).R + pad);
    // Rain clouds (stratiform deck) over radar echoes that are not part of a tracked storm.
    const drops = [];
    if (grid) {
      const r = rng('deck' + Math.round(grid.b.w * 10));
      let strat = grid.cells.filter(c => !inStorm(c.lat, c.lon, 2));
      const stride = Math.max(1, Math.ceil(strat.length / 700));
      strat = strat.filter((_, i) => i % stride === 0);
      for (const c of strat) {
        const k = clamp((c.dbz - 18) / 27, 0, 1);
        const g = Math.round(lerp(212, 150, k));
        puffs.push({ lon: c.lon + (r() - 0.5) * grid.dLon * 0.4, lat: c.lat + (r() - 0.5) * grid.dLat * 0.4, z: 2.4 + r() * 0.8 + k * 0.8,
          sx: grid.cellKm * stride ** 0.5 * (0.55 + r() * 0.25), sy: grid.cellKm * stride ** 0.5 * (0.55 + r() * 0.25), sz: 0.3 + k * 0.35, c: [g, g + 4, g + 12], rc: c });
      }
      // Falling rain: streaks from the cloud base to the ground, more where it rains harder.
      for (const c of grid.cells) {
        if (c.rate < 0.02) continue;
        const n = Math.min(6, 1 + Math.floor(c.rate * 5));
        const st = inStorm(c.lat, c.lon, 0);
        const zTop = st ? BASE_KM : 2.0;
        const k = clamp(c.rate / 1.5, 0, 1);
        const col = [Math.round(lerp(165, 225, k)), Math.round(lerp(195, 240, k)), 255, Math.round(lerp(120, 235, k))];
        for (let i = 0; i < n && drops.length < 5000; i++) {
          const lon = c.lon + (r() - 0.5) * grid.dLon, lat = c.lat + (r() - 0.5) * grid.dLat;
          const t0 = r() * RAIN_P, fall = 0.55 + r() * 0.25;
          drops.push({ lon, lat, zTop, ts: [t0, t0 + fall], col }, { lon, lat, zTop, ts: [t0 + RAIN_P, t0 + RAIN_P + fall], col });
        }
      }
    }
    // Wind streamlines at each level, seeded over the area on screen and moved with the model wind.
    const streams = [];
    if (wind) {
      const r = rng('wind' + Math.round(reg.w * 10) + Math.round(reg.s * 10));
      WLEVELS.forEach((l, li) => {
        if (li === 0) return;
        for (let n = 0; n < 120; n++) {
          let lat = lerp(reg.s, reg.n, r()), lon = lerp(reg.w, reg.e, r());
          const pts = [], t0 = r() * WIND_P, path = [];
          for (let i = 0; i < 46; i++) {
            const w = windAt(wind, li, lat, lon);
            if (!w) break;
            path.push([lon, lat]); pts.push(t0 + i * 0.1);
            const ms = 0.514444, dt = 60;                       // one step = 1 minute of real wind
            lon += w[0] * ms * dt / (111320 * COS(lat)); lat += w[1] * ms * dt / 111320;
          }
          if (path.length < 4) continue;
          const spd = Math.hypot(...(windAt(wind, li, path[0][1], path[0][0]) || [0, 0]));
          streams.push({ li, km: l.km, path, ts: pts, spd }, { li, km: l.km, path, ts: pts.map(t => t + WIND_P), spd });
        }
      });
    }
    const tracks = storms.filter(s => s.mph > 2).map(s => {
      const km = s.mph * 1.609 * 0.5, rad = s.toDeg * Math.PI / 180;
      return { s, from: [s.lon, s.lat], to: offset(s.lat, s.lon, Math.sin(rad) * km, Math.cos(rad) * km) };
    });
    // Rotation: spinning rings at 3 heights around each rotating storm (mesocyclones sit ~5,000-20,000 ft up),
    // turning counter-clockwise like Northern Hemisphere storm rotation.
    const rot = [], rings = [];
    for (const s of storms) {
      const lvl = rotLevel(s);
      if (!lvl) continue;
      const sh = shapes.get(s.id);
      rot.push({ s, lvl, R: sh.R, top: sh.top });
      [1.6, 3.4, 5.4].filter(z => z < sh.top).forEach((zKm, i) => {
        const rad = sh.R * (1.4 - i * 0.12), path = [], ts = [], phase = i * 0.33 * ROT_P;
        for (let k = 0; k <= 48; k++) {
          const a = (k / 48) * Math.PI * 2;
          path.push(offset(s.lat, s.lon, Math.cos(a) * rad, Math.sin(a) * rad)); ts.push(phase + (k / 48) * ROT_P);
        }
        rings.push({ s, lvl, zKm, path, ts }, { s, lvl, zKm, path, ts: ts.map(t => t + ROT_P) });
      });
    }
    scene = { puffs, drops, streams, tracks, storms, shapes, rot, rings };
  }

  // ---------------- render ----------------
  const TIP = { background: 'rgba(13,17,23,.94)', color: '#e6edf3', fontSize: '12px', borderRadius: '6px', padding: '7px 9px', border: '1px solid #30363d', maxWidth: '260px' };
  function stormTip(s) {
    const sh = scene?.shapes.get(s.id);
    const lvl = rotLevel(s);
    const flags = lvl ? `<b style="color:rgb(${ROT[lvl].color.join(',')})">${ROT[lvl].label}</b>${s.mesoRank ? ` <span style="color:#8b949e">(strength ${s.mesoRank})</span>` : ''}` +
      (s.tvs && s.meso ? '<br><span style="color:#ffb347">also a mesocyclone</span>' : '') : '';
    return `<b>Storm ${s.sid}</b> <span style="color:#8b949e">(${s.radar} radar)</span><br>` +
      `${s.dbz} dBZ max · tops ~${ft(s.topKm).toLocaleString()} ft<br>` +
      `VIL ${s.vil} kg/m² · hail chance ${s.poh}%${s.hail ? ` (up to ${s.hail} in)` : ''}<br>` +
      (s.mph > 2 ? `moving ${compass(s.toDeg)} at ${Math.round(s.mph)} mph` : 'nearly stationary') + '<br>' +
      (flags ? flags + '<br>' : '') + `${fromTampa(s.lat, s.lon)}<br>` +
      `<span style="color:#8b949e">3D cloud ~${sh ? ft(sh.top).toLocaleString() : '?'} ft tall (estimated)</span>`;
  }

  function layers() {
    if (!scene || !window.deck) return [];
    const vex = prefs.vex, see = prefs.clouds === 'see';
    const alpha = Math.round((see ? prefs.opSee : prefs.opSolid) * 2.55);
    const L2 = [];
    if (prefs.ground && grid) {
      L2.push(new deck.BitmapLayer({ id: 's3-ground', image: grid.url, bounds: [grid.b.w, grid.b.s, grid.b.e, grid.b.n], opacity: 0.55 }));
    }
    if (prefs.tracks && scene.tracks.length) {
      L2.push(new deck.LineLayer({ id: 's3-tracks', data: scene.tracks, getSourcePosition: d => [...d.from, 60], getTargetPosition: d => [...d.to, 60],
        getColor: d => d.s.dbz >= 55 ? [255, 80, 80, 240] : [255, 179, 71, 230], getWidth: 3, widthUnits: 'pixels' }));
      L2.push(new deck.ScatterplotLayer({ id: 's3-track-ends', data: scene.tracks, getPosition: d => [...d.to, 60], getRadius: 900, radiusMinPixels: 3,
        getFillColor: d => d.s.dbz >= 55 ? [255, 80, 80, 255] : [255, 179, 71, 255] }));
    }
    const tRain = RAIN_P + (animT % RAIN_P), tWind = WIND_P + (animT % WIND_P);
    if (prefs.rain && scene.drops.length) {
      L2.push(new deck.TripsLayer({ id: 's3-rain', data: scene.drops, getPath: d => [[d.lon, d.lat, d.zTop * 1000 * vex], [d.lon, d.lat, 0]],
        getTimestamps: d => d.ts, getColor: d => d.col, currentTime: tRain, trailLength: 0.22, fadeTrail: true,
        widthUnits: 'pixels', getWidth: 1.6, billboard: true, capRounded: true, updateTriggers: { getPath: vex } }));
    }
    if (prefs.wind && scene.streams.length) {
      const on = scene.streams.filter(s => prefs.lv[WLEVELS[s.li].key]);
      L2.push(new deck.TripsLayer({ id: 's3-wind', data: on, getPath: d => d.path.map(p => [p[0], p[1], d.km * 1000 * vex]),
        getTimestamps: d => d.ts, getColor: d => [...WLEVELS[d.li].color, 235], currentTime: tWind, trailLength: 1.3, fadeTrail: true,
        widthUnits: 'pixels', getWidth: d => clamp(1.4 + d.spd / 30, 1.4, 4), capRounded: true, jointRounded: true,
        updateTriggers: { getPath: vex } }));
    }
    // Rotation: tint rotating storms toward their level color; optionally fade every other cloud.
    const rotOn = prefs.rot && scene.rot.length > 0, fade = rotOn && prefs.fade;
    const cloudColor = d => {
      const lvl = rotOn && d.s ? rotLevel(d.s) : 0;
      if (lvl) { const c = ROT[lvl].color, k = 0.38; return [0, 1, 2].map(i => Math.round(d.c[i] * (1 - k) + c[i] * k)).concat(alpha); }
      const a = d.rc ? Math.round(alpha * 0.7) : alpha;
      return [...d.c, fade ? Math.round(a * 0.22) : a];
    };
    if (rotOn) {
      const pulse = 1 + 0.18 * Math.sin(animT * 3.2);
      L2.push(new deck.ScatterplotLayer({ id: 's3-rot-ground', data: scene.rot, getPosition: d => [d.s.lon, d.s.lat, 80],
        getRadius: d => d.R * 1000 * 1.55 * pulse, stroked: true, filled: true, lineWidthUnits: 'pixels', getLineWidth: 3,
        getLineColor: d => [...ROT[d.lvl].color, 255], getFillColor: d => [...ROT[d.lvl].color, 45],
        updateTriggers: { getRadius: pulse } }));
      L2.push(new deck.ColumnLayer({ id: 's3-rot-glow', data: scene.rot, getPosition: d => [d.s.lon, d.s.lat], diskResolution: 24,
        radius: 1, getElevation: d => d.top * 1000 * vex, extruded: true, getFillColor: d => [...ROT[d.lvl].color, 55],
        getRadius: d => d.R * 1000 * 0.55, material: false, pickable: true, parameters: { depthWriteEnabled: false },
        updateTriggers: { getElevation: vex } }));
    }
    L2.push(new deck.SimpleMeshLayer({ id: 's3-clouds', data: scene.puffs, mesh: SPHERE,
      getPosition: d => [d.lon, d.lat, d.z * 1000 * vex], getScale: d => [d.sx * 1000, d.sy * 1000, d.sz * 1000 * vex],
      getColor: cloudColor, pickable: true, autoHighlight: !see, highlightColor: [255, 236, 160, 90],
      material: { ambient: 0.62, diffuse: 0.5, shininess: 6, specularColor: [28, 28, 30] },
      parameters: see || fade ? { depthWriteEnabled: false } : { depthWriteEnabled: true },
      updateTriggers: { getPosition: vex, getScale: vex, getColor: [alpha, rotOn, fade] } }));
    if (rotOn) {
      // Spinning rings drawn on top of the clouds so rotation stays visible even inside solid clouds.
      L2.push(new deck.TripsLayer({ id: 's3-rot-rings', data: scene.rings, getPath: d => d.path.map(p => [p[0], p[1], d.zKm * 1000 * vex]),
        getTimestamps: d => d.ts, getColor: d => [...ROT[d.lvl].color, 255], currentTime: ROT_P + (animT % ROT_P), trailLength: ROT_P * 0.62,
        fadeTrail: true, widthUnits: 'pixels', getWidth: d => d.lvl === 3 ? 5 : 4, capRounded: true, jointRounded: true,
        parameters: { depthCompare: 'always' }, updateTriggers: { getPath: vex } }));
    }
    // Layers from other add-ons (e.g. addons/flights3d.js), drawn with the clouds so they hide inside solid clouds.
    for (const f of hooks.layers) { try { L2.push(...(f({ vex, animT, see }) || [])); } catch (e) { console.warn(e); } }
    if (prefs.labels || rotOn) {
      const rotating = rotOn ? scene.rot.map(r => r.s) : [];
      const strongest = prefs.labels ? scene.storms.filter(s => s.dbz >= 45 && !rotating.includes(s)).sort((a, b) => b.dbz - a.dbz).slice(0, 8) : [];
      const lab = [...rotating.slice(0, 12), ...strongest];
      L2.push(new deck.TextLayer({ id: 's3-labels', data: lab, characterSet: 'auto',
        getPosition: s => [s.lon, s.lat, (scene.shapes.get(s.id)?.top || 10) * 1000 * vex + 2500],
        getText: s => {
          const lvl = rotOn ? rotLevel(s) : 0;
          const tag = lvl ? ['', 'weak rotation · ', 'ROTATION · ', 'TORNADO SIGNATURE · '][lvl] : '';
          return `${tag}${s.dbz} dBZ${s.mph > 2 ? ` · ${compass(s.toDeg)} ${Math.round(s.mph)} mph` : ''}${!rotOn && s.tvs ? ' · TVS' : !rotOn && s.meso ? ' · rotation' : ''}`;
        },
        getSize: s => rotOn && rotLevel(s) >= 2 ? 13 : 11,
        getColor: s => { const lvl = rotOn ? rotLevel(s) : 0; return lvl ? [...ROT[lvl].color, 255] : s.tvs ? [255, 120, 120, 255] : [255, 255, 255, 255]; },
        updateTriggers: { getText: rotOn, getSize: rotOn, getColor: rotOn }, fontWeight: 700,
        outlineWidth: 3, outlineColor: [13, 17, 23, 255], fontSettings: { sdf: true }, billboard: true,
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', parameters: { depthCompare: 'always' } }));
    }
    L2.push(new deck.ScatterplotLayer({ id: 's3-home', data: [HOME], getPosition: d => [d.lon, d.lat], getRadius: 1600, radiusMinPixels: 5,
      getFillColor: [255, 255, 255, 230], getLineColor: [13, 17, 23, 255], stroked: true, lineWidthMinPixels: 2 }));
    L2.push(new deck.TextLayer({ id: 's3-home-label', data: [HOME], getPosition: d => [d.lon, d.lat], getText: () => 'Tampa',
      getSize: 14, getColor: [255, 255, 255, 255], getPixelOffset: [0, -16], fontWeight: 700,
      outlineWidth: 3, outlineColor: [13, 17, 23, 255], fontSettings: { sdf: true } }));
    return L2;
  }
  function render() { if (overlay) overlay.setProps({ layers: layers() }); }

  function tick(now) {
    if (ov.hidden || !prefs.animate) { raf = 0; return; }
    raf = requestAnimationFrame(tick);
    if (now - lastFrame < 33) return;                    // ~30 frames a second is plenty
    lastFrame = now; animT = now / 1000;
    render();
  }
  const startAnim = () => { if (!raf && prefs.animate && !ov.hidden) raf = requestAnimationFrame(tick); };

  // ---------------- side panel ----------------
  function renderSide() {
    ov.querySelectorAll('.s3-seg button').forEach(b => b.classList.toggle('on', b.dataset.cl === prefs.clouds));
    $('#s3Op').value = prefs.clouds === 'see' ? prefs.opSee : prefs.opSolid;
    ov.querySelectorAll('[data-p]').forEach(cb => { cb.checked = !!prefs[cb.dataset.p]; });
    ov.querySelectorAll('[data-lv]').forEach(cb => { cb.checked = !!prefs.lv[cb.dataset.lv]; cb.disabled = !prefs.wind; });
    $('#s3Levels').classList.toggle('off', !prefs.wind);
    const fadeCb = ov.querySelector('[data-p="fade"]');
    fadeCb.disabled = !prefs.rot; fadeCb.closest('label').classList.toggle('s3-off', !prefs.rot);
    $('#s3Vex').value = prefs.vex; $('#s3VexV').textContent = prefs.vex;
  }

  function renderInfo() {
    const near = (stormData?.storms || []).map(s => ({ s, mi: miFromTampa(s.lat, s.lon) })).filter(x => x.mi < 120)
      .sort((a, b) => b.s.dbz - a.s.dbz).slice(0, 6);
    $('#s3List').innerHTML = !stormData ? '<span class="muted">Loading…</span>' : near.length ? near.map((x, i) =>
      `<button type="button" class="s3-st" data-i="${i}"><b>${x.s.dbz} dBZ</b> ${fromTampa(x.s.lat, x.s.lon)}<br>` +
      `<span>${x.s.mph > 2 ? `moving ${compass(x.s.toDeg)} ${Math.round(x.s.mph)} mph` : 'stationary'} · tops ${ft(x.s.topKm).toLocaleString()} ft${x.s.tvs ? ' · TVS' : x.s.meso ? ' · rotation' : ''}</span></button>`).join('')
      : '<span class="muted">No storms within 120 mi of Tampa right now.</span>';
    $('#s3List').querySelectorAll('.s3-st').forEach(b => b.addEventListener('click', () => {
      const s = near[+b.dataset.i].s;
      m3?.flyTo({ center: [s.lon, s.lat], zoom: 8.4, pitch: 58, bearing: m3.getBearing(), duration: 1600 });
    }));
    // Rotating storms, strongest rotation first, nearest Tampa breaking ties.
    const rotList = (stormData?.storms || []).filter(s => rotLevel(s)).map(s => ({ s, lvl: rotLevel(s), mi: miFromTampa(s.lat, s.lon) }))
      .filter(x => x.mi < 200).sort((a, b) => b.lvl - a.lvl || a.mi - b.mi).slice(0, 6);
    $('#s3RotList').innerHTML = !stormData ? '' : rotList.length ? rotList.map((x, i) =>
      `<button type="button" class="s3-st s3-rot" data-r="${i}" style="border-left:3px solid rgb(${ROT[x.lvl].color.join(',')})">` +
      `<b style="color:rgb(${ROT[x.lvl].color.join(',')})">${ROT[x.lvl].label}</b><br><span>${fromTampa(x.s.lat, x.s.lon)} · ${x.s.dbz} dBZ` +
      `${x.s.mph > 2 ? ` · moving ${compass(x.s.toDeg)} ${Math.round(x.s.mph)} mph` : ''}</span></button>`).join('')
      : '<span class="muted small">No rotation detected within 200 mi of Tampa right now.</span>';
    $('#s3RotList').querySelectorAll('.s3-rot').forEach(b => b.addEventListener('click', () => {
      const s = rotList[+b.dataset.r].s;
      if (!prefs.rot) { prefs.rot = true; save(); renderSide(); render(); }
      m3?.flyTo({ center: [s.lon, s.lat], zoom: 8.4, pitch: 58, bearing: m3.getBearing(), duration: 1600 });
    }));
    $('#s3RotLeg').innerHTML = prefs.rot && scene?.rot.length ? ROT.slice(1).map((r, i) =>
      scene.rot.some(x => x.lvl === i + 1) ? `<span><i style="background:rgb(${r.color.join(',')});height:8px;border-radius:50%;width:8px"></i>${r.label} (${scene.rot.filter(x => x.lvl === i + 1).length})</span>` : '').join('') : '';
    if (!scene) { $('#s3Stats').textContent = ''; return; }
    const st = scene.storms;
    const tallest = st.reduce((a, s) => (!a || s.topKm > a.topKm ? s : a), null);
    const strongest = st.reduce((a, s) => (!a || s.dbz > a.dbz ? s : a), null);
    const rot = st.filter(s => s.meso || s.tvs).length;
    $('#s3Time').textContent = stormData ? `· storms ${tfmt(stormData.at)}` : '';
    $('#s3Stats').innerHTML = st.length
      ? `<b>${st.length}</b> storm${st.length === 1 ? '' : 's'} in this area · strongest <b>${strongest.dbz} dBZ</b> ${fromTampa(strongest.lat, strongest.lon)} · ` +
        `tallest tops <b>${ft(tallest.topKm).toLocaleString()} ft</b>${rot ? ` · <b style="color:#ffb347">${rot} with rotation</b>` : ''}` +
        `<span class="muted"> · radar storm cells + mosaic (IEM)${wind ? ', wind Open-Meteo' : ''}</span>`
      : `No active storm cells in this area right now${grid?.cells.length ? ' (light rain clouds shown)' : ''}.`;
    if (windErr) $('#s3Stats').innerHTML += `<br><span class="muted">Wind not shown: ${windErr}</span>`;
    $('#s3WLeg').innerHTML = prefs.wind && wind ? WLEVELS.slice(1).filter(l => prefs.lv[l.key])
      .map(l => `<span><i style="background:rgb(${l.color.join(',')})"></i>${l.label}</span>`).join('') : '';
  }

  // ---------------- loading ----------------
  function regionFromLeaflet() {
    const b = map.getBounds();
    return clampRegion({ w: b.getWest(), s: b.getSouth(), e: b.getEast(), n: b.getNorth() });
  }
  function regionFrom3D() {
    const c = m3.getCanvas(), W = c.clientWidth, H = c.clientHeight;
    const pts = [[0, H * 0.35], [W, H * 0.35], [0, H], [W, H], [W / 2, H / 2]].map(p => m3.unproject(p));
    const lats = pts.map(p => p.lat), lons = pts.map(p => p.lng);
    return clampRegion({ w: Math.min(...lons), s: Math.min(...lats), e: Math.max(...lons), n: Math.max(...lats) });
  }
  function clampRegion(r) {
    const cLat = (r.s + r.n) / 2, cLon = (r.w + r.e) / 2;
    const hLat = clamp((r.n - r.s) / 2, 0.5, 3), hLon = clamp((r.e - r.w) / 2, 0.5 / COS(cLat), 3.5);
    return { w: cLon - hLon, e: cLon + hLon, s: cLat - hLat, n: cLat + hLat };
  }

  async function loadAll(r, quiet) {
    if (loading) return;
    loading = true;
    if (r) region = r;
    const busy = $('#s3Busy');
    if (!quiet) { busy.hidden = false; busy.textContent = 'Building storm clouds…'; }
    const [s, g, w] = await Promise.allSettled([
      loadStorms(),
      loadGrid(region),
      wind && Date.now() - wind.at < 30 * 60e3 ? Promise.resolve(null) : loadWind(),
    ]);
    if (s.status === 'fulfilled') stormData = s.value;
    if (g.status === 'fulfilled') grid = g.value;
    if (w.status === 'fulfilled' && w.value) { wind = indexWind(w.value); windErr = ''; }
    else if (w.status === 'rejected') windErr = w.reason?.message || 'unavailable';
    buildScene(); render(); renderInfo();
    $s('#s3Pill').textContent = scene ? `${scene.storms.length} storms` : 'error';
    if (s.status === 'rejected' && g.status === 'rejected') $('#s3Stats').textContent = 'Could not load storm data (check internet connection).';
    busy.hidden = true;
    loading = false;
  }

  // Reload rain and clouds when the camera moves well outside the loaded area.
  function onMove() {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!m3 || !region || loading) return;
      const c = m3.getCenter();
      const hx = (region.e - region.w) / 2, hy = (region.n - region.s) / 2;
      const cx = (region.e + region.w) / 2, cy = (region.n + region.s) / 2;
      if (Math.abs(c.lng - cx) > hx * 0.55 || Math.abs(c.lat - cy) > hy * 0.55) loadAll(regionFrom3D(), true);
    }, 900);
  }

  async function ensureLibs() {
    if (window.maplibregl && window.deck) return;
    if (!document.querySelector(`link[href="${LIBS.css}"]`)) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = LIBS.css; document.head.appendChild(l); }
    for (const [k, src] of [['maplibregl', LIBS.maplibre], ['deck', LIBS.deck]]) {
      if (window[k]) continue;
      if (document.querySelector(`script[src="${src}"]`)) await waitFor(() => window[k], 30000);   // the 3D rainfall view is already loading it
      else await loadScript(src);
    }
  }

  function fitPadding() {
    if (!m3) return;
    const top = $('.s3-top').offsetTop + $('.s3-top').offsetHeight + 10;
    const side = ov.classList.contains('s3-folded') || innerWidth <= 760 ? 0 : $('#s3Side').offsetWidth + 20;
    m3.setPadding({ top, bottom: $('.s3-bottom').offsetHeight + 30, left: 0, right: side });
  }

  async function open() {
    ov.hidden = false;
    $s('#s3Pill').textContent = 'loading';
    const busy = $('#s3Busy');
    busy.hidden = false; busy.textContent = 'Loading 3D map…';
    renderSide();
    try { await ensureLibs(); } catch {
      busy.textContent = 'Could not load the 3D map libraries (check internet connection).';
      return;
    }
    const c = map.getCenter();
    if (!m3) {
      m3 = new maplibregl.Map({
        container: $('#s3dMap'),
        style: {
          version: 8,
          sources: {
            sat: { type: 'raster', tileSize: 256, maxzoom: 18, attribution: 'Imagery &copy; Esri · Storms NOAA/IEM · Wind Open-Meteo',
              tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'] },
            ref: { type: 'raster', tileSize: 256, maxzoom: 18,
              tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'] },
          },
          layers: [{ id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-brightness-max': 0.8 } },
            { id: 'ref', type: 'raster', source: 'ref', paint: { 'raster-opacity': 0.75 } }],
        },
        center: [c.lng, c.lat], zoom: Math.min(map.getZoom() - 0.6, 9), pitch: 60, bearing: -20, maxPitch: 80, antialias: true,
      });
      m3.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
      overlay = new deck.MapboxOverlay({
        interleaved: false, layers: [],
        onClick: info => { for (const f of hooks.click) { try { if (f(info)) return true; } catch (e) { console.warn(e); } } },
        getTooltip: ({ object }) => {
          if (!object) return null;
          if (object.s) return { html: stormTip(object.s), style: TIP };
          for (const f of hooks.tips) { const h = f(object); if (h) return { html: h, style: TIP }; }
          if (object.rc) return { html: `<b>Rain cloud</b> (estimated)<br>${object.rc.dbz.toFixed(0)} dBZ · ~${object.rc.rate.toFixed(2)} in/hr rain<br>${fromTampa(object.rc.lat, object.rc.lon)}`, style: TIP };
          return null;
        },
      });
      m3.addControl(overlay);
      m3.on('moveend', onMove);
      new ResizeObserver(fitPadding).observe($('.s3-top'));
      new ResizeObserver(fitPadding).observe($('.s3-bottom'));
      new ResizeObserver(fitPadding).observe($('#s3Side'));
      await new Promise(res => m3.loaded() ? res() : m3.once('load', res));
      fitPadding();
    } else {
      m3.jumpTo({ center: [c.lng, c.lat], zoom: Math.min(map.getZoom() - 0.6, 9) });
      m3.resize(); fitPadding();
    }
    await loadAll(regionFromLeaflet());
    startAnim();
    ov.dispatchEvent(new Event('s3open'));
    clearInterval(timer);
    timer = setInterval(() => { if (!ov.hidden) loadAll(null, true); }, 2 * 60e3);
  }

  function close() {
    ov.hidden = true;
    clearInterval(timer); timer = null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    $s('#s3On').checked = false;
    $s('#s3Pill').textContent = 'off';
    ov.dispatchEvent(new Event('s3close'));
  }

  // ---------------- events ----------------
  $s('#s3On').addEventListener('change', e => (e.target.checked ? open() : close()));
  $('#s3Close').addEventListener('click', close);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !ov.hidden) close(); });
  $('#s3Opt').addEventListener('click', () => { ov.classList.toggle('s3-folded'); fitPadding(); });
  ov.querySelectorAll('.s3-seg button').forEach(b => b.addEventListener('click', () => {
    prefs.clouds = b.dataset.cl; save(); renderSide(); render();
  }));
  $('#s3Op').addEventListener('input', e => { prefs[prefs.clouds === 'see' ? 'opSee' : 'opSolid'] = +e.target.value; save(); render(); });
  ov.querySelectorAll('[data-p]').forEach(cb => cb.addEventListener('change', () => {
    prefs[cb.dataset.p] = cb.checked; save(); renderSide(); renderInfo(); render();
    if (cb.dataset.p === 'animate') startAnim();
  }));
  ov.querySelectorAll('[data-lv]').forEach(cb => cb.addEventListener('change', () => { prefs.lv[cb.dataset.lv] = cb.checked; save(); renderInfo(); render(); }));
  $('#s3Vex').addEventListener('input', e => { prefs.vex = +e.target.value; $('#s3VexV').textContent = prefs.vex; save(); render(); });
  $('#s3Tampa').addEventListener('click', () => m3?.flyTo({ center: [HOME.lon, HOME.lat], zoom: 8.3, pitch: 60, bearing: -20, duration: 1600 }));
  $('#s3Reset').addEventListener('click', () => m3?.easeTo({ pitch: 60, bearing: -20, duration: 800 }));
  $('#s3Here').addEventListener('click', () => m3 && loadAll(regionFrom3D()));

  // Hooks for other add-ons: extra deck.gl layers, tooltips, clicks, a side-panel slot and a bottom slot.
  window.Storm3D = { open: () => { if (ov.hidden) { $s('#s3On').checked = true; return open(); } }, isOpen: () => !ov.hidden, element: ov,
    counts: () => scene && { storms: scene.storms.length, puffs: scene.puffs.length, drops: scene.drops.length, streams: scene.streams.length },
    hooks, render: () => render(), startAnim: () => startAnim(), map: () => m3, region: () => region, vex: () => prefs.vex,
    animating: () => prefs.animate, storms: () => scene?.storms || [], shapes: () => scene?.shapes, side: $('#s3Ext'), bottom: $('#s3ExtBottom'), fromTampa, compass, offset };
})();
