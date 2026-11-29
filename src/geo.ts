export type LngLat = { lon: number; lat: number };

const EARTH = 6371000;

export function haversine(a: LngLat, b: LngLat): number {
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLat = p2 - p1;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(a: LngLat, b: LngLat): number {
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x =
    Math.cos(p1) * Math.sin(p2) -
    Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export type Polyline = {
  coords: LngLat[];
  cum: number[];
  length: number;
};

export function buildPolyline(coords: LngLat[]): Polyline {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + haversine(coords[i - 1], coords[i]));
  }
  return { coords, cum, length: cum[cum.length - 1] ?? 0 };
}

export function pointAlong(
  poly: Polyline,
  meters: number,
): { point: LngLat; bearing: number } {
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

export function slicePolyline(poly: Polyline, fromM: number, toM: number): LngLat[] {
  const start = Math.max(0, Math.min(fromM, toM));
  const end = Math.min(poly.length, Math.max(fromM, toM));
  const points: LngLat[] = [pointAlong(poly, start).point];
  for (let i = 0; i < poly.coords.length; i++) {
    if (poly.cum[i] > start && poly.cum[i] < end) points.push(poly.coords[i]);
  }
  points.push(pointAlong(poly, end).point);
  return points;
}

export function projectOnto(
  poly: Polyline,
  target: LngLat,
): { along: number; point: LngLat; distance: number } {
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

export function inBox(
  point: LngLat,
  box: { minLat: number; maxLat: number; minLon: number; maxLon: number },
): boolean {
  return (
    point.lat >= box.minLat &&
    point.lat <= box.maxLat &&
    point.lon >= box.minLon &&
    point.lon <= box.maxLon
  );
}
