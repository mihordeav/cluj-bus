import { useFonts, Outfit_300Light, Outfit_400Regular, Outfit_500Medium, Outfit_600SemiBold } from '@expo-google-fonts/outfit';
import { StatusBar } from 'expo-status-bar';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { RideScreen } from './src/components/RideScreen';
import { themes } from './src/theme';

export default function App() {
  const { width, height } = useWindowDimensions();
  const [fontsLoaded, fontError] = useFonts({
    Outfit_300Light,
    Outfit_400Regular,
    Outfit_500Medium,
    Outfit_600SemiBold,
  });
  const framed = Platform.OS === 'web' && width > 560;
  const theme = themes.dark;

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
                  height: Math.min(844, height - 40),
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
    borderRadius: 40,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
});
