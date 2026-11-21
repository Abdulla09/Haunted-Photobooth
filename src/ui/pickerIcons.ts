import type { BackgroundId, MaskId } from '../app/sceneOptions';

/**
 * Our own simple line icons (64 x 64 viewBox) for the scene pickers.
 * `pk-s` = stroked glyph, `pk-f` = filled glyph (colours in style.css).
 */
function svg(body: string): string {
  return `<svg class="pk-icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${body}</svg>`;
}

function sunRays(): string {
  let rays = '';
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const p = (r: number, v: number): string => (32 + r * v).toFixed(1);
    rays += `<line class="pk-s" x1="${p(12, c)}" y1="${p(12, s)}" x2="${p(20, c)}" y2="${p(20, s)}"/>`;
  }
  return `<circle class="pk-f" cx="32" cy="32" r="7"/>${rays}`;
}

/** Picker buttons in the right-hand column. */
export const BACKGROUND_BUTTON_ICON = svg(
  '<rect class="pk-s" x="13" y="17" width="38" height="30" rx="3"/>' +
    '<circle class="pk-f" cx="41" cy="26" r="3.5"/>' +
    '<path class="pk-s" d="M15 44 L26 31 L33 39 L38 34 L49 44"/>',
);

export const MASK_BUTTON_ICON = svg(
  '<path class="pk-s" d="M12 24 C20 18 44 18 52 24 C52 38 44 48 32 50 C20 48 12 38 12 24 Z"/>' +
    '<ellipse class="pk-f" cx="24" cy="31" rx="5" ry="3.5"/>' +
    '<ellipse class="pk-f" cx="40" cy="31" rx="5" ry="3.5"/>',
);

export const BACKGROUND_ICONS: Record<BackgroundId, string> = {
  sunburst: svg(sunRays()),
  // Dead forest: a small hazy moon behind a bare, twisted tree.
  moonlit: svg(
    '<circle cx="42" cy="19" r="9" fill="#8C96A0" opacity="0.18"/><circle cx="42" cy="19" r="5" fill="#C8CDD2"/>' +
      '<path class="pk-s" d="M27 52 C28 44 26 38 29 31 C31 26 29 21 31 14"/>' +
      '<path class="pk-s pk-thin" d="M28.5 36 C24 33 21 29 17 28 M21 30 L18 24 M29.5 28 C34 26 37 22 40 21 M36 23.5 L39 29 M30.5 20 L26 15 M14 52 H50"/>',
  ),
  // Fog cemetery: a leaning cross and a weathered slab in low fog.
  graveyard: svg(
    '<path class="pk-s" d="M21 47 L23.5 22 M15.5 29.5 L29.5 31"/>' +
      '<path class="pk-f" d="M34 47 V30 C34 26 37 24 41 24 C45 24 48 26 48 30 V47 Z" opacity="0.85"/>' +
      '<path class="pk-s pk-thin" d="M12 44 C20 41 26 46 34 43 C42 40 46 45 52 42 M12 50 H52" opacity="0.7"/>',
  ),
  hellfire: svg(
    '<path class="pk-f" d="M32 12 C36 22 46 26 44 38 C43 46 37 50 32 50 C27 50 21 46 20 38 C19 30 26 26 26 18 C30 22 30 26 32 28 C33 22 31 18 32 12 Z"/>',
  ),
  // Analog horror: broken scan lines of a dead channel with a faint face in the noise.
  cursedTv: svg(
    '<ellipse cx="32" cy="31" rx="10" ry="13" fill="#5E6E72" opacity="0.35"/>' +
      '<ellipse cx="28" cy="29" rx="2.2" ry="1.8" fill="#070507"/><ellipse cx="36" cy="29" rx="2.2" ry="1.8" fill="#070507"/>' +
      '<path class="pk-s pk-thin" d="M12 18 H30 M36 18 H52 M12 24 H22 M27 24 H52 M12 38 H40 M45 38 H52 M12 44 H18 M24 44 H52"/>' +
      '<path class="pk-s pk-thin" d="M12 50 H28 M33 49 H52" opacity="0.6"/>',
  ),
  bloodRed: svg(
    '<circle cx="32" cy="32" r="22" fill="#D80F1A"/>' +
      '<circle cx="30" cy="24" r="4.6" fill="#070507"/>' +
      '<path d="M21 51 C21 41 23 33 29 30.5 C35 30 38 33 40 37 L46 33.5 L47.5 35.5 L41 40.5 C42 44 42 48 41.5 52 Z" fill="#070507"/>' +
      '<path d="M46.5 34 L53 25.5 L48.4 36 Z" fill="#070507"/>',
  ),
  plainRoom: svg(
    '<rect class="pk-s" x="17" y="14" width="30" height="36" rx="2"/>' + '<path class="pk-s" d="M32 14 V50 M17 32 H47"/>',
  ),
};

export const MASK_ICONS: Record<MaskId, string> = {
  skull: svg(
    '<path class="pk-s" d="M19 34 C17 20 26 13 32 13 C38 13 47 20 45 34 C44 38 41 40 40 41 V48 H24 V41 C23 40 20 38 19 34 Z"/>' +
      '<circle class="pk-f" cx="26" cy="29" r="4.5"/><circle class="pk-f" cx="38" cy="29" r="4.5"/>' +
      '<path class="pk-f" d="M32 34 L29.5 39 H34.5 Z"/>' +
      '<path class="pk-s pk-thin" d="M28 44 V48 M32 44 V48 M36 44 V48"/>',
  ),
  pumpkin: svg(
    '<ellipse class="pk-s" cx="32" cy="36" rx="18" ry="14"/>' +
      '<path class="pk-s" d="M32 22 C32 18 34 15 37 14"/>' +
      '<path class="pk-f" d="M22 34 L26 28 L30 34 Z M34 34 L38 28 L42 34 Z"/>' +
      '<path class="pk-f" d="M22 40 L26 43 L30 40.5 L34 43 L38 40.5 L42 40 L38 46 H26 Z"/>',
  ),
  plague: svg(
    '<path class="pk-s" d="M18 46 C14 34 16 18 30 15 C38 14 42 20 42 26 L54 44 L38 38 C34 42 26 46 18 46 Z"/>' +
      '<circle class="pk-s pk-thin" cx="32" cy="26" r="4"/><circle class="pk-f" cx="32" cy="26" r="1.6"/>',
  ),
  mummy: svg(
    '<path class="pk-s" d="M20 30 C20 18 26 13 32 13 C38 13 44 18 44 30 V40 C44 46 38 50 32 50 C26 50 20 46 20 40 Z"/>' +
      '<path class="pk-s pk-thin" d="M20 22 L44 18 M20 38 L44 34 M22 45 L42 42"/>' +
      '<circle class="pk-f" cx="27" cy="30" r="2.5"/><circle class="pk-f" cx="37" cy="29" r="2.5"/>',
  ),
  stalker: svg(
    '<path d="M22 49 L18.5 31 L20.5 21 L24.5 23.5 L26 13 L30.5 20 L34.5 11.5 L36.5 20 L42 14.5 L43 24 L45.5 31.5 L42 43 L32 51 Z" fill="#070507"/>' +
      '<path class="pk-s pk-thin" d="M22 49 L18.5 31 L20.5 21 L24.5 23.5 L26 13 L30.5 20 L34.5 11.5 L36.5 20 L42 14.5 L43 24 L45.5 31.5 L42 43 L32 51 Z"/>' +
      '<path d="M23.5 30 L30 32.5 L24.5 33 Z M40.5 30 L34 32.5 L39.5 33 Z" fill="#FF8A1E"/>' +
      '<circle cx="27.5" cy="32" r="1" fill="#FFF4D8"/><circle cx="36.5" cy="32" r="1" fill="#FFF4D8"/>' +
      '<path d="M26 41 L29 42.5 L32 41.5 L35 42.5 L38 41" fill="none" stroke="#B4501A" stroke-width="1.4" stroke-linejoin="round"/>',
  ),
};
