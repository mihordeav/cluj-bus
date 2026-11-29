import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type MapStyleElement } from 'react-native-maps';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { slicePolyline, type LngLat } from '../geo';
import type { ThemeName } from '../theme';
import type { RideMapProps } from './rideMapTypes';

const GOLD: Record<ThemeName, string> = {
  light: '#C4A36A',
  dark: '#D4B483',
};

const lightStyle: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#f3f1ec' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a8a8a' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#f3f1ec' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#d5dde2' }] },
];

const darkStyle: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#1c1c1c' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a8a8a' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2a2a2a' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0e1418' }] },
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
  const lastCamera = useRef(0);

  useEffect(() => {
    const timer = setInterval(() => setFrame((value) => value + 1), 160);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const current = propsRef.current;
    if (!current.follow) return;
    const now = Date.now();
    if (now - lastCamera.current < 1200) return;
    lastCamera.current = now;
    const markers = current.vehicles ?? fleet.vehicles;
    const selected = markers.find((vehicle) => vehicle.id === current.selectedId) ?? null;
    const points: LngLat[] = [];
    if (current.user) points.push(current.user);
    if (current.pickup) points.push(current.pickup.point);
    if (selected) points.push(selected.point);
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
    const latSpan = Math.max(0.01, maxLat - minLat);
    const lonSpan = Math.max(0.01, maxLon - minLon);
    const extra = (current.bottomInset / 700) * latSpan;
    mapRef.current.animateToRegion(
      {
        latitude: (minLat + maxLat) / 2 - extra * 0.25,
        longitude: (minLon + maxLon) / 2,
        latitudeDelta: latSpan * 1.8 + extra,
        longitudeDelta: lonSpan * 1.8,
      },
      700,
    );
  }, [frame, props.follow, props.selectedId, props.bottomInset]);

  const markers = props.vehicles ?? fleet.vehicles;
  const selected = markers.find((vehicle) => vehicle.id === props.selectedId) ?? null;
  const route =
    props.path != null ? props.path : selected && props.pickup && 'routeId' in selected ? lineFor(selected as LiveVehicle, props.pickup) : [];
  const buses = markers.filter((vehicle) => props.showOthers || vehicle.id === props.selectedId);
  const gold = GOLD[props.theme];

  return (
    <MapView
      ref={mapRef}
      style={styles.map}
      provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
      customMapStyle={props.theme === 'dark' ? darkStyle : lightStyle}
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
      {route.length > 1 ? (
        <Polyline
          coordinates={route.map((point) => ({ latitude: point.lat, longitude: point.lon }))}
          strokeColor={gold}
          strokeWidth={4}
        />
      ) : null}
      {props.user && props.pickup ? (
        <Polyline
          coordinates={[
            { latitude: props.user.lat, longitude: props.user.lon },
            { latitude: props.pickup.point.lat, longitude: props.pickup.point.lon },
          ]}
          strokeColor="#9A9A9A"
          strokeWidth={2}
          lineDashPattern={[4, 8]}
        />
      ) : null}
      {props.user ? (
        <Marker coordinate={{ latitude: props.user.lat, longitude: props.user.lon }} anchor={{ x: 0.5, y: 0.5 }}>
          <View style={[styles.user, { borderColor: gold }]} />
        </Marker>
      ) : null}
      {props.pickup ? (
        <Marker
          coordinate={{ latitude: props.pickup.point.lat, longitude: props.pickup.point.lon }}
          anchor={{ x: 0.5, y: 0.5 }}
        >
          <View style={[styles.pickup, { borderColor: gold }]} />
        </Marker>
      ) : null}
      {buses.map((vehicle) => (
        <Marker
          key={vehicle.id}
          coordinate={{ latitude: vehicle.point.lat, longitude: vehicle.point.lon }}
          anchor={{ x: 0.5, y: 0.5 }}
          flat
          rotation={vehicle.bearing}
        >
          <View style={[styles.bus, vehicle.id === props.selectedId ? styles.busOn : styles.busOff]}>
            <View style={styles.glass} />
          </View>
        </Marker>
      ))}
    </MapView>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1 },
  user: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 3,
  },
  pickup: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
  },
  bus: {
    width: 18,
    height: 30,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    paddingTop: 3,
  },
  busOn: { borderWidth: 1, borderColor: 'rgba(0,0,0,0.25)' },
  busOff: { opacity: 0.55, borderWidth: 1, borderColor: 'rgba(0,0,0,0.15)' },
  glass: {
    width: 10,
    height: 5,
    borderRadius: 2,
    backgroundColor: '#171717',
  },
});
