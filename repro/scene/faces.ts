import * as THREE from 'three';
import { C, RES } from './theme';
import { RECURLY_ALPHA_RLE, RECURLY_W, RECURLY_H } from './recurlyLogo';

type Ctx = CanvasRenderingContext2D;
const FONT = 'Helvetica, Arial, sans-serif';

/** GPUs handle 8192+, but there is no point exceeding the on-screen footprint. */
const MAX_TEX = 4096;

/**
 * Build a canvas texture at the MASTER resolution.
 *
 * Every face here is authored in 720-era coordinates (a card face is 1024px
 * wide). At the 2160x2700 master a capability card spans ~1435px on screen, so
 * a 1024px texture gets magnified ~1.4x — which is what made icons and labels
 * look pixelated and mushy after the resolution bump. The backing store is
 * scaled by RES and the context pre-scaled to match, so all existing drawing
 * coordinates keep working while the texture actually resolves the master.
 */
function tex(w: number, h: number, draw: (ctx: Ctx) => void): THREE.CanvasTexture {
  const scale = Math.min(RES, MAX_TEX / w, MAX_TEX / h);
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * scale);
  cv.height = Math.round(h * scale);
  const ctx = cv.getContext('2d')!;
  ctx.scale(scale, scale);
  draw(ctx);
  const t = new THREE.CanvasTexture(cv);
  t.anisotropy = 16;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/**
 * Pick the largest font size at or below `size` that fits `max` px wide.
 * `track` applies letter-spacing — the reference's labels are noticeably more
 * open than default Helvetica metrics.
 */
function fitFont(ctx: Ctx, text: string, size: number, max: number, weight: string, track = 0): void {
  (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${track}px`;
  let px = size;
  do {
    ctx.font = `${weight} ${px}px ${FONT}`;
    if (ctx.measureText(text).width <= max) break;
    px -= 4;
  } while (px > 40);
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Silhouette mask for a domed cap face.
 *
 * The dome is carried by a subdivided plane (the extruded slab's top cap has no
 * interior vertices to displace), so its square outline has to be cut back to
 * the slab's squircle or the cap sprouts corners it does not have.
 */
export function capMask(w: number, l: number, r: number): THREE.CanvasTexture {
  const px = 512;
  const h = Math.max(64, Math.round((px * l) / w));
  return tex(px, h, (ctx) => {
    ctx.fillStyle = '#fff';
    roundRect(ctx, 0, 0, px, h, (r / w) * px);
    ctx.fill();
  });
}

// Deterministic PRNG so every render of every frame produces the identical set.
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Icon glyphs
// ---------------------------------------------------------------------------

const strokeGlyph = (ctx: Ctx, lw: number) => {
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
};

type IconFn = (ctx: Ctx, s: number) => void;

const icons: Record<string, IconFn> = {
  card: (ctx, s) => {
    strokeGlyph(ctx, s * 0.075);
    roundRect(ctx, s * 0.14, s * 0.28, s * 0.72, s * 0.44, s * 0.08);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.14, s * 0.42);
    ctx.lineTo(s * 0.86, s * 0.42);
    ctx.stroke();
    // little recurring-arrow tick
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.55, s * 0.13, -Math.PI * 0.85, Math.PI * 0.5);
    ctx.stroke();
  },
  cardPlus: (ctx, s) => {
    strokeGlyph(ctx, s * 0.075);
    roundRect(ctx, s * 0.14, s * 0.28, s * 0.72, s * 0.44, s * 0.08);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.14, s * 0.42);
    ctx.lineTo(s * 0.86, s * 0.42);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.45);
    ctx.lineTo(s * 0.5, s * 0.68);
    ctx.moveTo(s * 0.385, s * 0.565);
    ctx.lineTo(s * 0.615, s * 0.565);
    ctx.stroke();
  },
  refresh: (ctx, s) => {
    strokeGlyph(ctx, s * 0.095);
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.52, s * 0.29, -Math.PI * 0.35, Math.PI * 1.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.7, s * 0.26);
    ctx.lineTo(s * 0.81, s * 0.35);
    ctx.lineTo(s * 0.66, s * 0.44);
    ctx.closePath();
    ctx.fill();
  },
  globe: (ctx, s) => {
    strokeGlyph(ctx, s * 0.062);
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.5, s * 0.33, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(s * 0.5, s * 0.5, s * 0.145, s * 0.33, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.17, s * 0.5);
    ctx.lineTo(s * 0.83, s * 0.5);
    ctx.moveTo(s * 0.235, s * 0.335);
    ctx.lineTo(s * 0.765, s * 0.335);
    ctx.moveTo(s * 0.235, s * 0.665);
    ctx.lineTo(s * 0.765, s * 0.665);
    ctx.stroke();
  },
};

// ---------------------------------------------------------------------------
// Card faces
// ---------------------------------------------------------------------------

/**
 * Scene-1 pill card: bare icon on the LEFT, two lines of dark text on the RIGHT,
 * plus the faint indigo hairline that runs along the card's lower edge.
 * (The target uses this layout for "Secure Payments" / "Renewal Success" —
 * no badge behind the icon, and the label is charcoal, not indigo.)
 */
export function pillFaceH(
  line1: string,
  line2: string,
  icon: 'shield' | 'ring',
  /** Ring sweep progress 0..1 — the reference's progress donut animates. */
  ringT = 1,
): THREE.CanvasTexture {
  return tex(1024, 620, (ctx) => {
    const cy = 300;
    if (icon === 'shield') {
      // Solid indigo shield with a white check. Sized off the reference at
      // f30, where the shield stands ~50% of the card's height and reads as the
      // card's dominant element; at 210 it was 34% and the card read as text
      // with a bullet.
      const s = 300;
      const x = 104;
      const y = cy - s / 2;
      ctx.fillStyle = C.indigo;
      ctx.beginPath();
      ctx.moveTo(x + s * 0.5, y);
      ctx.lineTo(x + s * 0.95, y + s * 0.16);
      ctx.lineTo(x + s * 0.95, y + s * 0.55);
      ctx.quadraticCurveTo(x + s * 0.95, y + s * 0.88, x + s * 0.5, y + s);
      ctx.quadraticCurveTo(x + s * 0.05, y + s * 0.88, x + s * 0.05, y + s * 0.55);
      ctx.lineTo(x + s * 0.05, y + s * 0.16);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = s * 0.1;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x + s * 0.3, y + s * 0.5);
      ctx.lineTo(x + s * 0.44, y + s * 0.64);
      ctx.lineTo(x + s * 0.72, y + s * 0.36);
      ctx.stroke();
    } else {
      // gradient indigo ring (progress donut) with a dark check inside
      const r = 132;
      const x = 244;
      const g = ctx.createLinearGradient(x - r, cy - r, x + r, cy + r);
      g.addColorStop(0, '#8fa6ff');
      g.addColorStop(1, C.indigo);
      ctx.strokeStyle = g;
      ctx.lineWidth = 30;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(x, cy, r - 15, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 1.65 * ringT);
      ctx.stroke();
      ctx.strokeStyle = C.indigo;
      ctx.lineWidth = 30;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x - 50, cy + 3);
      ctx.lineTo(x - 11, cy + 41);
      ctx.lineTo(x + 58, cy - 39);
      ctx.stroke();
    }
    // Label ink. It had been lightened to #5a647a because #3b4250 rendered at
    // luma ~17 through the macro grade — a near-black spike the reference never
    // shows (its darkest macro pixels are 48-84). But #5a647a overshot the other
    // way: at f30 the reference's label is plainly dark charcoal against our
    // pale grey. #414a5e lands at luma ~72, inside the reference's own floor.
    ctx.fillStyle = '#414a5e';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    fitFont(ctx, line1.length > line2.length ? line1 : line2, 124, 545, '600', 0);
    ctx.fillText(line1, 452, cy - 60);
    ctx.fillText(line2, 452, cy + 66);
    // indigo hairline along the lower edge of the card
    const hg = ctx.createLinearGradient(60, 0, 964, 0);
    hg.addColorStop(0, 'rgba(70,92,230,0.05)');
    hg.addColorStop(0.4, 'rgba(54,70,230,0.85)');
    hg.addColorStop(1, 'rgba(70,92,230,0.15)');
    ctx.strokeStyle = hg;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(70, 596);
    ctx.lineTo(954, 596);
    ctx.stroke();
  });
}

/**
 * Scene-2 column card: rounded-square indigo badge with a white glyph,
 * centred, with a single indigo label beneath it.
 */
export function capabilityFaceV(
  label: string,
  icon: keyof typeof icons,
  gradient = false,
  /** Icon rotation in radians — the reference's Retries spinner turns. */
  spin = 0,
  /**
   * Horizontal scale of the icon, 1 to -1, for the Subscriptions two-face
   * flip. Squashing the glyph toward a vertical line and swapping artwork as
   * it passes through zero is what reads as a card turning over; swapping the
   * texture outright reads as a cut, which is what this was doing.
   */
  flip = 1,
): THREE.CanvasTexture {
  return tex(1024, 660, (ctx) => {
    const badge = 330;
    const bx = (1024 - badge) / 2;
    const by = 74;
    if (gradient) {
      const g = ctx.createLinearGradient(bx, by, bx + badge, by + badge);
      g.addColorStop(0, '#5a74ff');
      g.addColorStop(1, C.indigo);
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = C.indigo;
    }
    roundRect(ctx, bx, by, badge, badge, 62);
    ctx.fill();
    ctx.save();
    ctx.translate(bx + badge / 2, by + badge / 2);
    ctx.rotate(spin);
    if (flip !== 1) ctx.scale(Math.max(0.02, Math.abs(flip)), 1);
    ctx.translate(-badge * 0.34, -badge * 0.34);
    icons[icon](ctx, badge * 0.68);
    ctx.restore();
    ctx.fillStyle = C.indigo;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitFont(ctx, label, 138, 880, '700', 1);
    ctx.fillText(label, 512, 512);
    const hg = ctx.createLinearGradient(60, 0, 964, 0);
    hg.addColorStop(0, 'rgba(70,92,230,0.05)');
    hg.addColorStop(0.45, 'rgba(54,70,230,0.8)');
    hg.addColorStop(1, 'rgba(70,92,230,0.12)');
    ctx.strokeStyle = hg;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(70, 636);
    ctx.lineTo(954, 636);
    ctx.stroke();
  });
}

/**
 * Official Recurly lockup, painted from its run-length-encoded alpha mask.
 * Fully synchronous, so the mark is present on the very first render.
 */
export function recurlyFace(): THREE.CanvasTexture {
  return tex(RECURLY_W, RECURLY_H, (ctx) => {
    const bin = atob(RECURLY_ALPHA_RLE);
    // Decode onto an offscreen canvas at the mask's native size, then blit.
    // putImageData writes raw device pixels and IGNORES the context transform,
    // so writing it straight into the RES-scaled canvas left the mark filling
    // only the top-left corner — the logo rendered at a third of its size.
    // drawImage respects the transform, so the blit scales correctly.
    const off = document.createElement('canvas');
    off.width = RECURLY_W;
    off.height = RECURLY_H;
    const octx = off.getContext('2d')!;
    const img = octx.createImageData(RECURLY_W, RECURLY_H);
    const d = img.data;
    // Recurly's mark is near-black; the mask carries the shape.
    const [ir, ig, ib] = [22, 26, 34];
    let p = 0;
    for (let i = 0; i < bin.length; i += 2) {
      const a = bin.charCodeAt(i);
      const n = bin.charCodeAt(i + 1);
      for (let k = 0; k < n; k++) {
        const o = p * 4;
        d[o] = ir;
        d[o + 1] = ig;
        d[o + 2] = ib;
        d[o + 3] = a;
        p++;
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.drawImage(off, 0, 0, RECURLY_W, RECURLY_H);
  });
}

// Juspay Hyperswitch: white roundel + stacked JUSPAY / hyperswitch, all white.
export function hyperswitchFace(): THREE.CanvasTexture {
  // Ink SCALED UP. Measured against the reference at t=7.5: its lockup spans
  // ~83% of the plate's width and nearly its full height, while ours drew ink
  // across ~70% of the width and only half the texture's height — the roundel
  // and wordmark rendered about two-thirds the size they should, which is most
  // of why this hero read as a small logo on a big blank card.
  return tex(1536, 512, (ctx) => {
    const cx = 205;
    const cy = 256;
    const r = 158;
    // Solid white disc.
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    /**
     * The mark is a CIRCLE, not a lens.
     *
     * Two staging findings in the pass-13 verification named this independently
     * — "a leaf-like shape inside", "a white circle containing a blue flame" —
     * and magnifying the reference's own roundel settles it: the blue form is a
     * near-complete disc split into two chasing arrows, each a half-disc offset
     * across the split with a triangular head at its leading tip. The previous
     * lens-with-barbs construction starts from two points, so it reads as a
     * leaf or a flame no matter how the barbs are tuned. Starting from a circle
     * and cutting it is what makes it read as a cycle.
     */
    const rr = r * 0.62;
    const tilt = -0.20; // the split axis leans slightly anticlockwise
    const gap = rr * 0.09;
    ctx.fillStyle = C.blue;
    for (const s of [1, -1]) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilt);
      // Half-disc, pushed off the split line so a white gap opens between the
      // two arrows.
      ctx.beginPath();
      ctx.arc(0, (s * gap) / 2, rr, s > 0 ? 0 : Math.PI, s > 0 ? Math.PI : 0);
      ctx.closePath();
      ctx.fill();
      // Arrowhead at the leading END of the split, apex overhanging the disc
      // edge so the pair reads as rotation. Kept shallow: a deep head bites
      // into the split and the mark reads as a circle with a slash through it.
      ctx.beginPath();
      ctx.moveTo(-s * rr * 1.24, (s * gap) / 2 + s * rr * 0.06);
      ctx.lineTo(-s * rr * 0.66, (s * gap) / 2 - s * rr * 0.02);
      ctx.lineTo(-s * rr * 0.74, (s * gap) / 2 + s * rr * 0.40);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 96px ${FONT}`;
    ctx.fillText('JUSPAY', 404, 186);
    ctx.font = `400 200px ${FONT}`;
    ctx.fillText('hyperswitch', 400, 386);
  });
}

/**
 * Live Now: outlined pill, indigo gradient border + indigo text.
 *
 * `shimmer` is a 0..1 phase for a highlight travelling around the outline. The
 * residual-motion map found 56 frames of local animation in the reference
 * during what looks like a static hold, and three independent model runs on
 * those frames all named the same thing: a highlight sweeping along this pill.
 * The reconstruction spec's own verification notes say the same ("a faint
 * shimmer on the Live-Now outline persists through the hold"). Without it the
 * last 44% of this film has nothing moving in it at all.
 *
 * Drawn as a single long dash travelling around the same rounded rect as the
 * border, so it rides the outline exactly rather than approximating it.
 */
export function liveNowFace(shimmer = -1): THREE.CanvasTexture {
  return tex(1024, 384, (ctx) => {
    // Border and ink both strengthened: at f300 the reference's pill carries a
    // vivid, even blue outline and bold blue type, while ours rendered as a
    // pale grey-blue whisper on a pale card — the least legible element in the
    // longest shot. The gradient is kept but its light end raised so the
    // outline never drops below the ink.
    const g = ctx.createLinearGradient(60, 0, 964, 0);
    g.addColorStop(0, '#4a6ee6');
    g.addColorStop(1, C.blue);
    ctx.strokeStyle = g;
    // 19 -> 6. Measured, not judged. At rest the reference's outline is 2,044
    // blue pixels over a 269x75 box -- 2.97 px per px of perimeter. Ours at 19
    // measured 12.4, but that number was inflated: the stroke was thick enough
    // to FUSE with the type, so the component being measured was border plus
    // text. Separated, 6 gives a clean ring at 2.08, i.e. 0.70x the reference.
    //
    // It cannot be tuned closer from here. At 9 the ring re-merges with the
    // glyphs and jumps to 7.48, so the response is bimodal and 2.97 is
    // unreachable by stroke width alone. The reference hits 2.97 with a ring
    // that stays SEPARATE, which it can do because its type is far lighter:
    // measured near the pill, its glyphs total ~1,321 px against our ~4,991.
    // The remaining gap is the type weight, not the border.
    ctx.lineWidth = 6;
    roundRect(ctx, 60, 74, 904, 236, 118);
    ctx.stroke();
    if (shimmer >= 0) {
      const perim = 2 * (904 - 236) + 2 * (236 - 236) + 2 * Math.PI * 118;
      ctx.save();
      // ADDITIVE, not opaque. Painted as a solid pale stroke it replaced the
      // border where it passed, so the highlight read as a gap travelling
      // around the pill rather than a shine moving along it.
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(96,124,220,0.5)';
      // Tracks the border width above; a shimmer wider than the line it travels
      // along reads as a glow detaching from the pill.
      ctx.lineWidth = 6;
      ctx.setLineDash([perim * 0.16, perim]);
      ctx.lineDashOffset = -shimmer * perim;
      roundRect(ctx, 60, 74, 904, 236, 118);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#2f56dd';
    // Cap height matched to the reference rather than chosen. Its glyphs
    // measure ~22 px tall on a 75 px pill (0.29); ours ran 142 px bold on a
    // 236 px face, a cap ratio of 0.42 and ~3.8x the reference's total blue
    // ink. Dropping to 600/96 puts the cap ratio at 0.29.
    ctx.font = `600 96px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Live Now', 512, 196);
  });
}

// Success rate metric card.
export function successRateFace(): THREE.CanvasTexture {
  return tex(900, 600, (ctx) => {
    ctx.fillStyle = '#646c7d';
    ctx.font = `400 58px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Success rate', 96, 118);
    ctx.fillStyle = '#2c313c';
    ctx.font = `500 104px ${FONT}`;
    ctx.fillText('99.999%', 92, 224);
    ctx.strokeStyle = C.blue;
    ctx.lineWidth = 9;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    const pts: Array<[number, number]> = [
      [110, 470], [200, 430], [270, 452], [350, 398],
      [430, 424], [520, 350], [620, 372], [700, 300], [800, 322],
    ];
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  });
}

// Revenue Analytics: gold bars + grey two-line label.
export function revenueFace(): THREE.CanvasTexture {
  return tex(900, 500, (ctx) => {
    ctx.fillStyle = C.goldBar;
    const bx = 96;
    const bw = 54;
    const gap = 24;
    [92, 152, 216].forEach((h, i) => {
      roundRect(ctx, bx + i * (bw + gap), 320 - h, bw, h, 12);
      ctx.fill();
    });
    ctx.fillStyle = '#646c7d';
    ctx.font = `400 74px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Revenue', 400, 178);
    ctx.fillText('Analytics', 400, 262);
  });
}

export function pspFace(): THREE.CanvasTexture {
  return tex(512, 512, (ctx) => {
    // Small recessed indigo square on the white cap (verified staging
    // finding) — the square occupies ~55% of the face, text stays white.
    const sq = 280;
    const o = (512 - sq) / 2;
    ctx.fillStyle = 'rgba(40,46,66,0.18)';
    roundRect(ctx, o - 10, o - 6, sq + 20, sq + 20, 58);
    ctx.fill();
    ctx.fillStyle = C.indigo;
    roundRect(ctx, o, o, sq, sq, 52);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitFont(ctx, 'PSP', 96, 230, '600', 2);
    ctx.fillText('PSP', 256, 262);
  });
}

// ---------------------------------------------------------------------------
// Set-dressing panel content — the mosaic the whole world is built from
// ---------------------------------------------------------------------------

/**
 * Fine matte grain, drawn via an offscreen canvas.
 *
 * `putImageData` ignores the context transform, so writing pixels directly into
 * a tex() context — which is pre-scaled by RES — lands the noise at a fraction
 * of the intended size. Compositing through drawImage respects the transform.
 */
function grain(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number, amp = 7): void {
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const octx = off.getContext('2d')!;
  const img = octx.createImageData(w, h);
  const r = rng(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 2 * amp;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 128 + n;
    img.data[i + 3] = 255;
  }
  octx.putImageData(img, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.55;
  ctx.drawImage(off, 0, 0, w, h);
  ctx.restore();
}

export function panelPlain(seed = 1): THREE.CanvasTexture {
  const r = rng(seed);
  const base = 222 + Math.floor(r() * 16);
  return tex(512, 512, (ctx) => {
    ctx.fillStyle = `rgb(${base + 3},${base + 1},${base - 2})`;
    ctx.fillRect(0, 0, 512, 512);
    const g = ctx.createLinearGradient(0, 0, 380, 512);
    g.addColorStop(0, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(218,215,208,0.28)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    grain(ctx, 512, 512, seed * 7919 + 13);
  });
}

/** Grey dot-grid panel. */
export function panelDots(): THREE.CanvasTexture {
  return tex(1024, 1024, (ctx) => {
    ctx.fillStyle = '#eae9e4';
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.fillStyle = 'rgba(142,152,170,0.6)';
    for (let a = 0; a < 13; a++)
      for (let b = 0; b < 13; b++) {
        ctx.beginPath();
        ctx.arc(60 + a * 76, 60 + b * 76, 11, 0, Math.PI * 2);
        ctx.fill();
      }
  });
}

/** Vertically-ribbed brushed-metal panel. */
export function panelMetal(): THREE.CanvasTexture {
  const t = tex(512, 512, (ctx) => {
    ctx.fillStyle = '#dcdad5';
    ctx.fillRect(0, 0, 512, 512);
    // Finer and much fainter. At a 7px pitch with 0.30-0.35 alpha these read as
    // corduroy once the frame was actually in focus — a ribbed panel filling a
    // third of the t=7.5 frame, where the reference's brushed tiles carry a
    // near-invisible grain.
    for (let i = 0; i < 512; i += 3) {
      ctx.fillStyle = 'rgba(255,255,255,0.13)';
      ctx.fillRect(i, 0, 2, 512);
      ctx.fillStyle = 'rgba(150,157,170,0.10)';
      ctx.fillRect(i + 2, 0, 1, 512);
    }
    const g = ctx.createLinearGradient(0, 0, 512, 512);
    g.addColorStop(0, 'rgba(255,255,255,0.34)');
    g.addColorStop(0.5, 'rgba(150,158,172,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0.3)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
  });
  return t;
}

/** Document-ish panel: a caption plus ruled lines and a thin brand accent. */
export function panelDoc(label: string, accent: 'gold' | 'blue' = 'gold'): THREE.CanvasTexture {
  return tex(512, 512, (ctx) => {
    ctx.fillStyle = '#efeeea';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = '#6b7280';
    ctx.font = `400 30px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 34, 52);
    ctx.fillStyle = accent === 'gold' ? '#ffc700' : C.blue;
    roundRect(ctx, 34, 74, 190, 6, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(150,159,175,0.45)';
    ctx.lineWidth = 3.5;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(34, 130 + i * 40);
      ctx.lineTo(34 + (i % 2 ? 200 : 300), 130 + i * 40);
      ctx.stroke();
    }
  });
}

/** Chart panel: the "Success rate 99.999%" sheet seen behind the hero. */
export function panelChart(): THREE.CanvasTexture {
  return tex(512, 512, (ctx) => {
    ctx.fillStyle = '#efeeea';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = '#646c7d';
    ctx.font = `400 22px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Success rate', 34, 40);
    ctx.fillStyle = '#2c313c';
    ctx.font = `500 36px ${FONT}`;
    ctx.fillText('99.999%', 32, 80);
    ctx.strokeStyle = C.blue;
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const pts: Array<[number, number]> = [
      [48, 300], [110, 268], [160, 288], [220, 236],
      [280, 258], [340, 198], [410, 220], [470, 168],
    ];
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(150,159,175,0.45)';
    ctx.lineWidth = 4;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(44, 372 + i * 46);
      ctx.lineTo(i % 2 ? 300 : 452, 372 + i * 46);
      ctx.stroke();
    }
  });
}

/**
 * Brand-colour panel: a rounded PLATE INSET IN A PALE TILE, not a full-bleed
 * field.
 *
 * Measured off the reference at f30, where both the blue and the yellow accents
 * have the same anatomy as its heroes — a rounded coloured plate sitting inside
 * a paler surround, with a hairline of the tile visible all round. Painting the
 * whole tile solid (the previous version) is what made the accents read as
 * blocks of paint on the wall, and put a hard sharp-cornered colour field
 * against the frame edge in every wide.
 */
export function panelSolid(hex: string): THREE.CanvasTexture {
  return tex(256, 256, (ctx) => {
    ctx.fillStyle = '#e8ecf3';
    ctx.fillRect(0, 0, 256, 256);
    const m = 24;
    ctx.fillStyle = hex;
    roundRect(ctx, m, m, 256 - m * 2, 256 - m * 2, 34);
    ctx.fill();
    const g = ctx.createLinearGradient(m, m, 200, 256 - m);
    g.addColorStop(0, 'rgba(255,255,255,0.30)');
    g.addColorStop(1, 'rgba(0,0,0,0.06)');
    ctx.fillStyle = g;
    roundRect(ctx, m, m, 256 - m * 2, 256 - m * 2, 34);
    ctx.fill();
  });
}

// Brushed-metal texture for the hero-key trays.
export function metalTexture(): THREE.CanvasTexture {
  const t = tex(512, 512, (ctx) => {
    ctx.fillStyle = '#d2d7e0';
    ctx.fillRect(0, 0, 512, 512);
    // Striation contrast was raised from 0.05-0.14 alpha because "flat,
    // non-reflective grey border" survived BOTH eyewitness channels twice. It
    // then overshot: at the closer macro dolly the bezel read as corduroy,
    // where the reference's brushing is fine and dense. Twice the lines at
    // roughly half the amplitude keeps the value contrast without the ribs.
    for (let i = 0; i < 2400; i++) {
      const y = Math.floor((i * 97) % 512);
      const a = 0.07 + ((i * 31) % 10) / 70;
      ctx.strokeStyle = i % 2 === 0 ? `rgba(88,94,108,${a})` : `rgba(250,252,255,${a})`;
      ctx.lineWidth = i % 37 === 0 ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(512, y + 0.5);
      ctx.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Soft drifting haze layer.
export function cloudTexture(): THREE.CanvasTexture {
  const t = tex(1024, 1024, (ctx) => {
    ctx.clearRect(0, 0, 1024, 1024);
    for (let k = 0; k < 30; k++) {
      const x = (k * 173) % 1024;
      const y = (k * 311) % 1024;
      const r = 150 + ((k * 71) % 300);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      if (k % 3 === 0) {
        g.addColorStop(0, 'rgba(150,166,196,0.16)');
        g.addColorStop(1, 'rgba(150,166,196,0)');
      } else {
        g.addColorStop(0, 'rgba(255,255,255,0.42)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/**
 * Gobo map for the key light — soft overlapping pools of light and shade.
 *
 * Greyscale and opaque, unlike `cloudTexture()`: this is projected THROUGH a
 * spotlight (`SpotLight.map`), so it modulates light landing on every surface
 * rather than being a decal on the floor. Mid-grey is neutral.
 */
export function goboTexture(): THREE.CanvasTexture {
  const t = tex(1024, 1024, (ctx) => {
    // Higher contrast than it looks like it needs. A gobo is a MULTIPLIER on
    // the key, so a low-contrast pattern under a strong fill is invisible;
    // fifteen of fifteen seconds reported no dappled shadows at all while this
    // texture was a near-flat grey.
    ctx.fillStyle = '#7c7c7c';
    ctx.fillRect(0, 0, 1024, 1024);
    const r = rng(90210);
    for (let k = 0; k < 46; k++) {
      const x = r() * 1024;
      const y = r() * 1024;
      const rad = 120 + r() * 300;
      const light = k % 2 === 0;
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      if (light) {
        g.addColorStop(0, 'rgba(255,255,255,0.85)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
      } else {
        g.addColorStop(0, 'rgba(28,32,42,0.55)');
        g.addColorStop(1, 'rgba(28,32,42,0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
