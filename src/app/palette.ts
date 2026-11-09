export type Vec3 = readonly [number, number, number];

function hexToVec3(hex: string): Vec3 {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export const PALETTE_HEX = {
  // Legacy monochrome entries still used by the debug overlay and the shatter.
  ash: '#8E8F94',
  mist: '#C9CACD',
  bone: '#ECECEA',
  /** Highlights and glow only. */
  light: '#FFFFFF',
} as const;

/** Spider-Noir palette (pure greys, no hue). */
export const NOIR_HEX = {
  black: '#050505',
  ink: '#111111',
  coal: '#1E1E1E',
  graphite: '#3A3A3A',
  steel: '#6E6E6E',
  silver: '#A8A8A8',
  paper: '#E6E6E6',
  white: '#FFFFFF',
} as const;

export const NOIR_VEC3 = {
  black: hexToVec3(NOIR_HEX.black),
  ink: hexToVec3(NOIR_HEX.ink),
  coal: hexToVec3(NOIR_HEX.coal),
  graphite: hexToVec3(NOIR_HEX.graphite),
  steel: hexToVec3(NOIR_HEX.steel),
  silver: hexToVec3(NOIR_HEX.silver),
  paper: hexToVec3(NOIR_HEX.paper),
  white: hexToVec3(NOIR_HEX.white),
} as const;

export const PALETTE_VEC3 = {
  bone: hexToVec3(PALETTE_HEX.bone),
  light: hexToVec3(PALETTE_HEX.light),
} as const;
