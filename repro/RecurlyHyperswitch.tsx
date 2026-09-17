import React, { useMemo, useRef, useEffect } from 'react';
import { ThreeCanvas } from '@remotion/three';
import { SoftShadows, Environment, Lightformer } from '@react-three/drei';
import {
  EffectComposer,
  DepthOfField,
  Bloom,
  Vignette,
  HueSaturation,
  BrightnessContrast,
} from '@react-three/postprocessing';
import { interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import * as THREE from 'three';
import { C, RES } from './scene/theme';
import { rng } from './scene/faces';
import { Timeline, CameraRig, shotIndex } from './scene/Timeline';

/**
 * KEY LIGHT — deliberately shadowless, physical units.
 *
 * The two-year mystery of "the gobo never reads" resolved into three stacked
 * faults, each proven by measurement in this stack (three r169 + @remotion/
 * three headless):
 *   1. spotLight.map is never sampled — an 8x8 black/white checker cookie
 *      changed frame luma std by 0.2. Every projected-texture attempt since
 *      pass 3 was dead on arrival.
 *   2. decay={0} zeroes the light in physical lighting mode — the "key at
 *      1.55" contributed nothing. The failed relight (key 7.0, fills halved)
 *      blew the wall out with FILL light, which is why no dapple appeared.
 *   3. With castShadow enabled the spot's own shadow map reads as all-shadow
 *      and erases its contribution entirely (with or without PCSS, at any
 *      shadow-camera config tried). So the key runs shadowless at physical
 *      intensity (candela; ~d^2 x desired contribution) and shadow duty stays
 *      with the directional, whose maps are proven to work here.
 * The dapple itself lives in the post chain (Dapple, below).
 */
const GoboKey: React.FC = () => {
  const target = useMemo(() => new THREE.Object3D(), []);
  return (
    <>
      <primitive object={target} position={[0, 0, 0]} />
      <spotLight
        position={[-2.2, 15.5, 5.0]}
        target={target}
        angle={0.62}
        penumbra={1}
        intensity={150}
        color="#f7f9ff"
      />
    </>
  );
};



/**
 * High-key studio rig: a big soft overhead key, a warm bounce from camera-left
 * and a cool bounce from camera-right. The target's whites are never neutral —
 * they drift warm on one side of every cap and cool on the other.
 */
const Lights: React.FC = () => (
  <>
    {/* Penumbra size cut 62 -> 28. The reference's contact shadows are soft but
        DARK; at 62 the light source is so large that every shadow spreads until
        it is barely there. Measured under the floating cards at t=3.5: the
        reference puts 9.1% of the frame below luma 150 and reaches p5 123.4,
        ours managed 2.6% and p5 170.0. "Contact shadows are extremely faint" is
        the single largest accepted family in the pass-13 verification. */}
    <SoftShadows size={1.2} samples={24} focus={0.6} />
    <GoboKey />
    {/* Fill levels, restored after a failed rebalance.
        All fifteen seconds still report "flat, static, uniform lighting with no
        shadow movement", and several ask outright for a dappled gobo — one that
        has been in this scene since pass 3 and does not visibly read. The
        theory was that fill was drowning it, so the key went to 7.0 and every
        fill source was halved. That blew the tile wall to flat white, erased
        the seams and the Live Now pill, measured +37 luma against the
        reference at f30 — and produced no more dapple than before. So the
        premise was wrong, and the projected pattern is failing for some other
        reason. Reverted rather than shipped; the cause is still open. */}
    <Environment resolution={1024} background={false}>
      <Lightformer intensity={0.28} position={[0, 9, 2]} scale={[44, 44, 1]} color="#ffffff" />
      {/* Warm bounce halved in warmth, cool bounce strengthened: the verified
          colour findings put the reference's whites on the blue side of neutral
          in every measured second, macro and lockup alike. */}
      <Lightformer intensity={0.22} position={[-9, 5, 6]} scale={[22, 22, 1]} color="#f9f3ea" />
      <Lightformer intensity={0.20} position={[9, 4, -4]} scale={[22, 22, 1]} color="#e7effc" />
      <Lightformer intensity={0.55} position={[0, 1.1, 5.5]} scale={[24, 9, 1]} color="#ffffff" />
      {/* Below the horizon, which nothing in this rig was. Read off the metal
          frame at high resolution, twice independently: both passes put a
          rectangular source at elevation -45 and bearing 0 throwing a reflection
          along the frame's BOTTOM edge, and agreed on the frame at roughness
          0.40. The existing overhead key measures elev 77 / az 0 against their
          70-75 / 0, so the top of the rig was already right and only the bounce
          from underneath was missing. */}
      <Lightformer intensity={0.18} position={[0, -4, 4]} scale={[20, 10, 1]} color="#eef2fb" />
    </Environment>
    {/* Fill pulled DOWN and the shadow-casting key pushed UP. Measured at f30:
        the reference's 5th-percentile luma is 96.5 against our 164.8 — it has
        genuinely dark contact shadows under its cards and we had none, the
        frame floating on an even fill. There is real headroom here: the earlier
        crushed-blacks finding was about p1 falling to 17, and the reference's
        own floor at this instant is 96. */}
    <ambientLight intensity={0.07} />
    <hemisphereLight args={['#f2f6fe', '#d3d7de', 0.11]} />
    <directionalLight
      position={[-3.0, 6.5, 3.2]}
      intensity={1.7}
      color="#f2f6fe"
      castShadow
      shadow-mapSize-width={4096}
      shadow-mapSize-height={4096}
      shadow-camera-left={-8}
      shadow-camera-right={8}
      shadow-camera-top={8}
      shadow-camera-bottom={-8}
      shadow-camera-near={0.5}
      shadow-camera-far={30}
      shadow-bias={-0.0004}
    />
    <directionalLight position={[5.5, 4.0, 6.0]} intensity={0.24} color="#f4f6fb" />
  </>
);

/**
 * Grade constants, tuned by measuring rendered stills against the target with
 * ffprobe signalstats (SATAVG / YLOW / YHIGH) rather than by eye.
 */
// Verified full-frame saturation: reference 0.20 vs render 0.08 in the macro
// seconds, 0.18 vs 0.10 in the lockup. Most of the deficit is tint the whites
// simply did not carry (fixed at the albedo/light level); the boosts below
// close the remainder. Watch the gold hero when touching these — at t=6.2 the
// render already measured MORE saturated than the reference (0.62 vs 0.53).
// 0.52 railed the indigo badges to pure (0,0,240) — luma 17, which is what
// the "crushed blacks" spike in the macro seconds actually was. The whites'
// remaining saturation deficit vs the reference (0.05 vs 0.20) is per-pixel
// warm/cool variation from its dappled light, which a uniform saturation
// multiplier cannot supply — it only rails the already-saturated brand blues.
// Highlight roll-off, measured across the whole timeline at 720x900: the macro
// hero beats reach p95 220-223 against the reference's 245-246, while their
// medians already match (208-211 vs 202-208) and their shadows sit ABOVE the
// reference (p5 119 vs 101). That shape is missing contrast, not missing
// exposure — brightness would move the median that already matches.
const SAT_MACRO = 0.24;
const CONTRAST_MACRO = 0.24;
// -0.10 -> -0.15. Measured across twelve timepoints spanning all five shots,
// this render came back brighter than the reference at EVERY one of them:
// mean YAVG +12.7 (range +4.7 to +15.9) with YHIGH +9.2. BrightnessContrast
// the term measures 503 luma per unit (0.05 moved the mean by 25.2), so the
// offset that closes +14.3 is 0.0285, not the 0.05 a naive 1/255 would give.
// The shadow delta over the same set is noise (-61 to +44, mean -4.5), so this
// is exposure and not contrast.
const BRIGHT_MACRO = -0.1205;
// The lockup grade was tuned when this shot was blowing out, and it has been
// suppressing colour ever since: at saturation 0.16 the rendered gold came back
// (207,194,117) against the target's (217,195,72) and the blue (96,112,197)
// against (64,101,220) — both washed toward grey. The set rebuild removed the
// clipping this was compensating for (blown pixels measure 0.00000 against the
// reference's 0.00035), so the compression can come back off.
// Re-measured against the reference at f300: its lockup runs luma p50 208.6 /
// p95 240.0, ours 187.2 / 202.8 — the shot had no bright whites at all against
// a reference whose wall is a near-white field. The compression this grade
// still carried was the last of the blow-out correction.
// Raised 0.20 -> 0.30. Verified twice over: s09 reports our lockup yellow as
// "a cooler, desaturated yellow", and an independent measurement of the plate
// puts its blue channel at 104 against the reference's 73 with red 11 low —
// washed toward grey, exactly what this constant controls.
const SAT_LOCKUP = 0.30;
const CONTRAST_LOCKUP = 0.0;
const BRIGHT_LOCKUP = 0.0695;

/**
 * Per-shot focus target. Locking focus to a fixed world point meant the plane
 * drifted off the subject as each shot's camera orbited; the subject has to be
 * what is sharp.
 */
/**
 * FOCUS IS ON THE SUBJECT, NOT ON THE TILE PLANE.
 *
 * Every entry here used to sit at y=0 — the top of the tiled wall — while the
 * floating cards of shots 1 and 2 hover at y=0.1475, and shot 1's subject sits
 * at z=0.30 against a focus point at z=0.15. With focalLength (the focus RANGE)
 * at 0.09, a 0.15-unit miss is enough to put the hero outside the band, and a
 * diagnostic render with the label ink forced to pure red showed exactly that:
 * the glyphs came back as hollow, smeared outlines.
 *
 * This is the real source of the centre-of-frame edge-energy deficit the
 * analysis has measured in six consecutive passes (reference 280.6 vs our 32.9
 * at t=3.2) — and of a good part of the "shadows are soft and faint" family,
 * since a defocused frame has no crisp shadow edges either. The scene was
 * blurring its own subject.
 */
const FOCUS: Array<[number, number, number]> = [
  [-0.06, 0.1475, 0.30],
  [-0.05, 0.1475, 0.0],
  [0.05, 0.0, 0.05],
  [0.05, 0.0, 0.05],
  [0.0, 0.0, 0.12],
];

/**
 * Macro depth of field.
 *
 * focalLength here is the *focus range*, not a lens focal length — smaller is
 * shallower. It had been pushed to 0.30-0.45, which is effectively no depth of
 * field at all, and the per-second analysis duly reported that this scene "has
 * infinite depth of field with all elements in sharp focus" against a reference
 * whose frame edges fall away.
 *
 * That was self-inflicted: an earlier pass widened the range because narrow
 * focus was costing edge-detail score, and the metric improved while the image
 * got worse. The fault was never the effect, it was the focus PLANE — targeting
 * a fixed world point that the subject moved away from. With focus tracking the
 * subject per shot the range can come back down to something photographic.
 *
 * bokehScale is a pixel quantity so it scales with RES; bloom stays minimal
 * because it over-saturates the badge blue and eats thin glyph strokes.
 */
/**
 * Dappled pools of light and shade — an in-scene MULTIPLY plane.
 *
 * Third architecture, and the one whose semantics cannot surprise: after the
 * projected gobo (spotLight.map never sampled), the shadow cucoloris (spot
 * shadows erase the light; plane never entered the directional's map), and a
 * post-chain TextureEffect (non-monotonic response to opacity under pass
 * merging), the pattern is now a transparent plane hovering between camera
 * and set with fixed-function MultiplyBlending. White is a no-op; cool-dark
 * and warm-dark pools darken and tint whatever is behind them along the view
 * ray, so the pools cross caps, wall and shadows together and drift with the
 * texture offset. This is what the reference's dapple measurably is at this
 * resolution: soft large-scale luminance variation carrying warm/cool tint —
 * verified as the saturation the whites carry (A 0.20 vs our 0.05), the p5
 * shadow band (A ~110 vs our ~180) and the lockup corner falloff.
 */
/**
 * `fine` builds the MACRO variant, and it exists because one texture provably
 * cannot serve both framings.
 *
 * At the wide repeat of 2.4 a single pool spans the frame, so the grade is set
 * by WHICH pool lands there — that is what every wide shot's exposure was
 * solved against, and why the per-shot base offsets exist. At a macro repeat
 * the frame averages dozens of pools instead and converges on the texture's
 * MEAN, which no offset can move: sweeping shot 3's offset across the full
 * range topped out at luma 0.732 against a 0.775 target, at every repeat
 * tried. Those two statistics of the same image cannot be set independently,
 * so the macro beats get their own texture with the same pool structure at a
 * smaller scale and lighter alphas, tuned so its mean matches what the wide
 * texture delivers by placement.
 */
function dappleTexture(fine = false, gain = 1): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const x = c.getContext('2d')!;
  // The whole field is biased cool — the reference's per-second rb varies
  // (-6..-22) but NEVER goes warm; a neutral base made frame tint a lottery
  // decided by whichever pool drifted over the view (measured +24 one round,
  // -55 another).
  /**
   * Base is WHITE, and that is forced by the blend rather than a taste call.
   *
   * Under MultiplyBlending white is the identity and there is no value above
   * it: every pool drawn onto this texture can only ever DARKEN. A "balanced"
   * layer of light and dark pools is therefore not balanced at all — the light
   * ones do nothing whatsoever, and the mean can only fall as pattern is
   * added. That is what happened when the macro shots were given a finer
   * repeat: at 2.4 a single pool spans the frame and its centre sets the
   * exposure, while at 6.2 the frame averages dozens and converges on the
   * texture's own mean. Shot 3 fell to luma 0.692 against the reference's
   * 0.775, and no base offset recovered it — the sweep topped out at 0.728,
   * because at a high repeat every offset averages the same pools.
   *
   * Starting from white buys back the headroom the old #f0f3f9 base was
   * spending on a flat global tint. The cool cast it was providing is not
   * lost: it comes from the pools themselves, which is where a tint that
   * varies across the frame has to come from anyway.
   */
  /*
   * The WIDE texture keeps its original cool base. Only the fine one starts
   * from white, and only because it needs the headroom: its exposure is its
   * own mean, so every pool it carries has to be paid for out of the base.
   * The wide texture's exposure comes from pool placement instead, and the
   * three shots that use it were graded against this exact base — moving it
   * to white took them +0.031, +0.038 and +0.013 bright in one step.
   */
  x.fillStyle = fine ? '#ffffff' : '#f0f3f9';
  x.fillRect(0, 0, 1024, 1024);
  const r = rng(20260802);
  const pool = (
    fill: [number, number, number],
    count: number,
    alpha: number,
    rmin = 150,
    rmax = 450,
  ) => {
    for (let i = 0; i < count; i++) {
      const px = r() * 1024;
      const py = r() * 1024;
      const rad = rmin + r() * (rmax - rmin);
      const g = x.createRadialGradient(px, py, rad * 0.12, px, py, rad);
      g.addColorStop(0, `rgba(${fill[0]},${fill[1]},${fill[2]},${alpha})`);
      g.addColorStop(1, `rgba(${fill[0]},${fill[1]},${fill[2]},0)`);
      x.fillStyle = g;
      x.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }
  };
  // Cool pools softened from (178,190,228). MultiplyBlending scales channels,
  // so the wall's HUE is set here and nothing downstream can correct it — no
  // amount of exposure or emissive lift changes the ratio. Measured at f300 the
  // lockup ran rb -51.6 against the reference's -13.5; that entire error lives
  // in this constant.
  if (fine) {
    // Same anatomy, smaller and weaker. Alphas are set by the mean rather than
    // by eye: at a macro repeat the frame's exposure IS this texture's mean.
    // `gain` is a per-shot depth of shade. Shots 3 and 4 average this same
    // texture but settle at different exposures in the reference (0.775 and
    // 0.726), and at a macro repeat the offset cannot separate them — the
    // frame converges on the mean either way. So the mean itself is what
    // varies per shot.
    pool([188, 196, 222], 34, Math.min(0.95, 0.30 * gain), 55, 210); // cool shade
    pool([242, 236, 222], 14, Math.min(0.95, 0.14 * gain), 45, 170); // warm accents
    pool([182, 190, 216], 46, Math.min(0.95, 0.11 * gain), 18, 70); // leaf detail
    const tf = new THREE.CanvasTexture(c);
    tf.colorSpace = THREE.SRGBColorSpace;
    tf.wrapS = tf.wrapT = THREE.RepeatWrapping;
    return tf;
  }
  pool([188, 196, 222], 18, 0.7); // cool shade
  pool([242, 236, 222], 7, 0.3); // warm accents — weak: a warm pool drifting over a macro view must never flip the frame warm
  /**
   * FOLIAGE — a second, much finer scale on top of the pools.
   *
   * Twenty-five soft blobs 150-450 px across, on a texture repeating 2.4
   * times, is roughly one pool per screen. At that frequency there is no
   * pattern to see: it reads as a highlight sliding across the set, which is
   * exactly how it was described against the reference's dappled light.
   * Foliage is not one scale — it is big branch masses carrying small leaf
   * gaps, and it is the small gaps that make it legible as leaves.
   *
   * So a fine layer goes over the coarse one, in matched pairs: shade at the
   * same cool hue as the pools, and BRIGHT gaps, which under MultiplyBlending
   * approach white and therefore approach a no-op — light coming through the
   * canopy. They are paired deliberately so mean luminance lands back where it
   * was: the coarse pools carry the grade (wall hue, the p5 shadow band, the
   * lockup falloff), and none of that may move to buy a pattern.
   */
  // Only the shade layer is real. The bright "gaps" that used to sit here were
  // pure white, i.e. the multiply identity, and drew nothing — the gaps are
  // simply where no leaf pool lands.
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/**
 * Only shot 3 goes fine. It is the beat whose light was called out as a plain
 * sliding highlight against the reference's dapple, and at its macro framing
 * one wide pool spans the frame so there is no pattern to see.
 *
 * Shot 4 was tried on the macro texture and put back. Its reference sits at
 * luma 0.726, well below every other beat, and the wide texture already
 * delivered that by pool PLACEMENT — which is exactly the lever a macro repeat
 * destroys. Driven off the fine texture's mean instead it stalled at 0.754
 * against the alpha clamp and needed a gain near 7 to come down, i.e. pools so
 * opaque they stop being pools. Shot 4's light was never the complaint.
 */
const DAPPLE_REPEAT = [2.4, 2.4, 4.4, 2.4, 2.4];
const DAPPLE_GAIN = [1, 1, 1.43, 1, 1];

export const DapplePlane: React.FC = () => {
  const frame = useCurrentFrame();
  const si = shotIndex(frame);
  const wide = useMemo(() => dappleTexture(false), []);
  const fine3 = useMemo(() => dappleTexture(true, DAPPLE_GAIN[2]), []);
  const map = si === 2 ? fine3 : wide;
  /**
   * PATTERN SCALE IS PER SHOT, because the framing is.
   *
   * repeat sat at 2.4 for all five shots while the framing ranges from a wide
   * lockup to a macro hero. The plane is a fixed 44 units hanging between
   * camera and set, so a macro beat magnifies the same pools until roughly one
   * of them covers the frame — at which point there is no pattern left to
   * read, only a bright side and a dark side sliding across. That is exactly
   * how shot 3's light was described against the reference's: a plain sliding
   * highlight rather than dapple. The reference carries visible light and
   * shade ACROSS THE GOLD PLATE ITSELF at that framing; ours lit it flat.
   *
   * So the macro beats repeat far more often, which holds the pattern at
   * roughly a constant angular size across the film. The drift is scaled by
   * the same ratio: offset is in UV, so at a higher repeat a given offset rate
   * moves the pattern proportionally less across the screen, and without this
   * the macro shots would slow to a crawl relative to the wides.
   */
  const rep = DAPPLE_REPEAT[si];
  map.repeat.set(rep, rep);
  // Drift is a per-beat quantity: the macro seconds and the lockup's arrival
  // sweep visibly (the 0.00042 constant measured 6x under the reference at
  // t=8.5), but the reference's HOLD is nearly still (0.23 mean delta vs our
  // 0.57 when the fast drift ran flat) — so the pools coast to a drift after
  // the settle.
  /* NOT a free knob. Halving this to cut measured churn moved which pools sit
     over the composition at any given frame — and since the plane is a
     MULTIPLY, the lockup's shading and tint are a function of exactly that.
     The result was 17.9% of the lockup's pixels blown against the reference's
     0.04%, with every macro shot drifting bright alongside. The drift rate is
     part of the grade, not just a motion parameter. */
  const rate = interpolate(frame, [280, 330], [0.00034, 0.00009], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const drift = frame <= 280 ? frame * 0.00034 : 280 * 0.00034 + (frame - 280) * rate;
  /**
   * PER-SHOT BASE OFFSET.
   *
   * The drift rate is not a free motion knob. This is a MULTIPLY plane, so
   * which pools sit over the composition at a given frame IS the grade — every
   * shot's exposure was solved against whatever the old rate happened to put
   * there. Slowing the drift to stop the swimming moved all five shots onto
   * different pools: first the lockup blew out at 32%, then correcting for the
   * lockup alone dragged the macro shots down to luma 0.65 against 0.78.
   *
   * A single base cannot satisfy five shots at once. Each shot gets the offset
   * that lands it on the pools it was tuned against at its own midpoint —
   * old_drift(mid) - new_drift(mid) — so within a shot the pattern drifts five
   * times slower, and the repositioning between shots happens on a hard cut
   * where nothing can see it.
   */
  const DAPPLE_BASE = [0.0435, 0.1442, 0.2353, 0.3006, 0.4024];
  const base = DAPPLE_BASE[si];
  const k = rep / 2.4;                       // hold apparent drift speed constant
  map.offset.set((0.05 + base + drift) * k, (0.08 + (base + drift) * 0.65) * k);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 1.6, 0]} renderOrder={5}>
      <planeGeometry args={[44, 44]} />
      <meshBasicMaterial map={map} transparent blending={THREE.MultiplyBlending} depthWrite={false} />
    </mesh>
  );
};

const Effects: React.FC = () => {
  const frame = useCurrentFrame();
  const ease = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
  // The lockup is a long-lens wide sitting ~16 units out; the same range that
  // reads as shallow up close would soften the plates themselves there.
  // Tightened after verification: the macro beats measured "much wider depth
  // of field" than the reference (eyewitness, sec 1), and the lockup measured
  // SHARPER than the reference's soft wide (region_sharpness, sec 12:
  // A lap_var 0.91 vs B 3.06).
  /**
   * PER-SHOT focus range, calibrated against the reference's own centre-of-
   * frame Laplacian variance rather than a single number.
   *
   * The reference runs 158-552 across the film; an earlier tuning pass aimed at
   * 280 because that happened to be the value measured in one second, and left
   * every other beat soft. Shot 2 needs by far the widest range — its three
   * capability cards are spread 1.9 units in depth and a range that holds the
   * middle one blurs the outer two (measured 77 against the reference's 469).
   * The lockup needs a deep range too: at 16 units out the reference's tile
   * wall is crisp corner to corner apart from a slight edge falloff.
   */
  /**
   * Widened across every macro shot. Measured Laplacian energy per shot,
   * ours vs the reference (720x900, x1e-4): S1 28.7/67.3, S2 14.0/71.4,
   * S3 15.8/50.2, S4 21.2/79.5, S5 57.6/58.7. The lockup — the one shot with
   * a deep range — is the only one that matches; every shot running a narrow
   * range is 2.3x to 5.1x softer than the reference.
   *
   * This is NOT the pass-13 mistake repeating. That pass widened the range to
   * chase edge detail while the focus PLANE was still parked on the tile
   * surface, so the win came from accidentally catching the subject. The plane
   * now tracks the subject per shot (FOCUS above), so widening keeps the hero
   * sharp and hands the surrounding set back its detail, which is what the
   * reference has: shallow, but shallow around a sharp subject.
   */
  /**
   * Shot 4's range went 0.90 -> 3.20 on measurement, not taste. It was the
   * softest shot in the film against the sharpest shot in the reference
   * (51.9 against 79.5) — and the reference's shot 4 is its most detailed
   * frame, so a deeper range there is what the target actually has. Stepped
   * and re-measured: 0.90 -> 51.9, 1.90 -> 61.1, 3.20 -> 64.8, with the
   * background cards and the foreground PSP chip still visibly out of focus
   * at 3.20. The remaining gap to 79.5 is set content, not blur.
   */
  const FOCAL = [0.38, 2.20, 0.75, 3.20, 0.45];
  const focalLength = frame < 255
    ? FOCAL[shotIndex(frame)]
    : interpolate(frame, [255, 300], [FOCAL[3], FOCAL[4]], ease);
  // Blur circle tightened with the range: at 2.8 the out-of-focus set was a
  // wash rather than a soft background, which is the other half of the
  // sharpness deficit above.
  const bokehScale = interpolate(frame, [255, 300], [2.2, 2.6], ease) * RES;
  const focus = FOCUS[shotIndex(frame)];
  // Grade stage. NOTE: `gl.toneMappingExposure` on <ThreeCanvas> is a NO-OP once
  // EffectComposer owns the render — 0.92, 0.72 and 0.30 all produced
  // byte-identical frames (md5 fa16ee95…). Exposure/contrast therefore has to be
  // driven here, in the composer, or it silently does nothing.
  //
  // Measured against the target at 720x900:
  //   macro beats  repro saturation 7.6 vs target 17  -> boost
  //   final lockup repro 138..240 vs target 174..211  -> reduce contrast
  const satBoost = interpolate(frame, [250, 300], [SAT_MACRO, SAT_LOCKUP], ease);
  const contrast = interpolate(frame, [250, 300], [CONTRAST_MACRO, CONTRAST_LOCKUP], ease);
  /**
   * Shot 4 runs a stop hotter than the rest.
   *
   * It is the one beat that measures uniformly dark, and it is dark everywhere
   * rather than only under the hero — at t=7.6 the reference's CORNERS sit at
   * 207.9 against our 170.0, and its centre at 110.9 against our 87.9. Both
   * accepted lighting findings in the pass-14 run point here ("corners nearly
   * as bright as the centre", "uniform illumination with no vignette"), and
   * both are really describing a frame that is 35 luma low overall, not a
   * vignette problem. Shots 1-3 measure correctly (f45 p5 101 against 97), so
   * this is a per-shot correction rather than a global one.
   */
  const brightness =
    interpolate(frame, [250, 300], [BRIGHT_MACRO, BRIGHT_LOCKUP], ease) +
    // Per-shot exposure trims, each measured as mean frame luma against the
    // reference over that shot's frames: S3 ran 0.741 against 0.775 once the
    // macro brightness came down for S1/S2, so it takes the lift back locally
    // rather than dragging the shots that now match.
    (shotIndex(frame) === 3 ? 0.19 : 0) +
    (shotIndex(frame) === 2 ? 0.035 : 0) +
    /**
     * Assemble lift. The lockup's dapple base is solved for where the camera
     * sits at f300; during the assemble it sits somewhere else entirely, under
     * different pools, and the beat measured 0.083 luma dark against the
     * reference (0.609 against 0.692) while the hold that follows matched to
     * within 0.008. The reference's reveal is bright high-key throughout —
     * ours arrived as dark slate. Decays to nothing by the time the hold's own
     * grade has taken over.
     */
    (shotIndex(frame) === 4
      ? interpolate(frame, [243, 297], [0.085, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
      : 0);
  /**
   * Shot 4 blows its highlights and the exposure lift is what does it.
   *
   * Measured over the shot: 4.164% of pixels above luma 0.99 against the
   * reference's 0.026% — 160x — while its MEAN luma is simultaneously LOW
   * (0.708 vs 0.728). A frame that is dark on average and railed at the top is
   * over-contrasted, not over-exposed: the pass-14 lift raised a genuinely
   * dark frame by pushing brightness through a contrast of 0.24, which railed
   * the keycap speculars before it moved the midtones. Cutting contrast on
   * this shot alone pulls the highlights off the rail; the brightness above
   * carries the lift the shot actually needed.
   */
  const contrastShot = contrast - (shotIndex(frame) === 3 ? 0.26 : 0);
  return (
    <EffectComposer enableNormalPass={false} multisampling={8}>
      {/* N8AO REMOVED — it was inert, and this chain can only carry ONE
          depth-dependent effect.
          "Lacking realistic ambient occlusion" was once the only finding present
          in all fifteen seconds, and an N8AO pass has sat here ever since. It
          was never rendering. Proven by controlled render at f225: intensity
          2.4, 3.8 and 6.0 all produce the identical frame (p5 35, p50 172, dark
          34.4%), and DELETING the effect entirely produces that same frame.
          enableNormalPass makes no difference.
          What does change it is ORDER. Put N8AO first and it starts
          contributing (dark 34.4% -> 38.4%) — but DepthOfField immediately
          reverts to blurring the whole frame, f45 centre variance dropping from
          479 to 33, which is the pass-13 fault returning. Only the first
          depth-dependent effect in the composer gets a usable buffer, so this
          is a choice, not a bug to tune around: DOF is worth ~450 centre
          variance, the AO was worth 4 percentage points of dark area.
          Contact darkening now comes from the shadow map instead, which is
          real geometry rather than a screen-space approximation. Leaving a dead
          effect in the chain is what let six passes believe AO was happening. */}
      <DepthOfField target={focus} focalLength={focalLength} bokehScale={bokehScale} height={Math.round(720 * RES)} />
      <Bloom intensity={0.025} luminanceThreshold={0.985} luminanceSmoothing={0.25} mipmapBlur />
      {/* Ramped for the lockup: its corners measured 11-13% BRIGHTER than
          centre against the reference's 1-7% (fog whitening the frame edges).
          The reference's falloff there is dappled light pooling; until the gobo
          reads, a measured vignette carries that signature. */}
      {/* Macro darkness cut 0.16 -> 0.05. Measured corner-to-centre falloff
          against the reference: t=0.5 ours 12.57% vs 1.66%, t=2.5 ours 10.72%
          vs 5.61% — the opening shots carried a vignette the reference simply
          does not have. (The model claimed the opposite in second 0, "reference
          has darker corners"; the measurement vetoed it and revealed the error
          ran the other way.) The lockup value is left alone: it measures within
          2pp there. */}
      {/* Macro 0.05 stands — measured falloff at t=0.5 was ours 12.57% against
          the reference's 1.66%, and the cut fixed it. The LOCKUP end overshot:
          pass 13 came back with "a very weak vignette with bright corners"
          (s08) and "frame edges evenly lit with no vignette" (s11), where pass
          12's complaint had been the opposite. 0.24 -> 0.34 puts it back
          without touching the macro. */}
      <Vignette eskil={false} offset={0.28} darkness={interpolate(frame, [255, 300], [0.05, 0.34], ease)} />
      <HueSaturation saturation={satBoost} />
      <BrightnessContrast brightness={brightness} contrast={contrastShot} />
    </EffectComposer>
  );
};

/**
 * Distance haze, retuned per beat. A fixed 5.5-17 range is right for the macro
 * shots but the final lockup sits ~14 units out, where that range fogs the
 * whole composition to flat white — the range has to travel with the camera.
 */
const FogRig: React.FC = () => {
  const frame = useCurrentFrame();
  const ease = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
  // The macro camera orbits ~5.1 units from the hero, so a 5.0 near plane put
  // the SUBJECT at fog onset: everything from the hero outward was mixed toward
  // #eef2f8 (Y~241), which measured as saturation 7.6 against the target's 17 —
  // the "behind milk" look. Start the haze past the hero and let it fall off
  // over a longer run so the far dressing still recedes.
  // Lockup near pushed past the subject (camera sits ~16.8 units out): at
  // near=13.5 the plates themselves took ~10% fog, which is what washed the
  // dark Recurly wordmark to p01≈96 against the reference's true darks (p01
  // 4-9) and brightened the frame corners. Far raised so the remaining haze
  // whitens the edges less.
  const near = interpolate(frame, [250, 300], [9.5, 17.5], ease);
  const far = interpolate(frame, [250, 300], [30, 58], ease);
  return <fog attach="fog" args={['#f1f2f3', near, far]} />;
};

/**
 * Base plate so the seams between tiles never show background through. It sits
 * just under the tile slabs — the tiles are 0.42 deep, so the old -0.02 plate
 * would have cut straight through them.
 */
const Underplate: React.FC = () => (
  <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.40, 0]} receiveShadow>
    <planeGeometry args={[40, 40]} />
    <meshStandardMaterial color="#c9c8c4" roughness={0.9} metalness={0} />
  </mesh>
);

export const RecurlyHyperswitch: React.FC = () => {
  const { width, height } = useVideoConfig();
  return (
    <ThreeCanvas
      width={width}
      height={height}
      camera={{ position: [1.35, 3.3, 3.65], fov: 34, near: 0.1, far: 100 }}
      shadows
      style={{ backgroundColor: C.bg }}
      gl={{ toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.785, antialias: true }}
    >
      <FogRig />
      <CameraRig />
      <Lights />
      <Underplate />
      {/* CloudOverlay removed: it was a flat unlit decal on the floor plane,
          which cannot dapple anything it does not lie on and now z-fights the
          raised tiles. GoboKey projects the same pattern as real light. */}
      <Timeline />
      <DapplePlane />
      <Effects />
    </ThreeCanvas>
  );
};
