/* WeatherBoy flight relay - Cloudflare Worker.
 *
 * Why it exists: the free live ADS-B feeds (adsb.fi, adsb.lol) do not let web pages read them directly,
 * so the WeatherBoy 3D storm clouds view asks this relay instead. The relay shares one upstream request per
 * area among every WeatherBoy user (about one every 10 s), so the community feeds see a single polite client.
 *
 * Endpoints (GET):
 *   /flights?lat=27.95&lon=-82.46&dist=150   aircraft within dist nautical miles (rounded to shared areas)
 *   /route?cs=AAL1234                         scheduled route for a callsign (origin / destination airports)
 *   /                                          health check
 *
 * Data sources (credit them where the data is shown):
 *   - Aircraft positions: adsb.fi open data (community ADS-B / MLAT receivers), fallback adsb.lol (ODbL).
 *   - Routes: adsbdb.com (callsign schedule database; may not match today's actual flight).
 *
 * Deploy: Cloudflare dashboard -> Workers & Pages -> Create -> Worker -> name it -> Deploy -> Edit code ->
 * replace everything with this file -> Deploy. No keys, secrets or storage needed.
 * Deployed at https://weatherboy-flights.logansroe.workers.dev (the dashboard copy is the same code on one line,
 * because the dashboard editor re-indents multi-line typing).
 */
const ALLOWED_ORIGINS = ['https://paups31.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765'];
const UA = 'WeatherBoy-Radar-relay/1.0 (non-commercial weather app; shared cached requests)';
const FLIGHT_TTL = 10e3;            // ms an area's aircraft list is reused
const ROUTE_TTL = 6 * 3600e3;       // ms a callsign's route is reused
const MIN_GAP = 1100;               // ms between upstream position requests (adsb.fi asks for <= 1 per second)
const DISTS = [60, 120, 180, 250];  // nautical-mile buckets (250 is the feeds' maximum)
const KEEP = ['hex', 'flight', 'r', 't', 'desc', 'ownOp', 'category', 'type', 'lat', 'lon', 'alt_baro', 'alt_geom',
  'gs', 'track', 'true_heading', 'track_rate', 'baro_rate', 'geom_rate', 'nav_altitude_mcp', 'nav_heading',
  'squawk', 'emergency', 'seen_pos', 'seen'];

const mem = new Map();              // key -> { at, body } (per worker instance)
const pending = new Map();          // key -> Promise (joins requests that arrive together)
let lastUpstream = 0;

export default {
  async fetch(req) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      Vary: 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET') return reply({ error: 'GET only' }, cors, 0, 405);
    const url = new URL(req.url);
    try {
      if (url.pathname === '/flights') return reply(await flights(url), cors, 5);
      if (url.pathname === '/route') return reply(await route(url), cors, 3600);
      return reply({ ok: true, service: 'WeatherBoy flight relay', endpoints: ['/flights?lat=&lon=&dist=', '/route?cs='] }, cors, 60);
    } catch (e) {
      return reply({ error: String(e?.message || e) }, cors, 0, 502);
    }
  },
};

function reply(obj, cors, maxAge, status = 200) {
  return new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), {
    status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${maxAge}` },
  });
}

async function cached(key, ttl, make) {
  const hit = mem.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.body;
  if (pending.has(key)) return pending.get(key);
  const p = (async () => {
    try {
      const body = await make();
      mem.set(key, { at: Date.now(), body });
      if (mem.size > 400) for (const [k, v] of mem) if (Date.now() - v.at > ROUTE_TTL) mem.delete(k);
      return body;
    } finally { pending.delete(key); }
  })();
  pending.set(key, p);
  return p;
}

async function getJson(u) {
  const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${new URL(u).host} ${r.status}`);
  return r.json();
}

async function flights(url) {
  const lat = Math.round(clamp(+url.searchParams.get('lat') || 27.95, -85, 85) * 2) / 2;   // 0.5-degree shared areas
  const lon = Math.round(clamp(+url.searchParams.get('lon') || -82.46, -180, 180) * 2) / 2;
  const want = clamp(+url.searchParams.get('dist') || 120, 10, 250);
  const dist = DISTS.find(d => d >= want) || 250;
  return cached(`f/${lat}/${lon}/${dist}`, FLIGHT_TTL, async () => {
    const wait = lastUpstream + MIN_GAP - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastUpstream = Date.now();
    let raw, src;
    try {
      raw = await getJson(`https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/${dist}`);
      src = 'adsb.fi';
    } catch {
      raw = await getJson(`https://api.adsb.lol/v2/point/${lat}/${lon}/${dist}`);
      src = 'adsb.lol';
    }
    const list = raw.aircraft || raw.ac || [];
    const now = raw.now > 1e11 ? raw.now : Math.round((raw.now || Date.now() / 1000) * 1000);   // adsb.fi: seconds, adsb.lol: ms
    const ac = list.filter(a => typeof a.lat === 'number' && typeof a.lon === 'number').map(a => {
      const o = {};
      for (const k of KEEP) if (a[k] !== undefined && a[k] !== null && a[k] !== '') o[k] = typeof a[k] === 'string' ? a[k].trim() : a[k];
      return o;
    });
    return JSON.stringify({ now, src, center: [lat, lon], dist, ac });
  });
}

async function route(url) {
  const cs = (url.searchParams.get('cs') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{3,8}$/.test(cs)) return JSON.stringify({ cs, none: true });
  return cached(`r/${cs}`, ROUTE_TTL, async () => {
    const r = await fetch(`https://api.adsbdb.com/v0/callsign/${cs}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
    if (r.status === 404) return JSON.stringify({ cs, none: true });
    if (!r.ok) throw new Error(`adsbdb ${r.status}`);
    const fr = (await r.json())?.response?.flightroute;
    if (!fr) return JSON.stringify({ cs, none: true });
    const ap = a => a && { icao: a.icao_code, iata: a.iata_code, name: a.name, city: a.municipality, lat: a.latitude, lon: a.longitude };
    return JSON.stringify({ cs, airline: fr.airline?.name || null, origin: ap(fr.origin), destination: ap(fr.destination), src: 'adsbdb.com' });
  });
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
