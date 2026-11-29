import type { RefObject } from 'react';
import type { LiveVehicle, StopOnRoute } from '../city';
import type { LngLat } from '../geo';
import type { ThemeName } from '../theme';

export type MapBus = {
  id: string;
  line: string;
  point: LngLat;
  bearing: number;
};

export type RideMapProps = {
  theme: ThemeName;
  user: LngLat | null;
  pickup: StopOnRoute | null;
  selectedId: string | null;
  showOthers: boolean;
  follow: boolean;
  bottomInset: number;
  onGesture: () => void;
  vehicles?: MapBus[];
  path?: LngLat[] | null;
};

export type FleetRef = RefObject<LiveVehicle[]>;
