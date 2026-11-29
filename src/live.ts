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

function endpoint(point: LngLat) {
  const query = `lat=${point.lat.toFixed(5)}&lon=${point.lon.toFixed(5)}`;
  const host = typeof location !== 'undefined' ? location.hostname : '';
  if (host === 'localhost' || host === '127.0.0.1') return `http://127.0.0.1:8787/api/live?${query}`;
  return `/api/live?${query}`;
}

function lerp(from: number, to: number, t: number) {
  return from + (to - from) * t;
}

export function useLive(point: LngLat | null) {
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [status, setStatus] = useState<'off' | 'live' | 'sample'>('off');
  const [, setFrame] = useState(0);
  const motion = useRef(new Map<string, { from: LiveMarker; to: LiveMarker; at: number }>());
  const pointRef = useRef(point);
  pointRef.current = point;

  useEffect(() => {
    if (!point) {
      setStatus('off');
      setBoard(null);
      return;
    }
    let alive = true;
    const load = async () => {
      const current = pointRef.current;
      if (!current) return;
      try {
        const response = await fetch(endpoint(current));
        if (!response.ok) {
          if (alive) setStatus('sample');
          return;
        }
        const data = (await response.json()) as LiveResponse;
        if (!alive) return;
        if (!data.live) {
          setStatus('sample');
          setBoard(null);
          return;
        }
        const now = performance.now();
        const next = new Map<string, { from: LiveMarker; to: LiveMarker; at: number }>();
        for (const marker of data.nearby) {
          const previous = motion.current.get(marker.id);
          const shown = previous ? place(previous, now) : marker;
          next.set(marker.id, { from: shown, to: marker, at: now });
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
    const timer = setInterval(() => setFrame((value) => value + 1), 280);
    return () => clearInterval(timer);
  }, [status]);

  const markers: LiveMarker[] =
    status === 'live'
      ? [...motion.current.values()].map((item) => place(item, performance.now()))
      : [];

  return { status, board, markers };
}

function place(item: { from: LiveMarker; to: LiveMarker; at: number }, now: number): LiveMarker {
  const t = Math.max(0, Math.min(1, (now - item.at) / POLL_MS));
  return {
    ...item.to,
    lat: lerp(item.from.lat, item.to.lat, t),
    lon: lerp(item.from.lon, item.to.lon, t),
    bearing: item.to.bearing,
  };
}
