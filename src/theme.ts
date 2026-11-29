export type ThemeName = 'dark';

export type Theme = {
  stage: string;
  sheet: string;
  ink: string;
  muted: string;
  hair: string;
  grabber: string;
  button: string;
  buttonText: string;
  mapGround: string;
  road: string;
  walk: string;
  control: string;
  disc: string;
  discOff: string;
  discInk: string;
};

export const theme: Theme = {
  stage: '#000000',
  sheet: '#000000',
  ink: '#F4F4F4',
  muted: '#8A8A8A',
  hair: '#1C1C1C',
  grabber: '#2E2E2E',
  button: '#F4F4F4',
  buttonText: '#0A0A0A',
  mapGround: '#070707',
  road: '#161616',
  walk: '#5C5C5C',
  control: 'rgba(10,10,10,0.88)',
  disc: '#F4F4F4',
  discOff: 'rgba(244,244,244,0.55)',
  discInk: '#0A0A0A',
};

export const font = {
  light: 'Outfit_300Light',
  regular: 'Outfit_400Regular',
  medium: 'Outfit_500Medium',
  semibold: 'Outfit_500Medium',
} as const;
