"""C12, real faces under real lamps. From the even-light photo alone, light the face from a known direction and compare with the
photograph really taken under that lamp. We must beat plain normal shading (Lambert, no shadow) and the best ready-made relighter
(PIXLRelight) on LPIPS and on linear-light error in the face, for every skin group.

  .venv/bin/python checks/c12_real.py prep [folder...]     shape from base.png, then light directions into camera space
  .venv/bin/python checks/c12_real.py [folder...] [--sabotage] [--redo]
Every method gets ONE brightness number per picture (best fit on the face), because the real lamps' strength is unknown.
--sabotage mirrors our lamps left to right: the check must then fail."""
import glob,json,os,subprocess,sys,numpy as np,cv2
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0,R+'/tools'); PY=R+'/.venv/bin/python'
from olat import load,to_srgb
from baseline_relight import G,Baseline,lin
flags=[x for x in sys.argv[1:] if x[:2]=='--']; arg=[x for x in sys.argv[1:] if x[:2]!='--']; prep=arg[:1]==['prep']; arg=arg[prep:]
F=[os.path.abspath(x) for x in arg] or sorted(os.path.dirname(x) for x in glob.glob(R+'/data/olat/*/*/meta.json'))
WANT=dict(front=(0,.1,1),left=(-1,.1,.25),right=(1,.1,.25),frontleft=(-.7,.2,.7),frontright=(.7,.2,.7),above=(0,.9,.45),below=(0,-.6,.8),backleft=(-.9,.1,-.35),backright=(.9,.1,-.35))
def ita(b,skin):
    lab=cv2.cvtColor(b.astype('f4'),cv2.COLOR_RGB2Lab)[skin]; L,B=np.median(lab[:,0]),np.median(lab[:,2]); v=float(np.degrees(np.arctan2(L-50,B)))
    return round(v,1),'light' if v>41 else 'medium' if v>28 else 'tan' if v>10 else 'brown' if v>-30 else 'dark'
if prep:
    for d in F:
        if not os.path.exists(d+'/gbuf/meta.json') or '--redo' in flags: subprocess.run([PY,R+'/tools/gbuffer.py',d+'/base.png',d+'/gbuf'],check=True,cwd=R)
        subprocess.run([PY,R+'/tools/olat_calib.py',d],check=True,cwd=R); g=G(d+'/gbuf'); m=json.load(open(d+'/meta.json')); w,h=g.meta['maps']['parts']
        p=cv2.resize(np.fromfile(d+'/gbuf/parts.u8','u1').reshape(h,w),(g.W,g.H),interpolation=cv2.INTER_NEAREST); v,k=ita(g.srgb,p==1); m['skin']=dict(ita=v,group=k); json.dump(m,open(d+'/meta.json','w'),indent=1); print(os.path.relpath(d,R),v,k,flush=True)
    sys.exit()
import torch,lpips; net=lpips.LPIPS(net='alex',verbose=False); ten=lambda x:torch.from_numpy(np.ascontiguousarray(x)).permute(2,0,1)[None].float()*2-1; base=Baseline(); rows=[]
for d in F:
    m=json.load(open(d+'/meta.json'))
    if 'calib' not in m: print('skip, no light directions yet',d); continue
    ids=list(m['lights']); D=np.array([m['lights'][i]['dir'] for i in ids]); pick={}
    for n,v in WANT.items():
        c=D@(np.array(v)/np.linalg.norm(v)); k=int(c.argmax())
        if c[k]>np.cos(np.radians(16)): pick[n]=k
    o=load(d,[ids[k] for k in pick.values()]); g=G(d+'/gbuf'); W,H=g.W,g.H; w,h=g.meta['maps']['parts']; part=cv2.resize(np.fromfile(d+'/gbuf/parts.u8','u1').reshape(h,w),(W,H),interpolation=cv2.INTER_NEAREST); a=cv2.resize(g.a,(W,H))[...,None]; face=np.isin(part,(1,3,4))&(a[...,0]>.97)
    out=R+'/out/checks/c12/'+os.path.relpath(d,R+'/data/olat').replace('/','_'); os.makedirs(out,exist_ok=True); c=np.array(g.meta['face']['origin']) if g.meta.get('face') else np.array([0,0,-1.])
    json.dump(dict(dim=0,lamps=[dict(id=n,pos=(c+1.4*(D[k]*([-1,1,1] if '--sabotage' in flags else 1))).tolist(),radius=.04,rgb=[4]*3) for n,k in pick.items()]),open(out+'/jobs.json','w')); subprocess.run(['npx','tsx','tools/lampdump.ts',d+'/gbuf',out+'/jobs.json',out],check=True,cwd=R)
    ready=base(g,[D[k] for k in pick.values()])
    for (n,k),b in zip(pick.items(),ready):
        real=o['lights'][ids[k]]; e=.5/max(np.percentile(real.mean(-1)[face],90),1e-5); real=real*e
        ours=np.fromfile(f'{out}/lamp_{n}.f16',np.float16).reshape(H,W,4)[...,:3].astype('f4'); os.remove(f'{out}/lamp_{n}.f16'); os.remove(f'{out}/mul_{n}.f16'); lam=g.color*cv2.resize(g.lit(D[k]),(W,H))[...,None]
        fit=lambda x:x*float((x*real)[face].sum()/max((x*x)[face].sum(),1e-9)); P=[real]+[fit(x) for x in (ours,lam,lin(b))]; S=[to_srgb(np.clip(x,0,1))*a for x in P]; ys,xs=np.nonzero(a[...,0]>.5); box=np.s_[ys.min():ys.max()+1,xs.min():xs.max()+1]
        with torch.no_grad(): lp=[float(net(ten(S[0][box]),ten(x[box]))) for x in S[1:]]
        er=[float(np.abs(np.clip(x,0,1.5)-np.clip(real,0,1.5))[face].mean()/real[face].mean()) for x in P[1:]]; rows.append((os.path.relpath(d,R+'/data/olat'),m['skin']['group'],n,lp,er)); cv2.imwrite(f'{out}/{n}.jpg',(np.hstack([x[box] for x in S])*255).astype('u1')[...,::-1])
json.dump(rows,open(R+'/out/checks/c12/rows.json','w'),indent=1); good=bool(rows); names=('ours','plain','PIXLRelight')
def line(t,rs):
    q=np.array([r[3]+r[4] for r in rs]); m=q.mean(0); ok=m[0]<min(m[1:3]) and m[3]<min(m[4:]); print(('ok   ' if ok else 'FAIL ')+f'C12 {t} ({len(rs)} pictures): LPIPS '+', '.join(f'{n} {v:.3f}' for n,v in zip(names,m))+'; face light error '+', '.join(f'{n} {v:.3f}' for n,v in zip(names,m[3:]))+f'; ours best {int((q[:,0]==q[:,:3].min(1)).sum())} / {int((q[:,3]==q[:,3:].min(1)).sum())}'); return ok
for k in sorted({r[1] for r in rows}): good&=line('skin '+k,[r for r in rows if r[1]==k])
for k in WANT:
    s=[r for r in rows if r[2]==k]; s and line('  lamp '+k,s)
if rows: good&=line('all',rows)
sys.exit(0 if good else 1)
