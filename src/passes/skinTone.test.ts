import { describe, expect, it } from 'vitest';
import { shadowScore, skinScore } from './skinTone.ts';

const rgb = (hex: string): [number, number, number] => [0, 2, 4].map((i) => parseInt(hex.slice(i + 1, i + 3), 16) / 255) as [number, number, number];

describe('skinScore', () => {
  const skins: Record<string, string> = {
    'very light': '#F1C9B0',
    light: '#E0AC8F',
    medium: '#C68863',
    olive: '#A87850',
    brown: '#8D5A3C',
    dark: '#5C3A28',
    'very dark': '#3E271C',
    'neck in shade (light)': '#9E7462',
  };
  for (const [name, hex] of Object.entries(skins)) {
    it(`accepts ${name} skin ${hex}`, () => expect(skinScore(...rgb(hex))).toBeGreaterThan(0.7));
  }

  const shirts: Record<string, string> = {
    white: '#FFFFFF',
    'off-white T-shirt in shade': '#D8D8D4',
    grey: '#808080',
    black: '#111111',
    navy: '#0B1530',
    'saturated red': '#C01020',
    'saturated blue': '#1E40C0',
    green: '#2E8B3E',
    yellow: '#F0D020',
  };
  for (const [name, hex] of Object.entries(shirts)) {
    it(`rejects ${name} ${hex}`, () => expect(skinScore(...rgb(hex))).toBeLessThan(0.3));
  }
});

describe('shadowScore', () => {
  it('is 1 for deep shadow, 0 for mid and light tones', () => {
    expect(shadowScore(...rgb('#1A1210'))).toBe(1);
    expect(shadowScore(...rgb('#808080'))).toBe(0);
    expect(shadowScore(...rgb('#FFFFFF'))).toBe(0);
  });
});
