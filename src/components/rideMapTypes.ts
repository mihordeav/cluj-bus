import type { RefObject } from 'react';
import type { LiveVehicle, StopOnRoute } from '../city';
import type { LngLat } from '../geo';
import type { ThemeName } from '../theme';

export type RideMapProps = {
  theme: ThemeName;
  user: LngLat | null;
  pickup: StopOnRoute | null;
  selectedId: string | null;
  showOthers: boolean;
  follow: boolean;
  bottomInset: number;
  onGesture: () => void;
};

export type FleetRef = RefObject<LiveVehicle[]>;
