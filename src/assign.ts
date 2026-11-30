import { haversine, type LngLat } from './geo';
import type { LiveVehicle, StopOnRoute } from './city';

export type RideOption = {
  vehicleId: string;
  fleet: string;
  line: string;
  headsign: string;
  routeId: string;
  etaSeconds: number;
  remainingM: number;
  stop: StopOnRoute;
};

export type Assignment = {
  pickup: StopOnRoute | null;
  walkM: number;
  options: RideOption[];
};

const PICKUP_RADIUS = 2400;
const SAME_PLACE = 60;
const MAX_AHEAD = 7000;

export function assign(user: LngLat, vehicles: LiveVehicle[], stops: StopOnRoute[]): Assignment {
  let nearest: StopOnRoute | null = null;
  let nearestM = Infinity;
  for (const stop of stops) {
    const meters = haversine(user, stop.point);
    if (meters < nearestM) {
      nearest = stop;
      nearestM = meters;
    }
  }

  if (!nearest || nearestM > PICKUP_RADIUS) {
    return { pickup: null, walkM: nearestM, options: [] };
  }

  const pickup = nearest;
  const place = stops.filter((stop) => haversine(stop.point, pickup.point) <= SAME_PLACE);
  const wantedDirection: 1 | -1 = pickup.along <= pickup.routeLength - pickup.along ? 1 : -1;
  const approaches: RideOption[] = [];

  for (const vehicle of vehicles) {
    const stop = place.find((item) => item.routeId === vehicle.routeId);
    if (!stop) continue;
    if (vehicle.direction !== wantedDirection) continue;
    const remainingM =
      vehicle.direction === 1 ? stop.along - vehicle.along : vehicle.along - stop.along;
    if (remainingM < -160 || remainingM > MAX_AHEAD) continue;
    approaches.push({
      vehicleId: vehicle.id,
      fleet: vehicle.fleet,
      line: vehicle.line,
      headsign: vehicle.headsign,
      routeId: vehicle.routeId,
      etaSeconds: Math.max(0, remainingM) / vehicle.speed,
      remainingM,
      stop,
    });
  }

  const options = approaches.sort((a, b) => a.etaSeconds - b.etaSeconds).slice(0, 2);
  return { pickup, walkM: nearestM, options };
}

export function distanceLabel(meters: number): string {
  const m = Math.max(0, meters);
  if (m < 950) return `la ${Math.max(10, Math.round(m / 10) * 10)} m`;
  const km = m / 1000;
  const text = (km < 10 ? km.toFixed(1) : Math.round(km).toFixed(0)).replace('.', ',');
  return `la ${text} km`;
}

export function walkLabel(meters: number): string {
  if (meters < 45) return 'Ești la stație';
  const minutes = Math.max(1, Math.round((meters * 1.25) / 80));
  return minutes === 1 ? '1 min pe jos' : `${minutes} min pe jos`;
}

export function etaParts(seconds: number): { value: string; unit: string; arrived: boolean } {
  if (seconds < 45) return { value: 'acum', unit: '', arrived: true };
  const minutes = Math.max(1, Math.round(seconds / 60));
  return {
    value: String(minutes),
    unit: minutes >= 20 ? 'de minute' : minutes === 1 ? 'minut' : 'minute',
    arrived: false,
  };
}
