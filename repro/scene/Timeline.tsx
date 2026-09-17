import React, { useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { interpolate, spring, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { Keycap } from './Keycap';
import { Slab } from './Slab';
import { SetDressing, Peripherals, Well, TILE_TOP, WELL_FLOOR } from './SetDressing';
import { C, FPS, T } from './theme';
import {
  pillFaceH,
  capabilityFaceV,
  recurlyFace,
  hyperswitchFace,
  liveNowFace,
  revenueFace,
  successRateFace,
  pspFace,
  metalTexture,
  cloudTexture,
} from './faces';

/**
 * Dappled light pooling on the floor. Must stay BELOW the card faces — a
 * full-scene haze sheet drawn over the top washes every logo and label out.
 * Atmospheric depth comes from scene fog instead.
 */
export const CloudOverlay: React.FC = () => {
  const frame = useCurrentFrame();
  const a = useMemo(() => cloudTexture(), []);
  a.repeat.set(1.15, 1.15);
  a.offset.set(frame * 0.0007, frame * 0.0004);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}>
      <planeGeometry args={[30, 30]} />
      <meshBasicMaterial map={a} transparent opacity={0.8} depthWrite={false} toneMapped={false} />
    </mesh>
  );
};

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/**
 * SHOTS ARRIVE RESOLVED.
 *
 * There is deliberately no entrance animation here. The per-second analysis
 * found, in seconds 0, 4, 5, 6, 8 and 10, that this scene "starts with an empty
 * layout and slides the cards in late or sequentially after the cut" while the
 * reference cuts to shots that are already staged. At the f147 cut the old
 * build showed a BLANK card and the Recurly logo arrived 0.229s later.
 *
 * The earlier `rise()` helper drove every cap up out of the floor from the
 * start of its shot. Its symptom was logged in AUDIT.md as "20 soft frames at
 * shot entrances" and treated as a sharpness problem; it is a staging problem.
 * Motion within a shot now comes from the camera alone, which is what the
 * reference does.
 */

/**
 * FIVE SHOTS, HARD CUT.
 *
 * The original reconstruction spec claimed a single continuous camera with zero
 * hard cuts. That was wrong, and it was the premise this whole scene was built
 * on. Frame-delta analysis of the reference shows four spikes at f66/147/200/243
 * measuring 9-20x the mean — and inspecting those pairs shows a complete change
 * of camera, layout and subject across a single frame boundary. ffmpeg's scene
 * detection missed them because every shot shares the same white/blue/yellow
 * palette, so the default threshold never tripped.
 *
 * Each shot therefore gets its own camera path, interpolated with Catmull-Rom
 * *within the shot only* — never across a cut. Travel inside each shot is sized
 * against the reference's ~0.0148 mean frame delta; the earlier continuous path
 * managed a fifth of that.
 */
export const CUTS = [66, 147, 200, 243];

type Key = { f: number; pos: [number, number, number]; tgt: [number, number, number]; roll: number; fov: number };
type Shot = { start: number; end: number; keys: Key[] };

/**
 * MACRO ELEVATION, second calibration (pass 11): the pass-8 raise to 58-66deg
 * overshot — 'B more directly overhead' was frame-confirmed three times over
 * two verification passes. Walked back ~10deg (55/54/48/48), same
 * azimuth-and-distance-preserving recompute.
 *
 * MACRO ELEVATION RAISED (pass 8). Eight verified pass-7 camera findings said
 * "A closer"; the eyewitness frames showed the real variable is ELEVATION —
 * the reference shoots its macro beats from ~60-70deg down into dense frames,
 * while these orbits sat at ~38-42deg, which rotated type diagonal and
 * emptied the surroundings. Keys recomputed holding azimuth and camera-to-
 * target distance constant, so subject size and the sweep behaviour survive.
 */
const SHOTS: Shot[] = [
  {
    start: 0, end: 65,
    keys: [
      // Roll pulled toward level. The reference keeps shot 1 near-frontal and
      // its card labels close to horizontal; at -0.25..-0.10 ours ran the type
      // at a visibly steeper angle. TRAVEL only compresses the VARIATION about
      // the middle key, so the tilt has to come out of the keys themselves.
      { f: 0, pos: [1.90, 3.42, 1.43], tgt: [0.00, 0.15, 0.15], roll: -0.115, fov: 38 },
      { f: 32, pos: [0.16, 3.43, 2.44], tgt: [0.00, 0.15, 0.15], roll: -0.082, fov: 38 },
      { f: 65, pos: [-1.81, 3.42, 1.56], tgt: [0.00, 0.15, 0.15], roll: -0.046, fov: 38 },
    ],
  },
  {
    start: 66, end: 146,
    keys: [
      { f: 66, pos: [-1.50, 4.16, 2.49], tgt: [0.00, 0.16, 0.00], roll: -0.07, fov: 37 },
      { f: 106, pos: [-0.31, 4.17, 2.89], tgt: [0.00, 0.16, 0.00], roll: -0.12, fov: 37 },
      { f: 146, pos: [0.84, 4.17, 2.79], tgt: [0.00, 0.16, 0.00], roll: -0.17, fov: 37 },
    ],
  },
  {
    start: 147, end: 199,
    keys: [
      { f: 147, pos: [1.99, 3.38, 2.13], tgt: [0.03, 0.18, 0.02], roll: -0.27, fov: 38 },
      { f: 173, pos: [0.62, 3.38, 2.84], tgt: [0.03, 0.18, 0.02], roll: -0.22, fov: 38 },
      { f: 199, pos: [-0.87, 3.38, 2.76], tgt: [0.03, 0.18, 0.02], roll: -0.15, fov: 38 },
    ],
  },
  {
    start: 200, end: 242,
    keys: [
      { f: 200, pos: [-1.83, 3.38, 2.23], tgt: [0.02, 0.18, 0.02], roll: -0.08, fov: 38 },
      { f: 221, pos: [-0.38, 3.37, 2.86], tgt: [0.02, 0.18, 0.02], roll: -0.13, fov: 38 },
      { f: 242, pos: [1.19, 3.37, 2.64], tgt: [0.02, 0.18, 0.02], roll: -0.19, fov: 38 },
    ],
  },
  {
    start: 243, end: 434,
    keys: [
      // LOCKUP FLATTENED. Measured off the reference at f300: its tile edges
      // and both brand frames are parallel to the frame borders with no
      // measurable convergence — a long lens shooting the wall almost dead-on.
      // These keys sat ~12 degrees off the wall normal, which raked the tiles
      // into a receding floor and skewed both cards. Elevation and dolly are
      // unchanged; only the standoff along z comes in.
      /**
       * THE REVEAL IS A ROLL AND A DOLLY-OUT.
       *
       * Spec §3 for this beat: "Camera dolly-out + ~10-15 degrees
       * counter-clockwise roll to reveal the layout". Decomposing the
       * reference's transform agrees and puts numbers on it — cumulative zoom
       * -25.5% (pulling out) and roll -19.1 degrees across the shot, with a net
       * translation of half a pixel.
       *
       * This scene did the opposite on both axes: +15.7% zoom (pushing in,
       * because the lens narrowed 24->20 faster than the camera pulled back)
       * and 3.0 degrees of roll, substituting 37px of pan and 41px of tilt for
       * the rotation. The single most important move in the film, inverted.
       *
       * Now: starts tighter and lower with the lens already at its final
       * length, so pulling back reads as a dolly-out rather than being
       * cancelled by a zoom-in; and starts rolled ~13 degrees off level,
       * turning counter-clockwise to settle upright.
       */
      { f: 243, pos: [-0.20, 12.95, 1.25], tgt: [0.0, 0.05, 0.10], roll: -0.278, fov: 21 },
      { f: 275, pos: [-0.09, 15.10, 1.10], tgt: [0.0, 0.02, 0.10], roll: -0.108, fov: 20.5 },
      { f: 300, pos: [-0.03, 16.44, 1.02], tgt: [0.0, 0.0, 0.10], roll: -0.05, fov: 20 },
      // THE HOLD IS STATIC. The reference's final 5 seconds measure a median
      // frame delta of 0.0021 — all of its residual movement is drifting light
      // across the surface, not camera. These two keys used to keep dollying
      // (y 16.44 -> 16.76) and swinging (x -0.03 -> 0.15 -> -0.18) right
      // through the payoff, which measured 0.0053: the one shot in the film
      // that moved too much. Damping the handheld float alone did not touch it
      // because the drift was authored into the path.
      // LOCKED. Decomposing the reference's hold gives 0.5px of integrated pan
      // across 190 frames — it does not translate at all, and what looks like
      // motion there is its light drifting. Ours integrated 51.5px of pan and
      // 33.9px of tilt. x and z are now identical to the f300 key and only a
      // hair of boom remains.
      { f: 360, pos: [-0.03, 16.46, 1.02], tgt: [0.0, 0.0, 0.10], roll: -0.049, fov: 20 },
      { f: 434, pos: [-0.03, 16.48, 1.02], tgt: [0.0, 0.0, 0.10], roll: -0.048, fov: 20 },
    ],
  },
];

export function shotIndex(frame: number): number {
  for (let i = SHOTS.length - 1; i >= 0; i--) if (frame >= SHOTS[i].start) return i;
  return 0;
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/**
 * Catmull-Rom that can actually TRAVEL PAST its last key.
 *
 * The spline was being evaluated at t > 1 directly, on the belief that letting
 * the keyframe parameter run past the end let the pose carry beyond it and
 * settle back. It does not. On the final segment p3 is clamped to p2, which
 * fixes the cubic's t^3 coefficient negative, and the curve turns around
 * almost immediately: it peaks +5.5% past the end key at t=1.25, is back to
 * zero by t=1.42, and by t=1.85 sits 60% SHORT of the key it was supposed to
 * overshoot. The measured overshoot on this camera was 5% against the
 * reference's 43-141%, and no damping value could have changed that — the
 * ceiling was in the interpolator, not in the spring.
 *
 * So the spline is clamped at its end and continued along its terminal
 * tangent, q'(1) = (p2 - p1)/2, which is what carrying momentum past a
 * destination physically is. Overshoot is then linear in the excess parameter
 * and bounded, instead of cubic and self-reversing.
 */
function catmullExt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  if (t <= 1) return catmull(p0, p1, p2, p3, t);
  return p2 + 0.5 * (p2 - p1) * (t - 1);
}

/**
 * Damping that yields a WANTED OVERSHOOT, so the intent is in the number.
 *
 * For a second-order spring, peak overshoot O relates to the damping ratio by
 * O = exp(-pi*zeta / sqrt(1 - zeta^2)), inverted here as
 * zeta = -ln O / sqrt(pi^2 + ln^2 O), then damping = 2*zeta*sqrt(k*m).
 *
 * O is capped just under 1: a linear spring cannot overshoot by 100% or more,
 * so the reference's measured 141% and 100% shots are unreachable by this
 * model and are asked for at the highest value that still comes to rest within
 * the three crossings the reference shows.
 */
function dampingFor(overshoot: number, stiffness: number, mass = 1): number {
  const l = Math.log(Math.min(0.95, Math.max(1e-4, overshoot)));
  const zeta = -l / Math.sqrt(Math.PI * Math.PI + l * l);
  return 2 * zeta * Math.sqrt(stiffness * mass);
}

/**
 * ELASTIC OUT — a monotone arrival plus ONE positive overshoot lobe.
 *
 * Two earlier models both failed against a signed measurement of the
 * reference's framing path (per-frame phase correlation, integrated, projected
 * onto the direction the shot settles in):
 *
 *   - A second-order SPRING ties overshoot to ring-down through the single
 *     damping ratio. Asking it for the reference's overshoot forces zeta near
 *     0.15, at which it crosses its target eleven times. The reference crosses
 *     far fewer. No damping value satisfies both, because in that model they
 *     are one number.
 *
 *   - A DAMPED COSINE decouples those, but is symmetric: it must dip as far
 *     below the target as it rose above, so it always reverses at least twice.
 *     Measured, it gave 2-4 reversals per shot.
 *
 * The reference reverses ONCE on every shot that translates enough to measure
 * (S3 +159%, S4 +200%, S5 +18%, one reversal each). One reversal means it goes
 * past, comes back, and stops — it never dips under. That is not a spring at
 * all; it is an arrival with an overshoot laid on top:
 *
 *   f(x) = 1 - (1-x)^3  +  A * sin(PI x)^3
 *
 * f(0) = 0 and f(1) = 1 exactly, the lobe is non-negative everywhere, so the
 * curve rises, crests past 1, and returns — one direction change, by
 * construction, at every amplitude. A is a little above the overshoot it
 * yields, because the base ease is still climbing under the crest: A of
 * 0.35 / 0.75 / 0.90 crests at +25% / +64% / +79%.
 */
function elasticOut(x: number, amplitude: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const inv = 1 - x;
  const lobe = Math.sin(Math.PI * x);
  return 1 - inv * inv * inv + amplitude * lobe * lobe * lobe;
}

/**
 * Per-shot dolly-back, applied about the look-at point.
 *
 * Subjects were rendering markedly larger than the reference's, to the point of
 * leaving the frame: at f30 the "Renewal Success" cap was clipped mid-word by
 * the right edge, and through all of shot 2 the APMs cap sat entirely outside
 * the frame with only two of three ever visible. The audit scored edge-clipping
 * as zero throughout, because it counted brand-coloured pixels touching the
 * border and neither of those is brand-coloured.
 *
 * Scaling about the target rather than editing positions keeps each shot's
 * angle and roll exactly as tuned and only changes how much set is in frame.
 *
 * Kept deliberately small. A previous revision paired a 1.54 dolly with a
 * 27-degree lens to flatten perspective convergence, and the analysis rejected
 * it in fourteen of fifteen seconds — "flat, orthographic-like appearance",
 * "zoomed too far back", "excessive empty space". The reference genuinely does
 * shoot these macro beats close with a dramatic perspective; what actually
 * needed fixing was the AZIMUTH rotating the type off-horizontal, which SWEEP
 * handles. This now backs off only far enough to keep subjects inside frame.
 */
// Shot 1 pulled back in (1.14 -> 1.06): the verified eyewitness finding has
// the reference closer with heavier edge falloff, and 1.14 was an
// overcorrection — the clipping it fixed is re-checked by still at f30.
// Shot 5 pushed in (1.0 -> 0.88): the lockup's brand cards measured ~12-15%
// smaller in frame than the reference's.
// 1.06 re-clipped "Renewal Success" mid-word at the right edge (checked by
// still at f30) — 1.11 is the closest the verified "reference is closer"
// finding can get without reintroducing that regression.
// Lens widened 34->38 (verified: the reference reads wider with more
// perspective distortion up close); dolly grows to hold subject size, so the
// net change is pure distortion character.
// Macro heroes pushed in (1.26 -> 1.12): measured off the reference at f165,
// its Recurly plate spans ~72% of frame width against our 60%. Closing that
// also deepens the background blur, which read too sharp against the
// reference's milk-white edges at the same instant.
// The macro dollies are NOT the answer to the centre-sharpness deficit, and
// this is the sixth pass in which that reading has been wrong. The measurement
// is real — centre Laplacian variance, reference vs ours, 280.6 vs 32.9 at
// t=3.2 and 141.7 vs 35.9 at t=8.5 — and the model reads it as "B is farther
// away". Channel A on the cited frames says the opposite: at t=1.5 OUR card is
// visibly larger than the reference's. What the reference has and we do not is
// INK. Its label text reaches luma 49 against our 199 (darkest 4%: RGB 54,61,70
// vs 197,203,219), and Laplacian energy is contrast, not size. Chasing it with
// the dolly would have made subjects larger than the reference's while leaving
// the type just as pale.
//
// The lockup push stays: s08 and s12 agree with a direct frame comparison that
// the reference's wide is tighter, and its corners measured softer than ours
// (lap_var 0.91 vs 4.21).
// Shot 2 only, 1.30 -> 1.15. The "camera is further away" family is SHOT-
// DEPENDENT, which is why answering it globally kept failing: measured off the
// A/B reel, at t=1.5 our card is larger than the reference's, while at t=3.5
// the reference's Retries card spans 345px of 720 against our 300 — 13%
// smaller. Shot 1 stays where it is.
// Lockup pushed BACK, 0.80 -> 1.01, reversing the pass-13 push. Three
// independent eyewitness rejections (s10, s11, s12) found the model had swapped
// A and B — "in Clip A the camera is positioned further back" — and a direct
// measurement agrees: at t=11.4 the reference's Recurly plate spans 37% of the
// frame width against our 45%. The pass-13 push came from reading the t=8.5
// pair, where the reference frame IS tighter-looking, but that is content
// density, not framing.
const DOLLY = [1.25, 1.15, 1.12, 1.12, 1.01];

/**
 * Per-shot azimuth sweep, applied about the shot's own mean bearing.
 *
 * Removing the entrance animations cost 40% of measured motion (median frame
 * delta 1.04x -> 0.60x), which is worth stating plainly: the motion metric had
 * been substantially satisfied by the pop-in staging that the analysis
 * identified as a defect. Chasing that number is what kept the defect alive.
 *
 * The replacement has to be camera movement, and it has to be ANGULAR. An
 * earlier pass tried scaling positional travel, hit the metric, and looked
 * worse — scaling position changes camera distance, so subjects ballooned and
 * shrank at the path extremes. Widening the azimuth instead holds radius and
 * elevation exactly, so parallax increases while subject size does not move.
 *
 * Shot 2 is deliberately left at 1.0. Its subjects are three axis-aligned
 * label cards, and azimuth is exactly what rotates their type in frame: at 1.5
 * the sweep reached +-36 degrees off-axis and set the labels running at ~40
 * degrees, against roughly 10 in the reference. Legible type wins over the
 * motion metric here — that metric has already been shown to reward the wrong
 * thing once in this scene.
 */
// Shot 2 compressed to 0.45: even at elevation ~64deg its keyframe azimuths
// spanned -31..+17deg and set the column labels running ~30deg off-horizontal
// against the reference's ~10.
const SWEEP = [0.95, 0.45, 1.3, 1.3, 1.0];

/**
 * Per-shot lateral TRUCK — the motion shot 2 could not get from azimuth.
 *
 * Measured per shot against the reference (median frame delta, 720x900):
 * S1 0.0177/0.0151, S2 0.0034/0.0128, S3 0.0117/0.0163, S4 0.0194/0.0211,
 * S5 0.0050/0.0021. The deficit is almost entirely shot 2 (-73%) — and SWEEP
 * cannot fix it, because widening shot 2's azimuth is exactly what set its
 * column labels running 30 degrees off-horizontal and forced the compression
 * to 0.45 in the first place.
 *
 * A truck is the motion the reference actually uses there ("camera trucks
 * right across the column"): translate the camera AND its look-at point
 * together along the camera's right vector. Radius, elevation and orientation
 * are all untouched, so subject size holds and type stays horizontal — only
 * parallax moves. That makes it safe where scaling positional travel (which
 * changes camera distance, ballooning subjects at the path extremes) was not.
 *
 * Units are world units of total travel across the shot, centred on the
 * existing path so the mid-shot framing is unchanged.
 */
const TRUCK = [0.0, 0.27, 0.30, 0.30, 0.0];

/**
 * Per-shot TRAVEL scale — the camera was moving far too fast, and the metric
 * that said otherwise was measuring the wrong thing.
 *
 * Median frame delta says this scene moved slightly LESS than the reference,
 * and three passes were spent adding motion to close that gap. But frame delta
 * is intensity change, which depends on how much CONTRAST the frame carries as
 * much as on how far it moved — and these frames are softer and emptier than
 * the reference's, so identical motion produces a smaller number. A contrast
 * deficit was being paid off with camera speed.
 *
 * Optical flow measures the thing itself. Mean displacement magnitude per
 * frame, ours against the reference, at 480x600:
 *
 *   S1 3.95 / 2.74    S2 3.14 / 1.79    S3 3.69 / 2.06    S4 4.09 / 2.54
 *
 * Between 1.44x and 1.79x too fast in every shot — and at 30fps with no motion
 * blur (the inventory reports "none" in ten of twelve answers on the
 * reference), speed is exactly what reads as judder. These scale each shot's
 * keyframe path about its own midpoint, so framing at mid-shot is unchanged
 * and only the distance travelled comes down.
 *
 * Set from ABSOLUTE post-cut motion, once easing had fixed the shape. The two
 * knobs separate cleanly: easing distributes a shot's travel over time, TRAVEL
 * sets how much there is. Mean frame delta over the six frames after each cut,
 * ours against the reference, showed only shot 3 overshooting while every
 * other shot ran short — and shot 3's relative profile already matched, so its
 * excess was total travel rather than distribution:
 *
 *   S1 0.62x   S2 0.63x   S3 1.58x   S4 0.73x   S5 0.69x
 *
 * Normalised profiles alone cannot see this: they divide by each shot's own
 * mean, so a shot that travels too little can match the reference's SHAPE
 * perfectly while moving far less than it. Pushing past this point makes the film slower without
 * making it smoother: field churn stays flat while travel falls, so the churn
 * PER unit travel gets worse (S1 0.62 -> 0.86 against the reference's 0.50).
 * The residual is render-level, not path-level.
 */
const TRAVEL = [0.66, 0.47, 0.43, 0.44, 0.085];

/**
 * RADIAL — how much of each shot's dolly survives.
 *
 * Decomposing the per-frame transform into pan/tilt/roll/zoom (rather than
 * summarising it as a speed) shows this scene making the wrong KIND of move.
 * Mean translation px/frame and cumulative zoom, ours against the reference:
 *
 *   S1  0.27 / 0.38    zoom 8.4% / 1.2%
 *   S3  0.32 / 0.83    zoom 6.2% / 2.7%
 *   S4  0.48 / 0.35    zoom 7.3% / 2.1%
 *
 * Every shot carries two to four times the reference's zoom and less of its
 * lateral travel: this camera PUSHES IN where the reference GLIDES ACROSS. The
 * spec says as much for shot 3 — "slow arc: truck-left + boom-up, faint
 * dolly-in" — and the arc is the part that was missing.
 *
 * TRAVEL compressing bearing while preserving radius made it worse: it removed
 * the orbit and kept the dolly, which is exactly backwards. Radius variation
 * about the shot's middle key now compresses separately, so a shot can arc
 * without pushing in.
 */
const RADIAL = [0.15, 1.0, 0.45, 0.30, 0.30];

/**
 * ORBIT / ARCH / ROLLSWEEP / PUSH — the camera arcs, it does not slide.
 *
 * Measured, not guessed. Tracking both films and reading the camera-centre
 * path in image space: over shot 2 the reference travels 147 px but NETS only
 * 20 — it climbs away, sweeps across the top and comes back down, an arch.
 * This scene travelled a comparable 133 px and netted 133: a ruler-straight
 * horizontal slide, x span 133 px against y span 9. Straightness (net/path)
 * 0.14 against 1.00.
 *
 * That is the whole "the motion is not smooth" complaint. An arc and a slide
 * can share a mean speed, an easing profile and a post-cut magnitude — every
 * number tuned over the preceding passes — and look nothing alike. The truck
 * added here to close a frame-delta gap is precisely what made the path
 * straight; its own comment promised "pure translation, no orbit", which is
 * the defect stated as an intention.
 *
 * An orbit is the wrong shape: it holds the target centred, so the framing
 * barely moves and the measured path collapsed to 2.9 px. The reference's
 * FRAMING travels the arch, so eye and look-at move together — TRUCK carries
 * the net lateral displacement and CRANE lifts out and back over the shot,
 * contributing path with no net, which is what bends a straight line into an
 * arch. ROLLSWEEP accumulates roll across the shot, PUSH closes distance.
 *
 * CRANE is NEGATIVE because the reference's framing RISES: plotting the path
 * showed its arch climbing 55 px and returning, where a positive crane sent
 * ours down off the bottom of the same axes. Straightness alone could not see
 * that — an arch and its mirror image score identically — which is why the
 * path is plotted and looked at, not just reduced to a number.
 *
 * Only shot 2 is calibrated. Phase correlation and the affine centre agree
 * there and both are clean on that framing — a pure roll and a pure dolly
 * rendered through this very set produce under 6 px of phantom path. On the
 * macro framings the same controls fabricate 67-102 px, so shots 3-5 have no
 * validated path measurement yet and are left alone.
 */
/**
 * SPRING_DAMP — the move is ELASTIC, and an exponential decay cannot be.
 *
 * Measured on the reference's framing path: it overshoots the value it settles
 * on by 43% / 141% / 69% / 100% across shots 1-4, crossing that value one to
 * three times before coming to rest. It travels PAST its destination and
 * returns.
 *
 * The previous remap, prog = (1-k)x + k(1 - e^(-x/tau)), is monotonic by
 * construction: it approaches the end pose and stops, and measured 0-5%
 * overshoot on every shot. No value of k reaches 43%, because the model holds
 * no term able to exceed its own target. That is why the entry kick was pushed
 * harder across three passes without the motion ever reading right — the
 * missing quantity was never speed, it was overshoot.
 *
 * A damped spring has it natively; lower damping gives more. The keyframe
 * parameter is deliberately allowed past 1 so the pose can carry beyond the
 * final key and settle back onto it, which is what an overshoot IS.
 */
/**
 * OVERSHOOT — asked for directly, in the units it was measured in.
 *
 * The reference overshoots the value it settles on by 43% / 141% / 69% / 100%
 * across shots 1-4. Damping is derived from these rather than written down, so
 * the measurement is what appears in the source and the damping ratio is a
 * consequence. 141% and 100% exceed what a linear spring can do at all, so
 * those two shots ask for 0.62 — the most that still settles within the one to
 * three crossings the reference shows. Anything bouncier rings for four or
 * more, which the reference does not do.
 *
 * Shot 5 is the lockup and stays calm on purpose: its hold measures CAMERA
 * STATIC in the reference, ours already moved too much there (median frame
 * delta 0.0050 against 0.0021), and shot 5 also fails the roll/zoom
 * calibration, so it has no measured overshoot to reproduce.
 */
/**
 * THE CAMERA DOES NOT BOUNCE. The items do.
 *
 * Putting the elasticity in the camera was measuring the right property in the
 * wrong place. Every metric used to justify it — straightness, phase
 * correlation, path projection — reduces a frame to ONE transform, and a
 * single transform cannot represent one card turning while the wall behind it
 * holds still. Those metrics were structurally blind to item motion, so all of
 * it got attributed to the only thing they could see.
 *
 * Measured properly (dense tracking, a HOMOGRAPHY for the camera since the set
 * is a plane, then each unexplained group rectified into wall coordinates and
 * given its own similarity fit), the reference separates cleanly:
 *
 *   shot 3   THREE independently turning items. The largest swings to +4.85
 *            degrees and settles back to +1.86 — it crests at 2.6x its own
 *            resting angle. Two smaller ones turn 1.4 and 2.7 degrees.
 *   shot 4   ONE rigid group, 0.11 degrees of rotation across the whole shot.
 *            No item motion, and a camera that does not bounce either.
 *
 * Ours had it exactly inverted: shot 3 resolved to a SINGLE 1003-track blob,
 * nothing moving independently at all, and shot 4 showed 3.2 degrees of
 * rotation that was not an item turning but the camera bounce dragging the
 * entire frame with it.
 *
 * So the camera eases now and does not overshoot — an operator move, which is
 * what it always was. The elasticity moved to ITEM_TURN, where it belongs.
 */
const OVERSHOOT = [0, 0, 0, 0, 0];
/**
 * Cap on the keyframe parameter, now a guard rather than the mechanism.
 *
 * Past the end key the pose continues along the path's terminal tangent, so
 * the excursion is (t-1)/2 of the final segment. 3.2 allows a full segment's
 * worth of carry and stops a mis-set spring from launching the camera.
 */
const OVERSHOOT_MAX = 4.0;

/** Frames the Live Now pill takes to flip over. Reference runs put its start
 *  at ~f258 (ours is f256) and its finish between ~f288 and ~f303. */
const LIVE_FLIP_FRAMES = 32;

/**
 * CRANE — shot 2's arc only.
 *
 * Shots 3 and 4 were given one to manufacture camera overshoot, on the premise
 * that the reference's shots crest past where they settle. That premise came
 * from a whole-frame metric that cannot tell a turning card from a moving
 * camera. Measured per item, shot 4's reference rotates 0.11 degrees across
 * the entire shot — its camera does not crest at all, and the arcs were adding
 * frame-wide motion the reference does not have. Removed.
 *
 * Shot 2 keeps its crane: that one is path SHAPE rather than overshoot, and it
 * is what took its straightness from 1.00 to 0.20 against the reference's 0.06.
 */
const CRANE = [0, -0.40, 0, 0, 0];
/**
 * Roll per shot, set from a CALIBRATED measurement.
 *
 * The reference rolls +45.5 / +21.9 / +12.5 / +24.1 degrees across shots 1-4.
 * This scene rolled -59.7 / +21.7 / -25.1 / +25.8: shots 1 and 3 turned the
 * wrong way entirely. The tracker behind those numbers is calibrated on this
 * very set against known camera moves and reads roll to within 1.3 degrees on
 * these four shots; shot 5 fails that calibration (4.1 deg roll error, 19.5%
 * zoom error) so it is left at zero and claimed for nothing.
 *
 * A log-polar cross-check appeared to corroborate shot 1 and was discarded:
 * run against a pure truck with zero rotation it reports up to 180 degrees of
 * phantom roll, so its agreement carried no information.
 */
const ROLLSWEEP = [1.836, 0.255, 0.656, 0, 0];
const PUSH = [0, 0.062, 0, 0, 0];

/** Decay of the entry kick, as a fraction of the shot. */
/** Widen a keyframe's bearing about the shot's mean, at constant radius. */
function sweepPos(
  pos: [number, number, number],
  tgt: [number, number, number],
  meanAz: number,
  k: number,
): [number, number, number] {
  const dx = pos[0] - tgt[0];
  const dz = pos[2] - tgt[2];
  const r = Math.hypot(dx, dz);
  let d = Math.atan2(dx, dz) - meanAz;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const az = meanAz + d * k;
  return [tgt[0] + Math.sin(az) * r, pos[1], tgt[2] + Math.cos(az) * r];
}

/** Mean bearing of a shot's keyframes, the axis its sweep widens about. */
function meanAzimuth(s: Shot): number {
  let sx = 0;
  let sz = 0;
  for (const k of s.keys) {
    const a = Math.atan2(k.pos[0] - k.tgt[0], k.pos[2] - k.tgt[2]);
    sx += Math.sin(a);
    sz += Math.cos(a);
  }
  return Math.atan2(sx, sz);
}

export const CameraRig: React.FC = () => {
  const camera = useThree((s) => s.camera);
  const frame = useCurrentFrame();
  const si = shotIndex(frame);
  const shot = SHOTS[si];
  const dolly = DOLLY[si];
  const az = useMemo(() => meanAzimuth(shot), [shot]);
  const ks = useMemo(() => {
    const swept = shot.keys.map((k) => ({ ...k, pos: sweepPos(k.pos, k.tgt, az, SWEEP[si]) }));
    // Shrink the path about its own midpoint: mid-shot framing holds, travel
    // scales.
    const tv = TRAVEL[si];
    const mid = swept[Math.floor(swept.length / 2)];
    /**
     * DIRECTION ONLY — the camera's distance to its subject must not change.
     *
     * Scaling the whole path toward the middle key also shortened the radius
     * at each end, and the distance haze is ranged per beat off exactly that
     * distance ("the range has to travel with the camera"). Compressing the
     * path desynchronised it: the lockup fogged to flat white, 18% of its
     * pixels blown against the reference's 0.04%, and every macro shot drifted
     * bright. So the radius is restored after the lerp and only the BEARING
     * and elevation compress — the shot keeps its own dolly, and loses only
     * the orbit that was making it fast.
     */
    const sub = (a: [number, number, number], b: [number, number, number]) =>
      [a[0] - b[0], a[1] - b[1], a[2] - b[2]] as [number, number, number];
    const len = (v: [number, number, number]) => Math.hypot(v[0], v[1], v[2]) || 1;
    return swept.map((k) => {
      const v = sub(k.pos, k.tgt);
      const r = len(v);
      const mv = sub(mid.pos, mid.tgt);
      const ml = len(mv);
      // blend the unit bearing toward the middle key's, then restore |v|
      const bx = mv[0] / ml + (v[0] / r - mv[0] / ml) * tv;
      const by = mv[1] / ml + (v[1] / r - mv[1] / ml) * tv;
      const bz = mv[2] / ml + (v[2] / r - mv[2] / ml) * tv;
      const bl = Math.hypot(bx, by, bz) || 1;
      // Dolly compresses about the middle key's radius, independently of the arc.
      const rr = ml + (r - ml) * RADIAL[si];
      return {
        ...k,
        pos: [k.tgt[0] + (bx / bl) * rr, k.tgt[1] + (by / bl) * rr, k.tgt[2] + (bz / bl) * rr] as [number, number, number],
        roll: mid.roll + (k.roll - mid.roll) * tv,
        fov: k.fov,
      };
    });
  }, [shot, az, si]);
  // Elastic time remap: the pose springs toward the shot's end key, carries
  // past it, and settles back onto it.
  const span = Math.max(1, shot.end - shot.start);
  const x = (frame - shot.start) / span;
  const kickProg = elasticOut(x, OVERSHOOT[si]);
  // Applies to EVERY shot. The previous remap had a `k === 0` short circuit
  // that handed shot 5 the raw frame and bypassed the easing altogether.
  const vFrame = shot.start + kickProg * span;
  let i = 0;
  while (i < ks.length - 2 && vFrame >= ks[i + 1].f) i++;
  const a = ks[i];
  const b = ks[i + 1];
  const p0 = ks[Math.max(0, i - 1)];
  const p3 = ks[Math.min(ks.length - 1, i + 2)];
  // NOT clamped to 1: the spring carries the pose past the final key and
  // settles back. Clamping here is exactly what removed the overshoot.
  const t = Math.max(0, Math.min(OVERSHOOT_MAX, (vFrame - a.f) / (b.f - a.f)));
  const cr = (k: 'pos' | 'tgt', n: number) => catmullExt(p0[k][n], a[k][n], b[k][n], p3[k][n], t);
  const lin = (k: 'roll' | 'fov') => a[k] + (b[k] - a[k]) * t;
  /**
   * Handheld float, damped to a third on the lockup.
   *
   * The reference's final hold is CAMERA STATIC — all of its residual movement
   * is drifting light across the surface. Ours measured median frame delta
   * 0.0050 there against the reference's 0.0021, the only shot where this
   * scene moves too MUCH, and the float is what it was moving with.
   */
  /* Cut hard. These sinusoids are handheld noise on a camera the reference
     does not have — it is a deterministic 3D spline. They add field churn
     without adding travel, which is the worst possible trade for smoothness:
     our motion field changed 2.03 per frame against the reference's 0.99. */
  /* Gone. At amplitude 0.055 on a 23-frame period these inject roughly
     1.5 px/frame of pure oscillation — comparable to the entire camera move,
     and all of it churn rather than travel, which is why scaling the keyframe
     paths barely touched the measured speed. The reference is a deterministic
     3D camera on a spline and has no handheld component at all. */
  const wob = 0;
  const bob = 0;
  // Kinetic settle into each shot: the camera lands from a cut still carrying
  // momentum along its incoming path and springs to rest — energy at the cut
  // without any entrance staging.
  const settle = si > 0 ? 1 - spring({ frame: frame - shot.start, fps: FPS, config: { damping: 13, stiffness: 125, mass: 0.9 } }) : 0;
  const sdx = ks[1].pos[0] - ks[0].pos[0];
  const sdz = ks[1].pos[2] - ks[0].pos[2];
  const sdl = Math.hypot(sdx, sdz) || 1;
  const tx = cr('tgt', 0);
  const ty = cr('tgt', 1);
  const tz = cr('tgt', 2);
  const px = tx + (cr('pos', 0) - tx) * dolly + wob - (sdx / sdl) * 0.09 * settle;
  const py = ty + (cr('pos', 1) - ty) * dolly + bob;
  const pz = tz + (cr('pos', 2) - tz) * dolly - (sdz / sdl) * 0.09 * settle;
  // Truck along the camera's right vector, applied to the eye and the look-at
  // together so the move is pure translation — no orbit, no size change.
  const prog = kickProg - 0.5;   // eased, like the rest of the move
  const push = 1 - PUSH[si] * kickProg;
  const ox = (px - tx) * push;
  const oy = (py - ty) * push;
  const oz = (pz - tz) * push;
  // Truck and crane, applied to the eye and the look-at together so both are
  // pure translation. Truck is monotone and carries the net; crane goes out
  // and back, so it lengthens the path without moving the endpoint — an arch.
  const fx = tx - px;
  const fz = tz - pz;
  const fl = Math.hypot(fx, fz) || 1;
  const rx = (fz / fl) * TRUCK[si] * TRAVEL[si] * prog;
  const rz = (-fx / fl) * TRUCK[si] * TRAVEL[si] * prog;
  /**
   * The arch runs on the SHOT's clock, not on the eased pose.
   *
   * It used to be sin(PI * clamp01(kickProg)). Under the old monotone remap
   * kickProg reached 1 near the end of the shot, so that was very nearly a
   * full-shot arch. The elastic reaches 1 at about a quarter of the way in,
   * which would have collapsed the whole arc into the opening beat and held
   * flat for the rest — so it is driven off shot time directly, where it
   * always meant to be. Zero at both ends either way, so the framing the
   * shot cuts in and out on is untouched.
   */
  const ry = CRANE[si] * Math.sin(Math.PI * clamp01(x));
  camera.position.set(tx + ox + rx, ty + oy + ry, tz + oz + rz);
  camera.lookAt(new THREE.Vector3(tx + rx, ty + ry, tz + rz));
  camera.rotateZ(lin('roll') + ROLLSWEEP[si] * prog);
  (camera as THREE.PerspectiveCamera).fov = lin('fov');
  camera.updateProjectionMatrix();
  return null;
};

/**
 * ITEM_TURN — every plate's own rotation, in degrees, about the surface normal.
 *
 * Shot 3's three were read off the reference directly: the largest rests at
 * +1.86 degrees and crests at +4.85 on the way, two others turn 1.4 and 2.7.
 * That is the SHAPE this table reproduces — a plate swings well past the angle
 * it comes to rest at, then settles back onto it.
 *
 * The crests here are larger than those measured figures. On screen the
 * measured amplitudes read as almost nothing at this framing, and the note
 * back was that the whole film still needed more bounce and needed it on every
 * plate rather than three. So the measurement sets the shape and the ratio,
 * and the amplitude is a direction: crests run 5 to 9 degrees against resting
 * angles under 2, which keeps every plate settling near square while the swing
 * is actually visible.
 *
 * Starts are staggered a few frames apart within each shot. Plates turning in
 * unison read as one object rotating; staggered, they read as separate things
 * each arriving under its own momentum.
 *
 * REST is where the plate ends up and CREST is how far past it goes, so the
 * two are independent — a plate can crest hard and still land dead square by
 * asking for rest 0. The lockup pair in shot 5 does exactly that: it is the
 * final composition and must not come to rest tilted.
 *
 * Shot 4's reference measured 0.11 degrees of rotation across the whole shot,
 * so its plates are the one part of this table with no measurement behind
 * them. They turn because every plate was asked to.
 */
/**
 * One dial over every plate's swing. Only the EXCURSION is scaled — each
 * plate still comes to rest exactly where its table entry says, so turning
 * this up makes the film bouncier without leaving anything sitting askew.
 */
const BOUNCE = 2.0;

type Turn = { start: number; rest: number; crest: number; frames: number };
const ITEM_TURN: Record<string, Turn> = {
  /* shot 1 */
  s1secure:  { start:   2, rest: +1.4, crest: +7.6, frames: 26 },
  s1renewal: { start:   9, rest: -1.1, crest: -6.8, frames: 26 },
  /* shot 2 */
  s2subs:    { start:  68, rest: -1.3, crest: -7.2, frames: 26 },
  s2retries: { start:  74, rest: +1.0, crest: +6.4, frames: 26 },
  s2apms:    { start:  80, rest: -0.8, crest: -5.8, frames: 26 },
  /* shot 3 — the three that were measured */
  s3hero:    { start: 149, rest: +1.86, crest: +8.6, frames: 30 },
  s3secure:  { start: 155, rest: -0.77, crest: -6.2, frames: 26 },
  s3success: { start: 161, rest: +0.38, crest: +5.6, frames: 26 },
  /* shot 4 */
  s4hero:    { start: 202, rest: -1.4, crest: -8.2, frames: 30 },
  s4revenue: { start: 208, rest: +1.1, crest: +6.6, frames: 26 },
  s4psp:     { start: 214, rest: -0.9, crest: -5.4, frames: 22 },
  /* shot 5 — lockup pair rests square, accents keep a little angle */
  s5recurly: { start: 245, rest:  0.0, crest: +7.4, frames: 30 },
  s5hyper:   { start: 250, rest:  0.0, crest: -7.4, frames: 30 },
  s5subs:    { start: 256, rest: -1.2, crest: -6.6, frames: 26 },
  s5retries: { start: 262, rest: +0.9, crest: +6.0, frames: 26 },
  s5revenue: { start: 268, rest: -1.0, crest: -6.2, frames: 26 },
  s5live:    { start: 258, rest:  0.0, crest: +5.0, frames: 30 },
};

/**
 * The turn's angle at `frame`, in radians, for a <Keycap rotation> y-slot.
 *
 * Same law as the camera's easing — a monotone arrival carrying one
 * non-negative lobe — but split so the destination and the excursion are
 * separate terms: the plate travels to `rest` along the arrival, and the lobe
 * adds the extra swing to `crest` and takes it all back. Written as a single
 * gain on `rest` instead, a plate that settles square could never crest at
 * all, since every amplitude would multiply zero.
 */
function itemTurn(key: string, frame: number): number {
  const c = ITEM_TURN[key];
  if (!c) return 0;
  const x = (frame - c.start) / c.frames;
  if (x <= 0) return 0;
  if (x >= 1) return (c.rest * Math.PI) / 180;
  const inv = 1 - x;
  const lobe = Math.sin(Math.PI * x);
  const deg = c.rest * (1 - inv * inv * inv) + (c.crest - c.rest) * BOUNCE * lobe * lobe * lobe;
  return (deg * Math.PI) / 180;
}

const CAP: [number, number, number] = [1.34, 0.125, 0.88];
const BRAND: [number, number, number] = [1.60, 0.145, 0.98];
/**
 * Macro socket opening, deliberately LARGER than the plate it holds.
 *
 * With the opening cut to the plate's exact footprint the plate covered the
 * whole recess and the well read as a flat mat under a card. The reference
 * shows a clear gap on every side — you see the socket floor and the shadow the
 * plate drops into it, which is most of what makes the hero look seated.
 */
const MACRO_WELL: [number, number] = [BRAND[0] * 1.06, BRAND[2] * 1.09];

const F_PILL: [number, number] = [1.20, 1.20 / 1.65];
const F_COL: [number, number] = [1.20, 1.20 / 1.55];
const F_RECURLY: [number, number] = [1.32, 1.32 / 4.0];
const F_HYPER: [number, number] = [1.50, 1.50 / 3.0];
const F_LIVE: [number, number] = [1.36, 1.36 / 2.67];
const F_SUCCESS: [number, number] = [1.18, 1.18 / 1.5];
const F_REVENUE: [number, number] = [1.18, 1.18 / 1.8];

/**
 * Each shot sits over a different patch of the wall, so a cut changes the
 * backdrop as well as the subject.
 *
 * There is no longer a per-shot Y spin. Rotating the whole set was what made
 * the tiles read as a scattered pile rather than a wall — the reference's
 * surface is strictly axis-aligned in every shot, and the analysis flagged the
 * skew as far as "plates rotated off-axis" in the lockup. Translation alone
 * changes the backdrop without destroying the grid.
 */
const SET_OFFSET: Array<[number, number, number]> = [
  [0, 0, 0],
  // Shot 2's patch chosen so a dotted tile lands LEFT of the capability
  // column — verified layout finding: dots left in the reference, right here.
  [-2.2, 0, -1.1],
  [-2.60, 0, 3.35],
  [4.20, 0, 2.10],
  [-1.45, 0, -3.60],
];

/**
 * Seat heights, measured against the tiled surface at TILE_TOP.
 *
 * A plain cap sinks a few millimetres into the wall so it has something to cast
 * a contact shadow onto; a brand plate sits down inside a WELL_DEPTH recess so
 * its bezel surrounds it, proud by a few millimetres exactly as the reference's
 * plates sit in their metal frames.
 */
const CAP_Y = TILE_TOP + 0.125 / 2 - 0.008;
/**
 * Plain cards FLOAT (pass 11, frame-confirmed): the reference's pill and
 * capability cards hover off the wall with pronounced soft drop shadows
 * beneath — 'very faint or absent drop shadows, cards flat against the
 * keyboard' survived eyewitness while ours sat seated. Heroes stay in their
 * wells; everything else lifts onto its shadow, which the directional light
 * (the working shadow-caster) draws onto the wall below.
 */
const FLOAT_Y = TILE_TOP + 0.125 / 2 + 0.032;
/*
 * Float cut from 0.085 to 0.032.
 *
 * The float itself is frame-confirmed — the reference's cards do hover and do
 * carry soft drop shadows, and seating them flat removed those. But 0.085 was
 * set by eye against the shadows alone, and measured against the wall it was
 * far too much: fit a HOMOGRAPHY as the camera (the exact model for a plane)
 * and the reference leaves 6.8 px of median residual where ours left 24.6 —
 * 3.6x — with 88% of tracks off-plane against the reference's 40%. That gap is
 * the cards standing proud, and it is why per-item motion can be resolved in
 * the reference and collapses to a single blob in ours: everything is off the
 * plane, so nothing separates from it.
 *
 * 0.032 still clears the wall by more than a plate's own sink depth, so the
 * drop shadows the float was chosen for survive.
 */
const BRAND_Y = WELL_FLOOR + 0.145 / 2;
/**
 * MACRO heroes stand PROUD of their socket; lockup plates sit flush in theirs.
 *
 * Measured off the A/B reel at t=5.5, where the reference's Recurly plate shows
 * a thick gold side wall (~60px against a 510px card width, so ~0.19 units on a
 * 1.60-unit plate) and floats a further ~0.22 above the socket floor with a deep
 * shadow gap under it. Ours sat at BRAND_Y with its top face flush with the
 * bezel — a thin plate lying in a shallow tray, which is why the macro heroes
 * have never read as objects sitting IN something.
 *
 * The lockup keeps BRAND_Y: at t=11.4 the reference's plates are genuinely
 * flush inside thin frames, so this is a per-beat property, not a global one.
 */
const MACRO_BRAND: [number, number, number] = [1.60, 0.19, 0.98];
const MACRO_Y = WELL_FLOOR + 0.10 + 0.19 / 2;

/** Hero slot — both brand plates occupy this one well, one per shot. */
const HERO: [number, number, number] = [0.05, MACRO_Y, 0.05];
const HERO_WELL: [number, number, number] = [0.05, TILE_TOP, 0.05];
const LOCK_RECURLY: [number, number, number] = [-0.74, BRAND_Y, -0.98];
const LOCK_HYPER: [number, number, number] = [0.74, BRAND_Y, 1.12];

/**
 * Behind-camera accent light, per shot. The reference's domes carry a broad
 * specular bloom the camera SEES — which requires a light roughly behind the
 * camera, not just the overhead key. Positions approximate 1.4x each shot's
 * mid keyframe. Shadowless; physical intensity.
 */
const BLOOM_POS: Array<[number, number, number]> = [
  [0.2, 4.8, 3.4],
  [-0.4, 5.8, 4.0],
  [0.9, 4.7, 4.0],
  [-0.5, 4.7, 4.0],
  [0.0, 22.0, 5.0],
];
// Near-neutral: at #fff6e8 the rim specular on the gold plate came back orange
// and Bloom smeared it into a salmon halo. The reference's rim highlights on
// the gold are white.
const BloomLight: React.FC<{ shot: number }> = ({ shot }) => (
  <pointLight position={BLOOM_POS[shot]} intensity={15} color="#fffdf7" />
);

/**
 * Deterministic accents at the frame-verified spots (yellow below Secure, blue
 * left) — the probabilistic wall lottery kept missing them.
 *
 * These are PLATES IN FRAMES, not flat colour fields. At 1:1 the reference's
 * blue and yellow accents have the same anatomy as its heroes: a rounded
 * coloured plate standing proud inside a pale surround, with its own contact
 * shadow. Pass 12's first cut drew full-bleed sharp-edged planes, which read as
 * paint on the wall rather than objects in the set.
 */
const Accent: React.FC<{ position: [number, number]; color: string; size?: [number, number] }> = ({ position, color, size = [1.7, 1.15] }) => (
  <group position={[position[0], 0, position[1]]}>
    <Slab
      size={[size[0] + 0.34, 0.17, size[1] + 0.34]}
      radius={0.1}
      position={[0, TILE_TOP + 0.035 - 0.085, 0]}
      receiveShadow
      castShadow
    >
      <meshPhysicalMaterial color="#e0e5ee" roughness={0.5} metalness={0.12} clearcoat={0.3} />
    </Slab>
    <Slab
      size={[size[0], 0.12, size[1]]}
      radius={Math.min(size[0], size[1]) * 0.2}
      position={[0, TILE_TOP + 0.105 - 0.06, 0]}
      receiveShadow
      castShadow
    >
      <meshPhysicalMaterial color={color} roughness={0.42} metalness={0} clearcoat={0.6} clearcoatRoughness={0.4} />
    </Slab>
  </group>
);

export const Timeline: React.FC = () => {
  const frame = useCurrentFrame();
  const shot = shotIndex(frame);
  /**
   * Living faces. The early per-second analysis listed "icon micro-animations"
   * among what moves in the reference every second it examined: the Retries
   * spinner turns, the Renewal progress ring sweeps. These two textures are
   * therefore frame-dependent; each new CanvasTexture disposes its
   * predecessor or 435 frames of 2.5MB uploads pile up on the GPU.
   */
  const renewal = useMemo(
    () => pillFaceH('Renewal', 'Success', 'ring', interpolate(frame, [0, 60], [0.45, 0.97], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })),
    [frame],
  );
  const retries = useMemo(() => capabilityFaceV('Retries', 'refresh', false, frame * 0.05), [frame]);
  /**
   * Subscriptions two-face flip (spec §3: card+refresh <-> card+plus at
   * t≈2.53-2.73, and §12: it is a 3D two-face flip, not a texture swap). Two
   * runs of the animation inventory independently reported this icon moving
   * throughout shot 2 while ours held a single static texture.
   */
  /**
   * STATIC. There is no icon animation here.
   *
   * This flipped through a card / card-plus swap because two Gemini runs
   * reported the reference's Subscriptions icon moving through shot 2. A
   * properly corroborated panel — three independent runs on each film, on the
   * shot cut out on its own — says the reference's shot 2 is camera-only, 3 of
   * 3, with an empty element list, while OURS was flagged 3 of 3 as having an
   * icon morphing through several glyphs. The animation was ours, not the
   * reference's, and it was built on the weaker of the two readings.
   */
  const subsFace = useMemo(
    () => capabilityFaceV('Subscriptions', 'card', false, 0, 1),
    [],
  );
  /**
   * Live Now outline shimmer. Runs only from the pill's arrival, so the rise
   * itself is clean, and then continuously — the reference's shimmer is still
   * going at frame 380, the last window measured.
   */
  const liveFace = useMemo(
    () => liveNowFace(frame < T.liveRiseStart + LIVE_FLIP_FRAMES ? -1
      : ((frame - (T.liveRiseStart + LIVE_FLIP_FRAMES)) * 0.0075) % 1),
    [frame],
  );
  React.useEffect(() => () => { subsFace.dispose(); }, [subsFace]);
  React.useEffect(() => () => { liveFace.dispose(); }, [liveFace]);
  React.useEffect(() => () => { renewal.dispose(); }, [renewal]);
  React.useEffect(() => () => { retries.dispose(); }, [retries]);
  const gridAssemble = shot === 4
    ? spring({ frame: frame - T.assemble, fps: FPS, config: { damping: 15, stiffness: 70, mass: 1.15 } })
    : 1;
  const f = useMemo(
    () => ({
      secure: pillFaceH('Secure', 'Payments', 'shield'),
      apms: capabilityFaceV('APMs', 'globe', true),
      recurly: recurlyFace(),
      hyper: hyperswitchFace(),
      revenue: revenueFace(),
      success: successRateFace(),
      psp: pspFace(),
      metal: metalTexture(),
    }),
    [],
  );

  // Timed to the spec's bgFade event (f266-277) and strengthened: the
  // reference's background fade is a visible motion event, not a whisper.
  // Raised 0.22 -> 0.40 after measuring f300: the reference's lockup wall is a
  // near-white field (~235) carrying soft cloud dapple, ours a lavender-grey
  // ~205. The fade is the only lever that lifts the wall without lifting the
  // brand plates with it.
  const whiten = interpolate(frame, [266, 277], [0, 0.40], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <>
      {/* The lockup does not START clean. At t=8.5 the reference frame is
          DENSE — Recurly and hyperswitch in their frames plus Subscriptions,
          Retries, Revenue Analytics and two document panels, tightly packed —
          and it is only by t=10 that the wall has cleared to the calm field the
          earlier `plainOnly` was modelled on. Ours was bare from the cut: two
          brand cards on empty tiles, the emptiest frame in the film against one
          of the reference's busiest. The wall now keeps its detail through the
          arrival and is cleared by the whiten fade, which is how the reference
          clears it too. */}
      <SetDressing
        whiten={whiten}
        offset={SET_OFFSET[shot]}
        brandRadius={shot === 4 ? 2.6 : 3.5}
        plainOnly={shot === 4 && frame >= 292}
        heroAccent={shot === 2 ? 'blue' : shot === 3 ? 'gold' : 'both'}
        assemble={gridAssemble}
      />
      <Peripherals whiten={whiten} />
      <BloomLight shot={shot} />
      {shot === 0 && (
        <>
          {/* Rebalanced by measurement: at f30 the reference frame runs
              rb -12.2 and ours ran +28.4 — a 40-point warm error driven by a
              yellow plate covering a fifth of the frame against a blue sliver.
              The reference's ratio at this instant is the other way round. */}
          <Accent position={[-0.15, 1.85]} color="#f2ce43" size={[1.35, 0.95]} />
          <Accent position={[-1.75, -0.3]} color="#6d8fdd" size={[1.5, 2.4]} />
        </>
      )}
      {shot === 1 && (
        <>
          <Accent position={[-1.9, -2.1]} color="#f2ce43" size={[1.4, 1.0]} />
          <Accent position={[-2.3, 1.4]} color="#6d8fdd" size={[1.1, 1.5]} />
        </>
      )}

      {/* Shot 1 — Secure Payments / Renewal Success */}
      {shot === 0 && (
        <>
          <Keycap position={[-0.06, FLOAT_Y, 0.30]} rotation={[0, itemTurn('s1secure', frame), 0]} size={CAP} color={C.card} face={f.secure} faceSize={F_PILL} />
          <Keycap position={[0.86, FLOAT_Y, -0.92]} rotation={[0, itemTurn('s1renewal', frame), 0]} size={CAP} color={C.card} face={renewal} faceSize={F_PILL} />
        </>
      )}

      {/* Shot 2 — Subscriptions / Retries / APMs column.
          Spacing tightened from 1.12 to 0.94: at the old pitch the APMs cap sat
          entirely outside the frame for the whole shot and only two of the
          three were ever visible. */}
      {shot === 1 && (
        <>
          <Keycap position={[-0.05, FLOAT_Y, -0.94]} rotation={[0, itemTurn('s2subs', frame), 0]} size={CAP} color={C.card} face={subsFace} faceSize={F_COL} />
          <Keycap position={[-0.05, FLOAT_Y, 0.00]} rotation={[0, itemTurn('s2retries', frame), 0]} size={CAP} color={C.card} face={retries} faceSize={F_COL} />
          <Keycap position={[-0.05, FLOAT_Y, 0.94]} rotation={[0, itemTurn('s2apms', frame), 0]} size={CAP} color={C.card} face={f.apms} faceSize={F_COL} />
        </>
      )}

      {/* Shot 3 — Recurly hero */}
      {shot === 2 && (
        <>
          <Well position={HERO_WELL} size={MACRO_WELL} metalMap={f.metal} whiten={whiten} tone="dark" />
          <Keycap
            /* The swap is TWO moves, not one. The animation inventory put
               the Recurly plate sinking into its socket over f195-200, before
               the cut, and the Hyperswitch plate rising after it — this scene
               did neither, which is why its swap measured 2 frames of local
               motion against the reference's 13. */
            position={[HERO[0], Math.max(HERO[1] - 0.055, HERO[1] + 0.004 + 0.045 * (1 - spring({ frame: frame - 149, fps: FPS, config: { damping: dampingFor(0.43, 160, 0.85), stiffness: 160, mass: 0.85 } }))
              - 0.14 * spring({ frame: frame - 194, fps: FPS, config: { damping: dampingFor(0.22, 200), stiffness: 200, mass: 1 }, durationInFrames: 5 })), HERO[2]]}
            rotation={[0, itemTurn('s3hero', frame), 0]}
            size={MACRO_BRAND}
            color={C.gold}
            face={f.recurly}
            faceSize={F_RECURLY}
            domeStrength={2}
          />
          <Keycap position={[-1.32, FLOAT_Y, -1.30]} rotation={[0, itemTurn('s3secure', frame), 0]} size={[1.15, 0.115, 0.72]} color={C.card} face={f.secure} faceSize={[1.02, 1.02 / 1.65]} />
          <Keycap position={[1.44, FLOAT_Y, -1.45]} rotation={[0, itemTurn('s3success', frame), 0]} size={CAP} color={C.card} face={f.success} faceSize={F_SUCCESS} />
        </>
      )}

      {/* Shot 4 — Hyperswitch hero. The cap arrives raised and PRESSES into
          its socket at T.hyPressStart — an in-shot action the reference
          performs with a spring settle (reconstruction spec §3). This is
          Remotion's spring(), not an entrance animation: the shot still cuts
          in fully staged. */}
      {shot === 3 && (
        <>
          <Well position={HERO_WELL} size={MACRO_WELL} metalMap={f.metal} whiten={whiten} tone="dark" />
          <Keycap
            /* Rises out of the socket over f200-205 (ease-out, from the
               inventory), holds, then presses back down at T.hyPressStart.
               It used to simply exist at its raised height from the cut. */
            position={[HERO[0], Math.max(HERO[1] + 0.005, HERO[1]
              - 0.075 + 0.110 * spring({ frame: frame - 200, fps: FPS, config: { damping: dampingFor(0.38, 200), stiffness: 200, mass: 1 }, durationInFrames: 5 })
              + 0.125 * (1 - spring({ frame: frame - T.hyPressStart, fps: FPS, config: { damping: dampingFor(0.43, 170, 0.8), stiffness: 170, mass: 0.8 } }))), HERO[2]]}
            rotation={[0, itemTurn('s4hero', frame), 0]}
            size={MACRO_BRAND}
            color={C.blue}
            face={f.hyper}
            faceSize={F_HYPER}
            domeStrength={2}
          />
          {/* Shot 4 was the only macro beat placing NO accents — four objects
              over a field of empty tile, where the reference carries gold
              plates at frame-left and a blue panel below them. Its focus
              energy measured 57.5 against the reference's 79.5, the widest gap
              in the film, and most of that is surface that simply is not
              there. Placed where the reference has them, at the same anatomy
              as every other accent (plate standing proud in a pale frame) —
              not scattered to raise the metric. */}
          <Accent position={[-1.52, -0.62]} color="#f2ce43" size={[1.3, 0.95]} />
          <Keycap position={[1.48, FLOAT_Y, -1.40]} rotation={[0, itemTurn('s4revenue', frame), 0]} size={CAP} color={C.card} face={f.revenue} faceSize={F_REVENUE} />
          {/* PSP per the verified staging finding: a WHITE keycap carrying a
              small recessed indigo square, not a solid blue mini-cap. */}
          <Keycap
            position={[-1.28, TILE_TOP + 0.05 - 0.008 + 0.04 * (1 - spring({ frame: frame - (T.hyPressStart + 8), fps: FPS, config: { damping: 10, stiffness: 150 } })), 0.62]}
            rotation={[0, itemTurn('s4psp', frame), 0]}
            size={[0.5, 0.10, 0.5]}
            radius={0.09}
            color={C.card}
            face={f.psp}
            faceSize={[0.4, 0.4]}
          />
        </>
      )}

      {/* Shot 5 — wide lockup. The spec's T.assemble event (f240): the cut
          lands while the three elements are still TRAVELLING into the lockup
          arrangement, settling by ~f258 — in-shot action straight from the
          reference's event table, and the source of its big t=8.0-8.5 motion. */}
      {shot === 4 && (() => {
        const asm = spring({ frame: frame - (T.assemble + 3), fps: FPS, config: { damping: 14, stiffness: 90, mass: 1.1 } });
        const slide = 0.5 * (1 - asm);
        /**
         * The capability cards that are still ON SET when the lockup cut lands.
         * The reference's t=8.5 frame carries Subscriptions, Retries and
         * Revenue Analytics around the two brand plates; they clear as the
         * camera rises, leaving the calm wall by t=10. Fading them rather than
         * cutting them keeps the clearing continuous with the whiten ramp.
         */
        const carry = interpolate(frame, [272, 292], [1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        return (
        <>
          {carry > 0.002 && (
            <>
              <Keycap position={[-2.05, FLOAT_Y, 1.75]} rotation={[0, itemTurn('s5subs', frame), 0]} size={CAP} color={C.card} face={subsFace} faceSize={F_COL} opacity={carry} />
              <Keycap position={[-2.15, FLOAT_Y, 2.86]} rotation={[0, itemTurn('s5retries', frame), 0]} size={CAP} color={C.card} face={retries} faceSize={F_COL} opacity={carry} />
              <Keycap position={[2.34, FLOAT_Y, 0.35]} rotation={[0, itemTurn('s5revenue', frame), 0]} size={CAP} color={C.card} face={f.revenue} faceSize={F_REVENUE} opacity={carry} />
            </>
          )}
          <Well position={[LOCK_RECURLY[0] - slide, TILE_TOP, LOCK_RECURLY[2] - slide * 0.7]} size={[BRAND[0], BRAND[2]]} metalMap={f.metal} whiten={whiten} />
          <Keycap position={[LOCK_RECURLY[0] - slide, LOCK_RECURLY[1], LOCK_RECURLY[2] - slide * 0.7]} rotation={[0, itemTurn('s5recurly', frame), 0]} size={BRAND} color={C.gold} face={f.recurly} faceSize={F_RECURLY} domeStrength={0.8} />
          <Well position={[LOCK_HYPER[0] + slide, TILE_TOP, LOCK_HYPER[2] + slide * 0.7]} size={[BRAND[0], BRAND[2]]} metalMap={f.metal} whiten={whiten} />
          <Keycap position={[LOCK_HYPER[0] + slide, LOCK_HYPER[1], LOCK_HYPER[2] + slide * 0.7]} rotation={[0, itemTurn('s5hyper', frame), 0]} size={BRAND} color={C.blue} face={f.hyper} faceSize={F_HYPER} domeStrength={0.8} />
          {/* The pill FLIPS over its horizontal axis to reveal the text.
              It used to rise on a spring with overshoot. Three independent
              runs on the reference's lockup, cut out on its own, all describe
              the same thing and it is the ONLY element animation anywhere in
              that film: a flip about the horizontal axis, easing in and
              settling with no overshoot. Ours was reading — again 3 of 3 — as
              a scale-up pop from the centre. Same moment, wrong move. The
              start frame was already right, so only the motion changes. */}
          {frame >= T.liveRiseStart && (() => {
            /* A genuine 180-degree rotation about the horizontal axis, lifted
               clear of the tile as it turns.
               This is what the reference is DESCRIBED as doing, in its own
               blind read: "180-degree flip around its horizontal axis" and
               "lifts, rotates horizontally, then settles". So the geometry
               here matches the geometry there.
               What does NOT match is how observers describe ours. Five
               variants were built and each was read by three independent
               runs: a centre scale-up ("pops in"), this rotation without the
               lift ("rises from a slot" — half the slab swung through the
               tile), the rotation's projection as a depth squash ("expands
               from a thin line"), that squash with a visibly different back
               face (same reading again), and this. None was called a flip;
               every run on the reference calls that one a flip.
               The difference is most likely CONTEXT rather than motion. The
               reference's pill sits in a flat composition with nothing behind
               it, so a turn is unambiguous. Ours lies on a tile surface, and
               any vertical squash against a surface reads as a slot opening in
               it — the same motion, made to mean something else by what is
               underneath. Fixing that is a compositional change (lifting the
               pill clear of the plate for good), not a motion one, so it is
               left for a decision rather than guessed at. */
            /* The turn is SPRUNG, not eased. Easing.out(cubic) decelerates
               into rest and stops: the one element animation in the film had
               no overshoot at all, on a set whose reference overshoots
               everything by 43-141%. The pill now carries past flat, rocks
               back and settles. Lift is driven off the clamped progress
               rather than sin(a): once a goes negative on the rock-back,
               sin(a) does too, and the pill would sink through the tile. */
            const flip = elasticOut((frame - T.liveRiseStart) / LIVE_FLIP_FRAMES, 0.11);
            const a = Math.PI * (1 - flip);
            const lift = 0.34 * Math.sin(Math.PI * clamp01(flip));
            return (
              <Keycap
                position={[0, TILE_TOP + 0.12 / 2 - 0.008 + lift, 0.12]}
                rotation={[a, itemTurn('s5live', frame), 0]}
                size={[1.52, 0.12, 0.62]}
                radius={0.29}
                color={C.white}
                /* The face stays attached through the WHOLE turn.
                   It used to be dropped for a > 90deg, which removed the one
                   cue the reference's turn actually runs on. Frame-stepping the
                   reference at 8.55/8.65/8.75s: its pill shows a pale grey side
                   face and a blue outline that COMPRESSES to a single bright
                   line as it passes edge-on, then opens up with the type
                   foreshortened inside it. Nulling the face means our outline
                   never compresses — the pill just appears at half-turn, which
                   is why six runs called it a scale pop with "the text simply
                   fades in after the shape has finished scaling".
                   The plane sits above the slab top, so past 90deg the slab
                   occludes it and no back-face bleed-through occurs. */
                face={liveFace}
                faceSize={F_LIVE}
              />
            );
          })()}
        </>
        );
      })()}
    </>
  );
};
