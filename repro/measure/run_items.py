import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import items
REF = "/Users/sachinsharma/Developer/temp/director/reference/hyperswitch-recurly-7485945590804062208/target.mp4"
items.analyse("REFERENCE S3", REF, 147, 199)
items.analyse("OURS S3 — dapple ON (what blocked us)", "out/diag_full_base.mp4", 0, 52)
items.analyse("OURS S3 — dapple OFF", "out/diag_full_nodapple.mp4", 0, 52)
