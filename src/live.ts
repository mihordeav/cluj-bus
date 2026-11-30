import { useEffect, useRef, useState } from 'react';
import type { LngLat } from './geo';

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
};

export type LiveMarker = {
  id: string;
  line: string;
  lat: number;
  lon: number;
  bearing: number;
};

export type LiveBoard = {
  live: true;
  stop: { name: string; lat: number; lon: number; walkM: number } | null;
  arrivals: LiveArrival[];
  nearby: LiveMarker[];
};

type LiveResponse = { live: false; reason?: string } | LiveBoard;

const POLL_MS = 20000;
const HOLD_M = 20;
const SNAP_M = 440;
const HEADING_DPS = 80;

type Motion = { from: LiveMarker; to: LiveMarker; acceptedAt: number; heading: number };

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

export function useLive(point: LngLat | null) {
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [status, setStatus] = useState<'off' | 'live' | 'sample'>('off');
  const [markers, setMarkers] = useState<LiveMarker[]>([]);
  const motion = useRef(new Map<string, Motion>());
  const pointRef = useRef(point);
  const requestId = useRef(0);
  const latestAccepted = useRef(0);
  pointRef.current = point;

  useEffect(() => {
    if (!point) {
      setStatus('off');
      setBoard(null);
      setMarkers([]);
      motion.current.clear();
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
        latestAccepted.current = now;
        const next = new Map<string, Motion>();
        for (const marker of data.nearby) {
          const previous = motion.current.get(marker.id);
          if (!previous) {
            next.set(marker.id, {
              from: marker,
              to: marker,
              acceptedAt: now,
              heading: marker.bearing,
            });
            continue;
          }
          const shown = place(previous, now);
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
            });
          } else if (haversine(shownPoint, incoming) > SNAP_M) {
            next.set(marker.id, {
              from: marker,
              to: marker,
              acceptedAt: now,
              heading: marker.bearing || previous.heading,
            });
          } else {
            next.set(marker.id, {
              from: shown,
              to: marker,
              acceptedAt: now,
              heading: previous.heading,
            });
          }
        }
        motion.current = next;
        setBoard(data);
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
        const shown = place(item, now);
        const targetHeading =
          haversine({ lat: item.from.lat, lon: item.from.lon }, { lat: item.to.lat, lon: item.to.lon }) >= HOLD_M
            ? segmentBearing(item.from, item.to)
            : item.heading;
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

function place(item: Motion, now: number): LiveMarker {
  const t = Math.max(0, Math.min(1, (now - item.acceptedAt) / POLL_MS));
  return {
    ...item.to,
    lat: lerp(item.from.lat, item.to.lat, t),
    lon: lerp(item.from.lon, item.to.lon, t),
    bearing: item.heading,
  };
}
