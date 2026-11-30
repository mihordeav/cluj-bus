import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StatusBar as NativeStatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { assign, distanceLabel, etaParts, walkLabel } from '../assign';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { buildPolyline, haversine, projectOnto, type LngLat } from '../geo';
import { shapePaths, sliceShape, useLive, type LiveStop } from '../live';
import { RideMap } from './RideMap';
import type { MapFocus, MapStop } from './rideMapTypes';
import { font, theme, type Theme } from '../theme';
import { useUser } from '../useUser';

type Phase = 'picking' | 'offer' | 'tracking' | 'arrived';

const NEAR_M = 700;
const POLE_M = 80;
const PICKUP_RADIUS = 2400;
const LIST_N = 3;

function liveToStop(stop: LiveStop): StopOnRoute {
  return {
    id: stop.id,
    name: stop.name,
    routeId: 'live',
    line: stop.lines[0] ?? '',
    along: 0,
    routeLength: 0,
    point: { lat: stop.lat, lon: stop.lon },
  };
}

function groupLiveCurbs(
  origin: LngLat,
  stops: LiveStop[],
): Array<{ id: string; name: string; point: LngLat; poles: StopOnRoute[]; walkM: number; lines: string[] }> {
  return stops
    .map((stop) => {
      const point = { lat: stop.lat, lon: stop.lon };
      const pole = liveToStop(stop);
      return {
        id: stop.id,
        name: stop.name,
        point,
        poles: [pole],
        walkM: stop.walkM || haversine(origin, point),
        lines: stop.lines,
      };
    })
    .sort((a, b) => a.walkM - b.walkM);
}

type NextBus = {
  vehicleId: string;
  fleet: string;
  line: string;
  headsign: string;
  routeId: string;
  etaSeconds: number;
  remainingM: number;
  stop: StopOnRoute;
};

type CurbRow = MapStop & {
  walkM: number;
  poles: StopOnRoute[];
  next: NextBus | null;
};

function linesForStop(stop: { name: string; point: LngLat }): string[] {
  const nearby = model.stops.filter(
    (item) => item.name === stop.name || haversine(item.point, stop.point) <= POLE_M,
  );
  return [...new Set(nearby.map((item) => item.line))];
}

function pathsForLines(lines: string[]): LngLat[][] {
  const routeIds = new Set(
    model.stops.filter((stop) => lines.includes(stop.line)).map((stop) => stop.routeId),
  );
  return [...routeIds]
    .map((routeId) => model.polylines[routeId]?.coords ?? [])
    .filter((path) => path.length > 1);
}

function groupCurbs(origin: LngLat): Array<{ id: string; name: string; point: LngLat; poles: StopOnRoute[]; walkM: number }> {
  const used = new Set<string>();
  const curbs: Array<{ id: string; name: string; point: LngLat; poles: StopOnRoute[]; walkM: number }> = [];
  const ranked = [...model.stops]
    .map((stop) => ({ stop, walkM: haversine(origin, stop.point) }))
    .sort((a, b) => a.walkM - b.walkM);

  for (const { stop, walkM } of ranked) {
    if (used.has(stop.id)) continue;
    if (walkM > PICKUP_RADIUS) continue;
    const poles = model.stops.filter(
      (item) =>
        (item.name === stop.name || haversine(item.point, stop.point) <= POLE_M) &&
        haversine(item.point, stop.point) <= POLE_M,
    );
    for (const pole of poles) used.add(pole.id);
    const nearest = poles.slice().sort((a, b) => haversine(origin, a.point) - haversine(origin, b.point))[0] ?? stop;
    curbs.push({
      id: nearest.id,
      name: nearest.name,
      point: nearest.point,
      poles,
      walkM: haversine(origin, nearest.point),
    });
  }
  return curbs;
}

function nextAtCurb(poles: StopOnRoute[], vehicles: LiveVehicle[]): NextBus | null {
  let best: NextBus | null = null;
  for (const stop of poles) {
    const wanted: 1 | -1 = stop.along <= stop.routeLength - stop.along ? 1 : -1;
    for (const vehicle of vehicles) {
      if (vehicle.routeId !== stop.routeId) continue;
      if (vehicle.direction !== wanted) continue;
      const remainingM =
        vehicle.direction === 1 ? stop.along - vehicle.along : vehicle.along - stop.along;
      if (remainingM < -160 || remainingM > 7000) continue;
      const etaSeconds = Math.max(0, remainingM) / vehicle.speed;
      if (best && etaSeconds >= best.etaSeconds) continue;
      best = {
        vehicleId: vehicle.id,
        fleet: vehicle.fleet,
        line: vehicle.line,
        headsign: vehicle.headsign,
        routeId: vehicle.routeId,
        etaSeconds,
        remainingM,
        stop,
      };
    }
  }
  return best;
}

function busLabel(next: NextBus | null): string {
  if (!next) return 'niciunul';
  const eta = etaParts(next.etaSeconds);
  if (eta.arrived) return `${next.line} · acum`;
  return `${next.line} · ${eta.value} min`;
}

export function RideScreen() {
  const user = useUser();
  const live = useLive(user.point);
  const [phase, setPhase] = useState<Phase>('picking');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [chosenStopId, setChosenStopId] = useState<string | null>(null);
  const [focus, setFocus] = useState<MapFocus>({ kind: 'none' });
  const [follow, setFollow] = useState(true);
  const [settleToken, setSettleToken] = useState(0);
  const [sheetH, setSheetH] = useState(0);
  const [tick, setTick] = useState(0);
  const trackedId = useRef<string | null>(null);
  const hadPoint = useRef(false);

  useEffect(() => {
    let frame = 0;
    let last = 0;
    const loop = (now: number) => {
      fleet.tick(now);
      if (now - last > 240) {
        last = now;
        setTick(now);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!user.point) {
      hadPoint.current = false;
      return;
    }
    if (!hadPoint.current) {
      hadPoint.current = true;
      setSettleToken((value) => value + 1);
      setFollow(true);
      setPhase('picking');
      trackedId.current = null;
    }
  }, [user.point]);

  const curbRows = useMemo((): CurbRow[] => {
    if (!user.point) return [];
    const origin = user.point;
    const liveStops = live.status === 'live' && live.board?.stops?.length ? live.board.stops : null;
    const curbs = liveStops
      ? groupLiveCurbs(origin, liveStops)
      : groupCurbs(origin).map((curb) => ({
          ...curb,
          lines: [...new Set(curb.poles.map((pole) => pole.line))],
        }));
    const vehicles = fleet.vehicles;

    return curbs.slice(0, LIST_N).map((curb) => {
      let next = liveStops ? null : nextAtCurb(curb.poles, vehicles);
      if (live.status === 'live' && live.board) {
        const liveStop = live.board.stop;
        const onThisCurb =
          liveStop &&
          (liveStop.name === curb.name ||
            haversine(curb.point, { lon: liveStop.lon, lat: liveStop.lat }) <= POLE_M);
        if (onThisCurb) {
          const arrival = live.board.arrivals[0];
          if (arrival) {
            next = {
              vehicleId: arrival.id,
              fleet: arrival.fleet,
              line: arrival.line,
              headsign: arrival.headsign || 'stație',
              routeId: 'live',
              etaSeconds: arrival.etaSeconds,
              remainingM: arrival.remainingM,
              stop: {
                id: curb.id,
                name: curb.name,
                routeId: 'live',
                line: arrival.line,
                along: typeof arrival.along === 'number' ? arrival.along : 0,
                routeLength: 0,
                point: curb.point,
              },
            };
          } else {
            next = null;
          }
        } else {
          const lines = new Set(curb.lines.length ? curb.lines : curb.poles.map((pole) => pole.line));
          let best: NextBus | null = null;
          for (const bus of live.board.nearby) {
            if (lines.size && !lines.has(bus.line)) continue;
            const remainingM = haversine(curb.point, { lon: bus.lon, lat: bus.lat }) * 1.3;
            const etaSeconds = remainingM / (14 / 3.6);
            if (best && etaSeconds >= best.etaSeconds) continue;
            best = {
              vehicleId: bus.id,
              fleet: bus.id,
              line: bus.line,
              headsign: 'stație',
              routeId: 'live',
              etaSeconds,
              remainingM,
              stop: {
                id: curb.id,
                name: curb.name,
                routeId: 'live',
                line: bus.line,
                along: typeof bus.along === 'number' ? bus.along : 0,
                routeLength: 0,
                point: curb.point,
              },
            };
          }
          next = best;
        }
      }
      return {
        id: curb.id,
        name: curb.name,
        point: curb.point,
        lines: curb.lines.length ? curb.lines : [...new Set(curb.poles.map((pole) => pole.line))],
        walkM: curb.walkM,
        poles: curb.poles,
        next,
      };
    });
  }, [user.point, live.status, live.board, tick]);

  const mapCurbs = useMemo((): MapStop[] => {
    if (!user.point) return [];
    const origin = user.point;
    const liveStops = live.status === 'live' && live.board?.stops?.length ? live.board.stops : null;
    const near = liveStops
      ? groupLiveCurbs(origin, liveStops).filter((curb) => curb.walkM <= NEAR_M)
      : groupCurbs(origin).filter((curb) => curb.walkM <= NEAR_M);
    const merged = new Map<string, MapStop>();
    for (const curb of near) {
      const lines =
        'lines' in curb && Array.isArray(curb.lines) && curb.lines.length
          ? (curb.lines as string[])
          : [...new Set(curb.poles.map((pole) => pole.line))];
      merged.set(curb.id, {
        id: curb.id,
        name: curb.name,
        point: curb.point,
        lines,
      });
    }
    for (const row of curbRows) {
      if (!merged.has(row.id)) {
        merged.set(row.id, { id: row.id, name: row.name, point: row.point, lines: row.lines });
      }
    }
    if (chosenStopId && !merged.has(chosenStopId)) {
      const row = curbRows.find((item) => item.id === chosenStopId);
      if (row) merged.set(row.id, { id: row.id, name: row.name, point: row.point, lines: row.lines });
    }
    return [...merged.values()];
  }, [user.point, curbRows, chosenStopId, live.status, live.board]);

  useEffect(() => {
    if (!curbRows.length) {
      setChosenStopId(null);
      return;
    }
    setChosenStopId((current) => {
      if (current && curbRows.some((row) => row.id === current)) return current;
      return curbRows[0].id;
    });
  }, [curbRows]);

  const chosen = curbRows.find((row) => row.id === chosenStopId) ?? curbRows[0] ?? null;

  const sample = useMemo(() => {
    if (!user.point || !user.inside || live.status === 'live') return null;
    if (!chosen) return assign(user.point, fleet.vehicles, model.stops);
    const next = chosen.next;
    return {
      pickup: chosen.poles[0] ?? {
        id: chosen.id,
        name: chosen.name,
        routeId: next?.routeId ?? '',
        line: next?.line ?? '',
        along: 0,
        routeLength: 0,
        point: chosen.point,
      },
      walkM: chosen.walkM,
      options: next
        ? [
            {
              vehicleId: next.vehicleId,
              fleet: next.fleet,
              line: next.line,
              headsign: next.headsign,
              routeId: next.routeId,
              etaSeconds: next.etaSeconds,
              remainingM: next.remainingM,
              stop: next.stop,
            },
          ]
        : [],
    };
  }, [user.point, user.inside, live.status, chosen, tick]);

  const ride = useMemo(() => {
    if (live.status === 'live' && live.board && chosen) {
      const pickup: StopOnRoute = {
        id: chosen.id,
        name: chosen.name,
        routeId: 'live',
        line: chosen.next?.line ?? '',
        along: 0,
        routeLength: 0,
        point: chosen.point,
      };
      const options = chosen.next
        ? [
            {
              vehicleId: chosen.next.vehicleId,
              fleet: chosen.next.fleet,
              line: chosen.next.line,
              headsign: chosen.next.headsign,
              routeId: 'live',
              etaSeconds: chosen.next.etaSeconds,
              remainingM: chosen.next.remainingM,
              stop: pickup,
            },
          ]
        : [];
      return { pickup, walkM: chosen.walkM, options };
    }
    return sample;
  }, [live.status, live.board, chosen, sample]);

  const options = ride?.options ?? [];

  useEffect(() => {
    if (phase === 'picking') return;
    if (phase === 'offer') {
      if (!options.length) return;
      if (!selectedId || !options.some((option) => option.vehicleId === selectedId)) {
        setSelectedId(options[0].vehicleId);
      }
      return;
    }
    const tracked = options.find((option) => option.vehicleId === trackedId.current);
    if (!tracked) {
      setPhase('offer');
      return;
    }
    setPhase(tracked.remainingM < 90 ? 'arrived' : 'tracking');
  }, [options, phase, selectedId]);

  const top =
    Platform.OS === 'ios' ? 54 : Platform.OS === 'android' ? (NativeStatusBar.currentHeight ?? 24) + 8 : 16;
  const selectedOffer = options.find((option) => option.vehicleId === selectedId) ?? options[0] ?? null;
  const shown =
    phase === 'picking'
      ? selectedOffer
      : phase === 'offer'
        ? selectedOffer
        : (options.find((option) => option.vehicleId === trackedId.current) ?? selectedOffer);

  const focusedLines =
    focus.kind === 'line' ? [focus.line] : focus.kind === 'stop' ? focus.lines : chosen ? chosen.lines : null;
  const liveShapes = live.status === 'live' ? live.board?.shapes : undefined;
  const liveShapeIds = useMemo(() => {
    if (!liveShapes || !focusedLines?.length) return [] as string[];
    const wanted = new Set(focusedLines);
    const ids = new Set<string>();
    for (const bus of live.markers) {
      if (wanted.has(bus.line) && bus.shapeId) ids.add(bus.shapeId);
    }
    for (const arrival of live.board?.arrivals ?? []) {
      if (wanted.has(arrival.line) && arrival.shapeId) ids.add(arrival.shapeId);
    }
    const lineShapes = live.board?.lineShapes || {};
    for (const line of focusedLines) {
      for (const id of lineShapes[line] ?? []) ids.add(id);
    }
    return [...ids];
  }, [liveShapes, focusedLines, live.markers, live.board]);
  const routePaths =
    phase === 'picking'
      ? []
      : liveShapes && focusedLines && focus.kind !== 'none'
        ? shapePaths(liveShapes, liveShapeIds)
        : focusedLines && focus.kind !== 'none'
          ? pathsForLines(focusedLines)
          : [];
  const mapVehicles =
    live.status === 'live'
      ? live.markers.map((bus) => ({
          id: bus.id,
          line: bus.line,
          bearing: bus.bearing,
          point: { lon: bus.lon, lat: bus.lat },
          shapeId: bus.shapeId,
          along: bus.along,
        }))
      : undefined;
  const hotPath = useMemo(() => {
    if (live.status !== 'live' || !liveShapes || !shown) return undefined;
    const bus =
      live.markers.find((item) => item.id === shown.vehicleId) ??
      live.board?.nearby.find((item) => item.id === shown.vehicleId) ??
      live.board?.arrivals.find((item) => item.id === shown.vehicleId);
    if (!bus?.shapeId || bus.along == null || !chosen) return [];
    const polyRows = liveShapes[bus.shapeId];
    if (!polyRows?.length) return [];
    const coords = polyRows
      .filter((row) => Array.isArray(row) && row.length >= 2)
      .map((row) => ({ lat: Number(row[0]), lon: Number(row[1]) }));
    if (coords.length < 2) return [];
    const poly = buildPolyline(coords);
    const stopAlong = projectOnto(poly, chosen.point).along;
    return sliceShape(liveShapes, bus.shapeId, bus.along, stopAlong);
  }, [live.status, liveShapes, shown, live.markers, live.board, chosen]);
  const shownEta = shown && phase !== 'picking' ? etaParts(shown.etaSeconds) : null;
  const etaBubble =
    shown && shownEta && phase !== 'picking'
      ? shownEta.arrived || phase === 'arrived'
        ? 'acum'
        : `${shownEta.value} min`
      : null;

  const pickStop = (stop: MapStop) => {
    if (chosenStopId === stop.id) return;
    setChosenStopId(stop.id);
    const lines = stop.lines.length ? stop.lines : linesForStop(stop);
    setFocus({ kind: 'stop', stopId: stop.id, lines });
    const row = curbRows.find((item) => item.id === stop.id);
    if (row?.next) setSelectedId(row.next.vehicleId);
  };

  const relocate = () => {
    user.share();
    setFollow(true);
    setSettleToken((value) => value + 1);
    setPhase('picking');
    trackedId.current = null;
  };

  const pickupPoint =
    chosen && (phase === 'picking' || phase === 'offer' || shown)
      ? {
          id: chosen.id,
          name: chosen.name,
          routeId: chosen.next?.routeId ?? chosen.poles[0]?.routeId ?? '',
          line: chosen.next?.line ?? '',
          along: chosen.poles[0]?.along ?? 0,
          routeLength: chosen.poles[0]?.routeLength ?? 0,
          point: chosen.point,
        }
      : ride?.pickup ?? null;

  return (
    <View style={[styles.root, { backgroundColor: theme.stage }]}>
      <RideMap
        theme="dark"
        user={user.point}
        pickup={pickupPoint}
        selectedId={phase === 'picking' ? null : shown?.vehicleId ?? null}
        showOthers={phase === 'picking' || phase === 'offer'}
        follow={follow}
        bottomInset={sheetH}
        onGesture={() => setFollow(false)}
        vehicles={mapVehicles}
        path={hotPath}
        routePaths={routePaths}
        stops={mapCurbs}
        focus={focus}
        etaBubble={etaBubble}
        chosenStopId={chosenStopId}
        settleToken={settleToken}
        onSelectLine={(line) => {
          if (phase === 'picking') return;
          setFocus((current) =>
            current.kind === 'line' && current.line === line ? { kind: 'none' } : { kind: 'line', line },
          );
          const match = options.find((option) => option.line === line);
          if (match) setSelectedId(match.vehicleId);
        }}
        onSelectStop={pickStop}
      />

      <View pointerEvents="none" style={styles.scrim} />
      <View style={[styles.chrome, { paddingTop: top }]} pointerEvents="box-none">
        <View style={styles.topRow}>
          <View style={[styles.brandChip, { backgroundColor: theme.control }]}>
            <Text style={[styles.word, { color: theme.ink, fontFamily: font.regular }]}>CLUJ BUS</Text>
          </View>
        </View>
      </View>

      <Pressable
        onPress={relocate}
        style={[styles.locate, { bottom: sheetH + 16, backgroundColor: theme.control }]}
        accessibilityLabel="Locația mea"
      >
        <View style={styles.cross}>
          <View style={[styles.crossH, { backgroundColor: theme.ink }]} />
          <View style={[styles.crossV, { backgroundColor: theme.ink }]} />
        </View>
      </Pressable>

      <Text
        style={[
          styles.credit,
          { bottom: sheetH + 8, color: theme.muted, fontFamily: font.regular },
        ]}
        pointerEvents="none"
      >
        © OpenStreetMap
      </Text>

      <View
        onLayout={(event) => setSheetH(event.nativeEvent.layout.height)}
        style={[
          styles.sheet,
          { backgroundColor: theme.sheet },
          Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as object) : null,
        ]}
      >
        <View style={[styles.grabber, { backgroundColor: theme.grabber }]} />
        <SheetBody
          theme={theme}
          pending={user.source === 'idle'}
          phase={phase}
          curbRows={curbRows}
          chosenStopId={chosenStopId}
          stopName={chosen?.name ?? ride?.pickup?.name ?? null}
          walk={chosen ? walkLabel(chosen.walkM) : ride ? walkLabel(ride.walkM) : ''}
          options={options}
          shown={shown}
          onPickRow={(id) => {
            const row = curbRows.find((item) => item.id === id);
            if (row) pickStop(row);
          }}
          onConfirmStop={() => {
            if (!chosen) return;
            const lines = chosen.lines;
            setFocus({ kind: 'stop', stopId: chosen.id, lines });
            if (chosen.next) setSelectedId(chosen.next.vehicleId);
            setPhase('offer');
            setFollow(true);
          }}
          onSelect={(id) => setSelectedId(id)}
          onSummon={() => {
            if (!shown) return;
            trackedId.current = shown.vehicleId;
            setPhase(shown.remainingM < 90 ? 'arrived' : 'tracking');
            setFollow(true);
          }}
          onRelease={() => {
            trackedId.current = null;
            setPhase('picking');
            setFollow(true);
            setSettleToken((value) => value + 1);
          }}
          onShowCity={relocate}
        />
      </View>
    </View>
  );
}

type Option = {
  vehicleId: string;
  fleet: string;
  line: string;
  headsign: string;
  routeId: string;
  etaSeconds: number;
  remainingM: number;
};

function SheetBody(props: {
  theme: Theme;
  pending: boolean;
  phase: Phase;
  curbRows: CurbRow[];
  chosenStopId: string | null;
  stopName: string | null;
  walk: string;
  options: Option[];
  shown: Option | null;
  onPickRow: (id: string) => void;
  onConfirmStop: () => void;
  onSelect: (id: string) => void;
  onSummon: () => void;
  onRelease: () => void;
  onShowCity: () => void;
}) {
  const { theme } = props;

  if (props.pending) {
    return (
      <View>
        <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>BUNĂ ZIUA</Text>
        <Text style={[styles.title, { color: theme.ink, fontFamily: font.medium }]}>Unde ești</Text>
        <Text style={[styles.sub, { color: theme.muted, fontFamily: font.regular }]}>
          După share locație îți arăt stația de lângă tine, în cât timp vine autobuzul și unde este acum.
        </Text>
        <Pressable onPress={props.onShowCity} style={[styles.button, { backgroundColor: theme.button }]}>
          <Text style={[styles.buttonText, { color: theme.buttonText, fontFamily: font.medium }]}>
            Locația mea
          </Text>
        </Pressable>
      </View>
    );
  }

  if (props.phase === 'picking') {
    return (
      <View>
        <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>LÂNGĂ TINE</Text>
        <View style={styles.pickList}>
          {props.curbRows.map((row) => {
            const active = row.id === props.chosenStopId;
            return (
              <Pressable
                key={row.id}
                onPress={() => props.onPickRow(row.id)}
                style={[styles.pickRow, { borderTopColor: theme.hair }]}
              >
                <View
                  style={[
                    styles.radio,
                    {
                      borderColor: active ? theme.ink : '#3A3A3A',
                      backgroundColor: active ? theme.ink : 'transparent',
                    },
                  ]}
                />
                <View style={styles.rowCopy}>
                  <Text style={[styles.pickName, { color: theme.ink, fontFamily: font.medium }]}>{row.name}</Text>
                  <Text style={[styles.pickWalk, { color: theme.muted, fontFamily: font.regular }]}>
                    {walkLabel(row.walkM)}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.pickBus,
                    {
                      color: active ? theme.ink : theme.muted,
                      fontFamily: font.regular,
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                >
                  {busLabel(row.next)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable onPress={props.onConfirmStop} style={[styles.button, { backgroundColor: theme.button }]}>
          <Text style={[styles.buttonText, { color: theme.buttonText, fontFamily: font.medium }]}>
            Alege stația
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!props.stopName || !props.shown) {
    return (
      <View>
        <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>
          {props.stopName?.toUpperCase() ?? 'LÂNGĂ TINE'}
        </Text>
        <Text style={[styles.title, { color: theme.ink, fontFamily: font.light }]}>Niciun autobuz</Text>
        <Text style={[styles.sub, { color: theme.muted, fontFamily: font.regular }]}>
          Când vine unul în direcția asta, apare aici.
        </Text>
        <Pressable onPress={props.onRelease} style={styles.textButton}>
          <Text style={[styles.textButtonLabel, { color: theme.muted, fontFamily: font.regular }]}>
            Alege altul
          </Text>
        </Pressable>
      </View>
    );
  }

  const eta = etaParts(props.shown.etaSeconds);
  const arrived = eta.arrived || props.phase === 'arrived';

  return (
    <View>
      <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>
        {`SPRE ${props.shown.headsign}`.toUpperCase()}
      </Text>
      <Text style={[styles.title, { color: theme.ink, fontFamily: font.light }]}>{props.stopName}</Text>
      <Text style={[styles.sub, { color: theme.muted, fontFamily: font.regular }]}>{props.walk}</Text>

      <View style={styles.identity}>
        <Text
          style={[
            styles.lineLarge,
            { color: theme.ink, fontFamily: font.medium, fontVariant: ['tabular-nums'] },
          ]}
        >
          {props.shown.line}
        </Text>
        <View style={styles.rowCopy}>
          <Text style={[styles.headsign, { color: theme.ink, fontFamily: font.regular }]}>
            {arrived ? 'la stație' : `spre ${props.shown.headsign}`}
          </Text>
          <Text style={[styles.fleet, { color: theme.muted, fontFamily: font.regular }]}>
            nr. {props.shown.fleet} · {arrived ? 'acum' : `${eta.value} min`} · {distanceLabel(props.shown.remainingM)}
          </Text>
        </View>
      </View>

      {props.phase === 'offer' ? (
        <Pressable onPress={props.onSummon} style={[styles.button, { backgroundColor: theme.button }]}>
          <Text style={[styles.buttonText, { color: theme.buttonText, fontFamily: font.medium }]}>Urmărește</Text>
        </Pressable>
      ) : null}

      {props.phase === 'arrived' ? (
        <Pressable onPress={props.onRelease} style={[styles.button, { backgroundColor: theme.button }]}>
          <Text style={[styles.buttonText, { color: theme.buttonText, fontFamily: font.medium }]}>Gata</Text>
        </Pressable>
      ) : null}

      {props.phase === 'tracking' ? (
        <Pressable onPress={props.onRelease} style={styles.textButton}>
          <Text style={[styles.textButtonLabel, { color: theme.muted, fontFamily: font.regular }]}>
            Alege altul
          </Text>
        </Pressable>
      ) : null}

      {props.phase === 'offer' ? (
        <Pressable onPress={props.onRelease} style={styles.textButton}>
          <Text style={[styles.textButtonLabel, { color: theme.muted, fontFamily: font.regular }]}>
            Alege altul
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 96,
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  chrome: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  brandChip: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  word: {
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 2.6,
  },
  locate: {
    position: 'absolute',
    right: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cross: { width: 12, height: 12, alignItems: 'center', justifyContent: 'center' },
  crossH: { position: 'absolute', width: 12, height: 1.25 },
  crossV: { position: 'absolute', width: 1.25, height: 12 },
  credit: {
    position: 'absolute',
    left: 16,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.2,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 24,
    paddingTop: 10,
    paddingBottom: 24,
    maxHeight: '58%',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: 18,
  },
  eyebrow: {
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 2.4,
  },
  title: {
    marginTop: 8,
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: -0.4,
  },
  sub: {
    marginTop: 2,
    fontSize: 15,
    lineHeight: 20,
  },
  pickList: { marginTop: 16 },
  pickRow: {
    minHeight: 64,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  radio: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1,
  },
  rowCopy: { flex: 1 },
  pickName: { fontSize: 17, lineHeight: 22 },
  pickWalk: { marginTop: 1, fontSize: 15, lineHeight: 20 },
  pickBus: { fontSize: 15, lineHeight: 20 },
  lineLarge: { fontSize: 22, lineHeight: 28, width: 36 },
  headsign: { fontSize: 15, lineHeight: 20 },
  fleet: { marginTop: 1, fontSize: 13, lineHeight: 16 },
  identity: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  button: {
    marginTop: 20,
    height: 54,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 15, lineHeight: 20, letterSpacing: 0.2 },
  textButton: {
    marginTop: 8,
    alignItems: 'center',
    paddingVertical: 12,
  },
  textButtonLabel: { fontSize: 15, lineHeight: 20 },
});
