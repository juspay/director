# measure — motion measurement for the reproduction

Run from `repro/`: `python3 measure/run_items.py`

- `planar.py` — dense tracking (CoTracker3) + a HOMOGRAPHY camera. The set is a
  plane, so a homography is its exact model and whatever it cannot explain is
  the signal. A 2D similarity is not sufficient and reports 100% unexplained in
  *both* films — a statement about the model, not the footage.
- `items.py` — per-item rotation curves, camera removed.

## Two rules, both learned the hard way

**Measure a render with the DAPPLE PLANE DISABLED.** It is a moving
MultiplyBlending pattern sliding over static geometry, and a point tracker
follows a moving brightness gradient. Measured both ways on shot 3:

| | reference | dapple on | dapple off |
|---|---|---|---|
| median residual | 6.81 px | 12.22 px | 8.42 px |
| 90th percentile | 30.99 px | 113.29 px | 30.95 px |
| items resolved | 3 | 2 | 5 |

The tail is almost entirely the dapple, and with it on our shot 3 collapsed to
a single 1003-track blob that no clustering could separate. Every conclusion
drawn about our set being "3.6x less planar than the reference" came from
this, and it was the instrument.

**This lives in the repo, not in a scratchpad.** The first version of this
stack was written into a session temp directory and deleted by cleanup, taking
the validated tooling with it.

## Hypotheses tested and rejected

Both were tested by rendering shot 3 three ways and measuring:

- *Cards standing proud / tile relief.* Flattening did not reduce residual.
  NOTE: that test ran with the dapple enabled, so it was measuring dapple
  corruption. The result is void and the question is open.
- *Specular highlights as non-rigid features.* Forcing every material matte
  made residual WORSE (11.11 vs 7.97) — it removes trackable detail.
- *Camera too close / lens too wide.* Distance x1.8 at matched framing
  (fov 38 -> 21.7) also made it worse (11.81), on fewer features.
