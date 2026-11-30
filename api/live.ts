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

const TRUSTED_ORIGINS = [
  'https://cluj-bus.apps.grok.bot',
  'http://127.0.0.1:8081',
  'http://localhost:8081',
  'http://127.0.0.1:19006',
  'http://localhost:19006',
];

type Stop = { id: string; name: string; lat: number; lon: number };
type Index = {
  routeById: Map<string, any>;
  tripById: Map<string, any>;
  stopList: Stop[];
  tripsByStop: Map<string, Set<string>>;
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

function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const earth = 6371000;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLat = p2 - p1;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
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

async function tranzy(path: string, key: string, agency?: string | number | null) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-API-KEY': key };
  if (agency != null) headers['X-Agency-Id'] = String(agency);
  const response = await fetch(`${BASE}/${path}`, { headers });
  if (!response.ok) {
    const error: any = new Error(`${path} ${response.status}`);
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

function buildIndex(routes: any[], stops: any[], trips: any[], stopTimes: any[]): Index {
  const routeById = new Map<string, any>();
  for (const route of routes) routeById.set(String(route.route_id), route);
  const tripById = new Map<string, any>();
  for (const trip of trips) tripById.set(String(trip.trip_id), trip);
  const stopList = stops
    .filter((stop) => Number.isFinite(Number(stop.stop_lat)) && Number.isFinite(Number(stop.stop_lon)))
    .map((stop) => ({
      id: String(stop.stop_id),
      name: String(stop.stop_name || 'Stație').trim(),
      lat: Number(stop.stop_lat),
      lon: Number(stop.stop_lon),
    }));
  const tripsByStop = new Map<string, Set<string>>();
  for (const row of stopTimes) {
    const stopId = String(row.stop_id);
    const tripId = String(row.trip_id);
    let tripsAtStop = tripsByStop.get(stopId);
    if (!tripsAtStop) tripsByStop.set(stopId, (tripsAtStop = new Set()));
    tripsAtStop.add(tripId);
  }
  return { routeById, tripById, stopList, tripsByStop };
}

async function loadStatic(key: string) {
  if (state.index && Date.now() - state.staticAt < STATIC_TTL) return state.index;
  if (!state.agencyId) state.agencyId = pickAgency(await tranzy('agency', key));
  const agency = state.agencyId;
  const bags: Record<string, any[]> = { routes: [], stops: [], trips: [], stop_times: [] };
  for (const path of ['routes', 'stops', 'trips', 'stop_times'] as const) {
    bags[path].push(...list(await tranzy(path, key, agency)));
  }
  state.index = buildIndex(bags.routes, bags.stops, bags.trips, bags.stop_times);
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
  const lat = Number(row.latitude ?? row.lat);
  const lon = Number(row.longitude ?? row.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return {
    id: String(row.id ?? row.vehicle_id ?? ''),
    fleet: String(row.label ?? row.vehicle_label ?? row.id ?? ''),
    tripId: row.trip_id != null ? String(row.trip_id) : '',
    routeId: row.route_id != null ? String(row.route_id) : '',
    lat,
    lon,
    bearing: Number(row.bearing ?? row.heading ?? 0) || 0,
  };
}

function lineOf(index: Index, vehicle: { tripId: string; routeId: string }) {
  const trip = index.tripById.get(vehicle.tripId);
  const routeId = vehicle.routeId || (trip ? String(trip.route_id) : '');
  const route = index.routeById.get(routeId);
  return {
    line: String(route?.route_short_name || routeId || '?'),
    headsign: String(trip?.trip_headsign || route?.route_long_name || '').trim(),
  };
}

function board(index: Index, vehicles: any[], lat: number, lon: number) {
  const here = { lat, lon };
  let nearest: Stop | null = null;
  let nearestM = Infinity;
  for (const stop of index.stopList) {
    const meters = haversine(here, stop);
    if (meters < nearestM) {
      nearest = stop;
      nearestM = meters;
    }
  }
  if (!nearest || nearestM > 2500) {
    return { live: true, stop: null, arrivals: [], nearby: [] };
  }

  const poles = index.stopList.filter(
    (stop) => stop.name === nearest!.name && haversine(stop, nearest!) <= 80,
  );
  const tripIds = new Set<string>();
  for (const pole of poles) {
    const trips = index.tripsByStop.get(pole.id);
    if (trips) for (const tripId of trips) tripIds.add(tripId);
  }

  const nearby: any[] = [];
  const arrivals: any[] = [];
  for (const row of vehicles) {
    const vehicle = readVehicle(row);
    if (!vehicle || !vehicle.id) continue;
    const distance = haversine(vehicle, nearest);
    if (distance > 8000) continue;
    const names = lineOf(index, vehicle);
    const marker = {
      id: vehicle.id,
      line: names.line,
      fleet: vehicle.fleet,
      lat: vehicle.lat,
      lon: vehicle.lon,
      bearing: vehicle.bearing,
    };
    if (distance < 2500) nearby.push(marker);
    if (!vehicle.tripId || !tripIds.has(vehicle.tripId)) continue;
    const toStop = bearing(vehicle, nearest);
    if (distance > 120 && angleDiff(vehicle.bearing, toStop) > 70 && vehicle.bearing) continue;
    const remainingM = distance * ROAD;
    arrivals.push({
      ...marker,
      headsign: names.headsign,
      etaSeconds: remainingM / SPEED_MPS,
      remainingM,
    });
  }

  arrivals.sort((a, b) => a.etaSeconds - b.etaSeconds);
  nearby.sort((a, b) => haversine(a, nearest!) - haversine(b, nearest!));
  return {
    live: true,
    stop: { name: nearest.name, lat: nearest.lat, lon: nearest.lon, walkM: nearestM },
    arrivals: arrivals.slice(0, 6),
    nearby: nearby.slice(0, 24),
  };
}

async function compute(url: URL) {
  const key = process.env.TRANZY_API_KEY;
  if (!key) return { live: false, reason: 'key' };
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { live: false, reason: 'place' };
  if (lat < 46.72 || lat > 46.81 || lon < 23.52 || lon > 23.68) {
    return { live: true, stop: null, arrivals: [], nearby: [] };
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
