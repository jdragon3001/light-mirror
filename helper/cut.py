"""Cuts a ViT ONNX down to its first transformer block, all other layers kept, to prove a conversion in seconds.  cut.py <folded.onnx> <out.onnx>"""
import sys, re, onnx
m = onnx.load(sys.argv[1]); g = m.graph; end = {}
for n in g.node:
    k = re.search(r'blocks\.(?:\d+/blocks\.)?(\d+)/Add_1_output_0$', n.output[0])
    if k: end[n.output[0]] = int(k[1])
first = next(o for o, k in end.items() if k == 0); print('blocks', len(end), first); assert len(end) > 1
for n in g.node:
    for j, i in enumerate(n.input):
        if i in end: n.input[j] = first
need, keep = {o.name for o in g.output}, []
for n in reversed(g.node):
    if need & set(n.output): keep.append(n); need |= set(n.input)
del g.node[:]; g.node.extend(keep[::-1])
ini = [i for i in g.initializer if i.name in need]; del g.initializer[:]; g.initializer.extend(ini); del g.value_info[:]
onnx.save(m, sys.argv[2]); print('nodes', len(keep), 'MB', round(sum(len(i.raw_data) for i in ini) / 1e6))
