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
import { fleet, model, type StopOnRoute } from '../city';
import { useLive } from '../live';
import { RideMap } from './RideMap';
import { font, themes, type Theme, type ThemeName } from '../theme';
import { useUser } from '../useUser';

type Phase = 'offer' | 'tracking' | 'arrived';

export function RideScreen() {
  const user = useUser();
  const live = useLive(user.point);
  const [themeName, setThemeName] = useState<ThemeName>('dark');
  const [phase, setPhase] = useState<Phase>('offer');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [sheetH, setSheetH] = useState(320);
  const [tick, setTick] = useState(0);
  const trackedId = useRef<string | null>(null);
  const theme = themes[themeName];

  useEffect(() => {
    let frame = 0;
    let last = 0;
    const loop = (now: number) => {
      fleet.tick(now);
      if (now - last > 280) {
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

  const shown =
    phase === 'offer'
      ? (options.find((option) => option.vehicleId === selectedId) ?? options[0] ?? null)
      : (options.find((option) => option.vehicleId === trackedId.current) ?? null);

  const top =
    Platform.OS === 'ios' ? 58 : Platform.OS === 'android' ? (NativeStatusBar.currentHeight ?? 24) + 10 : 18;

  return (
    <View style={[styles.root, { backgroundColor: theme.sheet }]}>
      <RideMap
        theme={themeName}
        user={user.point}
        pickup={phase === 'offer' || shown ? ride?.pickup ?? null : null}
        selectedId={shown?.vehicleId ?? null}
        showOthers={phase === 'offer'}
        follow={follow}
        bottomInset={sheetH}
        onGesture={() => setFollow(false)}
        vehicles={
          live.status === 'live'
            ? live.markers.map((bus) => ({
                id: bus.id,
                line: bus.line,
                bearing: bus.bearing,
                point: { lon: bus.lon, lat: bus.lat },
              }))
            : undefined
        }
        path={live.status === 'live' ? [] : undefined}
      />

      <View style={[styles.chrome, { paddingTop: top }]} pointerEvents="box-none">
        <View style={styles.topRow}>
          <View>
            <View style={[styles.wordChip, { backgroundColor: theme.sheet }]}>
              <Text style={[styles.word, { color: theme.ink, fontFamily: font.light }]}>CLUJ BUS</Text>
            </View>
            {user.source !== 'idle' ? (
              <Text style={[styles.preview, { color: theme.muted, fontFamily: font.regular }]}>
                {live.status === 'live' ? 'Live' : 'Simulare'}
                {user.source === 'neighborhood' ? ' · Bună Ziua' : ''}
              </Text>
            ) : null}
          </View>
          <View style={styles.topActions}>
            <Pressable
              onPress={() => setThemeName((current) => (current === 'light' ? 'dark' : 'light'))}
              style={[styles.iconButton, { borderColor: theme.hair, backgroundColor: theme.sheet }]}
              accessibilityLabel={themeName === 'light' ? 'Temă întunecată' : 'Temă luminoasă'}
            >
              <View
                style={[
                  styles.themeGlyph,
                  themeName === 'light' ? styles.moon : styles.sun,
                  { borderColor: theme.ink, backgroundColor: themeName === 'dark' ? theme.gold : 'transparent' },
                ]}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                user.share();
                setFollow(true);
              }}
              style={[styles.iconButton, { borderColor: theme.hair, backgroundColor: theme.sheet }]}
              accessibilityLabel="Locația mea"
            >
              <View style={styles.cross}>
                <View style={[styles.crossH, { backgroundColor: theme.ink }]} />
                <View style={[styles.crossV, { backgroundColor: theme.ink }]} />
              </View>
            </Pressable>
          </View>
        </View>
      </View>

      <Text
        style={[
          styles.credit,
          { bottom: sheetH + 10, color: theme.muted, fontFamily: font.regular },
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
            shadowColor: '#000',
          },
        ]}
      >
        <View style={[styles.grabber, { backgroundColor: theme.gold }]} />
        <SheetBody
          theme={theme}
          pending={user.source === 'idle'}
          inside={user.inside}
          preview={live.status !== 'live'}
          stopName={ride?.pickup?.name ?? null}
          walk={ride ? walkLabel(ride.walkM) : ''}
          phase={phase}
          options={options}
          shown={shown}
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
  inside: boolean;
  preview: boolean;
  stopName: string | null;
  walk: string;
  phase: Phase;
  options: Option[];
  shown: Option | null;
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
            Share locația
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!props.inside) {
    return (
      <View>
        <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>ÎN AFARA ZONEI</Text>
        <Text style={[styles.title, { color: theme.ink, fontFamily: font.medium }]}>Cluj-Napoca</Text>
        <Text style={[styles.sub, { color: theme.muted, fontFamily: font.regular }]}>
          Autobuzul vine spre stația de lângă tine, în oraș.
        </Text>
        <Pressable onPress={props.onShowCity} style={[styles.button, { backgroundColor: theme.button }]}>
          <Text style={[styles.buttonText, { color: theme.buttonText, fontFamily: font.medium }]}>
            Vezi orașul
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!props.stopName || !props.shown) {
    return (
      <View>
        <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>
          {props.stopName?.toUpperCase() ?? 'CLUJ-NAPOCA'}
        </Text>
        <Text style={[styles.title, { color: theme.ink, fontFamily: font.medium }]}>Niciun autobuz pe drum</Text>
        <Text style={[styles.sub, { color: theme.muted, fontFamily: font.regular }]}>
          Când pornește unul spre stația ta, apare aici.
        </Text>
      </View>
    );
  }

  const eta = etaParts(props.shown.etaSeconds);
  const arrived = props.phase === 'arrived' || (props.phase === 'tracking' && eta.arrived);

  return (
    <View>
      <Text style={[styles.eyebrow, { color: theme.muted, fontFamily: font.medium }]}>
        {arrived ? 'A AJUNS' : props.phase === 'tracking' ? 'SE APROPIE' : 'CEA MAI APROPIATĂ'}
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
              { color: theme.ink, fontFamily: font.light },
            ]}
            allowFontScaling={false}
          >
            {eta.value}
          </Text>
          {eta.unit ? (
            <Text style={[styles.unit, { color: theme.muted, fontFamily: font.regular }]}>{eta.unit}</Text>
          ) : null}
        </View>
      )}

      {props.phase === 'offer' ? (
        <View style={styles.list}>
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
                    { borderColor: active ? theme.gold : theme.hair, backgroundColor: active ? theme.gold : 'transparent' },
                  ]}
                />
                <Text style={[styles.line, { color: theme.ink, fontFamily: font.semibold }]}>{option.line}</Text>
                <View style={styles.rowCopy}>
                  <Text style={[styles.headsign, { color: theme.ink, fontFamily: font.regular }]}>
                    spre {option.headsign}
                  </Text>
                  <Text style={[styles.fleet, { color: theme.muted, fontFamily: font.regular }]}>
                    nr. {option.fleet} · {distanceLabel(option.remainingM)}
                  </Text>
                </View>
                <Text style={[styles.rowEta, { color: active ? theme.ink : theme.muted, fontFamily: font.medium }]}>
                  {rowEta.arrived ? 'acum' : `${rowEta.value} min`}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <View style={styles.identity}>
          {arrived ? null : (
            <Text style={[styles.lineLarge, { color: theme.ink, fontFamily: font.semibold }]}>{props.shown.line}</Text>
          )}
          <View style={styles.rowCopy}>
            <Text style={[styles.headsign, { color: theme.ink, fontFamily: font.regular }]}>
              {arrived ? 'la stație' : `spre ${props.shown.headsign}`}
            </Text>
            <Text style={[styles.fleet, { color: theme.muted, fontFamily: font.regular }]}>
              nr. {props.shown.fleet}
              {arrived ? ` · spre ${props.shown.headsign}` : ''}
            </Text>
          </View>
          <View style={[styles.plate, { borderColor: theme.hair, backgroundColor: theme.plate }]}>
            <Text style={[styles.plateText, { color: theme.ink, fontFamily: font.medium }]}>{props.shown.fleet}</Text>
          </View>
        </View>
      )}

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
  chrome: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 18,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  wordChip: {
    paddingHorizontal: 2,
    paddingVertical: 2,
  },
  word: {
    fontSize: 13,
    letterSpacing: 3.2,
  },
  preview: {
    marginTop: 2,
    fontSize: 12,
    letterSpacing: 0.2,
  },
  topActions: { flexDirection: 'row', gap: 8 },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeGlyph: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
  },
  moon: {},
  sun: {},
  cross: { width: 14, height: 14, alignItems: 'center', justifyContent: 'center' },
  crossH: { position: 'absolute', width: 14, height: 1.5 },
  crossV: { position: 'absolute', width: 1.5, height: 14 },
  credit: {
    position: 'absolute',
    left: 14,
    fontSize: 9,
    letterSpacing: 0.2,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 28,
    paddingTop: 14,
    paddingBottom: 28,
  },
  grabber: {
    alignSelf: 'center',
    width: 28,
    height: 2,
    borderRadius: 1,
    marginBottom: 22,
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 2.6,
  },
  title: {
    marginTop: 12,
    fontSize: 32,
    letterSpacing: -0.8,
  },
  sub: {
    marginTop: 4,
    fontSize: 15,
  },
  etaRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: 18,
  },
  eta: {
    fontSize: 92,
    lineHeight: 96,
    letterSpacing: -3,
  },
  etaWord: {
    fontSize: 64,
    lineHeight: 72,
    letterSpacing: -1.5,
  },
  unit: {
    marginLeft: 8,
    marginBottom: 16,
    fontSize: 18,
  },
  list: { marginTop: 22 },
  row: {
    minHeight: 58,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  radio: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1,
  },
  line: { fontSize: 20, width: 36 },
  lineLarge: { fontSize: 28, width: 48 },
  rowCopy: { flex: 1 },
  headsign: { fontSize: 15 },
  fleet: { marginTop: 1, fontSize: 13 },
  rowEta: { fontSize: 15 },
  identity: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  plate: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  plateText: { fontSize: 13, letterSpacing: 1 },
  foot: { marginTop: 14, fontSize: 14 },
  button: {
    marginTop: 18,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 16, letterSpacing: 0.2 },
  textButton: {
    marginTop: 16,
    alignItems: 'center',
    paddingVertical: 8,
  },
  textButtonLabel: { fontSize: 15 },
});
