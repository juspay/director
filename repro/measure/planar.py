"""planar.py — how much of a shot a PLANAR camera can account for.

Why this exists at all: every earlier metric on this film reduced a frame to
ONE transform (image straightness, phase correlation, path projection). A
single transform cannot represent one card turning while the wall behind it
holds still, so those metrics were blind to item motion by construction and
attributed all of it to the camera.

The set is a flat wall of tiles, and a HOMOGRAPHY is the exact model for a
plane under any camera motion. So if nothing on that wall stands off it or
moves independently, a homography must explain every track to within noise,
and whatever it cannot explain is the signal. A 2D SIMILARITY is NOT good
enough and was tried first: it cannot represent a 3D camera move at all, and
duly reported 100% of tracks "unexplained" in both films — a statement about
the model, not either film.

Lives in the repo on purpose. The first version of this stack was written into
a session scratchpad and was deleted by temp cleanup, taking the validated
tooling with it.
"""
import subprocess
import numpy as np
import torch

W, H = 512, 640


def frames(path, s, e, w=W, h=H):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path,
         "-vf", f"select='between(n\\,{s}\\,{e})',scale={w}:{h}",
         "-vsync", "0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True).stdout
    n = len(raw) // (w * h * 3)
    if n == 0:
        raise RuntimeError(f"no frames decoded from {path} [{s}-{e}]")
    return np.frombuffer(raw, np.uint8)[:n * w * h * 3].reshape(n, h, w, 3)


def track(vid, step=16, device="mps"):
    """CoTracker3 on a dense grid seeded at frame 0.

    Chunked at 2000 queries: MPS overflows its command buffer somewhere above
    ~8000 and fails the whole call rather than degrading.
    """
    model = torch.hub.load("facebookresearch/co-tracker", "cotracker3_offline").to(device).eval()
    T, h, w, _ = vid.shape
    v = torch.tensor(vid).permute(0, 3, 1, 2)[None].float().to(device)
    ys, xs = np.mgrid[step:h - step:step, step:w - step:step]
    q = torch.tensor(np.stack([np.zeros(xs.size), xs.ravel(), ys.ravel()], 1),
                     dtype=torch.float32, device=device)[None]
    out, vis = [], []
    for c in range(0, q.shape[1], 2000):
        with torch.no_grad():
            tk, vs = model(v, queries=q[:, c:c + 2000])
        out.append(tk[0].cpu().numpy())
        vis.append(vs[0].cpu().numpy())
    return np.concatenate(out, 1), np.concatenate(vis, 1)


def _norm(p):
    """Hartley normalisation — the DLT is badly conditioned in raw pixels."""
    m = p.mean(0)
    d = np.sqrt(((p - m) ** 2).sum(1)).mean() or 1
    s = np.sqrt(2) / d
    T = np.array([[s, 0, -s * m[0]], [0, s, -s * m[1]], [0, 0, 1]])
    return T, np.c_[p, np.ones(len(p))] @ T.T


def homography(src, dst, iters=6):
    """Robust plane-to-plane fit with iterative outlier rejection."""
    keep = np.ones(len(src), bool)
    Hm = np.eye(3)
    for _ in range(iters):
        if keep.sum() < 12:
            break
        Ts, a = _norm(src[keep])
        Td, b = _norm(dst[keep])
        A = []
        for (x, y, _), (u, v, _) in zip(a, b):
            A.append([-x, -y, -1, 0, 0, 0, u * x, u * y, u])
            A.append([0, 0, 0, -x, -y, -1, v * x, v * y, v])
        _, _, Vt = np.linalg.svd(np.array(A))
        Hm = np.linalg.inv(Td) @ Vt[-1].reshape(3, 3) @ Ts
        p = np.c_[src, np.ones(len(src))] @ Hm.T
        p = p[:, :2] / np.where(np.abs(p[:, 2:]) < 1e-9, 1e-9, p[:, 2:])
        err = np.linalg.norm(dst - p, axis=1)
        keep = err < max(1.5, 2.5 * np.median(err))
    p = np.c_[src, np.ones(len(src))] @ Hm.T
    p = p[:, :2] / np.where(np.abs(p[:, 2:]) < 1e-9, 1e-9, p[:, 2:])
    return Hm, np.linalg.norm(dst - p, axis=1), keep


def run(label, path, s, e, quiet=False):
    vid = frames(path, s, e)
    tr, vi = track(vid)
    T, N, _ = tr.shape
    p0 = tr[0]
    res = np.zeros((T, N))
    for t in range(T):
        ok = vi[t] > 0.5
        if ok.sum() < 30:
            continue
        _, err, _ = homography(p0[ok], tr[t][ok])
        res[t, ok] = err
    peak = res.max(0)
    if not quiet:
        print(f"{label}  median {np.median(peak):6.2f} px   90th {np.percentile(peak, 90):6.2f}"
              f"   off-plane>8px {100 * (peak > 8).mean():5.1f}%")
    return peak
