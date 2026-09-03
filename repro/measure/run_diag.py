import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import planar
REF = "/Users/sachinsharma/Developer/temp/director/reference/hyperswitch-recurly-7485945590804062208/target.mp4"
O = "out"
planar.run("REFERENCE   S3       ", REF, 147, 199)
planar.run("OURS baseline        ", f"{O}/diag_base.mp4",  0, 52)
planar.run("OURS matte (no spec) ", f"{O}/diag_matte.mp4", 0, 52)
planar.run("OURS long lens x1.8  ", f"{O}/diag_lens.mp4",  0, 52)
