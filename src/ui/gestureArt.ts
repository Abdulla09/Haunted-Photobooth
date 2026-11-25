/**
 * The portal gesture as an animated SVG (no text), shared by the idle hint
 * and the help overlay. It shows what GestureDetector / PortalController
 * accept, as the user sees it in the mirrored feed:
 *
 * - both hands up, palms toward the camera, each an L: index finger straight
 *   up, thumb straight out toward the other hand, middle / ring / pinky curled;
 * - the hands apart so the four fingertips (index tips on top, thumb tips
 *   below) span the window: the portal's corners are exactly those fingertips;
 * - a short hold (the fingertips light up), then the portal opens between them.
 *
 * Coordinates are SVG user units; the hand is drawn around its thumb / index
 * crotch at the origin and scaled by HAND_SCALE.
 */
export interface Pt {
  readonly x: number;
  readonly y: number;
}

export const HAND_SCALE = 0.8;
/** Fingertips in the hand's own frame (index up, thumb to +x). */
export const INDEX_TIP: Pt = { x: -3, y: -62 };
export const THUMB_TIP: Pt = { x: 38, y: 8 };
/** Crotch positions of the screen-left (user's left) and screen-right hands. */
export const LEFT_ORIGIN: Pt = { x: 46, y: 108 };
export const RIGHT_ORIGIN: Pt = { x: 194, y: 108 };

/** A hand-frame point in art space; `mirror` for the right hand (thumb to -x). */
export function artPoint(p: Pt, origin: Pt, mirror: boolean): Pt {
  return { x: origin.x + (mirror ? -1 : 1) * p.x * HAND_SCALE, y: origin.y + p.y * HAND_SCALE };
}

/** The portal corners: left index tip, right index tip, right thumb tip, left thumb tip (clockwise). */
export function portalCorners(): readonly [Pt, Pt, Pt, Pt] {
  return [
    artPoint(INDEX_TIP, LEFT_ORIGIN, false),
    artPoint(INDEX_TIP, RIGHT_ORIGIN, true),
    artPoint(THUMB_TIP, RIGHT_ORIGIN, true),
    artPoint(THUMB_TIP, LEFT_ORIGIN, false),
  ];
}

const f = (n: number): string => String(Math.round(n * 10) / 10);
const pts = (q: readonly Pt[]): string => q.map((p) => `${f(p.x)},${f(p.y)}`).join(' ');

/**
 * One hand, palm side, in its own frame: wrist and palm below-left of the
 * crotch, index finger up, thumb out to the right, the other three fingers
 * folded over the top of the palm (knuckle bumps and creases).
 */
const HAND_SHAPES =
  '<rect class="ga-wrist" x="-30" y="24" width="28" height="32" rx="9"/>' +
  '<rect class="ga-palm" x="-36" y="-12" width="42" height="46" rx="13"/>' +
  `<line class="ga-finger" x1="-3" y1="-6" x2="${INDEX_TIP.x}" y2="${INDEX_TIP.y}"/>` +
  `<line class="ga-finger ga-thumb" x1="2" y1="16" x2="${THUMB_TIP.x}" y2="${THUMB_TIP.y}"/>` +
  '<circle class="ga-knuckle" cx="-30" cy="-9" r="6"/>' +
  '<circle class="ga-knuckle" cx="-21" cy="-11" r="6"/>' +
  '<circle class="ga-knuckle" cx="-12" cy="-11.5" r="6"/>';

function hand(side: 'l' | 'r', origin: Pt): string {
  const sx = side === 'l' ? HAND_SCALE : -HAND_SCALE;
  return (
    `<g transform="translate(${origin.x} ${origin.y}) scale(${sx} ${HAND_SCALE})">` +
    `<g class="ga-hand ga-hand-${side}">` +
    `<g class="ga-ink">${HAND_SHAPES}</g>` +
    `<g class="ga-skin">${HAND_SHAPES}<path class="ga-crease" d="M-33 2 H-9 M-33 12 H-10 M-28 22 H-12"/></g>` +
    '</g></g>'
  );
}

/**
 * The animated illustration. `cls` is added to the root (layout hook);
 * `idSuffix` keeps the glow filter id unique when two copies are in the page.
 */
export function gestureArt(cls: string, idSuffix: string): string {
  const q = portalCorners();
  const poly = pts(q);
  const glow = `ga-glow-${idSuffix}`;
  const tips = q.map((p) => `<circle class="ga-tip" cx="${f(p.x)}" cy="${f(p.y)}" r="5"/>`).join('');
  return (
    `<svg class="gesture-art ${cls}" viewBox="0 28 240 142" aria-hidden="true" focusable="false">` +
    `<defs><filter id="${glow}" x="-30%" y="-30%" width="160%" height="160%">` +
    '<feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' +
    hand('l', LEFT_ORIGIN) +
    hand('r', RIGHT_ORIGIN) +
    '<g class="ga-portal">' +
    `<polygon class="ga-fill" points="${poly}"/>` +
    `<polygon class="ga-red" points="${poly}" transform="translate(-1.6 0)"/>` +
    `<polygon class="ga-cyan" points="${poly}" transform="translate(1.6 0)"/>` +
    `<polygon class="ga-core" points="${poly}" filter="url(#${glow})"/>` +
    '</g>' +
    `<g class="ga-tips">${tips}</g>` +
    '</svg>'
  );
}
