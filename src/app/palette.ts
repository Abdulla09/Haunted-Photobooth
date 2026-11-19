export type Vec3 = readonly [number, number, number];

export function hexToVec3(hex: string): Vec3 {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Comic palette (see .kiro/steering/design.md). */
export const PALETTE_HEX = {
  // Monochrome entries used by the debug overlay.
  ash: '#8E8F94',
  mist: '#C9CACD',
  bone: '#ECECEA',
  /** Highlights and glow only. */
  light: '#FFFFFF',
  /** Print misregistration red plate (portal border). */
  printRed: '#BE121D',
  /** Black ink: outlines. */
  ink: '#0A0A10',
  /** Deep navy shadows of the room and the figure. */
  navy: '#0B1530',
  /** Muted blue midtone of the room. */
  blue: '#34507F',
  /** Warm comic paper: muted highlights. */
  paper: '#EFE9DA',
  white: '#FFFFFF',
  /** Print misregistration cyan plate. */
  cyan: '#22B8D8',
  /** Bright comic background: centre yellow. */
  yellow: '#FFD21E',
  /** Bright comic background: edge orange-yellow. */
  orange: '#F6A313',
  /** Bright comic background: halftone dots. */
  dotOrange: '#E2740E',
} as const;

export const PALETTE_VEC3 = {
  bone: hexToVec3(PALETTE_HEX.bone),
  light: hexToVec3(PALETTE_HEX.light),
  printRed: hexToVec3(PALETTE_HEX.printRed),
  ink: hexToVec3(PALETTE_HEX.ink),
  navy: hexToVec3(PALETTE_HEX.navy),
  blue: hexToVec3(PALETTE_HEX.blue),
  paper: hexToVec3(PALETTE_HEX.paper),
  white: hexToVec3(PALETTE_HEX.white),
  cyan: hexToVec3(PALETTE_HEX.cyan),
  yellow: hexToVec3(PALETTE_HEX.yellow),
  orange: hexToVec3(PALETTE_HEX.orange),
  dotOrange: hexToVec3(PALETTE_HEX.dotOrange),
} as const;
