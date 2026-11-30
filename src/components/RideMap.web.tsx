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
      .vine-house {
        width: 34px; height: 36px;
        display: flex; flex-direction: column; align-items: center; justify-content: flex-end;
        cursor: pointer; pointer-events: auto;
      }
      .vine-house-roof {
        width: 0; height: 0;
        border-left: 11px solid transparent;
        border-right: 11px solid transparent;
        border-bottom: 9px solid ${theme.ink};
        filter: drop-shadow(0 1px 2px rgba(0,0,0,0.4));
      }
      .vine-house-body {
        width: 18px; height: 13px;
        background: ${theme.ink};
        border-radius: 1px 1px 2px 2px;
        position: relative;
        box-shadow: 0 1px 3px rgba(0,0,0,0.45);
      }
      .vine-house-body::after {
        content: '';
        position: absolute; left: 50%; bottom: 0; transform: translateX(-50%);
        width: 5px; height: 7px;
        border-radius: 1px 1px 0 0;
        background: rgba(10,10,10,0.32);
      }
      .vine-house.on .vine-house-roof {
        border-left-width: 13px; border-right-width: 13px; border-bottom-width: 11px;
      }
      .vine-house.on .vine-house-body {
        width: 20px; height: 15px;
        outline: 1px solid rgba(244,244,244,0.35);
      }
      .vine-eta {
        background: ${theme.bubble}; color: ${theme.bubbleInk};
        border-radius: 999px; padding: 5px 10px;
        font-size: 12px; line-height: 14px; font-weight: 500;
        letter-spacing: 0.1px; white-space: nowrap;
        box-shadow: 0 4px 14px rgba(0,0,0,0.45);
        border: 1px solid rgba(255,255,255,0.08);
      }
      .vine-tip {
        background: transparent; border: 0; box-shadow: none;
        font-size: 12px; line-height: 16px; font-weight: 400; padding: 0; color: ${theme.ink};
      }
      .vine-tip::before { display: none; }
      .vine-eta-tip {
        background: transparent; border: 0; box-shadow: none; padding: 0;
      }
      .vine-eta-tip::before { display: none; }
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
      let etaMark: import('leaflet').Marker | null = null;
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

        const zoomIn = map.getZoom() >= 14.2;
        const bounds = map.getBounds().pad(0.08);
        const stops = current.stops ?? [];
        const visibleStops = new Set<string>();
        if (zoomIn || focus.kind === 'stop') {
          for (const stop of stops) {
            const active = focus.kind === 'stop' && focus.stopId === stop.id;
            if (!active && !bounds.contains([stop.point.lat, stop.point.lon])) continue;
            visibleStops.add(stop.id);
            const icon = L.divIcon({
              className: '',
              html: `<div class="vine-house ${active ? 'on' : ''}"><div class="vine-house-roof"></div><div class="vine-house-body"></div></div>`,
              iconSize: [34, 36],
              iconAnchor: [17, 34],
            });
            let mark = stopMarks.get(stop.id);
            if (!mark) {
              mark = L.marker([stop.point.lat, stop.point.lon], { icon, zIndexOffset: 300 }).addTo(map);
              mark.on('click', () => {
                const next = propsRef.current.stops?.find((item) => item.id === stop.id);
                if (next) propsRef.current.onSelectStop?.(next);
              });
              const tip = L.tooltip({ permanent: false, direction: 'top', offset: [0, -18], className: 'vine-tip' });
              tip.setContent(escapeHtml(stop.name));
              mark.bindTooltip(tip);
              stopMarks.set(stop.id, mark);
            } else {
              mark.setLatLng([stop.point.lat, stop.point.lon]);
              mark.setIcon(icon);
            }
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

        if (current.follow) {
          const points: LngLat[] = [];
          if (current.user) points.push(current.user);
          if (current.pickup) points.push(current.pickup.point);
          for (const vehicle of filtered) points.push(vehicle.point);
          for (const path of dimPaths) for (const point of path) points.push(point);
          for (const point of hotPath) points.push(point);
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
  map: { flex: 1, backgroundColor: '#0A0C10' },
});
