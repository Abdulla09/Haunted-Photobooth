export type Vec3 = readonly [number, number, number];

function hexToVec3(hex: string): Vec3 {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export const PALETTE_HEX = {
  // Monochrome "Have a Nice Death" palette.
  ink: '#0E0E10',
  charcoal: '#2B2B2F',
  slate: '#55565C',
  ash: '#8E8F94',
  mist: '#C9CACD',
  bone: '#ECECEA',
  /** Highlights and glow only. */
  light: '#FFFFFF',
  // Legacy entries still used by the background, flames and debug overlay.
  midnight: '#0D0820',
  indigo: '#1E1450',
  violet: '#5B3FC4',
  lavender: '#B8A8FF',
  ghostMint: '#8CFFC1',
  mintShadow: '#2E8C6A',
  toxicGreen: '#39FF14',
  pumpkinOrange: '#FF6A00',
} as const;

export const PALETTE_VEC3 = {
  ink: hexToVec3(PALETTE_HEX.ink),
  charcoal: hexToVec3(PALETTE_HEX.charcoal),
  slate: hexToVec3(PALETTE_HEX.slate),
  ash: hexToVec3(PALETTE_HEX.ash),
  mist: hexToVec3(PALETTE_HEX.mist),
  bone: hexToVec3(PALETTE_HEX.bone),
  light: hexToVec3(PALETTE_HEX.light),
  midnight: hexToVec3(PALETTE_HEX.midnight),
  indigo: hexToVec3(PALETTE_HEX.indigo),
  violet: hexToVec3(PALETTE_HEX.violet),
  lavender: hexToVec3(PALETTE_HEX.lavender),
  ghostMint: hexToVec3(PALETTE_HEX.ghostMint),
  mintShadow: hexToVec3(PALETTE_HEX.mintShadow),
  toxicGreen: hexToVec3(PALETTE_HEX.toxicGreen),
  pumpkinOrange: hexToVec3(PALETTE_HEX.pumpkinOrange),
} as const;
