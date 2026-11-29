import { buildPolyline, pointAlong, projectOnto, type LngLat, type Polyline } from './geo';
import { streets } from './streets';

export type StopOnRoute = {
  id: string;
  name: string;
  routeId: string;
  line: string;
  along: number;
  routeLength: number;
  point: LngLat;
};

export type LiveVehicle = {
  id: string;
  fleet: string;
  routeId: string;
  line: string;
  headsign: string;
  direction: 1 | -1;
  along: number;
  speed: number;
  point: LngLat;
  bearing: number;
};

type RouteSeed = {
  id: string;
  line: string;
  forward: string;
  back: string;
  stops: { name: string; lon: number; lat: number }[];
};

export const SERVICE = {
  minLat: 46.72,
  maxLat: 46.81,
  minLon: 23.52,
  maxLon: 23.68,
};

export const PRESENTATION: LngLat = { lon: 23.5872, lat: 46.7701 };

/** A point in the Bună Ziua neighborhood, a short walk from the stop. */
export const BUNA_ZIUA: LngLat = { lon: 23.60614, lat: 46.74169 };

const ROUTES: RouteSeed[] = [
  {
    id: 'r24',
    line: '24',
    forward: 'Gară',
    back: 'Mănăștur',
    stops: [
      { name: 'Cora Mănăștur', lon: 23.5604, lat: 46.7492 },
      { name: 'Minerva', lon: 23.5658, lat: 46.7542 },
      { name: 'Platinia', lon: 23.5718, lat: 46.7636 },
      { name: 'Memorandumului', lon: 23.5822, lat: 46.7676 },
      { name: 'Piața Unirii', lon: 23.59, lat: 46.7694 },
      { name: 'Horea', lon: 23.5886, lat: 46.7768 },
      { name: 'Gară', lon: 23.5866, lat: 46.7845 },
    ],
  },
  {
    id: 'r35',
    line: '35',
    forward: 'Iulius Mall',
    back: 'Zorilor',
    stops: [
      { name: 'Bună Ziua', lon: 23.6042, lat: 46.7448 },
      { name: 'Europa Unită', lon: 23.5988, lat: 46.7512 },
      { name: 'Zorilor', lon: 23.5787, lat: 46.7569 },
      { name: 'Observatorului', lon: 23.5852, lat: 46.7632 },
      { name: 'Piața Unirii', lon: 23.59, lat: 46.7694 },
      { name: 'Mihai Viteazu', lon: 23.6036, lat: 46.7736 },
      { name: 'Iulius Mall', lon: 23.6258, lat: 46.7718 },
    ],
  },
  {
    id: 'r30',
    line: '30',
    forward: 'Mărăști',
    back: 'Grigorescu',
    stops: [
      { name: 'Grigorescu', lon: 23.5585, lat: 46.7758 },
      { name: 'Moților', lon: 23.5735, lat: 46.7728 },
      { name: 'Piața Unirii', lon: 23.59, lat: 46.7694 },
      { name: 'Mihai Viteazu', lon: 23.6036, lat: 46.7736 },
      { name: 'Mărăști', lon: 23.6154, lat: 46.7782 },
    ],
  },
  {
    id: 'r46',
    line: '46',
    forward: 'Centru',
    back: 'Bună Ziua',
    stops: [
      { name: 'Făget', lon: 23.612, lat: 46.738 },
      { name: 'Bună Ziua', lon: 23.6042, lat: 46.7448 },
      { name: 'Europa Unită', lon: 23.5988, lat: 46.7512 },
      { name: 'Observatorului', lon: 23.5852, lat: 46.7632 },
      { name: 'Piața Unirii', lon: 23.59, lat: 46.7694 },
    ],
  },
];

export type CityModel = {
  polylines: Record<string, Polyline>;
  headsigns: Record<string, { forward: string; back: string }>;
  stops: StopOnRoute[];
};

function buildModel(): CityModel {
  const polylines: CityModel['polylines'] = {};
  const headsigns: CityModel['headsigns'] = {};
  const stops: StopOnRoute[] = [];

  for (const route of ROUTES) {
    const poly = buildPolyline(streets[route.id] ?? route.stops.map((stop) => ({ lon: stop.lon, lat: stop.lat })));
    polylines[route.id] = poly;
    headsigns[route.id] = { forward: route.forward, back: route.back };
    let previous = 0;
    route.stops.forEach((stop, index) => {
      const snapped = projectOnto(poly, { lon: stop.lon, lat: stop.lat });
      const along = Math.max(previous, snapped.along);
      previous = along;
      stops.push({
        id: `${route.id}-${index}`,
        name: stop.name,
        routeId: route.id,
        line: route.line,
        along,
        routeLength: poly.length,
        point: snapped.point,
      });
    });
  }

  return { polylines, headsigns, stops };
}

export const model = buildModel();

type Seed = {
  id: string;
  fleet: string;
  routeId: string;
  line: string;
  stopName: string;
  metersBefore: number;
  direction: 1 | -1;
  speed: number;
};

const SEEDS: Seed[] = [
  { id: 'v35a', fleet: '507', routeId: 'r35', line: '35', stopName: 'Bună Ziua', metersBefore: 520, direction: 1, speed: 8.2 },
  { id: 'v35b', fleet: '514', routeId: 'r35', line: '35', stopName: 'Bună Ziua', metersBefore: 2600, direction: -1, speed: 7.2 },
  { id: 'v46a', fleet: '221', routeId: 'r46', line: '46', stopName: 'Bună Ziua', metersBefore: 980, direction: 1, speed: 8 },
  { id: 'v46b', fleet: '228', routeId: 'r46', line: '46', stopName: 'Bună Ziua', metersBefore: 3200, direction: -1, speed: 7.4 },
  { id: 'v24', fleet: '412', routeId: 'r24', line: '24', stopName: 'Piața Unirii', metersBefore: 1450, direction: 1, speed: 8.2 },
  { id: 'v30', fleet: '330', routeId: 'r30', line: '30', stopName: 'Piața Unirii', metersBefore: 1800, direction: 1, speed: 7.6 },
];

function place(seed: Seed): LiveVehicle {
  const poly = model.polylines[seed.routeId];
  const stop = model.stops.find((item) => item.routeId === seed.routeId && item.name === seed.stopName);
  const along = Math.max(0, Math.min(poly.length, (stop?.along ?? 0) - seed.direction * seed.metersBefore));
  const posed = pose(seed.routeId, along, seed.direction);
  const signs = model.headsigns[seed.routeId];
  return {
    id: seed.id,
    fleet: seed.fleet,
    routeId: seed.routeId,
    line: seed.line,
    headsign: seed.direction === 1 ? signs.forward : signs.back,
    direction: seed.direction,
    along,
    speed: seed.speed,
    point: posed.point,
    bearing: posed.bearing,
  };
}

function pose(routeId: string, along: number, direction: 1 | -1) {
  const poly = model.polylines[routeId];
  const at = pointAlong(poly, along);
  const facing = direction === 1 ? at.bearing : (at.bearing + 180) % 360;
  return { point: at.point, bearing: facing };
}

export const fleet = {
  vehicles: SEEDS.map(place),
  tick(now: number) {
    if (!this.last) {
      this.last = now;
      return;
    }
    const dt = Math.min(0.12, (now - this.last) / 1000);
    this.last = now;
    for (const vehicle of this.vehicles) {
      const poly = model.polylines[vehicle.routeId];
      vehicle.along += vehicle.direction * vehicle.speed * dt;
      if (vehicle.along >= poly.length) {
        vehicle.along = poly.length;
        vehicle.direction = -1;
      } else if (vehicle.along <= 0) {
        vehicle.along = 0;
        vehicle.direction = 1;
      }
      const signs = model.headsigns[vehicle.routeId];
      vehicle.headsign = vehicle.direction === 1 ? signs.forward : signs.back;
      const posed = pose(vehicle.routeId, vehicle.along, vehicle.direction);
      vehicle.point = posed.point;
      vehicle.bearing = posed.bearing;
    }
  },
  last: 0,
};
