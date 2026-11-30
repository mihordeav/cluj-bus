import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar as NativeStatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { assign, distanceLabel, etaParts, walkLabel } from '../assign';
import { fleet, model, type StopOnRoute } from '../city';
import { haversine, type LngLat } from '../geo';
import { useLive } from '../live';
import { RideMap } from './RideMap';
import type { MapFocus, MapStop } from './rideMapTypes';
import { font, theme, type Theme } from '../theme';
import { useUser } from '../useUser';

type Phase = 'offer' | 'tracking' | 'arrived';

function linesForStop(stop: { name: string; point: LngLat }): string[] {
  const nearby = model.stops.filter(
    (item) => item.name === stop.name || haversine(item.point, stop.point) <= 80,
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

function mapStopsFromCity(): MapStop[] {
  const byKey = new Map<string, MapStop>();
  for (const stop of model.stops) {
    const key = `${stop.name}|${stop.point.lat.toFixed(4)}|${stop.point.lon.toFixed(4)}`;
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.lines.includes(stop.line)) existing.lines.push(stop.line);
      continue;
    }
    byKey.set(key, {
      id: stop.id,
      name: stop.name,
      point: stop.point,
      lines: [stop.line],
    });
  }
  return [...byKey.values()];
}

export function RideScreen() {
  const user = useUser();
  const live = useLive(user.point);
  const [phase, setPhase] = useState<Phase>('offer');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<MapFocus>({ kind: 'none' });
  const [follow, setFollow] = useState(true);
  const [sheetH, setSheetH] = useState(0);
  const [tick, setTick] = useState(0);
  const trackedId = useRef<string | null>(null);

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

  const sample = useMemo(() => {
    if (!user.point || !user.inside || live.status === 'live') return null;
    return assign(user.point, fleet.vehicles, model.stops);
  }, [user.point, user.inside, live.status, tick]);

  const ride = useMemo(() => {
    const board = live.board;
    const stop = board?.stop;
    if (live.status !== 'live' || !board || !stop) return sample;
    const pickup: StopOnRoute = {
      id: 'live',
      name: stop.name,
      routeId: 'live',
      line: '',
      along: 0,
      routeLength: 0,
      point: { lon: stop.lon, lat: stop.lat },
    };
    return {
      pickup,
      walkM: stop.walkM,
      options: board.arrivals.map((bus) => ({
        vehicleId: bus.id,
        fleet: bus.fleet,
        line: bus.line,
        headsign: bus.headsign || 'stație',
        routeId: 'live',
        etaSeconds: bus.etaSeconds,
        remainingM: bus.remainingM,
        stop: pickup,
      })),
    };
  }, [live.status, live.board, sample]);

  const options = ride?.options ?? [];

  useEffect(() => {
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
    phase === 'offer'
      ? selectedOffer
      : (options.find((option) => option.vehicleId === trackedId.current) ?? selectedOffer);
  const nextBus =
    phase === 'offer'
      ? options.find((option) => option.vehicleId !== shown?.vehicleId) ?? null
      : null;

  const mapStops = useMemo(() => {
    const cityStops = mapStopsFromCity();
    if (live.status !== 'live' || !live.board?.stop) return cityStops;
    const liveStop = live.board.stop;
    const lines = [
      ...new Set([
        ...linesForStop({ name: liveStop.name, point: { lon: liveStop.lon, lat: liveStop.lat } }),
        ...live.board.arrivals.map((bus) => bus.line),
      ]),
    ];
    const already = cityStops.some(
      (stop) => stop.name === liveStop.name && haversine(stop.point, { lon: liveStop.lon, lat: liveStop.lat }) <= 80,
    );
    if (already) {
      return cityStops.map((stop) =>
        stop.name === liveStop.name && haversine(stop.point, { lon: liveStop.lon, lat: liveStop.lat }) <= 80
          ? { ...stop, lines: [...new Set([...stop.lines, ...lines])] }
          : stop,
      );
    }
    return [
      ...cityStops,
      {
        id: 'live-stop',
        name: liveStop.name,
        point: { lon: liveStop.lon, lat: liveStop.lat },
        lines,
      },
    ];
  }, [live.status, live.board]);

  const focusedLines =
    focus.kind === 'line' ? [focus.line] : focus.kind === 'stop' ? focus.lines : null;
  const routePaths = focusedLines ? pathsForLines(focusedLines) : [];
  const mapVehicles =
    live.status === 'live'
      ? live.markers.map((bus) => ({
          id: bus.id,
          line: bus.line,
          bearing: bus.bearing,
          point: { lon: bus.lon, lat: bus.lat },
        }))
      : undefined;
  const shownEta = shown ? etaParts(shown.etaSeconds) : null;
  const etaBubble =
    shown && shownEta
      ? shownEta.arrived || phase === 'arrived'
        ? 'acum'
        : `${shownEta.value} min`
      : null;

  return (
    <View style={[styles.root, { backgroundColor: theme.stage }]}>
      <RideMap
        theme="dark"
        user={user.point}
        pickup={phase === 'offer' || shown ? ride?.pickup ?? null : null}
        selectedId={shown?.vehicleId ?? null}
        showOthers={phase === 'offer'}
        follow={follow}
        bottomInset={sheetH}
        onGesture={() => setFollow(false)}
        vehicles={mapVehicles}
        path={live.status === 'live' && !routePaths.length ? [] : undefined}
        routePaths={routePaths}
        stops={mapStops}
        focus={focus}
        etaBubble={etaBubble}
        onSelectLine={(line) => {
          setFocus((current) =>
            current.kind === 'line' && current.line === line ? { kind: 'none' } : { kind: 'line', line },
          );
          setFollow(true);
          const match = options.find((option) => option.line === line);
          if (match) setSelectedId(match.vehicleId);
        }}
        onSelectStop={(stop) => {
          const lines = stop.lines.length ? stop.lines : linesForStop(stop);
          setFocus((current) =>
            current.kind === 'stop' && current.stopId === stop.id
              ? { kind: 'none' }
              : { kind: 'stop', stopId: stop.id, lines },
          );
          setFollow(true);
          const match = options.find((option) => lines.includes(option.line));
          if (match) setSelectedId(match.vehicleId);
        }}
      />

      <View pointerEvents="none" style={styles.scrim} />
      <View style={[styles.chrome, { paddingTop: top }]} pointerEvents="box-none">
        <View style={styles.topRow}>
          <View style={[styles.brandChip, { backgroundColor: theme.control }]}>
            <Text style={[styles.word, { color: theme.ink, fontFamily: font.regular }]}>CLUJ BUS</Text>
            {user.source !== 'idle' ? (
              <Text style={[styles.preview, { color: theme.muted, fontFamily: font.regular }]}>
                {live.status === 'live' ? 'Live' : 'Simulare'}
                {user.source === 'neighborhood' ? ' · Bună Ziua' : ''}
              </Text>
            ) : null}
          </View>
        </View>
      </View>

      <Pressable
        onPress={() => {
          user.share();
          setFollow(true);
        }}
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
          {
            backgroundColor: theme.sheet,
          },
        ]}
      >
        <View style={[styles.grabber, { backgroundColor: theme.grabber }]} />
        <SheetBody
          theme={theme}
          pending={user.source === 'idle'}
          stopName={ride?.pickup?.name ?? null}
          walk={ride ? walkLabel(ride.walkM) : ''}
          phase={phase}
          options={options}
          shown={shown}
          nextBus={nextBus}
          onSelect={(id) => {
            setSelectedId(id);
            setFollow(true);
          }}
          onSummon={() => {
            if (!shown) return;
            trackedId.current = shown.vehicleId;
            setPhase(shown.remainingM < 90 ? 'arrived' : 'tracking');
            setFollow(true);
          }}
          onRelease={() => {
            trackedId.current = null;
            setPhase('offer');
            setFollow(true);
          }}
          onShowCity={() => {
            user.share();
            setFollow(true);
          }}
        />
      </View>
    </View>
  );
}

type Option = ReturnType<typeof assign>['options'][number];

function SheetBody(props: {
  theme: Theme;
  pending: boolean;
  stopName: string | null;
  walk: string;
  phase: Phase;
  options: Option[];
  shown: Option | null;
  nextBus: Option | null;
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

  if (!props.stopName || !props.shown) {
    return (
      <View>
        <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>
          {props.stopName?.toUpperCase() ?? 'BUNĂ ZIUA'}
        </Text>
        <Text style={[styles.title, { color: theme.ink, fontFamily: font.light }]}>Niciun autobuz</Text>
        <Text style={[styles.sub, { color: theme.muted, fontFamily: font.regular }]}>
          Când vine unul în direcția asta, apare aici.
        </Text>
      </View>
    );
  }

  const eta = etaParts(props.shown.etaSeconds);
  const arrived = eta.arrived || props.phase === 'arrived';
  const eyebrow = props.phase === 'offer' ? `SPRE ${props.shown.headsign}`.toUpperCase() : arrived ? 'A AJUNS' : 'SE APROPIE';
  const secondMatches = props.nextBus?.headsign === props.shown.headsign;

  return (
    <View>
      <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>
        {eyebrow}
      </Text>

      {props.phase === 'offer' ? (
        <>
          <Text style={[styles.title, { color: theme.ink, fontFamily: font.light }]}>{props.stopName}</Text>
          <Text style={[styles.sub, { color: theme.muted, fontFamily: font.regular }]}>{props.walk}</Text>
        </>
      ) : null}

      {arrived ? (
        <Text style={[styles.eta, styles.etaWord, { color: theme.ink, fontFamily: font.light }]}>
          {props.shown.line}
        </Text>
      ) : (
        <View style={styles.etaRow}>
          <Text
            style={[
              styles.eta,
              eta.value === 'acum' && styles.etaWord,
              arrived && styles.etaWord,
              { color: theme.ink, fontFamily: font.light, fontVariant: ['tabular-nums'] },
            ]}
            allowFontScaling={false}
          >
            {arrived && props.phase !== 'offer' ? props.shown.line : eta.value}
          </Text>
          {!arrived && eta.unit ? (
            <Text style={[styles.unit, { color: theme.muted, fontFamily: font.regular }]}>{eta.unit}</Text>
          ) : null}
        </View>
      )}

      {props.phase === 'offer' ? (
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent} nestedScrollEnabled>
          {props.options.map((option) => {
            const active = option.vehicleId === props.shown?.vehicleId;
            const rowEta = etaParts(option.etaSeconds);
            return (
              <Pressable
                key={option.vehicleId}
                onPress={() => props.onSelect(option.vehicleId)}
                style={[styles.row, { borderTopColor: theme.hair }]}
              >
                <View
                  style={[
                    styles.radio,
                    { borderColor: active ? theme.ink : '#3A3A3A', backgroundColor: active ? theme.ink : 'transparent' },
                  ]}
                />
                <Text
                  style={[
                    styles.line,
                    { color: theme.ink, fontFamily: font.medium, fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {option.line}
                </Text>
                <View style={styles.rowCopy}>
                  <Text style={[styles.headsign, { color: theme.ink, fontFamily: font.regular }]}>
                    spre {option.headsign}
                  </Text>
                  <Text style={[styles.fleet, { color: theme.muted, fontFamily: font.regular }]}>
                    nr. {option.fleet} · {distanceLabel(option.remainingM)}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.rowEta,
                    { color: active ? theme.ink : theme.muted, fontFamily: font.regular, fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {rowEta.arrived ? 'acum' : `${rowEta.value} min`}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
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
              nr. {props.shown.fleet}
              {arrived ? ` · spre ${props.shown.headsign}` : ''}
            </Text>
          </View>
        </View>
      )}

      {props.phase === 'offer' ? (
        <Text style={[styles.foot, { color: theme.ink, fontFamily: font.regular }]}>
          {props.stopName} · {props.walk}
        </Text>
      ) : null}

      {props.phase === 'offer' && props.nextBus ? (
        <Pressable onPress={() => props.onSelect(props.nextBus!.vehicleId)} style={styles.quietRow}>
          <Text style={[styles.quietRowLabel, { color: theme.muted, fontFamily: font.regular }]}>
            {props.nextBus.line}
            {!secondMatches ? ` · ${props.nextBus.headsign}` : ''}
            {' · '}
            {Math.max(1, Math.round(props.nextBus.etaSeconds / 60))} min
          </Text>
        </Pressable>
      ) : null}

      {props.phase !== 'offer' ? (
        <Text style={[styles.foot, { color: theme.muted, fontFamily: font.regular }]}>
          {props.stopName} · {props.walk}
        </Text>
      ) : null}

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
  preview: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 16,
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
  etaRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: 16,
  },
  eta: {
    fontSize: 84,
    lineHeight: 84,
    letterSpacing: -3,
  },
  etaWord: {
    fontSize: 56,
    lineHeight: 60,
    letterSpacing: -1.5,
  },
  unit: {
    marginLeft: 8,
    marginBottom: 12,
    fontSize: 15,
    lineHeight: 20,
  },
  list: { marginTop: 24, maxHeight: 180 },
  listContent: { paddingBottom: 4 },
  row: {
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
  line: { fontSize: 17, lineHeight: 22, width: 36 },
  lineLarge: { fontSize: 22, lineHeight: 28, width: 36 },
  rowCopy: { flex: 1 },
  headsign: { fontSize: 15, lineHeight: 20 },
  fleet: { marginTop: 1, fontSize: 13, lineHeight: 16 },
  rowEta: { fontSize: 15, lineHeight: 20 },
  identity: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  foot: { marginTop: 16, fontSize: 14, lineHeight: 20 },
  quietRow: {
    marginTop: 8,
    paddingVertical: 12,
  },
  quietRowLabel: { fontSize: 15, lineHeight: 20 },
  button: {
    marginTop: 20,
    height: 54,
    borderRadius: 12,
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
