import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type MapStyleElement } from 'react-native-maps';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { slicePolyline, type LngLat } from '../geo';
import { theme } from '../theme';
import type { RideMapProps } from './rideMapTypes';

const HIT = 56;
const DISC = 16;
const ZOOM_CLOSE_DELTA = 0.012;
const ZOOM_ALONE_DELTA = 0.018;
const SETTLE_MS = 800;
const PAD_TOP = 64;
const PAD_BOTTOM = 24;

const darkStyle: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#0A0C10' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#6A6A6A' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0A0C10' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1A1C22' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#22252D' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#2A2E38' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#07090E' }] },
];

function lineFor(vehicle: LiveVehicle, stop: StopOnRoute): LngLat[] {
  const poly = model.polylines[vehicle.routeId];
  if (!poly || stop.routeId !== vehicle.routeId) return [vehicle.point, stop.point];
  return slicePolyline(poly, vehicle.along, stop.along);
}

export function RideMap(props: RideMapProps) {
  const mapRef = useRef<MapView>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [frame, setFrame] = useState(0);
  const settledToken = useRef(-1);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      setFrame((value) => value + 1);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const focus = props.focus ?? { kind: 'none' as const };
  const markers = props.vehicles ?? fleet.vehicles;
  const allowed =
    focus.kind === 'line'
      ? new Set([focus.line])
      : focus.kind === 'stop'
        ? new Set(focus.lines)
        : null;
  const buses = markers.filter((vehicle) => {
    if (allowed && !allowed.has(vehicle.line)) return false;
    if (!props.showOthers && vehicle.id !== props.selectedId) return false;
    return true;
  });
  const selected = buses.find((vehicle) => vehicle.id === props.selectedId) ?? null;
  const hotPath =
    props.path != null
      ? props.path
      : selected && props.pickup && 'routeId' in selected
        ? lineFor(selected as LiveVehicle, props.pickup)
        : [];
  const dimPaths = props.routePaths?.length ? props.routePaths : [];
  const stops = props.stops ?? [];

  useEffect(() => {
    const current = propsRef.current;
    if (!current.follow || current.settleToken == null) return;
    if (settledToken.current === current.settleToken) return;
    settledToken.current = current.settleToken;
    if (!mapRef.current) return;

    const points: LngLat[] = [];
    if (current.user) points.push(current.user);
    for (const stop of stops) points.push(stop.point);
    if (!points.length) return;

    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const point of points) {
      minLon = Math.min(minLon, point.lon);
      maxLon = Math.max(maxLon, point.lon);
      minLat = Math.min(minLat, point.lat);
      maxLat = Math.max(maxLat, point.lat);
    }

    const alone = points.length === 1 || stops.length === 0;
    const latSpan = alone ? ZOOM_ALONE_DELTA : Math.max(ZOOM_CLOSE_DELTA, (maxLat - minLat) * 1.45);
    const lonSpan = alone ? ZOOM_ALONE_DELTA : Math.max(ZOOM_CLOSE_DELTA, (maxLon - minLon) * 1.45);
    const extra = ((current.bottomInset + PAD_BOTTOM) / 700) * latSpan;
    mapRef.current.animateToRegion(
      {
        latitude: (minLat + maxLat) / 2 - extra * 0.2 - PAD_TOP / 12000,
        longitude: (minLon + maxLon) / 2,
        latitudeDelta: Math.min(0.05, latSpan + extra),
        longitudeDelta: Math.min(0.05, lonSpan),
      },
      SETTLE_MS,
    );
  }, [frame, props.follow, props.settleToken, props.bottomInset, stops]);

  return (
    <MapView
      ref={mapRef}
      style={styles.map}
      provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
      customMapStyle={darkStyle}
      initialRegion={{
        latitude: 46.746,
        longitude: 23.604,
        latitudeDelta: ZOOM_ALONE_DELTA,
        longitudeDelta: ZOOM_ALONE_DELTA,
      }}
      onPanDrag={props.onGesture}
      rotateEnabled={false}
      pitchEnabled={false}
      zoomEnabled={false}
      zoomTapEnabled={false}
      zoomControlEnabled={false}
      toolbarEnabled={false}
      showsCompass={false}
      showsMyLocationButton={false}
    >
      {dimPaths.map((path, index) =>
        path.length > 1 ? (
          <Polyline
            key={`dim-${index}`}
            coordinates={path.map((point) => ({ latitude: point.lat, longitude: point.lon }))}
            strokeColor={theme.routeDim}
            strokeWidth={2.5}
          />
        ) : null,
      )}
      {hotPath.length > 1 ? (
        <Polyline
          coordinates={hotPath.map((point) => ({ latitude: point.lat, longitude: point.lon }))}
          strokeColor={theme.ink}
          strokeWidth={3.5}
        />
      ) : null}
      {props.user && props.pickup ? (
        <Polyline
          coordinates={[
            { latitude: props.user.lat, longitude: props.user.lon },
            { latitude: props.pickup.point.lat, longitude: props.pickup.point.lon },
          ]}
          strokeColor={theme.walk}
          strokeWidth={1.5}
          lineDashPattern={[1, 8]}
        />
      ) : null}
      {stops.map((stop) => {
        const active = props.chosenStopId === stop.id;
        return (
          <Marker
            key={stop.id}
            coordinate={{ latitude: stop.point.lat, longitude: stop.point.lon }}
            anchor={{ x: 0.5, y: 0.72 }}
            onPress={() => props.onSelectStop?.(stop)}
            tracksViewChanges={false}
          >
            <View style={styles.curb}>
              {active ? <Text style={styles.curbName}>{stop.name}</Text> : <View style={styles.curbNameSpacer} />}
              <View style={styles.curbHit}>
                <View style={[styles.curbDisc, active ? styles.curbDiscOn : null]} />
              </View>
            </View>
          </Marker>
        );
      })}
      {props.user ? (
        <Marker
          coordinate={{ latitude: props.user.lat, longitude: props.user.lon }}
          anchor={{ x: 0.5, y: 0.5 }}
          tappable={false}
          tracksViewChanges={false}
        >
          <View style={styles.userWrap}>
            <View style={styles.userRing} />
            <View style={styles.user} />
          </View>
        </Marker>
      ) : null}
      {buses.map((vehicle) => {
        const selectedBus = vehicle.id === props.selectedId;
        return (
          <Marker
            key={vehicle.id}
            coordinate={{ latitude: vehicle.point.lat, longitude: vehicle.point.lon }}
            anchor={{ x: 0.5, y: 0.5 }}
            flat
            rotation={vehicle.bearing}
            onPress={() => props.onSelectLine?.(vehicle.line)}
          >
            <View style={[styles.busWrap, selectedBus ? styles.busWrapOn : null]}>
              <View style={[styles.busBody, selectedBus ? styles.busBodyOn : null]}>
                <View style={styles.busGlass} />
                <View style={styles.busTail} />
              </View>
            </View>
          </Marker>
        );
      })}
      {selected && props.etaBubble ? (
        <Marker
          coordinate={{ latitude: selected.point.lat, longitude: selected.point.lon }}
          anchor={{ x: 0.5, y: 1.35 }}
          tracksViewChanges={false}
        >
          <View style={styles.etaBubble}>
            <Text style={styles.etaBubbleText}>{props.etaBubble}</Text>
          </View>
        </Marker>
      ) : null}
    </MapView>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1, backgroundColor: '#0A0C10' },
  userWrap: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userRing: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(244,244,244,0.45)',
  },
  user: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#F4F4F4',
  },
  curb: {
    width: HIT,
    alignItems: 'center',
  },
  curbName: {
    marginBottom: 6,
    color: '#F4F4F4',
    fontSize: 13,
    lineHeight: 16,
    fontFamily: 'Outfit_400Regular',
    maxWidth: 140,
  },
  curbNameSpacer: {
    height: 22,
  },
  curbHit: {
    width: HIT,
    height: HIT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  curbDisc: {
    width: DISC,
    height: DISC,
    borderRadius: DISC / 2,
    backgroundColor: 'rgba(244,244,244,0.55)',
  },
  curbDiscOn: {
    backgroundColor: '#F4F4F4',
  },
  busWrap: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  busWrapOn: {
    width: 34,
    height: 34,
  },
  busBody: {
    width: 11,
    height: 20,
    borderRadius: 3,
    backgroundColor: '#F4F4F4',
    alignItems: 'center',
    paddingTop: 2,
  },
  busBodyOn: {
    width: 13,
    height: 24,
    borderRadius: 4,
  },
  busGlass: {
    width: 7,
    height: 3.5,
    borderRadius: 1,
    backgroundColor: 'rgba(10,10,10,0.35)',
  },
  busTail: {
    position: 'absolute',
    bottom: 3,
    width: 6,
    height: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(10,10,10,0.22)',
  },
  etaBubble: {
    backgroundColor: '#0A0A0A',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  etaBubbleText: {
    color: '#F4F4F4',
    fontSize: 12,
    lineHeight: 14,
    fontFamily: 'Outfit_500Medium',
    fontVariant: ['tabular-nums'],
  },
});
