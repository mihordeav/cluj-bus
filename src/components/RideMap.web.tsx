import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import 'leaflet/dist/leaflet.css';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { slicePolyline, type LngLat } from '../geo';
import type { MapStop, RideMapProps } from './rideMapTypes';
import { theme } from '../theme';

const FIT_MARGIN = 0.2;
const FIT_MS = 800;

function lineFor(vehicle: LiveVehicle, stop: StopOnRoute): LngLat[] {
  const poly = model.polylines[vehicle.routeId];
  if (!poly || stop.routeId !== vehicle.routeId) return [vehicle.point, stop.point];
  return slicePolyline(poly, vehicle.along, stop.along);
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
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
        font-size: 12px; font-weight: 500; box-sizing: border-box; cursor: pointer;
      }
      .vine-pin.on { width: 32px; height: 32px; border-radius: 16px; background: ${theme.disc}; font-size: 13px; }
      .vine-stop {
        width: 14px; height: 14px; border-radius: 7px; border: 1.5px solid ${theme.ink};
        background: transparent; box-sizing: border-box; cursor: pointer;
      }
      .vine-stop.on { width: 18px; height: 18px; border-radius: 9px; border-width: 2px; }
      .vine-tip {
        background: transparent; border: 0; box-shadow: none;
        font-size: 12px; line-height: 16px; font-weight: 400; padding: 0; color: ${theme.ink};
      }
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
      const routeLayer = L.layerGroup().addTo(map);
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
      map.on('dragstart', () => propsRef.current.onGesture());

      const busMarks = new Map<string, import('leaflet').Marker>();
      const stopMarks = new Map<string, import('leaflet').Marker>();
      let fitReason = '';
      let lastBounds = '';
      let lastFocusKey = '';

      const draw = () => {
        if (!alive || !map) return;
        const current = propsRef.current;
        const focus = current.focus ?? { kind: 'none' as const };
        const markers = current.vehicles ?? fleet.vehicles;
        const selected = markers.find((vehicle) => vehicle.id === current.selectedId) ?? null;
        const allowed =
          focus.kind === 'line'
            ? new Set([focus.line])
            : focus.kind === 'stop'
              ? new Set(focus.lines)
              : null;

        const filtered = markers.filter((vehicle) => {
          if (allowed && !allowed.has(vehicle.line)) return false;
          if (!current.showOthers && vehicle.id !== current.selectedId) return false;
          return true;
        });

        const paths =
          current.routePaths && current.routePaths.length
            ? current.routePaths
            : current.path != null
              ? current.path.length
                ? [current.path]
                : []
              : selected && current.pickup && 'routeId' in selected
                ? [lineFor(selected as LiveVehicle, current.pickup)]
                : [];

        routeLayer.clearLayers();
        for (const path of paths) {
          if (path.length < 2) continue;
          L.polyline(
            path.map((point) => [point.lat, point.lon] as [number, number]),
            { color: theme.ink, weight: 2.5, opacity: 1, lineCap: 'round' },
          ).addTo(routeLayer);
        }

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

        const stops = current.stops ?? [];
        const visibleStops = new Set<string>();
        for (const stop of stops) {
          visibleStops.add(stop.id);
          const active = focus.kind === 'stop' && focus.stopId === stop.id;
          const icon = L.divIcon({
            className: '',
            html: `<div class="vine-stop ${active ? 'on' : ''}"></div>`,
            iconSize: [18, 18],
            iconAnchor: [9, 9],
          });
          let mark = stopMarks.get(stop.id);
          if (!mark) {
            mark = L.marker([stop.point.lat, stop.point.lon], { icon, zIndexOffset: 300 }).addTo(map);
            mark.on('click', () => {
              const next = propsRef.current.stops?.find((item) => item.id === stop.id);
              if (next) propsRef.current.onSelectStop?.(next);
            });
            const tip = L.tooltip({ permanent: false, direction: 'top', offset: [0, -10], className: 'vine-tip' });
            tip.setContent(escapeHtml(stop.name));
            mark.bindTooltip(tip);
            stopMarks.set(stop.id, mark);
          } else {
            mark.setLatLng([stop.point.lat, stop.point.lon]);
            mark.setIcon(icon);
          }
        }
        for (const [id, mark] of stopMarks) {
          if (!visibleStops.has(id)) {
            mark.remove();
            stopMarks.delete(id);
          }
        }

        const visible = new Set<string>();
        for (const vehicle of filtered) {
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
            mark.on('click', () => {
              const next = (propsRef.current.vehicles ?? fleet.vehicles).find((item) => item.id === vehicle.id);
              if (next) propsRef.current.onSelectLine?.(next.line);
            });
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
          for (const vehicle of filtered) points.push(vehicle.point);
          for (const path of paths) for (const point of path) points.push(point);
          const focusKey =
            focus.kind === 'none'
              ? 'none'
              : focus.kind === 'line'
                ? `line:${focus.line}`
                : `stop:${focus.stopId}`;
          if (points.length === 1) {
            const reason = `one:${current.selectedId ?? 'none'}:${focusKey}`;
            if (fitReason !== reason) {
              fitReason = reason;
              lastFocusKey = focusKey;
              map.flyTo([points[0].lat, points[0].lon], 15, { duration: FIT_MS / 1000 });
            }
          } else if (points.length > 1) {
            const bounds = L.latLngBounds(points.map((point) => [point.lat, point.lon]));
            const signature = JSON.stringify(bounds.toBBoxString());
            const needsRefit =
              fitReason !== `many:${current.selectedId ?? 'none'}:${focusKey}` ||
              lastFocusKey !== focusKey ||
              signature !== lastBounds ||
              !map.getBounds().pad(-FIT_MARGIN).contains(bounds);
            if (needsRefit) {
              fitReason = `many:${current.selectedId ?? 'none'}:${focusKey}`;
              lastFocusKey = focusKey;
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
