import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import 'leaflet/dist/leaflet.css';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { slicePolyline, type LngLat } from '../geo';
import type { RideMapProps } from './rideMapTypes';
import { theme } from '../theme';

const FIT_MARGIN = 0.2;
const FIT_MS = 800;

function lineFor(vehicle: LiveVehicle, stop: StopOnRoute): LngLat[] {
  const poly = model.polylines[vehicle.routeId];
  if (!poly || stop.routeId !== vehicle.routeId) return [vehicle.point, stop.point];
  return slicePolyline(poly, vehicle.along, stop.along);
}

export function RideMap(props: RideMapProps) {
  const host = useRef<any>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    let alive = true;
    let frame = 0;
    let map: import('leaflet').Map | null = null;
    const node = host.current as HTMLDivElement | null;
    if (!node) return;

    const styleTag = document.createElement('style');
    styleTag.textContent = `
      .leaflet-container { height: 100%; width: 100%; background: ${theme.mapGround}; font-family: Outfit, sans-serif; }
      .leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) saturate(0) brightness(0.72) contrast(1.2); }
      .leaflet-control-attribution { display: none; }
      .vine-pin {
        width: 26px; height: 26px; border-radius: 13px; background: ${theme.discOff}; color: ${theme.discInk};
        display: flex; align-items: center; justify-content: center;
        font-size: 12px; font-weight: 500; box-sizing: border-box;
      }
      .vine-pin.on { width: 32px; height: 32px; border-radius: 16px; background: ${theme.disc}; font-size: 13px; }
      .vine-tip {
        background: transparent; border: 0; box-shadow: none; color: #3a3a3a;
        font-size: 12px; line-height: 16px; font-weight: 400; padding: 0;
      }
      .vine-tip { color: ${theme.ink}; }
      .vine-tip::before { display: none; }
    `;
    document.head.appendChild(styleTag);

    (async () => {
      const L = (await import('leaflet')).default;
      if (!alive || !host.current) return;
      map = L.map(host.current as HTMLDivElement, {
        zoomControl: false,
        attributionControl: false,
        zoomSnap: 0.1,
      }).setView([46.746, 23.604], 14.2);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
      const routeLine = L.polyline([], { color: theme.ink, weight: 2.5, opacity: 1, lineCap: 'round' }).addTo(map);
      const walkLine = L.polyline([], { color: theme.walk, weight: 1.5, opacity: 1, dashArray: '1 8' }).addTo(map);
      const userMark = L.circleMarker([46.77, 23.59], {
        radius: 4,
        color: theme.ink,
        weight: 0,
        fillColor: theme.ink,
        fillOpacity: 1,
      }).addTo(map);
      const userRing = L.circleMarker([46.77, 23.59], {
        radius: 11,
        color: 'rgba(244,244,244,0.45)',
        weight: 1,
        fillOpacity: 0,
      }).addTo(map);
      const pickupMark = L.circleMarker([46.77, 23.59], {
        radius: 7,
        color: theme.ink,
        weight: 1.5,
        fillOpacity: 0,
      }).addTo(map);
      const tip = L.tooltip({ permanent: true, direction: 'top', offset: [0, -10], className: 'vine-tip' });
      pickupMark.bindTooltip(tip);
      map.on('dragstart', () => propsRef.current.onGesture());

      const busMarks = new Map<string, import('leaflet').Marker>();
      let fitReason = '';
      let lastBounds = '';

      const escapeHtml = (value: string) =>
        value
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
          .replaceAll("'", '&#39;');

      const draw = (now: number) => {
        if (!alive || !map) return;
        const current = propsRef.current;

        const markers = current.vehicles ?? fleet.vehicles;
        const selected = markers.find((vehicle) => vehicle.id === current.selectedId) ?? null;
        const route =
          current.path != null
            ? current.path
            : selected && current.pickup && 'routeId' in selected
              ? lineFor(selected as LiveVehicle, current.pickup)
              : [];
        routeLine.setLatLngs(route.map((point) => [point.lat, point.lon]));
        walkLine.setLatLngs(
          current.user && current.pickup
            ? [
                [current.user.lat, current.user.lon],
                [current.pickup.point.lat, current.pickup.point.lon],
              ]
            : [],
        );

        if (current.user) {
          userMark.setLatLng([current.user.lat, current.user.lon]);
          userRing.setLatLng([current.user.lat, current.user.lon]);
        }
        if (current.pickup) {
          pickupMark.setLatLng([current.pickup.point.lat, current.pickup.point.lon]);
          tip.setContent(escapeHtml(current.pickup.name));
          if (!map.hasLayer(pickupMark)) pickupMark.addTo(map);
        } else if (map.hasLayer(pickupMark)) {
          pickupMark.remove();
        }

        const visible = new Set<string>();
        for (const vehicle of markers) {
          if (!current.showOthers && vehicle.id !== current.selectedId) continue;
          visible.add(vehicle.id);
          const icon = L.divIcon({
            className: '',
            html: `<div class="vine-pin ${vehicle.id === current.selectedId ? 'on' : ''}">${escapeHtml(vehicle.line)}</div>`,
            iconSize: [32, 32],
            iconAnchor: [16, 16],
          });
          let mark = busMarks.get(vehicle.id);
          if (!mark) {
            mark = L.marker([vehicle.point.lat, vehicle.point.lon], { icon, zIndexOffset: 500 }).addTo(map);
            busMarks.set(vehicle.id, mark);
          } else {
            mark.setLatLng([vehicle.point.lat, vehicle.point.lon]);
            mark.setIcon(icon);
            mark.setZIndexOffset(vehicle.id === current.selectedId ? 900 : 200);
          }
        }
        for (const [id, mark] of busMarks) {
          if (!visible.has(id)) {
            mark.remove();
            busMarks.delete(id);
          }
        }

        if (current.follow) {
          const points: LngLat[] = [];
          if (current.user) points.push(current.user);
          if (current.pickup) points.push(current.pickup.point);
          if (selected) points.push(selected.point);
          if (points.length === 1) {
            const reason = `one:${current.selectedId ?? 'none'}`;
            if (fitReason !== reason) {
              fitReason = reason;
              map.flyTo([points[0].lat, points[0].lon], 15, { duration: FIT_MS / 1000 });
            }
          } else if (points.length > 1) {
            const bounds = L.latLngBounds(points.map((point) => [point.lat, point.lon]));
            const signature = JSON.stringify(bounds.toBBoxString());
            const needsRefit =
              fitReason !== `many:${current.selectedId ?? 'none'}` ||
              signature !== lastBounds ||
              !map.getBounds().pad(-FIT_MARGIN).contains(bounds);
            if (needsRefit) {
              fitReason = `many:${current.selectedId ?? 'none'}`;
              lastBounds = signature;
              map.fitBounds(bounds, {
                paddingTopLeft: [40, 88],
                paddingBottomRight: [40, Math.max(40, current.bottomInset + 32)],
                maxZoom: 15.5,
                animate: true,
                duration: FIT_MS / 1000,
              });
            }
          }
        }
        frame = requestAnimationFrame(draw);
      };

      map.invalidateSize();
      frame = requestAnimationFrame(draw);
    })();

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      map?.remove();
      styleTag.remove();
    };
  }, []);

  return <View ref={host} style={styles.map} />;
}

const styles = StyleSheet.create({
  map: { flex: 1, backgroundColor: '#070707' },
});
