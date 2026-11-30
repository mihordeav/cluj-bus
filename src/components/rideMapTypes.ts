import type { StopOnRoute } from '../city';
import type { LngLat } from '../geo';
import type { ThemeName } from '../theme';

export type MapBus = {
  id: string;
  line: string;
  point: LngLat;
  bearing: number;
  selected?: boolean;
  shapeId?: string;
  along?: number;
};

export type MapStop = {
  id: string;
  name: string;
  point: LngLat;
  lines: string[];
};

export type MapFocus =
  | { kind: 'none' }
  | { kind: 'line'; line: string }
  | { kind: 'stop'; stopId: string; lines: string[] };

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
  stops?: MapStop[];
  focus?: MapFocus;
  routePaths?: LngLat[][];
  etaBubble?: string | null;
  chosenStopId?: string | null;
  settleToken?: number;
  onSelectLine?: (line: string) => void;
  onSelectStop?: (stop: MapStop) => void;
};
