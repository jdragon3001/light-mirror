"""Runs an ONNX file on the Mac's GPU through PyTorch: folds the constants once with onnxruntime, then walks the graph."""
import os, numpy as np, torch, torch.nn.functional as F, onnx
from onnx import numpy_helper
class OnnxMPS:
    def __init__(s, path, dims={}, half=False, device='mps', size=None):
        import onnxruntime as ort
        opt = path.replace('.onnx', f'.folded{size[0]}x{size[1]}.onnx' if size else '.folded.onnx')
        if not os.path.exists(opt):
            if size:   # another picture size: rewrite the declared input, forget the old inner shapes
                g = onnx.load(path); i = g.graph.input[0].type.tensor_type.shape.dim; i[2].dim_value, i[3].dim_value = size; del g.graph.value_info[:]
                for o in g.graph.output: o.type.tensor_type.ClearField('shape')
                path = opt + '.src'; onnx.save(g, path)
            so = ort.SessionOptions(); so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC; so.optimized_model_filepath = opt + '.tmp'
            for k, v in dims.items(): so.add_free_dimension_override_by_name(k, v)
            ort.InferenceSession(path, so, providers=['CPUExecutionProvider']); os.rename(opt + '.tmp', opt)
        g = onnx.load(opt).graph; s.g, s.dev, s.half, s.c = g, device, half, {}
        for i in g.initializer: s.c[i.name] = s.const(numpy_helper.to_array(i))
        s.steps = [(n.op_type, list(n.input), list(n.output), {a.name: s.attr(a) for a in n.attribute}) for n in g.node]
        for op, i, o, a in s.steps:
            if op == 'Constant': s.c[o[0]] = s.const(numpy_helper.to_array(a['value']) if 'value' in a else np.array(next(iter(a.values()))))
        s.steps = [x for x in s.steps if x[0] != 'Constant']; last = {}
        for k, (_, i, _, _) in enumerate(s.steps):
            for n in i: last[n] = k
        s.free = {}; keep = {o.name for o in g.output}
        for n, k in last.items():
            if n not in s.c and n not in keep: s.free.setdefault(k, []).append(n)
        s.ins = [i.name for i in g.input if i.name not in s.c]; s.outs = [o.name for o in g.output]
    def const(s, a):
        if a.dtype in (np.float32, np.float64, np.float16): return torch.from_numpy(np.array(a, np.float32)).to(s.dev, torch.float16 if s.half and a.ndim > 1 else torch.float16 if s.half else torch.float32)
        return torch.from_numpy(np.array(a))          # shapes stay on the CPU
    @staticmethod
    def attr(a): v = onnx.helper.get_attribute_value(a); return v.decode() if isinstance(v, bytes) else v
    @torch.inference_mode()
    def __call__(s, *xs):
        v = dict(s.c); ft = torch.float16 if s.half else torch.float32
        for n, x in zip(s.ins, xs): v[n] = torch.as_tensor(x).to(s.dev, ft)
        for k, (op, i, o, a) in enumerate(s.steps):
            r = s.run(op, [v[n] if n else None for n in i], a, ft, len(o))
            for n, x in zip(o, r if isinstance(r, (tuple, list)) else [r]): v[n] = x
            for n in s.free.get(k, ()): v.pop(n, None)
        return [v[n].float().cpu().numpy() for n in s.outs]
    def run(s, op, x, a, ft, no):
        L = lambda t: [int(q) for q in t.reshape(-1).tolist()]; sh = lambda t: [int(q) for q in t.shape]      # plain numbers, also while torch.jit traces
        def same(p, q):
            if p.device != q.device: p, q = p.to(s.dev), q.to(s.dev)
            return p, q
        if op in ('Add', 'Sub', 'Mul', 'Div', 'Equal', 'Mod', 'Pow'):
            p, q = same(*x)
            if op == 'Div' and not p.is_floating_point(): return torch.div(p, q, rounding_mode='trunc')
            return {'Add': torch.add, 'Sub': torch.sub, 'Mul': torch.mul, 'Div': torch.div, 'Equal': torch.eq, 'Mod': torch.remainder, 'Pow': torch.pow}[op](p, q)
        if op == 'MatMul': return x[0] @ x[1]
        if op in ('Sqrt', 'Erf', 'Relu', 'Sigmoid', 'Tanh', 'Exp', 'Neg', 'Sin', 'Cos', 'Floor'): return getattr(torch, op.lower())(x[0])
        if op == 'Gelu': return F.gelu(x[0], approximate=a.get('approximate', 'none'))
        if op == 'Shape': return torch.tensor(sh(x[0]))
        if op == 'Unsqueeze':
            t = x[0]
            for d in sorted(L(x[1])): t = t.unsqueeze(d)
            return t
        if op == 'Squeeze':
            t = x[0]
            for d in sorted([q % t.dim() for q in L(x[1])] if len(x) > 1 else [k for k, q in enumerate(t.shape) if q == 1], reverse=True): t = t.squeeze(d)
            return t
        if op == 'Gather': d = a.get('axis', 0); t, q = x; ix = q.to(t.device); return t.select(d, int(q)) if q.dim() == 0 else t.index_select(d, ix.reshape(-1) % sh(t)[d]).reshape(*sh(t)[:d], *sh(q), *sh(t)[d + 1:] if d != -1 else ())
        if op == 'Concat': return torch.cat([t.to(x[-1].device) if t.device != x[-1].device else t for t in x], a['axis'])
        if op == 'Transpose': return x[0].permute(*a['perm'])
        if op == 'Reshape': return x[0].reshape([sh(x[0])[k] if q == 0 else q for k, q in enumerate(L(x[1]))])
        if op == 'Cast': return x[0].to({1: ft, 10: ft, 11: ft, 6: torch.int32, 7: torch.int64, 9: torch.bool}[a['to']])
        if op == 'Conv':
            k = x[1].dim() - 2; p = a.get('pads', [0] * 2 * k); assert k == 2 and p[:2] == p[2:], p
            return F.conv2d(x[0], x[1], x[2] if len(x) > 2 else None, a.get('strides', 1), p[:2], a.get('dilations', 1), a.get('group', 1))
        if op == 'ConvTranspose': p = a.get('pads', [0] * 4); return F.conv_transpose2d(x[0], x[1], x[2] if len(x) > 2 else None, a.get('strides', 1), p[:2], a.get('output_padding', 0), a.get('group', 1), a.get('dilations', 1))
        if op == 'LayerNormalization': return F.layer_norm(x[0], sh(x[0])[a.get('axis', -1):], x[1], x[2] if len(x) > 2 else None, a.get('epsilon', 1e-5))
        if op == 'Slice':
            t = x[0]; st, en = L(x[1]), L(x[2]); ax = L(x[3]) if len(x) > 3 and x[3] is not None else range(len(st)); sp = L(x[4]) if len(x) > 4 else [1] * len(st)
            for b, e, d, k in zip(st, en, ax, sp): assert k > 0; t = t[(slice(None),) * (d % t.dim()) + (slice(b, min(e, 1 << 40), k),)]
            return t
        if op == 'Split': d = a.get('axis', 0); return x[0].split(L(x[1]), d) if len(x) > 1 else x[0].chunk(no, d)
        if op == 'Softmax': return x[0].softmax(a.get('axis', -1))
        if op == 'Resize':
            size = L(x[3])[2:] if len(x) > 3 and x[3] is not None and x[3].numel() else [round(q * float(k)) for q, k in zip(sh(x[0])[2:], x[2].cpu().reshape(-1)[2:])]; m = a.get('mode', 'nearest'); c = a.get('coordinate_transformation_mode', 'half_pixel')
            return F.interpolate(x[0], size=size, mode='nearest') if m == 'nearest' else F.interpolate(x[0], size=size, mode={'linear': 'bilinear', 'cubic': 'bicubic'}[m], align_corners=c == 'align_corners')
        if op == 'Expand': return x[0].expand(torch.broadcast_shapes(tuple(sh(x[0])), tuple(L(x[1]))))
        if op == 'ConstantOfShape': t = numpy_helper.to_array(a['value']) if 'value' in a else np.zeros(1, 'f4'); q = torch.full(L(x[0]), t.reshape(-1)[0].item()); return q.to(s.dev, ft) if t.dtype.kind == 'f' else q
        if op == 'Where': q = [t.to(s.dev) for t in x] if any(t.device.type != 'cpu' for t in x) else x; return torch.where(*q)
        if op == 'ReduceL2': return x[0].norm(dim=L(x[1]) if len(x) > 1 else a['axes'], keepdim=bool(a.get('keepdims', 1)))
        if op == 'ReduceSum': return x[0].sum(L(x[1]) if len(x) > 1 else None, keepdim=bool(a.get('keepdims', 1)))
        if op == 'Clip': return x[0].clamp(x[1], x[2] if len(x) > 2 else None)
        if op == 'Pad': p = L(x[1]); n = x[0].dim(); q = sum(([p[k], p[k + n]] for k in range(n - 1, -1, -1)), []); m = a.get('mode', 'constant'); return F.pad(x[0], q) if m == 'constant' else F.pad(x[0], q[:4], mode={'edge': 'replicate', 'reflect': 'reflect'}[m])
        if op == 'Gemm': assert not a.get('transA'); w = x[1].T if a.get('transB') else x[1]; return a.get('alpha', 1.) * x[0] @ w + (a.get('beta', 1.) * x[2] if len(x) > 2 else 0)
        if op == 'Identity': return x[0]
        if op == 'GlobalAveragePool': return x[0].mean((2, 3), keepdim=True)
        if op == 'BatchNormalization': return F.batch_norm(x[0], x[3], x[4], x[1], x[2], eps=a.get('epsilon', 1e-5))
        if op == 'InstanceNormalization': return F.instance_norm(x[0], weight=x[1], bias=x[2], eps=a.get('epsilon', 1e-5))
        raise NotImplementedError(op)
if __name__ == '__main__':
    import sys, time, onnxruntime as ort, cv2
    im = cv2.imread('data/stock/room/807941e681ec.png'); x = cv2.resize(im[:, 280:1000], (512, 512)).astype('f4').transpose(2, 0, 1)[None] / 255
    m = OnnxMPS('data/models/david/multi-task-model-vitl16_384.onnx', {'batch_size': 1}, half='half' in sys.argv)
    for _ in range(4): t = time.time(); r = m(x); print('mps', round(time.time() - t, 3), [q.shape for q in r])
    if 'check' in sys.argv: c = ort.InferenceSession('data/models/david/multi-task-model-vitl16_384.onnx', providers=['CPUExecutionProvider']).run(None, {'input': x}); print('max diff', [float(abs(p - q).max()) for p, q in zip(r, c)], [float(abs(p - q).mean()) for p, q in zip(r, c)])
