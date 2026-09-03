import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import planar
REF = "/Users/sachinsharma/Developer/temp/director/reference/hyperswitch-recurly-7485945590804062208/target.mp4"
planar.run("REFERENCE            ", REF, 147, 199)
planar.run("OURS with dapple     ", "out/diag_full_base.mp4", 0, 52)
planar.run("OURS dapple REMOVED  ", "out/diag_full_nodapple.mp4", 0, 52)
