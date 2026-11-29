import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import { PRESENTATION, SERVICE } from './city';
import { inBox, type LngLat } from './geo';

export function useUser() {
  const [gps, setGps] = useState<LngLat | null>(null);
  const [allowPreview, setAllowPreview] = useState(false);
  const [override, setOverride] = useState<LngLat | null>(null);

  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let alive = true;
    const timer = setTimeout(() => setAllowPreview(true), 1600);

    (async () => {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!alive) return;
        if (permission.status !== 'granted') {
          setAllowPreview(true);
          return;
        }
        sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 2000,
            distanceInterval: 5,
          },
          (pos) => {
            setGps({ lon: pos.coords.longitude, lat: pos.coords.latitude });
          },
        );
      } catch {
        if (alive) setAllowPreview(true);
      }
    })();

    return () => {
      alive = false;
      clearTimeout(timer);
      sub?.remove();
    };
  }, []);

  const point = override ?? gps ?? (allowPreview ? PRESENTATION : null);
  const source: 'pending' | 'gps' | 'preview' = override
    ? 'preview'
    : gps
      ? 'gps'
      : allowPreview
        ? 'preview'
        : 'pending';
  const inside = point ? inBox(point, SERVICE) : false;

  return {
    point,
    source,
    inside,
    showCity() {
      setOverride(PRESENTATION);
    },
    useMine() {
      setOverride(null);
    },
  };
}
