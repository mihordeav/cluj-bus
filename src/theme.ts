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
  bubble: string;
  bubbleInk: string;
  routeDim: string;
};

export const theme: Theme = {
  stage: '#000000',
  sheet: '#0B0B0B',
  ink: '#F4F4F4',
  muted: '#8A8A8A',
  hair: '#222222',
  grabber: '#2E2E2E',
  button: '#F4F4F4',
  buttonText: '#0A0A0A',
  mapGround: '#0A0C10',
  road: '#1A1C22',
  walk: '#5C5C5C',
  control: 'rgba(14,14,16,0.92)',
  disc: '#F4F4F4',
  discOff: 'rgba(244,244,244,0.55)',
  discInk: '#0A0A0A',
  bubble: '#0A0A0A',
  bubbleInk: '#F4F4F4',
  routeDim: 'rgba(244,244,244,0.28)',
};

export const font = {
  light: 'Outfit_300Light',
  regular: 'Outfit_400Regular',
  medium: 'Outfit_500Medium',
  semibold: 'Outfit_500Medium',
} as const;
