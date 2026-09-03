"""items.py — each item's own rotation over time, with the camera removed.

Groups of tracks a planar camera cannot explain are rectified back into the
wall's coordinates through the inverse homography, and a similarity is fit
between each group's frame-0 shape and its rectified shape per frame. What
comes out is that item's own rotation in degrees, free of the camera.

Feed this a render with the DAPPLE PLANE DISABLED. The dapple is a moving
MultiplyBlending pattern sliding across static geometry, and a point tracker
follows a moving brightness gradient: with it enabled our shot 3 collapsed to
a single 1003-track blob and nothing could be separated at all. Measured both
ways the plane costs 12.22 px of median residual against 8.42 without it, and
113 px at the 90th percentile against 31 — the tail is almost entirely the
dapple. It is a measurement artefact, not scene geometry.
"""
import sys, os
import numpy as np
from scipy.ndimage import label
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import planar

GRID_H, GRID_W = 38, 30            # step=16 over 640x512


def similarity(src, dst):
    ma, mb = src.mean(0), dst.mean(0)
    A, B = src - ma, dst - mb
    U, S, Vt = np.linalg.svd(A.T @ B)
    d = np.sign(np.linalg.det(Vt.T @ U.T))
    R = Vt.T @ np.diag([1, d]) @ U.T
    s = (S * [1, d]).sum() / max((A ** 2).sum(), 1e-9)
    return np.degrees(np.arctan2(R[1, 0], R[0, 0])), s


def analyse(label_, path, s, e, thr=8.0, min_pts=25):
    vid = planar.frames(path, s, e)
    tr, vi = planar.track(vid)
    T, N, _ = tr.shape
    p0 = tr[0]
    Hs, res = [], np.zeros((T, N))
    for t in range(T):
        ok = vi[t] > 0.5
        if ok.sum() < 30:
            Hs.append(None); continue
        Hm, err, _ = planar.homography(p0[ok], tr[t][ok])
        res[t, ok] = err
        Hs.append(Hm)
    peak = res.max(0)
    lab, n = label((peak > thr).reshape(GRID_H, GRID_W))
    print(f"\n=== {label_} ===")
    rows = []
    for k in range(1, n + 1):
        idx = np.where((lab == k).ravel())[0]
        if len(idx) < min_pts:
            continue
        ang = np.full(T, np.nan)
        for t in range(T):
            if Hs[t] is None:
                continue
            ok = vi[t, idx] > 0.5
            if ok.sum() < 12:
                continue
            j = idx[ok]
            q = np.c_[tr[t, j], np.ones(ok.sum())] @ np.linalg.inv(Hs[t]).T
            q = q[:, :2] / np.where(np.abs(q[:, 2:]) < 1e-9, 1e-9, q[:, 2:])
            ang[t], _ = similarity(p0[j], q)
        v = ang[~np.isnan(ang)]
        if len(v) < 8:
            continue
        rest = np.median(v[-max(3, len(v) // 6):])
        crest = v[np.argmax(np.abs(v - rest))]
        cy, cx = np.array(np.unravel_index(idx, (GRID_H, GRID_W))).mean(1)
        rows.append((len(idx), cx * 16, cy * 16, rest, crest, abs(crest - rest)))
    rows.sort(key=lambda r: -r[0])
    print(f"  {len(rows)} resolvable items (of {n} candidate regions)")
    print("   pts   at(x,y)      rest    crest    swing")
    for r in rows[:8]:
        print(f"  {r[0]:4d}  ({r[1]:4.0f},{r[2]:4.0f})  {r[3]:+6.2f}  {r[4]:+6.2f}  {r[5]:6.2f}deg")
    return rows
