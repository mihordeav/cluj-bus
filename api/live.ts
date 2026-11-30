import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getIdentity, requireIdentity } from '../cursor/identity';

const BASE = 'https://api.tranzy.ai/v1/opendata';
const STATIC_TTL = 6 * 60 * 60 * 1000;
const VEHICLE_TTL = 15 * 1000;
const SPEED_MPS = 14 / 3.6;
const ROAD = 1.3;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 30;
const POLE_M = 80;
const PICKUP_M = 2400;
const EARTH = 6371000;

const TRUSTED_ORIGINS = [
  'https://cluj-bus.apps.grok.bot',
  'http://127.0.0.1:8081',
  'http://localhost:8081',
  'http://127.0.0.1:19006',
  'http://localhost:19006',
];

type LngLat = { lat: number; lon: number };
type Stop = { id: string; name: string; lat: number; lon: number };
type Polyline = { coords: LngLat[]; cum: number[]; length: number };
type Index = {
  routeById: Map<string, any>;
  tripById: Map<string, any>;
  stopList: Stop[];
  tripsByStop: Map<string, Set<string>>;
  shapes: Map<string, Polyline>;
  linesByStop: Map<string, string[]>;
};

const state: {
  agencyId: string | number | null;
  staticAt: number;
  index: Index | null;
  vehiclesAt: number;
  vehicles: any[];
} = {
  agencyId: null,
  staticAt: 0,
  index: null,
  vehiclesAt: 0,
  vehicles: [],
};

const buckets = new Map<string, { count: number; resetAt: number }>();

function haversine(a: LngLat, b: LngLat) {
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLat = p2 - p1;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a: LngLat, b: LngLat) {
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angleDiff(a: number, b: number) {
  return Math.abs((((a - b) % 360) + 540) % 360 - 180);
}

function list(value: any) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.data)) return value.data;
  return [];
}

function trustedOrigin(origin: string | null) {
  if (!origin) return null;
  if (TRUSTED_ORIGINS.includes(origin)) return origin;
  try {
    const url = new URL(origin);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return origin;
    if (url.hostname.endsWith('.apps.grok.bot')) return origin;
    if (url.hostname.endsWith('.cursor.app') || url.hostname.endsWith('.cursor.com')) return origin;
  } catch {
    return null;
  }
  return null;
}

function corsHeaders(request: Request) {
  const origin = trustedOrigin(request.headers.get('origin'));
  const headers: Record<string, string> = {
    'Cache-Control': 'private, no-store',
    Vary: 'Origin',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
  }
  return headers;
}

function rateLimit(key: string) {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + RATE_WINDOW_MS };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count <= RATE_MAX;
}

async function tranzy(pathName: string, key: string, agency?: string | number | null) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-API-KEY': key };
  if (agency != null) headers['X-Agency-Id'] = String(agency);
  const response = await fetch(`${BASE}/${pathName}`, { headers });
  if (!response.ok) {
    const error: any = new Error(`${pathName} ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function pickAgency(payload: any) {
  const rows = list(payload);
  const named = rows.find((row: any) => /cluj/i.test(String(row.agency_name || row.name || '')));
  const row = named || rows[0];
  if (!row) return null;
  return row.agency_id ?? row.id ?? null;
}

/** GTFS for Cluj is lat≈46 / lon≈23. Swap only when the feed clearly inverted them. */
function normalizePair(rawLat: number, rawLon: number): LngLat | null {
  if (!Number.isFinite(rawLat) || !Number.isFinite(rawLon)) return null;
  let lat = rawLat;
  let lon = rawLon;
  const looksSwapped =
    lat > 22 && lat < 26 && lon > 45 && lon < 48 && !(rawLat > 45 && rawLat < 48 && rawLon > 22 && rawLon < 26);
  if (looksSwapped) {
    lat = rawLon;
    lon = rawLat;
  }
  if (lat < 46.5 || lat > 47.1 || lon < 23.2 || lon > 24.0) return null;
  return { lat, lon };
}

function buildPolyline(coords: LngLat[]): Polyline {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + haversine(coords[i - 1], coords[i]));
  }
  return { coords, cum, length: cum[cum.length - 1] ?? 0 };
}

function pointAlong(poly: Polyline, meters: number): { point: LngLat; bearing: number } {
  const m = Math.max(0, Math.min(poly.length, meters));
  let i = 1;
  while (i < poly.cum.length - 1 && poly.cum[i] < m) i++;
  const a = poly.coords[i - 1];
  const b = poly.coords[i] ?? a;
  const span = (poly.cum[i] ?? m) - (poly.cum[i - 1] ?? 0) || 1;
  const t = (m - (poly.cum[i - 1] ?? 0)) / span;
  return {
    point: {
      lon: a.lon + (b.lon - a.lon) * t,
      lat: a.lat + (b.lat - a.lat) * t,
    },
    bearing: bearing(a, b),
  };
}

function projectOnto(poly: Polyline, target: LngLat): { along: number; point: LngLat; distance: number } {
  let bestDistance = Infinity;
  let bestAlong = 0;
  let best = poly.coords[0] ?? target;
  for (let i = 1; i < poly.coords.length; i++) {
    const a = poly.coords[i - 1];
    const b = poly.coords[i];
    const span = (poly.cum[i] ?? 0) - (poly.cum[i - 1] ?? 0);
    const cos = Math.cos((a.lat * Math.PI) / 180);
    const abx = (b.lon - a.lon) * cos;
    const aby = b.lat - a.lat;
    const apx = (target.lon - a.lon) * cos;
    const apy = target.lat - a.lat;
    const ab2 = abx * abx + aby * aby || 1e-12;
    const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / ab2));
    const point = { lon: a.lon + (b.lon - a.lon) * t, lat: a.lat + (b.lat - a.lat) * t };
    const distance = haversine(point, target);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestAlong = (poly.cum[i - 1] ?? 0) + span * t;
      best = point;
    }
  }
  return { along: bestAlong, point: best, distance: bestDistance };
}

function buildShapes(rows: any[]): Map<string, Polyline> {
  const bags = new Map<string, Array<{ seq: number; lat: number; lon: number }>>();
  for (const row of rows) {
    const id = String(row.shape_id ?? '');
    if (!id) continue;
    const pair = normalizePair(
      Number(row.shape_pt_lat ?? row.lat ?? row.latitude),
      Number(row.shape_pt_lon ?? row.lon ?? row.longitude),
    );
    if (!pair) continue;
    const seq = Number(row.shape_pt_sequence ?? row.sequence ?? bags.get(id)?.length ?? 0);
    let bag = bags.get(id);
    if (!bag) bags.set(id, (bag = []));
    bag.push({ seq: Number.isFinite(seq) ? seq : bag.length, lat: pair.lat, lon: pair.lon });
  }
  const shapes = new Map<string, Polyline>();
  for (const [id, bag] of bags) {
    bag.sort((a, b) => a.seq - b.seq);
    const coords = bag.map((point) => ({ lat: point.lat, lon: point.lon }));
    if (coords.length < 2) continue;
    shapes.set(id, buildPolyline(coords));
  }
  return shapes;
}

function buildIndex(routes: any[], stops: any[], trips: any[], stopTimes: any[], shapes: any[]): Index {
  const routeById = new Map<string, any>();
  for (const route of routes) routeById.set(String(route.route_id), route);
  const tripById = new Map<string, any>();
  for (const trip of trips) tripById.set(String(trip.trip_id), trip);
  const stopList: Stop[] = [];
  for (const stop of stops) {
    const pair = normalizePair(Number(stop.stop_lat ?? stop.lat), Number(stop.stop_lon ?? stop.lon));
    if (!pair) continue;
    stopList.push({
      id: String(stop.stop_id),
      name: String(stop.stop_name || 'Stație').trim(),
      lat: pair.lat,
      lon: pair.lon,
    });
  }
  const tripsByStop = new Map<string, Set<string>>();
  for (const row of stopTimes) {
    const stopId = String(row.stop_id);
    const tripId = String(row.trip_id);
    let tripsAtStop = tripsByStop.get(stopId);
    if (!tripsAtStop) tripsByStop.set(stopId, (tripsAtStop = new Set()));
    tripsAtStop.add(tripId);
  }
  const shapeMap = buildShapes(shapes);
  const linesByStop = new Map<string, string[]>();
  for (const stop of stopList) {
    const lines = new Set<string>();
    const tripIds = tripsByStop.get(stop.id);
    if (tripIds) {
      for (const tripId of tripIds) {
        const trip = tripById.get(tripId);
        const routeId = trip ? String(trip.route_id) : '';
        const route = routeById.get(routeId);
        const line = String(route?.route_short_name || routeId || '').trim();
        if (line) lines.add(line);
      }
    }
    linesByStop.set(stop.id, [...lines]);
  }
  return { routeById, tripById, stopList, tripsByStop, shapes: shapeMap, linesByStop };
}

async function loadStatic(key: string) {
  if (state.index && Date.now() - state.staticAt < STATIC_TTL) return state.index;
  if (!state.agencyId) state.agencyId = pickAgency(await tranzy('agency', key));
  const agency = state.agencyId;
  const bags: Record<string, any[]> = {
    routes: [],
    stops: [],
    trips: [],
    stop_times: [],
    shapes: [],
  };
  for (const pathName of ['routes', 'stops', 'trips', 'stop_times', 'shapes'] as const) {
    bags[pathName].push(...list(await tranzy(pathName, key, agency)));
  }
  state.index = buildIndex(bags.routes, bags.stops, bags.trips, bags.stop_times, bags.shapes);
  state.staticAt = Date.now();
  return state.index;
}

async function loadVehicles(key: string) {
  if (Date.now() - state.vehiclesAt < VEHICLE_TTL) return state.vehicles;
  const payload = await tranzy('vehicles', key, state.agencyId);
  state.vehicles = list(payload);
  state.vehiclesAt = Date.now();
  return state.vehicles;
}

function readVehicle(row: any) {
  const pair = normalizePair(Number(row.latitude ?? row.lat), Number(row.longitude ?? row.lon));
  if (!pair) return null;
  return {
    id: String(row.id ?? row.vehicle_id ?? ''),
    fleet: String(row.label ?? row.vehicle_label ?? row.id ?? ''),
    tripId: row.trip_id != null ? String(row.trip_id) : '',
    routeId: row.route_id != null ? String(row.route_id) : '',
    lat: pair.lat,
    lon: pair.lon,
    bearing: Number(row.bearing ?? row.heading ?? 0) || 0,
  };
}

function lineOf(index: Index, vehicle: { tripId: string; routeId: string }) {
  const trip = index.tripById.get(vehicle.tripId);
  const routeId = vehicle.routeId || (trip ? String(trip.route_id) : '');
  const route = index.routeById.get(routeId);
  const shapeId = trip?.shape_id != null ? String(trip.shape_id) : '';
  return {
    line: String(route?.route_short_name || routeId || '?'),
    headsign: String(trip?.trip_headsign || route?.route_long_name || '').trim(),
    routeId,
    shapeId,
  };
}

function shapeFor(index: Index, shapeId: string, routeId: string): { id: string; poly: Polyline } | null {
  if (shapeId && index.shapes.has(shapeId)) return { id: shapeId, poly: index.shapes.get(shapeId)! };
  if (routeId) {
    for (const trip of index.tripById.values()) {
      if (String(trip.route_id) !== routeId) continue;
      const sid = trip.shape_id != null ? String(trip.shape_id) : '';
      if (sid && index.shapes.has(sid)) return { id: sid, poly: index.shapes.get(sid)! };
    }
  }
  return null;
}

function packShape(poly: Polyline) {
  return poly.coords.map((point) => [Number(point.lat.toFixed(6)), Number(point.lon.toFixed(6))]);
}

function nearbyCurbs(index: Index, here: LngLat) {
  const ranked = index.stopList
    .map((stop) => ({ stop, walkM: haversine(here, stop) }))
    .filter((row) => row.walkM <= PICKUP_M)
    .sort((a, b) => a.walkM - b.walkM);

  const used = new Set<string>();
  const curbs: Array<{
    id: string;
    name: string;
    lat: number;
    lon: number;
    walkM: number;
    lines: string[];
  }> = [];

  for (const { stop } of ranked) {
    if (used.has(stop.id)) continue;
    const poles = index.stopList.filter(
      (item) =>
        (item.name === stop.name || haversine(item, stop) <= POLE_M) && haversine(item, stop) <= POLE_M,
    );
    for (const pole of poles) used.add(pole.id);
    const nearest = poles.slice().sort((a, b) => haversine(here, a) - haversine(here, b))[0] ?? stop;
    const lines = new Set<string>();
    for (const pole of poles) {
      for (const line of index.linesByStop.get(pole.id) ?? []) lines.add(line);
    }
    curbs.push({
      id: nearest.id,
      name: nearest.name,
      lat: nearest.lat,
      lon: nearest.lon,
      walkM: haversine(here, nearest),
      lines: [...lines],
    });
  }
  return curbs;
}

function board(index: Index, vehicles: any[], lat: number, lon: number) {
  const here = { lat, lon };
  const curbs = nearbyCurbs(index, here);
  if (!curbs.length) {
    return { live: true, stop: null, stops: [], arrivals: [], nearby: [], shapes: {}, lineShapes: {} };
  }

  const nearest = curbs[0];
  const poles = index.stopList.filter(
    (stop) => stop.name === nearest.name && haversine(stop, nearest) <= POLE_M,
  );
  const tripIds = new Set<string>();
  for (const pole of poles) {
    const trips = index.tripsByStop.get(pole.id);
    if (trips) for (const tripId of trips) tripIds.add(tripId);
  }

  const stopAlongByShape = new Map<string, number>();
  for (const pole of poles) {
    for (const tripId of index.tripsByStop.get(pole.id) ?? []) {
      const trip = index.tripById.get(tripId);
      const shapeId = trip?.shape_id != null ? String(trip.shape_id) : '';
      const shaped = shapeFor(index, shapeId, trip ? String(trip.route_id) : '');
      if (!shaped || stopAlongByShape.has(shaped.id)) continue;
      stopAlongByShape.set(shaped.id, projectOnto(shaped.poly, pole).along);
    }
  }

  const neededShapes = new Set<string>();
  const nearby: any[] = [];
  const arrivals: any[] = [];

  for (const row of vehicles) {
    const vehicle = readVehicle(row);
    if (!vehicle || !vehicle.id) continue;
    const names = lineOf(index, vehicle);
    const shaped = shapeFor(index, names.shapeId, names.routeId);
    let latOut = vehicle.lat;
    let lonOut = vehicle.lon;
    let along: number | null = null;
    let shapeId = '';
    let bearingOut = vehicle.bearing;
    let remainingM = haversine(vehicle, nearest) * ROAD;

    if (shaped) {
      const projected = projectOnto(shaped.poly, vehicle);
      // Keep GPS if it is far off the published shape (detour / bad fix).
      if (projected.distance <= 180) {
        latOut = projected.point.lat;
        lonOut = projected.point.lon;
        along = projected.along;
        shapeId = shaped.id;
        neededShapes.add(shaped.id);
        const posed = pointAlong(shaped.poly, projected.along);
        if (!vehicle.bearing) bearingOut = posed.bearing;
        const stopAlong = stopAlongByShape.get(shaped.id);
        if (stopAlong != null) {
          remainingM = Math.max(0, stopAlong - projected.along) * ROAD;
          if (stopAlong < projected.along) {
            remainingM = Math.max(0, projected.along - stopAlong) * ROAD;
          }
        }
      }
    }

    const distance = haversine({ lat: latOut, lon: lonOut }, nearest);
    if (distance > 8000 && (along == null || remainingM > 8000)) continue;

    const marker = {
      id: vehicle.id,
      line: names.line,
      fleet: vehicle.fleet,
      lat: latOut,
      lon: lonOut,
      bearing: bearingOut,
      shapeId: shapeId || undefined,
      along: along != null ? Number(along.toFixed(1)) : undefined,
    };

    if (distance < 2500 || (along != null && remainingM < 2500)) nearby.push(marker);
    if (!vehicle.tripId || !tripIds.has(vehicle.tripId)) continue;
    const toStop = bearing({ lat: latOut, lon: lonOut }, nearest);
    if (distance > 120 && angleDiff(bearingOut, toStop) > 70 && bearingOut && along == null) continue;
    arrivals.push({
      ...marker,
      headsign: names.headsign,
      etaSeconds: remainingM / SPEED_MPS,
      remainingM,
    });
  }

  for (const curb of curbs.slice(0, 12)) {
    for (const line of curb.lines) {
      for (const trip of index.tripById.values()) {
        const route = index.routeById.get(String(trip.route_id));
        if (String(route?.route_short_name || '') !== line) continue;
        const sid = trip.shape_id != null ? String(trip.shape_id) : '';
        if (sid && index.shapes.has(sid)) neededShapes.add(sid);
      }
    }
  }

  const shapes: Record<string, number[][]> = {};
  for (const id of neededShapes) {
    const poly = index.shapes.get(id);
    if (poly) shapes[id] = packShape(poly);
  }

  const lineShapes: Record<string, string[]> = {};
  for (const id of neededShapes) {
    for (const trip of index.tripById.values()) {
      if (String(trip.shape_id ?? '') !== id) continue;
      const route = index.routeById.get(String(trip.route_id));
      const line = String(route?.route_short_name || '').trim();
      if (!line) continue;
      const bag = lineShapes[line] || (lineShapes[line] = []);
      if (!bag.includes(id)) bag.push(id);
    }
  }

  arrivals.sort((a, b) => a.etaSeconds - b.etaSeconds);
  nearby.sort((a, b) => haversine(a, nearest) - haversine(b, nearest));
  return {
    live: true,
    stop: { name: nearest.name, lat: nearest.lat, lon: nearest.lon, walkM: nearest.walkM },
    stops: curbs.slice(0, 12),
    arrivals: arrivals.slice(0, 6),
    nearby: nearby.slice(0, 24),
    shapes,
    lineShapes,
  };
}

async function compute(url: URL) {
  const key = process.env.TRANZY_API_KEY;
  if (!key) return { live: false, reason: 'key' };
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { live: false, reason: 'place' };
  if (lat < 46.72 || lat > 46.81 || lon < 23.52 || lon > 23.68) {
    return { live: true, stop: null, stops: [], arrivals: [], nearby: [], shapes: {}, lineShapes: {} };
  }
  try {
    const index = await loadStatic(key);
    const vehicles = await loadVehicles(key);
    return board(index, vehicles, lat, lon);
  } catch (error: any) {
    const status = error && error.status;
    if (status === 401 || status === 403) return { live: false, reason: 'key' };
    return { live: false, reason: 'upstream' };
  }
}

function clientKey(request: Request, sub?: string) {
  if (sub) return `sub:${sub}`;
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = (forwarded || request.headers.get('x-real-ip') || 'unknown').split(',')[0].trim();
  return `ip:${ip}`;
}

export async function OPTIONS(request: Request) {
  const headers = corsHeaders(request);
  if (!headers['Access-Control-Allow-Origin']) {
    return new Response(null, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
  }
  return new Response(null, { status: 204, headers });
}

export async function GET(request: Request) {
  const headers = corsHeaders(request);
  const identity = await requireIdentity(request);
  if (identity instanceof Response) {
    const body = await identity.text();
    return new Response(body || JSON.stringify({ error: 'unauthorized' }), {
      status: identity.status,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }

  if (!rateLimit(clientKey(request, identity.sub))) {
    return Response.json(
      { live: false, reason: 'rate' },
      { status: 429, headers: { ...headers, 'Retry-After': '60' } },
    );
  }

  const body = await compute(new URL(request.url));
  return Response.json(body, { headers });
}

const runningDirectly =
  typeof process !== 'undefined' &&
  !!process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (runningDirectly) {
  void (async () => {
    const http = await import('node:http');
    const port = Number(process.env.PORT || 8787);
    http
      .createServer(async (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => {
        if (!req.url || !req.url.startsWith('/api/live')) {
          res.writeHead(404);
          res.end();
          return;
        }
        const origin = trustedOrigin(typeof req.headers.origin === 'string' ? req.headers.origin : null);
        const baseHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, no-store',
          Vary: 'Origin',
        };
        if (origin) {
          baseHeaders['Access-Control-Allow-Origin'] = origin;
          baseHeaders['Access-Control-Allow-Credentials'] = 'true';
          baseHeaders['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
          baseHeaders['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
        }

        if (req.method === 'OPTIONS') {
          res.writeHead(origin ? 204 : 403, baseHeaders);
          res.end();
          return;
        }

        const identity = await getIdentity(req);
        if (!identity.verified) {
          res.writeHead(401, baseHeaders);
          res.end(JSON.stringify({ error: 'unauthorized', reason: identity.reason }));
          return;
        }
        const key = `sub:${identity.sub}`;
        if (!rateLimit(key)) {
          res.writeHead(429, { ...baseHeaders, 'Retry-After': '60' });
          res.end(JSON.stringify({ live: false, reason: 'rate' }));
          return;
        }
        const body = await compute(new URL(req.url, `http://127.0.0.1:${port}`));
        res.writeHead(200, baseHeaders);
        res.end(JSON.stringify(body));
      })
      .listen(port, '127.0.0.1', () => {
        console.log(`live api on http://127.0.0.1:${port}`);
      });
  })();
}
