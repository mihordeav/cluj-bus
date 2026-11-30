import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type MapStyleElement } from 'react-native-maps';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { slicePolyline, type LngLat } from '../geo';
import { theme } from '../theme';
import type { RideMapProps } from './rideMapTypes';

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
  const [latDelta, setLatDelta] = useState(0.03);
  const lastReason = useRef('');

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
  const showStops = latDelta <= 0.045 || focus.kind === 'stop';

  useEffect(() => {
    const current = propsRef.current;
    if (!current.follow) return;
    const points: LngLat[] = [];
    if (current.user) points.push(current.user);
    if (current.pickup) points.push(current.pickup.point);
    for (const vehicle of buses) points.push(vehicle.point);
    for (const path of dimPaths) for (const point of path) points.push(point);
    for (const point of hotPath) points.push(point);
    if (!points.length || !mapRef.current) return;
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
    const latSpan = Math.max(0.006, maxLat - minLat);
    const lonSpan = Math.max(0.006, maxLon - minLon);
    const extra = (current.bottomInset / 700) * latSpan;
    const focusKey =
      focus.kind === 'none' ? 'none' : focus.kind === 'line' ? `line:${focus.line}` : `stop:${focus.stopId}`;
    const reason = `${current.selectedId ?? 'none'}:${focusKey}:${points.length}:${Math.round(minLat * 10000)}:${Math.round(maxLat * 10000)}`;
    if (reason === lastReason.current) return;
    lastReason.current = reason;
    mapRef.current.animateToRegion(
      {
        latitude: (minLat + maxLat) / 2 - extra * 0.25,
        longitude: (minLon + maxLon) / 2,
        latitudeDelta: Math.min(0.18, latSpan * 1.6 + extra),
        longitudeDelta: Math.min(0.18, lonSpan * 1.6),
      },
      600,
    );
  }, [frame, props.follow, props.selectedId, props.bottomInset, buses, dimPaths, hotPath, focus]);

  return (
    <MapView
      ref={mapRef}
      style={styles.map}
      provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
      customMapStyle={darkStyle}
      initialRegion={{
        latitude: 46.746,
        longitude: 23.604,
        latitudeDelta: 0.03,
        longitudeDelta: 0.03,
      }}
      onPanDrag={props.onGesture}
      onRegionChangeComplete={(region) => setLatDelta(region.latitudeDelta)}
      rotateEnabled={false}
      pitchEnabled={false}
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
      {props.user ? (
        <Marker coordinate={{ latitude: props.user.lat, longitude: props.user.lon }} anchor={{ x: 0.5, y: 0.5 }}>
          <View style={styles.userWrap}>
            <View style={styles.userRing} />
            <View style={styles.user} />
          </View>
        </Marker>
      ) : null}
      {showStops
        ? stops.map((stop) => {
            const active = focus.kind === 'stop' && focus.stopId === stop.id;
            return (
              <Marker
                key={stop.id}
                coordinate={{ latitude: stop.point.lat, longitude: stop.point.lon }}
                anchor={{ x: 0.5, y: 0.92 }}
                onPress={() => props.onSelectStop?.(stop)}
              >
                <View style={[styles.house, active ? styles.houseOn : null]}>
                  <View style={[styles.houseRoof, active ? styles.houseRoofOn : null]} />
                  <View style={[styles.houseBody, active ? styles.houseBodyOn : null]}>
                    <View style={styles.houseDoor} />
                  </View>
                </View>
              </Marker>
            );
          })
        : null}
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
  house: {
    width: 34,
    height: 36,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  houseOn: {
    width: 38,
    height: 40,
  },
  houseRoof: {
    width: 0,
    height: 0,
    borderLeftWidth: 11,
    borderRightWidth: 11,
    borderBottomWidth: 9,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: '#F4F4F4',
  },
  houseRoofOn: {
    borderLeftWidth: 13,
    borderRightWidth: 13,
    borderBottomWidth: 11,
  },
  houseBody: {
    width: 18,
    height: 13,
    borderRadius: 2,
    backgroundColor: '#F4F4F4',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  houseBodyOn: {
    width: 20,
    height: 15,
  },
  houseDoor: {
    width: 5,
    height: 7,
    borderTopLeftRadius: 1,
    borderTopRightRadius: 1,
    backgroundColor: 'rgba(10,10,10,0.32)',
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
