import { useEffect } from 'react';
import { useFonts, Outfit_300Light, Outfit_400Regular, Outfit_500Medium } from '@expo-google-fonts/outfit';
import { StatusBar } from 'expo-status-bar';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { RideScreen } from './src/components/RideScreen';
import { theme } from './src/theme';

function lockWebPageZoom() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return () => {};

  const content =
    'width=device-width, initial-scale=1, maximum-scale=1, minimum-scale=1, user-scalable=no, viewport-fit=cover';
  let meta = document.querySelector('meta[name="viewport"]') as HTMLMetaElement | null;
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'viewport';
    document.head.appendChild(meta);
  }
  meta.content = content;

  const blockGesture = (event: Event) => {
    event.preventDefault();
  };
  document.addEventListener('gesturestart', blockGesture, { passive: false });
  document.addEventListener('gesturechange', blockGesture, { passive: false });
  document.addEventListener('gestureend', blockGesture, { passive: false });

  return () => {
    document.removeEventListener('gesturestart', blockGesture);
    document.removeEventListener('gesturechange', blockGesture);
    document.removeEventListener('gestureend', blockGesture);
  };
}

export default function App() {
  const { width, height } = useWindowDimensions();
  const [fontsLoaded, fontError] = useFonts({
    Outfit_300Light,
    Outfit_400Regular,
    Outfit_500Medium,
  });
  const framed = Platform.OS === 'web' && width > 560;

  useEffect(() => lockWebPageZoom(), []);

  if (!fontsLoaded && !fontError) {
    return <View style={[styles.boot, { backgroundColor: theme.stage }]} />;
  }

  return (
    <View style={[styles.stage, { backgroundColor: theme.stage }]}>
      <StatusBar style="light" />
      <View
        style={
          framed
            ? [
                styles.phone,
                {
                  height: Math.min(844, height - 48),
                },
              ]
            : styles.full
        }
      >
        <RideScreen />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  boot: { flex: 1 },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  full: { flex: 1, width: '100%' },
  phone: {
    width: 390,
    borderRadius: 36,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
});
