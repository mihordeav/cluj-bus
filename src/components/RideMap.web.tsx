import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import 'leaflet/dist/leaflet.css';
import { fleet, model, type LiveVehicle, type StopOnRoute } from '../city';
import { slicePolyline, type LngLat } from '../geo';
import type { RideMapProps } from './rideMapTypes';
import { theme } from '../theme';

const HIT = 56;
const DISC = 16;
const ZOOM_CLOSE = 16.4;
const ZOOM_ALONE = 15.6;
const SETTLE_MS = 800;
const PAD_X = 48;
const PAD_TOP = 64;
const PAD_BOTTOM = 24;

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

function busHtml(bearing: number, selected: boolean) {
  const size = selected ? 34 : 28;
  return `<div class="vine-bus ${selected ? 'on' : ''}" style="width:${size}px;height:${size}px">
    <div class="vine-bus-body" style="transform:rotate(${bearing}deg)"></div>
  </div>`;
}

function stopHtml(active: boolean, label: string | null) {
  const name = label
    ? `<div class="vine-curb-name">${escapeHtml(label)}</div>`
    : '';
  return `<div class="vine-curb ${active ? 'on' : ''}">${name}<div class="vine-curb-hit"><div class="vine-curb-disc"></div></div></div>`;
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
      .leaflet-container {
        height: 100%; width: 100%; background: ${theme.mapGround}; font-family: Outfit, sans-serif;
        touch-action: none; -ms-touch-action: none;
      }
      .leaflet-tile-pane { filter: invert(1) hue-rotate(185deg) saturate(0.28) brightness(0.62) contrast(1.18); }
      .leaflet-control-attribution { display: none; }
      .vine-bus {
        display: flex; align-items: center; justify-content: center;
        cursor: pointer; pointer-events: auto;
      }
      .vine-bus-body {
        width: 11px; height: 20px;
        background: ${theme.ink};
        border-radius: 3px 3px 5px 5px;
        box-shadow: 0 1px 3px rgba(0,0,0,0.55);
        position: relative;
      }
      .vine-bus.on .vine-bus-body {
        width: 13px; height: 24px;
        border-radius: 3.5px 3.5px 6px 6px;
      }
      .vine-bus-body::before {
        content: '';
        position: absolute; left: 1.5px; right: 1.5px; top: 2px; height: 4px;
        border-radius: 1px; background: rgba(10,10,10,0.35);
      }
      .vine-bus-body::after {
        content: '';
        position: absolute; left: 2px; right: 2px; bottom: 3px; height: 2px;
        border-radius: 1px; background: rgba(10,10,10,0.22);
      }
      .vine-curb {
        width: ${HIT}px; height: ${HIT + 20}px;
        display: flex; flex-direction: column; align-items: center; justify-content: flex-end;
        pointer-events: auto; cursor: pointer;
      }
      .vine-curb-name {
        margin-bottom: 6px;
        color: ${theme.ink};
        font-size: 13px; line-height: 16px; font-weight: 400;
        white-space: nowrap; max-width: 140px;
        overflow: hidden; text-overflow: ellipsis;
        text-shadow: 0 1px 2px rgba(0,0,0,0.65);
      }
      .vine-curb-hit {
        width: ${HIT}px; height: ${HIT}px;
        display: flex; align-items: center; justify-content: center;
      }
      .vine-curb-disc {
        width: ${DISC}px; height: ${DISC}px; border-radius: ${DISC / 2}px;
        background: rgba(244,244,244,0.55);
      }
      .vine-curb.on .vine-curb-disc { background: ${theme.ink}; }
      .vine-eta {
        background: ${theme.bubble}; color: ${theme.bubbleInk};
        border-radius: 999px; padding: 5px 10px;
        font-size: 12px; line-height: 14px; font-weight: 500;
        letter-spacing: 0.1px; white-space: nowrap;
        box-shadow: 0 4px 14px rgba(0,0,0,0.45);
        border: 1px solid rgba(255,255,255,0.08);
      }
    `;
    document.head.appendChild(styleTag);

    (async () => {
      const L = (await import('leaflet')).default;
      if (!alive || !host.current) return;
      map = L.map(host.current as HTMLDivElement, {
        zoomControl: false,
        attributionControl: false,
        zoomSnap: 0.1,
        scrollWheelZoom: true,
        touchZoom: true,
        doubleClickZoom: true,
        boxZoom: false,
        dragging: true,
      }).setView([46.746, 23.604], ZOOM_ALONE);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
      const routeDimLayer = L.layerGroup().addTo(map);
      const routeHot = L.polyline([], {
        color: theme.ink,
        weight: 3.5,
        opacity: 1,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);
      const walkLine = L.polyline([], { color: theme.walk, weight: 1.5, opacity: 1, dashArray: '1 8' }).addTo(map);
      const userMark = L.circleMarker([46.77, 23.59], {
        radius: 4,
        color: theme.ink,
        weight: 0,
        fillColor: theme.ink,
        fillOpacity: 1,
        interactive: false,
      }).addTo(map);
      const userRing = L.circleMarker([46.77, 23.59], {
        radius: 11,
        color: 'rgba(244,244,244,0.45)',
        weight: 1,
        fillOpacity: 0,
        interactive: false,
      }).addTo(map);
      map.on('dragstart', () => propsRef.current.onGesture());
      map.on('zoomstart', () => propsRef.current.onGesture());

      const busMarks = new Map<string, import('leaflet').Marker>();
      const stopMarks = new Map<string, import('leaflet').Marker>();
      let etaMark: import('leaflet').Marker | null = null;
      let settledToken = -1;

      const settle = () => {
        if (!map) return;
        const current = propsRef.current;
        if (!current.follow || current.settleToken == null) return;
        if (settledToken === current.settleToken) return;
        settledToken = current.settleToken;
        const stops = current.stops ?? [];
        const points: LngLat[] = [];
        if (current.user) points.push(current.user);
        for (const stop of stops) points.push(stop.point);
        if (current.pickup && !stops.some((stop) => stop.id === current.chosenStopId)) {
          points.push(current.pickup.point);
        }
        const padBottom = Math.max(PAD_BOTTOM, current.bottomInset + PAD_BOTTOM);
        if (points.length === 0) return;
        if (points.length === 1 || stops.length === 0) {
          const point = current.user ?? points[0];
          map.flyTo([point.lat, point.lon], ZOOM_ALONE, { duration: SETTLE_MS / 1000, easeLinearity: 1 });
          return;
        }
        const bounds = L.latLngBounds(points.map((point) => [point.lat, point.lon] as [number, number]));
        map.fitBounds(bounds, {
          paddingTopLeft: [PAD_X, PAD_TOP],
          paddingBottomRight: [PAD_X, padBottom],
          maxZoom: ZOOM_CLOSE,
          animate: true,
          duration: SETTLE_MS / 1000,
          easeLinearity: 1,
        });
      };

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

        const hotPath =
          current.path != null
            ? current.path
            : selected && current.pickup && 'routeId' in selected
              ? lineFor(selected as LiveVehicle, current.pickup)
              : [];
        const dimPaths = current.routePaths?.length ? current.routePaths : [];

        routeDimLayer.clearLayers();
        for (const path of dimPaths) {
          if (path.length < 2) continue;
          L.polyline(
            path.map((point) => [point.lat, point.lon] as [number, number]),
            { color: theme.routeDim, weight: 2.5, opacity: 1, lineCap: 'round' },
          ).addTo(routeDimLayer);
        }
        routeHot.setLatLngs(hotPath.map((point) => [point.lat, point.lon] as [number, number]));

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
          const active = current.chosenStopId === stop.id;
          const icon = L.divIcon({
            className: '',
            html: stopHtml(active, active ? stop.name : null),
            iconSize: [HIT, HIT + 20],
            iconAnchor: [HIT / 2, HIT + 10],
          });
          let mark = stopMarks.get(stop.id);
          if (!mark) {
            mark = L.marker([stop.point.lat, stop.point.lon], { icon, zIndexOffset: 300 }).addTo(map);
            mark.on('click', () => {
              const next = propsRef.current.stops?.find((item) => item.id === stop.id);
              if (next) propsRef.current.onSelectStop?.(next);
            });
            stopMarks.set(stop.id, mark);
          } else {
            mark.setLatLng([stop.point.lat, stop.point.lon]);
            mark.setIcon(icon);
            mark.setZIndexOffset(active ? 450 : 300);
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
          const selectedBus = vehicle.id === current.selectedId;
          const icon = L.divIcon({
            className: '',
            html: busHtml(vehicle.bearing, selectedBus),
            iconSize: [selectedBus ? 34 : 28, selectedBus ? 34 : 28],
            iconAnchor: [selectedBus ? 17 : 14, selectedBus ? 17 : 14],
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
            mark.setZIndexOffset(selectedBus ? 900 : 200);
          }
        }
        for (const [id, mark] of busMarks) {
          if (!visible.has(id)) {
            mark.remove();
            busMarks.delete(id);
          }
        }

        if (selected && current.etaBubble) {
          const icon = L.divIcon({
            className: '',
            html: `<div class="vine-eta">${escapeHtml(current.etaBubble)}</div>`,
            iconSize: [64, 26],
            iconAnchor: [32, 42],
          });
          if (!etaMark) {
            etaMark = L.marker([selected.point.lat, selected.point.lon], {
              icon,
              interactive: false,
              zIndexOffset: 1200,
            }).addTo(map);
          } else {
            etaMark.setLatLng([selected.point.lat, selected.point.lon]);
            etaMark.setIcon(icon);
            if (!map.hasLayer(etaMark)) etaMark.addTo(map);
          }
        } else if (etaMark && map.hasLayer(etaMark)) {
          etaMark.remove();
        }

        settle();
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
  map: { flex: 1, backgroundColor: '#0A0C10' },
});
