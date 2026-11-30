import { useEffect, useRef, useState } from 'react';
import { buildPolyline, pointAlong, type LngLat, type Polyline } from './geo';

export type LiveArrival = {
  id: string;
  line: string;
  fleet: string;
  headsign: string;
  lat: number;
  lon: number;
  bearing: number;
  etaSeconds: number;
  remainingM: number;
  shapeId?: string;
  along?: number;
};

export type LiveMarker = {
  id: string;
  line: string;
  lat: number;
  lon: number;
  bearing: number;
  shapeId?: string;
  along?: number;
};

export type LiveStop = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  walkM: number;
  lines: string[];
};

export type LiveBoard = {
  live: true;
  stop: { name: string; lat: number; lon: number; walkM: number } | null;
  stops: LiveStop[];
  arrivals: LiveArrival[];
  nearby: LiveMarker[];
  shapes: Record<string, number[][]>;
  lineShapes: Record<string, string[]>;
};

type LiveResponse = { live: false; reason?: string } | LiveBoard;

const POLL_MS = 20000;
const HOLD_M = 20;
const SNAP_M = 440;
const HEADING_DPS = 80;

type Motion = {
  from: LiveMarker;
  to: LiveMarker;
  acceptedAt: number;
  heading: number;
  fromAlong: number | null;
  toAlong: number | null;
  shapeId: string;
};

function endpoint(point: LngLat) {
  const query = `lat=${point.lat.toFixed(5)}&lon=${point.lon.toFixed(5)}`;
  const host = typeof location !== 'undefined' ? location.hostname : '';
  if (host === 'localhost' || host === '127.0.0.1') return `http://127.0.0.1:8787/api/live?${query}`;
  return `/api/live?${query}`;
}

function lerp(from: number, to: number, t: number) {
  return from + (to - from) * t;
}

function haversine(a: LngLat, b: LngLat) {
  const earth = 6371000;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLat = p2 - p1;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

function segmentBearing(from: LiveMarker, to: LiveMarker) {
  const p1 = (from.lat * Math.PI) / 180;
  const p2 = (to.lat * Math.PI) / 180;
  const dLon = ((to.lon - from.lon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function headingStep(from: number, target: number, dt: number) {
  const delta = ((target - from + 540) % 360) - 180;
  const step = Math.max(-HEADING_DPS * dt, Math.min(HEADING_DPS * dt, delta));
  return (from + step + 360) % 360;
}

function parseShapes(raw: Record<string, number[][]> | undefined) {
  const out = new Map<string, Polyline>();
  if (!raw) return out;
  for (const [id, rows] of Object.entries(raw)) {
    const coords: LngLat[] = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const lat = Number(row[0]);
      const lon = Number(row[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      coords.push({ lat, lon });
    }
    if (coords.length >= 2) out.set(id, buildPolyline(coords));
  }
  return out;
}

export function useLive(point: LngLat | null) {
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [status, setStatus] = useState<'off' | 'live' | 'sample'>('off');
  const [markers, setMarkers] = useState<LiveMarker[]>([]);
  const motion = useRef(new Map<string, Motion>());
  const shapes = useRef(new Map<string, Polyline>());
  const pointRef = useRef(point);
  const requestId = useRef(0);
  pointRef.current = point;

  useEffect(() => {
    if (!point) {
      setStatus('off');
      setBoard(null);
      setMarkers([]);
      motion.current.clear();
      shapes.current.clear();
      return;
    }
    let alive = true;
    const load = async () => {
      const request = ++requestId.current;
      const current = pointRef.current;
      if (!current) return;
      try {
        const response = await fetch(endpoint(current), {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!response.ok) {
          if (alive) setStatus('sample');
          return;
        }
        const data = (await response.json()) as LiveResponse;
        if (!alive) return;
        if (!data.live) {
          setStatus('sample');
          setBoard(null);
          setMarkers([]);
          motion.current.clear();
          return;
        }
        if (request < requestId.current) return;
        const now = performance.now();
        const nextShapes = parseShapes(data.shapes);
        for (const [id, poly] of nextShapes) shapes.current.set(id, poly);
        const next = new Map<string, Motion>();
        for (const marker of data.nearby) {
          const previous = motion.current.get(marker.id);
          const shapeId = marker.shapeId || '';
          const along = typeof marker.along === 'number' ? marker.along : null;
          if (!previous) {
            next.set(marker.id, {
              from: marker,
              to: marker,
              acceptedAt: now,
              heading: marker.bearing,
              fromAlong: along,
              toAlong: along,
              shapeId,
            });
            continue;
          }
          const shown = place(previous, now, shapes.current);
          const currentTarget = { lat: previous.to.lat, lon: previous.to.lon };
          const incoming = { lat: marker.lat, lon: marker.lon };
          const shownPoint = { lat: shown.lat, lon: shown.lon };
          if (haversine(currentTarget, incoming) <= HOLD_M) {
            next.set(marker.id, previous);
          } else if (haversine(shownPoint, incoming) <= HOLD_M) {
            next.set(marker.id, {
              from: shown,
              to: shown,
              acceptedAt: now,
              heading: previous.heading,
              fromAlong: previous.toAlong,
              toAlong: previous.toAlong,
              shapeId: previous.shapeId,
            });
          } else if (haversine(shownPoint, incoming) > SNAP_M) {
            next.set(marker.id, {
              from: marker,
              to: marker,
              acceptedAt: now,
              heading: marker.bearing || previous.heading,
              fromAlong: along,
              toAlong: along,
              shapeId,
            });
          } else {
            next.set(marker.id, {
              from: shown,
              to: marker,
              acceptedAt: now,
              heading: previous.heading,
              fromAlong:
                previous.toAlong != null
                  ? previous.toAlong
                  : typeof shown.along === 'number'
                    ? shown.along
                    : null,
              toAlong: along,
              shapeId: shapeId || previous.shapeId,
            });
          }
        }
        motion.current = next;
        setBoard({
          ...data,
          stops: Array.isArray(data.stops) ? data.stops : [],
          shapes: data.shapes || {},
          lineShapes: data.lineShapes || {},
        });
        setStatus('live');
      } catch {
        if (alive) setStatus('sample');
      }
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [point ? 1 : 0]);

  useEffect(() => {
    if (status !== 'live') return;
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.12, (now - last) / 1000);
      last = now;
      const drawn = [...motion.current.values()].map((item) => {
        const shown = place(item, now, shapes.current);
        let targetHeading = item.heading;
        if (item.shapeId && item.fromAlong != null && item.toAlong != null && shapes.current.has(item.shapeId)) {
          const poly = shapes.current.get(item.shapeId)!;
          const mid = pointAlong(poly, (item.fromAlong + item.toAlong) / 2);
          targetHeading = mid.bearing || item.to.bearing || item.heading;
        } else if (
          haversine({ lat: item.from.lat, lon: item.from.lon }, { lat: item.to.lat, lon: item.to.lon }) >= HOLD_M
        ) {
          targetHeading = segmentBearing(item.from, item.to);
        } else {
          targetHeading = item.to.bearing || item.heading;
        }
        item.heading = headingStep(item.heading, targetHeading, dt);
        return { ...shown, bearing: item.heading };
      });
      setMarkers(drawn);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [status]);

  return { status, board, markers };
}

function place(item: Motion, now: number, shapeMap: Map<string, Polyline>): LiveMarker {
  const t = Math.max(0, Math.min(1, (now - item.acceptedAt) / POLL_MS));
  const shapeId = item.shapeId || item.to.shapeId || '';
  const poly = shapeId ? shapeMap.get(shapeId) : undefined;
  if (poly && item.fromAlong != null && item.toAlong != null) {
    const along = lerp(item.fromAlong, item.toAlong, t);
    const posed = pointAlong(poly, along);
    return {
      ...item.to,
      lat: posed.point.lat,
      lon: posed.point.lon,
      along,
      shapeId,
      bearing: item.heading || posed.bearing,
    };
  }
  return {
    ...item.to,
    lat: lerp(item.from.lat, item.to.lat, t),
    lon: lerp(item.from.lon, item.to.lon, t),
    bearing: item.heading,
  };
}

export function shapePaths(
  shapes: Record<string, number[][]> | undefined,
  shapeIds: Iterable<string>,
): LngLat[][] {
  const out: LngLat[][] = [];
  if (!shapes) return out;
  for (const id of shapeIds) {
    const rows = shapes[id];
    if (!rows || rows.length < 2) continue;
    const coords: LngLat[] = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 2) continue;
      coords.push({ lat: Number(row[0]), lon: Number(row[1]) });
    }
    if (coords.length >= 2) out.push(coords);
  }
  return out;
}

export function sliceShape(
  shapes: Record<string, number[][]> | undefined,
  shapeId: string | undefined,
  fromAlong: number | undefined,
  toAlong: number | undefined,
): LngLat[] {
  if (!shapes || !shapeId || fromAlong == null || toAlong == null) return [];
  const rows = shapes[shapeId];
  if (!rows || rows.length < 2) return [];
  const coords: LngLat[] = rows
    .filter((row) => Array.isArray(row) && row.length >= 2)
    .map((row) => ({ lat: Number(row[0]), lon: Number(row[1]) }));
  if (coords.length < 2) return [];
  const poly = buildPolyline(coords);
  const start = Math.min(fromAlong, toAlong);
  const end = Math.max(fromAlong, toAlong);
  const points: LngLat[] = [pointAlong(poly, start).point];
  for (let i = 0; i < poly.coords.length; i++) {
    if (poly.cum[i] > start && poly.cum[i] < end) points.push(poly.coords[i]);
  }
  points.push(pointAlong(poly, end).point);
  return points;
}
