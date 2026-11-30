import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type MapStyleElement } from 'react-native-maps';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { slicePolyline, type LngLat } from '../geo';
import { theme } from '../theme';
import type { RideMapProps } from './rideMapTypes';

const darkStyle: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#070707' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#6A6A6A' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#070707' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#161616' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#1C1C1C' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#050505' }] },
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
  const paths =
    props.routePaths && props.routePaths.length
      ? props.routePaths
      : props.path != null
        ? props.path.length
          ? [props.path]
          : []
        : selected && props.pickup && 'routeId' in selected
          ? [lineFor(selected as LiveVehicle, props.pickup)]
          : [];
  const stops = props.stops ?? [];

  useEffect(() => {
    const current = propsRef.current;
    if (!current.follow) return;
    const points: LngLat[] = [];
    if (current.user) points.push(current.user);
    if (current.pickup) points.push(current.pickup.point);
    for (const vehicle of buses) points.push(vehicle.point);
    for (const path of paths) for (const point of path) points.push(point);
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
  }, [frame, props.follow, props.selectedId, props.bottomInset, buses, paths, focus]);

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
      rotateEnabled={false}
      pitchEnabled={false}
      toolbarEnabled={false}
      showsCompass={false}
      showsMyLocationButton={false}
    >
      {paths.map((path, index) =>
        path.length > 1 ? (
          <Polyline
            key={`path-${index}`}
            coordinates={path.map((point) => ({ latitude: point.lat, longitude: point.lon }))}
            strokeColor={theme.ink}
            strokeWidth={3}
          />
        ) : null,
      )}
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
      {stops.map((stop) => {
        const active = focus.kind === 'stop' && focus.stopId === stop.id;
        return (
          <Marker
            key={stop.id}
            coordinate={{ latitude: stop.point.lat, longitude: stop.point.lon }}
            anchor={{ x: 0.5, y: 0.5 }}
            onPress={() => props.onSelectStop?.(stop)}
          >
            <View style={[styles.pickup, active ? styles.pickupOn : null]} />
          </Marker>
        );
      })}
      {buses.map((vehicle) => (
        <Marker
          key={vehicle.id}
          coordinate={{ latitude: vehicle.point.lat, longitude: vehicle.point.lon }}
          anchor={{ x: 0.5, y: 0.5 }}
          flat
          onPress={() => props.onSelectLine?.(vehicle.line)}
        >
          <View style={[styles.bus, vehicle.id === props.selectedId ? styles.busOn : styles.busOff]}>
            <Text style={styles.busLabel}>{vehicle.line}</Text>
          </View>
        </Marker>
      ))}
    </MapView>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1, backgroundColor: '#070707' },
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
  pickup: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#F4F4F4',
    backgroundColor: 'transparent',
  },
  pickupOn: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
  },
  bus: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  busOn: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#F4F4F4' },
  busOff: { width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(244,244,244,0.55)' },
  busLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: 'Outfit_500Medium',
    color: '#0A0A0A',
    fontVariant: ['tabular-nums'],
  },
});
