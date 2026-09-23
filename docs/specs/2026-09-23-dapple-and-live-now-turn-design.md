# Dapple Recovery and Live Now Turn

**Date:** 2026-09-23  
**Branch:** `feat/hyperswitch-recurly-repro`  
**Status:** Approved in chat; awaiting written-spec review before implementation planning

## Intent

Repair the final Recurly × Hyperswitch reconstruction without repeating the session's pattern of changing code from an unverified model description.

Two defects remain in scope:

1. A known plate-face dapple fix was made in the working tree on 4 September, accidentally discarded by a diagnostic `git checkout`, and then described—but not included—in commit `6c767cd`.
2. The Live Now pill still reads as a scale/pop rather than a turn in depth. Five variants kept the same underlying one-axis motion model and failed blind verification.

Success means restoring and measuring the known dapple behavior first, then solving the pill from its projected geometry, rebuilding the four final videos, and updating the comparison artifact with current measurements only.

## Constraints

- Never tune exposure from PNG stills alone. A full-resolution PNG still measured 8.6 luma darker than an encoded master rendered from the same code. Final grading must use encoded video.
- Never use one Gemini pass, or three repeated runs inside one pass, as acceptance evidence. Two independently launched passes must agree.
- Change one independent variable at a time. Dapple recovery and pill motion land as separate commits.
- Preserve the current white-grey pill body. The previous blue-body interpretation was disproved by the reference frames.
- Preserve all existing untracked evidence files. Do not push without explicit authorization.
- Measure the production output at 720×900 for comparison with the reference, while rendering from the production 2160×2700 composition.

## Dapple Recovery

### Root cause

The transcript and repository history establish this exact sequence:

- `L4002`: `DapplePlane` changed from `renderOrder={5}` to `renderOrder={30}`.
- `L4027`: shot-3 dapple gain changed from `1.43` to `0.80` after calibration.
- `L4031`: a diagnostic render commented out `<DapplePlane />`, rendered a dapple-free master, then ran `git checkout -- RecurlyHyperswitch.tsx` to restore the file. This also discarded both uncommitted fixes.
- `L4043`: commit `6c767cd` was created with a message describing both fixes, but its diff only added `repro/measure/run_compare.py`.

The live source therefore still contains `renderOrder={5}` and `DAPPLE_GAIN = [1, 1, 1.43, 1, 1]`. Every later video, including the current final deliverables, was rendered from that state.

### Design

1. Add an invariant check that asserts the production source has:
   - `DapplePlane` after the Keycap face and dome in render order (`30 > 20`), and
   - shot-3 gain `0.80`.
2. Run it before the code change and record the expected failure.
3. Restore only those two production values.
4. Render the relevant shot to encoded video and verify that dapple variation is visible on the gold plate face rather than being overdrawn by the Keycap.
5. Render an encoded full-film calibration master.
6. Measure `YAVG`, `YLOW`, and `YHIGH` at the established 12 timestamps against the reference.
7. Re-solve `BRIGHT_MACRO` and `BRIGHT_LOCKUP` on encoded masters, one variable per iteration. Stop when mean `YAVG` error and per-shot errors no longer improve without worsening the highlight/shadow shape.

### Acceptance

- The invariant check passes.
- Encoded A/B evidence shows the plate face carries the moving dapple.
- The final encoded master has a documented 12-point luma table and no exposure regression against the previous shipped master.
- TypeScript validation and the existing project checks pass.

## Live Now Turn

### Root cause hypothesis

The current pill rotates only about its local X axis:

```tsx
rotation={[a, itemTurn('s5live', frame), 0]}
```

`itemTurn('s5live')` contributes at most a transient surface-normal turn and settles to zero; it is not fitted to the reference flip. A pure X-axis pitch changes projected height while preserving projected width. That matches the measured reconstruction: height grows from 26 to 79 px while width stays near 190 px.

The reference changes both dimensions in opposite directions over the corresponding interval: width narrows from 341 to 269 px as height grows from 51 to 75 px. A rigid object needs a compound-axis turn—or a camera-relative depth change—to produce that signature. Repeated changes to easing, face visibility, lift, back-face color and body color could not repair the missing geometric degree of freedom.

### Instrument correction

The raw width history includes the shot-5 camera pullback, so raw pixels alone cannot tell how much narrowing belongs to the pill. The measurement must normalize the pill against a static, co-visible brand plate in each frame:

- pill width / brand-plate width,
- pill height / brand-plate height,
- pill center relative to the same plate,
- the raw values retained for audit.

The instrument must report whether the reference's normalized width still decreases while normalized height increases. This result selects the motion model before production code changes.

### Candidate models

#### A. Compound-axis rigid turn — recommended

Drive the pill with the current pitch plus a fitted yaw around its own center. Fit pitch, yaw, timing and lift to the normalized reference silhouette. This retains a real rigid-body transform and directly supplies the missing width change.

#### B. Pitch plus camera/depth motion

Use this only if normalized width is approximately stable and the raw width decrease tracks the brand plate. In that case the camera explains the horizontal change, and pill-specific yaw would overfit it.

#### C. Animated width scale — rejected control

A width scale can fit the silhouette but is not a rigid turn. Use it only as a diagnostic control to prove the instrument responds to the expected signature; do not ship it unless both physical models are disproved and the user explicitly accepts a non-rigid illusion.

### Test-first implementation

1. Upgrade the silhouette instrument before changing production motion.
2. Render the current implementation and record the failing baseline:
   - normalized width direction does not match the reference, or
   - the fitted residual exceeds the threshold established from reference sampling.
3. Fit model A or B using throwaway calibration parameters outside production source.
4. Only after one model wins, add a pure turn-pose function with unit tests for start, edge-on, open and settled frames.
5. Integrate the selected pose into `Timeline.tsx` as the smallest production change.
6. Render an encoded pill clip and re-run the silhouette instrument.
7. Run two independent Gemini passes; each pass may repeat internally, but acceptance requires both passes to classify the motion as rotation in depth rather than scale, pop, squash or slot opening.

### Acceptance

- The normalized silhouette moves in the reference's measured directions.
- The reconstruction's normalized width/height trajectory is materially closer to the reference than the current implementation, with the exact table retained.
- Two independently launched Gemini passes identify the reconstruction as a rotation in depth.
- The pill body remains white-grey and the face remains attached through the turn.
- The settled lockup framing and final-hold motion do not regress.

## Deliverables

After both fixes pass independently:

1. Render the corrected silent 2160×2700 master.
2. Build and verify:
   - 2160×2700 master,
   - 1080×1350 delivery cut,
   - 720×900 reference-matched cut,
   - 1072×670 reference-vs-reconstruction A/B reel.
3. Verify all four for codec, resolution, duration and audio.
4. Update the **Live Now Teardown** artifact with the new dapple, grade and flip measurements at the top; move superseded claims below its historical boundary.
5. Publish the separate **Live Now Rebuild Ledger** artifact with the verified full-session recap.

## Failure handling

- If dapple recovery changes exposure non-linearly, keep the restored render-order fix and re-solve grade from encoded masters; do not revert to the overdrawn state to preserve old luma numbers.
- If normalized reference width does not shrink, reject the yaw hypothesis and use model B.
- If three fitted motion hypotheses fail the silhouette test, stop and revisit the scene architecture rather than layering another tweak.
- If silhouette passes but Gemini does not, inspect visual context and occlusion in the rendered frames before changing motion again.
- If the full master and 720×900 derivative disagree materially, treat encoding/downscaling as a measured stage and calibrate the published 720×900 file, while retaining the master measurements in the report.
