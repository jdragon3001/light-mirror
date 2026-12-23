"""The best ready-made relighter we may run here: PIXLRelight (Oxford, May 2026, MIT licence, ungated weights).
It takes a picture plus render passes of the wanted light, so the light has an exact direction. We make the passes
from the same G-buffer our engine uses: albedo = the even-light picture, one far lamp with cast shadow, a plain skin gloss.

  .venv/bin/python tools/baseline_relight.py <gbuf folder> <out.png> x,y,z     direction face->lamp, camera space
or from Python: Baseline()(gbuf, [dir, ...]) -> list of HxWx3 sRGB pictures
"""
import sys,os,glob,json,numpy as np,cv2
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); CODE=ROOT+'/data/relighters/code/pixlrelight'
lin=lambda x:np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4).astype('f4')
class G:
    """The parts of a G-buffer the plain shaders need, at one size."""
    def __init__(s,d,n=640):
        m=s.meta=json.load(open(d+'/meta.json')); c=cv2.imread(d+'/color.png')[...,::-1].astype('f4')/255; s.H,s.W=c.shape[:2]; k=min(1,n/max(s.H,s.W)); s.h,s.w=round(s.H*k),round(s.W*k)
        def f(name,ch):
            w,h=m['maps'][name]; a=np.fromfile(f'{d}/{name}.f32','f4').reshape((h,w,ch) if ch>1 else (h,w)); return cv2.resize(a,(s.w,s.h),interpolation=cv2.INTER_AREA)
        s.srgb=c; s.color=lin(c); s.small=cv2.resize(s.color,(s.w,s.h),interpolation=cv2.INTER_AREA); s.n=f('normal',3); s.n/=np.linalg.norm(s.n,axis=-1,keepdims=True)+1e-6; s.z=f('depth',1); s.a=f('alpha',1)
        q=s.h/2/np.tan(m['fovY']/2); y,x=np.mgrid[0:s.h,0:s.w].astype('f4'); s.f=q; s.p=np.stack([(x+.5-s.w/2)/q*s.z,-(y+.5-s.h/2)/q*s.z,-s.z],-1)
    def lit(s,l): return np.clip(s.n@np.asarray(l,'f4'),0,1)
    def shadow(s,l,reach=.35,steps=90):
        """1 where the far lamp is seen: walks through the depth picture towards it."""
        l=np.asarray(l,'f4'); v=np.ones((s.h,s.w),'f4'); g=np.where(s.a>.5,s.z,99).astype('f4')
        for t in np.linspace(.006,reach,steps):
            q=s.p+s.n*.004+l*t; d=-q[...,2]; u=q[...,0]/d*s.f+s.w/2-.5; w=-q[...,1]/d*s.f+s.h/2-.5; z=cv2.remap(g,u.astype('f4'),w.astype('f4'),cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=99); b=d-z; v=np.minimum(v,1-np.clip((b-.004)/.004,0,1)*(b<.12))
        return cv2.GaussianBlur(v,(0,0),1.)
    def gloss(s,l,rough=.45):
        l=np.asarray(l,'f4'); e=-s.p/np.linalg.norm(s.p,axis=-1,keepdims=True); h=e+l; h/=np.linalg.norm(h,axis=-1,keepdims=True)+1e-6; nh=np.clip((s.n*h).sum(-1),0,1); a=rough**4; nl,nv=s.lit(l),np.clip((s.n*e).sum(-1),.05,1); k=rough**2/2
        return a/(np.pi*(nh*nh*(a-1)+1)**2)*nl/((nl*(1-k)+k)*(nv*(1-k)+k)*4)*np.pi
def square(a):
    n=max(a.shape[:2]); y,x=(n-a.shape[0])//2,(n-a.shape[1])//2; o=np.zeros((n,n,3),a.dtype); o[y:y+a.shape[0],x:x+a.shape[1]]=a; return o
class Baseline:
    def __init__(s):
        import torch; sys.path.insert(0,CODE); from omegaconf import OmegaConf; from safetensors.torch import load_file; from src.models.pixl_relight import PIXLRelight
        w=glob.glob(os.path.expanduser('~/.cache/huggingface/hub/models--mlfarinha--pixlrelight/snapshots/*/'))[0]; c=OmegaConf.to_container(OmegaConf.load(w+'config.yaml'))['model']
        s.m=PIXLRelight(c['net'],c['head'],torch.nn.Identity()); r=s.m.load_state_dict(load_file(w+'model.safetensors'),strict=False); miss=[k for k in r.missing_keys if not k.startswith('rgbx')]; assert not miss,miss[:5]
        s.dev='mps' if torch.backends.mps.is_available() else 'cpu'; s.m.to(s.dev).eval(); s.tmp=ROOT+'/data/scratch_data/baseline_src.png'
    def __call__(s,d,dirs):
        g=d if isinstance(d,G) else G(d); n=max(g.H,g.W); pad=square
        os.makedirs(os.path.dirname(s.tmp),exist_ok=True); cv2.imwrite(s.tmp,np.round(pad(g.srgb)*255).astype('u1')[...,::-1]); three=lambda a:pad(np.repeat(a[...,None],3,-1).astype('f4')); out=[]; m=(g.a>.5)
        for l in dirs:
            l=np.asarray(l,'f4'); l=l/np.linalg.norm(l); v=g.shadow(l); one=np.ones_like(v); ps=dict(diffuse_color=pad(np.clip(g.small,0,1)),diffuse_direct=three(g.lit(l)*v*m),diffuse_indirect=three(one*.02),glossy_color=three(one*.04),glossy_direct=three(g.gloss(l)*v*m),glossy_indirect=three(one*.02))
            r=s.m.inference(s.tmp,cycles=ps,device=s.dev,output_type='numpy'); r=np.asarray(r[0]); r=r if r.shape[-1]==3 else r.transpose(1,2,0); y,x=(n-g.H)//2,(n-g.W)//2; out.append(np.clip(r[y:y+g.H,x:x+g.W],0,1))
        return out
if __name__=='__main__':
    r=Baseline()(sys.argv[1],[[float(v) for v in a.split(',')] for a in sys.argv[3:]]); cv2.imwrite(sys.argv[2],np.round(np.hstack(r)*255).astype('u1')[...,::-1])
