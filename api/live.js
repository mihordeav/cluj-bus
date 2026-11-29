const BASE = 'https://api.tranzy.ai/v1/opendata';
const STATIC_TTL = 6 * 60 * 60 * 1000;
const VEHICLE_TTL = 15 * 1000;
const SPEED_MPS = 14 / 3.6;
const ROAD = 1.3;

const state = {
  agencyId: null,
  staticAt: 0,
  index: null,
  vehiclesAt: 0,
  vehicles: [],
};

function haversine(a, b) {
  const earth = 6371000;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLat = p2 - p1;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a, b) {
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angleDiff(a, b) {
  return Math.abs((((a - b) % 360) + 540) % 360 - 180);
}

function list(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.data)) return value.data;
  return [];
}

async function tranzy(path, key, agency) {
  const headers = { Accept: 'application/json', 'X-API-KEY': key };
  if (agency != null) headers['X-Agency-Id'] = String(agency);
  const response = await fetch(`${BASE}/${path}`, { headers });
  if (!response.ok) {
    const error = new Error(`${path} ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function pickAgency(payload) {
  const rows = list(payload);
  const named = rows.find((row) => /cluj/i.test(String(row.agency_name || row.name || '')));
  const row = named || rows[0];
  if (!row) return null;
  return row.agency_id ?? row.id ?? null;
}

function buildIndex(routes, stops, trips, stopTimes) {
  const routeById = new Map();
  for (const route of routes) routeById.set(String(route.route_id), route);
  const tripById = new Map();
  for (const trip of trips) tripById.set(String(trip.trip_id), trip);
  const stopList = stops
    .filter((stop) => Number.isFinite(Number(stop.stop_lat)) && Number.isFinite(Number(stop.stop_lon)))
    .map((stop) => ({
      id: String(stop.stop_id),
      name: String(stop.stop_name || 'Stație').trim(),
      lat: Number(stop.stop_lat),
      lon: Number(stop.stop_lon),
    }));
  const tripsByStop = new Map();
  for (const row of stopTimes) {
    const stopId = String(row.stop_id);
    const tripId = String(row.trip_id);
    let tripsAtStop = tripsByStop.get(stopId);
    if (!tripsAtStop) tripsByStop.set(stopId, (tripsAtStop = new Set()));
    tripsAtStop.add(tripId);
  }
  return { routeById, tripById, stopList, tripsByStop };
}

async function loadStatic(key) {
  if (state.index && Date.now() - state.staticAt < STATIC_TTL) return state.index;
  if (!state.agencyId) state.agencyId = pickAgency(await tranzy('agency', key));
  const agency = state.agencyId;
  const buckets = { routes: [], stops: [], trips: [], stop_times: [] };
  for (const path of ['routes', 'stops', 'trips', 'stop_times']) {
    buckets[path].push(...list(await tranzy(path, key, agency)));
  }
  const routes = buckets.routes;
  const stops = buckets.stops;
  const trips = buckets.trips;
  const stopTimes = buckets.stop_times;
  state.index = buildIndex(routes, stops, trips, stopTimes);
  state.staticAt = Date.now();
  return state.index;
}

async function loadVehicles(key) {
  if (Date.now() - state.vehiclesAt < VEHICLE_TTL) return state.vehicles;
  const payload = await tranzy('vehicles', key, state.agencyId);
  state.vehicles = list(payload);
  state.vehiclesAt = Date.now();
  return state.vehicles;
}

function readVehicle(row) {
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

function lineOf(index, vehicle) {
  const trip = index.tripById.get(vehicle.tripId);
  const routeId = vehicle.routeId || (trip ? String(trip.route_id) : '');
  const route = index.routeById.get(routeId);
  return {
    line: String(route?.route_short_name || routeId || '?'),
    headsign: String(trip?.trip_headsign || route?.route_long_name || '').trim(),
  };
}

function board(index, vehicles, lat, lon) {
  const here = { lat, lon };
  let nearest = null;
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
    (stop) => stop.name === nearest.name && haversine(stop, nearest) <= 80,
  );
  const tripIds = new Set();
  for (const pole of poles) {
    const trips = index.tripsByStop.get(pole.id);
    if (trips) for (const tripId of trips) tripIds.add(tripId);
  }

  const nearby = [];
  const arrivals = [];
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
  nearby.sort((a, b) => haversine(a, nearest) - haversine(b, nearest));
  return {
    live: true,
    stop: { name: nearest.name, lat: nearest.lat, lon: nearest.lon, walkM: nearestM },
    arrivals: arrivals.slice(0, 6),
    nearby: nearby.slice(0, 24),
  };
}

async function compute(url) {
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
  } catch (error) {
    const status = error && error.status;
    if (status === 401 || status === 403) return { live: false, reason: 'key' };
    return { live: false, reason: 'upstream' };
  }
}

async function handler(req, res) {
  const host = (req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || 'localhost';
  const url = new URL(req.url || '/api/live', `http://${host}`);
  const body = await compute(url);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(200).json(body);
}

async function GET(request) {
  const body = await compute(new URL(request.url));
  return Response.json(body, { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
}

module.exports = handler;
module.exports.GET = GET;

if (require.main === module) {
  const http = require('http');
  const port = Number(process.env.PORT || 8787);
  http
    .createServer(async (req, res) => {
      if (!req.url || !req.url.startsWith('/api/live')) {
        res.writeHead(404);
        res.end();
        return;
      }
      const body = await compute(new URL(req.url, `http://127.0.0.1:${port}`));
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify(body));
    })
    .listen(port, '127.0.0.1');
}
