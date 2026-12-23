"""ONNX -> Core ML, by tracing the PyTorch walk of the graph.  to_coreml.py <onnx> <out.mlpackage> [height width]  (sizes only to change the network's own)
Run with data/venv-coreml (torch 2.7.0: the newest that coremltools 9 supports, and it still has jit.trace). Prove a change first on the output of cut.py."""
import sys, os, time, numpy as np, torch, coremltools as ct
sys.path.insert(0, os.path.join(os.path.dirname(os.path.realpath(__file__)), "../tools")); from onnx_mps import OnnxMPS
src, out = sys.argv[1:3]; size = tuple(int(v) for v in sys.argv[3:5]) if len(sys.argv) > 4 and sys.argv[3].isdigit() else None
net = OnnxMPS(src, {'batch_size': 1}, device='cpu', size=size); h, w = size or [d.dim_value for d in net.g.input[0].type.tensor_type.shape.dim][2:]
class Wrap(torch.nn.Module):
    def forward(s, x):
        v = dict(net.c); v[net.ins[0]] = x * 2 - 1 if 'signed' in sys.argv else x      # signed: the network wants colours from -1 to 1
        for k, (op, i, o, a) in enumerate(net.steps):
            r = net.run(op, [v[n] if n else None for n in i], a, torch.float32, len(o))
            for n, q in zip(o, r if isinstance(r, (tuple, list)) else [r]): v[n] = q
        return tuple(v[n] for n in net.outs)
T0 = time.time(); say = lambda *a: print(f'[{time.time() - T0:.0f}s]', *a, flush=True); torch.manual_seed(0)
x = torch.nn.functional.interpolate(torch.rand(1, 3, 16, 16), size=(h, w), mode='bicubic').clamp(0, 1)
with torch.no_grad(): tr = torch.jit.trace(Wrap().eval(), x, check_trace=False); ref = tr(x)
say('traced')
if 'check' in sys.argv:
    import onnxruntime as ort; o = ort.InferenceSession(src, providers=['CPUExecutionProvider']); q = o.run(None, {o.get_inputs()[0].name: x.numpy() * 2 - 1 if 'signed' in sys.argv else x.numpy()}); say('torch against onnxruntime', [float(abs(a - b.numpy()).mean()) for a, b in zip(q, ref)])
m = ct.convert(tr, inputs=[ct.TensorType('image', x.shape)], outputs=[ct.TensorType(f'out{k}') for k in range(len(net.outs))], minimum_deployment_target=ct.target.macOS15, compute_precision=ct.precision.FLOAT16, compute_units=ct.ComputeUnit.CPU_AND_NE, skip_model_load=True)
tmp = out.replace('.mlpackage', '.part.mlpackage'); m.save(tmp); os.rename(tmp, out); say('saved', out)      # whole or not there: the server starts the helper as soon as it sees the file
np.savez(out.replace('.mlpackage', '.ref.npz'), x=x.numpy(), **{f'out{k}': r.numpy() for k, r in enumerate(ref)})
if 'only' in sys.argv: sys.exit()
for cu in (ct.ComputeUnit.CPU_AND_NE, ct.ComputeUnit.CPU_AND_GPU):
    t = time.time(); q = ct.models.MLModel(out, compute_units=cu); say(cu.name, 'load', round(time.time() - t, 1)); ts = []
    for _ in range(12): t = time.time(); r = q.predict({'image': x.numpy()}); ts.append(time.time() - t)
    say(cu.name, 'ms', round(np.median(ts[2:]) * 1000, 1), 'diff', [float(abs(r[f'out{k}'] - ref[k].numpy()).mean()) for k in range(len(ref))], 'of size', [round(float(ref[k].abs().mean()), 3) for k in range(len(ref))])
