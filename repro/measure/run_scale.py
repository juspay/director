"""Is the planar-residual gap real, or an artefact of decimation?

The reference is 720x900 native and was measured at 512x640 — a mild 1.4x
downscale. Ours is 2160x2700 and went through a 4.2x downscale to reach the
same measurement size. Aliasing from that decimation lands on exactly the
high-contrast fine detail the tracker keys on: tile edges, glyphs, speculars.
So the comparison may never have been between two SETS at all — it may have
been between two DECIMATION RATIOS.

Ours is therefore measured twice: straight down to 512x640, and through
720x900 first so it travels the reference's own path.
"""
import sys, os, subprocess
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import planar

REF = "/Users/sachinsharma/Developer/temp/director/reference/hyperswitch-recurly-7485945590804062208/target.mp4"
OURS = "out/pass44_silent.mp4"

def frames_via(path, s, e, mid=None):
    vf = f"select='between(n\\,{s}\\,{e})',"
    if mid:
        vf += f"scale={mid[0]}:{mid[1]},"          # walk the reference's own path first
    vf += "scale=512:640"
    raw = subprocess.run(["ffmpeg","-v","error","-i",path,"-vf",vf,
                          "-vsync","0","-f","rawvideo","-pix_fmt","rgb24","-"],
                         capture_output=True).stdout
    n = len(raw)//(512*640*3)
    return np.frombuffer(raw,np.uint8)[:n*512*640*3].reshape(n,640,512,3)

def measure(label, vid):
    tr, vi = planar.track(vid)
    T, N, _ = tr.shape; p0 = tr[0]
    res = np.zeros((T,N))
    for t in range(T):
        ok = vi[t] > 0.5
        if ok.sum() < 30: continue
        _, err, _ = planar.homography(p0[ok], tr[t][ok])
        res[t, ok] = err
    peak = res.max(0)
    print(f"{label}  median {np.median(peak):6.2f} px   off-plane>8px {100*(peak>8).mean():5.1f}%")

measure("REFERENCE 720x900 -> 512x640 (native)      ", frames_via(REF, 147, 199))
measure("OURS 2160x2700 -> 512x640 (4.2x decimate)  ", frames_via(OURS, 147, 199))
measure("OURS 2160x2700 -> 720x900 -> 512x640       ", frames_via(OURS, 147, 199, mid=(720, 900)))
