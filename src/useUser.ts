import { useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { BUNA_ZIUA, SERVICE } from './city';
import { inBox, type LngLat } from './geo';

export function useUser() {
  const [gps, setGps] = useState<LngLat | null>(null);
  const [shared, setShared] = useState(false);
  const watch = useRef<Location.LocationSubscription | null>(null);

  useEffect(() => {
    return () => {
      watch.current?.remove();
    };
  }, []);

  async function share() {
    setShared(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') return;
      watch.current?.remove();
      watch.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.Balanced,
          timeInterval: 8000,
          distanceInterval: 20,
        },
        (pos) => {
          setGps({ lon: pos.coords.longitude, lat: pos.coords.latitude });
        },
      );
    } catch {
      setGps(null);
    }
  }

  const here = gps && inBox(gps, SERVICE) ? gps : null;
  const point = shared ? (here ?? BUNA_ZIUA) : null;
  const source: 'idle' | 'gps' | 'neighborhood' = !shared ? 'idle' : here ? 'gps' : 'neighborhood';

  return {
    point,
    source,
    inside: point != null,
    share,
  };
}
