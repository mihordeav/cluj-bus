export type ThemeName = 'light' | 'dark';

export type Theme = {
  name: ThemeName;
  stage: string;
  sheet: string;
  ink: string;
  muted: string;
  hair: string;
  gold: string;
  button: string;
  buttonText: string;
  plate: string;
  map: ThemeName;
};

export const themes: Record<ThemeName, Theme> = {
  light: {
    name: 'light',
    stage: '#E4DFD4',
    sheet: '#FFFFFF',
    ink: '#121212',
    muted: '#8A8A8E',
    hair: '#E8E8E8',
    gold: '#C4A36A',
    button: '#121212',
    buttonText: '#FFFFFF',
    plate: '#F6F6F6',
    map: 'light',
  },
  dark: {
    name: 'dark',
    stage: '#000000',
    sheet: '#0C0C0C',
    ink: '#F5F5F5',
    muted: '#8A8A8A',
    hair: '#242424',
    gold: '#F5F5F5',
    button: '#F5F5F5',
    buttonText: '#0A0A0A',
    plate: '#161616',
    map: 'dark',
  },
};

export const font = {
  light: 'Outfit_300Light',
  regular: 'Outfit_400Regular',
  medium: 'Outfit_500Medium',
  semibold: 'Outfit_600SemiBold',
} as const;
