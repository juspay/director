"""Per-item turn angles, ours against the reference, shot by shot.

Ours is read from a DAPPLE-FREE render; the reference carries its own dapple
baked in and cannot be stripped, so the comparison is not perfectly matched.
It is the closest available, and the reference's dapple corrupts tracking far
less than ours did (6.81 px median against our 12.22 with the plane enabled).
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import items

REF = "/Users/sachinsharma/Developer/temp/director/reference/hyperswitch-recurly-7485945590804062208/target.mp4"
OURS = "out/diag_nodapple_full.mp4"
SHOTS = [("S1", 0, 65), ("S2", 66, 146), ("S3", 147, 199),
         ("S4", 200, 242), ("S5", 243, 330)]

summary = []
for nm, s, e in SHOTS:
    a = items.analyse(f"REFERENCE {nm}", REF, s, e)
    b = items.analyse(f"OURS      {nm}", OURS, s, e)
    sw = lambda rows: (sum(r[5] for r in rows) / len(rows)) if rows else 0.0
    mx = lambda rows: max((r[5] for r in rows), default=0.0)
    summary.append((nm, len(a), sw(a), mx(a), len(b), sw(b), mx(b)))

print("\n\n================ SUMMARY ================")
print("shot   reference: items  mean-swing  max     |  ours: items  mean-swing  max")
for nm, na, sa, xa, nb, sb, xb in summary:
    print(f"{nm}      {na:5d}  {sa:9.2f}  {xa:6.2f}   |  {nb:9d}  {sb:9.2f}  {xb:6.2f}")
