import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import 'leaflet/dist/leaflet.css';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { slicePolyline, type LngLat } from '../geo';
import type { RideMapProps } from './rideMapTypes';
import type { ThemeName } from '../theme';

const GOLD: Record<ThemeName, string> = {
  light: '#171717',
  dark: '#F5F5F5',
};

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
      .leaflet-container { height: 100%; width: 100%; background: #efece6; font-family: Outfit, sans-serif; }
      .leaflet-tile-pane { filter: grayscale(1) contrast(0.88) brightness(1.18); }
      .vine-dark .leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) saturate(0.12) brightness(0.78) contrast(0.95); }
      .leaflet-control-attribution { display: none; }
      .vine-pin {
        width: 28px; height: 28px; border-radius: 14px; background: #fff; color: #171717;
        box-shadow: 0 6px 16px rgba(0,0,0,.16); border: 2px solid #fff;
        display: flex; align-items: center; justify-content: center;
        font-size: 12px; font-weight: 600; box-sizing: border-box;
      }
      .vine-pin.on { width: 34px; height: 34px; border-radius: 17px; border-color: #F5F5F5; }
      .vine-tip {
        background: transparent; border: 0; box-shadow: none; color: #3a3a3a;
        font-size: 12px; font-weight: 500; padding: 0;
      }
      .vine-dark .vine-tip { color: #f4f4f4; }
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
      map.getContainer().classList.toggle('vine-dark', propsRef.current.theme === 'dark');
      let tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
      const routeLine = L.polyline([], { color: GOLD.light, weight: 4, opacity: 0.95, lineCap: 'round' }).addTo(map);
      const walkLine = L.polyline([], { color: '#9a9a9a', weight: 2, opacity: 0.75, dashArray: '1 8' }).addTo(map);
      const userMark = L.circleMarker([46.77, 23.59], {
        radius: 7,
        color: GOLD.light,
        weight: 3,
        fillColor: '#ffffff',
        fillOpacity: 1,
      }).addTo(map);
      const pickupMark = L.circleMarker([46.77, 23.59], {
        radius: 6,
        color: GOLD.light,
        weight: 2,
        fillColor: '#ffffff',
        fillOpacity: 1,
      }).addTo(map);
      const tip = L.tooltip({ permanent: true, direction: 'top', offset: [0, -10], className: 'vine-tip' });
      pickupMark.bindTooltip(tip);
      map.on('dragstart', () => propsRef.current.onGesture());

      const busMarks = new Map<string, import('leaflet').Marker>();
      let lastCamera = 0;
      let wasFollow = false;
      let lastTheme = propsRef.current.theme;

      const draw = (now: number) => {
        if (!alive || !map) return;
        const current = propsRef.current;
        const gold = GOLD[current.theme];
        if (current.theme !== lastTheme) {
          map.getContainer().classList.toggle('vine-dark', current.theme === 'dark');
          lastTheme = current.theme;
        }
        routeLine.setStyle({ color: gold });
        userMark.setStyle({ color: gold });
        pickupMark.setStyle({ color: gold });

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

        if (current.user) userMark.setLatLng([current.user.lat, current.user.lon]);
        if (current.pickup) {
          pickupMark.setLatLng([current.pickup.point.lat, current.pickup.point.lon]);
          tip.setContent(current.pickup.name);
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
            html: `<div class="vine-pin ${vehicle.id === current.selectedId ? 'on' : ''}">${vehicle.line}</div>`,
            iconSize: [34, 34],
            iconAnchor: [17, 17],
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

        if (current.follow && !wasFollow) lastCamera = 0;
        wasFollow = current.follow;
        if (current.follow && now - lastCamera > 1400) {
          lastCamera = now;
          const points: LngLat[] = [];
          if (current.user) points.push(current.user);
          if (current.pickup) points.push(current.pickup.point);
          if (selected) points.push(selected.point);
          if (points.length === 1) {
            map.flyTo([points[0].lat, points[0].lon], 15.3, { duration: 0.7 });
          } else if (points.length > 1) {
            map.fitBounds(
              L.latLngBounds(points.map((point) => [point.lat, point.lon])),
              {
                paddingTopLeft: [48, 96],
                paddingBottomRight: [48, Math.max(48, current.bottomInset + 28)],
                maxZoom: 16,
                animate: true,
                duration: 0.8,
              },
            );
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
  map: { flex: 1, backgroundColor: '#efece6' },
});
