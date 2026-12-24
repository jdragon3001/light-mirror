"""C12, real faces under real lamps. From the even-light photo alone, light the face from a known direction and compare with the
photograph really taken under that lamp. We must beat plain normal shading (Lambert, no shadow) and the best ready-made relighter
(PIXLRelight) on LPIPS and on linear-light error in the face (chin up; also shown with the neck), for every skin group.

  .venv/bin/python checks/c12_real.py prep [folder...]     shape from base.png, then light directions into camera space
  .venv/bin/python checks/c12_real.py run <folder> [--sabotage] [--redo]    one person, a quick job; the baseline's pictures are kept, --redo makes them again
  .venv/bin/python checks/c12_real.py base [folder...]      only the baseline's pictures, which do not change with our engine (a gpu job)
  .venv/bin/python checks/c12_real.py [--sabotage]          the verdict over every person run so far
Every method gets ONE brightness number per picture (best fit on the face), because the real lamps' strength is unknown.
--sabotage mirrors our lamps left to right: the check must then fail.
base.png is plain sRGB of a sum of linear pictures (tools/olat.py), so the engine is told that it carries no camera curve, as the other methods
already assume. The line "old input" shows our score without that; it does not count."""
import glob,json,os,shutil,subprocess,sys,numpy as np,cv2
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0,R+'/tools'); PY=R+'/.venv/bin/python'
from olat import load,to_srgb,wide
from baseline_relight import G,Baseline,lin
flags=[x for x in sys.argv[1:] if x[:2]=='--']; arg=[x for x in sys.argv[1:] if x[:2]!='--']; prep=arg[:1]==['prep']; arg0=(arg or [''])[0]; run=arg0 in ('run','base'); arg=arg[prep or run:]; mir='--sabotage' in flags; TAG='rows_mirrored' if mir else 'rows'
F=[os.path.abspath(x) for x in arg] or sorted(os.path.dirname(x) for x in glob.glob(R+'/data/olat/*/*/meta.json'))
WANT=dict(front=(0,.1,1),left=(-1,.1,.25),right=(1,.1,.25),frontleft=(-.7,.2,.7),frontright=(.7,.2,.7),above=(0,.9,.45),below=(0,-.6,.8),backleft=(-.9,.1,-.35),backright=(.9,.1,-.35))
# By eye. ITA needs a known exposure; neither set has a colour chart, and POLAR's white shirts sit outside the even light.
SKIN=dict(andrew='light',emily='light',hp='light',westley='light',paul='light',eric='medium',tim='medium',jessica='tan'); group=lambda d:SKIN.get(os.path.basename(d),'light-medium')
def stage(d):
    """The same person in the room these photos were really taken in: empty and dark. gbuffer.py's guessed room is false here (a copy of the head, walls on the black bars) and blocks the lamps."""
    s,o=d+'/gbuf',d+'/stage'; shutil.rmtree(o,ignore_errors=True); shutil.copytree(s,o); M=json.load(open(s+'/meta.json'))['maps']; r=lambda n,*c:np.fromfile(f'{s}/{n}.f32','f4').reshape(M[n][1],M[n][0],*c)
    z=r('depth'); n=r('normal',3); a=cv2.resize(r('alpha'),z.shape[::-1],interpolation=cv2.INTER_AREA); z[a<.02]=5; n[cv2.resize(a,n.shape[1::-1])<.02]=(0,0,1); b=r('bg_normal',3); b[:]=(0,0,1)
    for k,v in dict(depth=z,normal=n,bg_depth=np.full_like(r('bg_depth'),5),bg_normal=b).items(): v.astype('<f4').tofile(f'{o}/{k}.f32')
    c=cv2.imread(s+'/bg_color.png'); cv2.imwrite(o+'/bg_color.png',c*0); return o
if prep:
    for d in F:
        if not os.path.exists(d+'/gbuf/meta.json') or '--redo' in flags: cv2.imwrite(d+'/wide.png',wide(cv2.imread(d+'/base.png'))); subprocess.run([PY,R+'/tools/gbuffer.py',d+'/wide.png',d+'/gbuf'],check=True,cwd=R)
        subprocess.run([PY,R+'/tools/olat_calib.py',d],check=True,cwd=R)
    sys.exit()
def one(d,old=False):
    tag=TAG+'_old'*old
    m=json.load(open(d+'/meta.json'))
    if 'calib' not in m: sys.exit('no light directions yet: '+d)
    ids=list(m['lights']); D=np.array([m['lights'][i]['dir'] for i in ids]); pick={}
    for n,v in WANT.items():
        c=D@(np.array(v)/np.linalg.norm(v)); k=int(c.argmax())
        if c[k]>np.cos(np.radians(16)): pick[n]=k
    o=load(d,[ids[k] for k in pick.values()]); g=G(d+'/gbuf'); W,H=g.W,g.H; w,h=g.meta['maps']['parts']; part=cv2.resize(np.fromfile(d+'/gbuf/parts.u8','u1').reshape(h,w),(W,H),interpolation=cv2.INTER_NEAREST); a=cv2.resize(g.a,(W,H))[...,None]; skin=np.isin(part,(1,3,4))&(a[...,0]>.97)
    F0=g.meta['face']; face=skin&(cv2.resize((g.p-np.array(F0['origin'],'f4'))@np.array(F0['y'],'f4'),(W,H))>-.085) # chin up: the neck is not the face; it is scored apart
    out=R+'/out/checks/c12/'+os.path.relpath(d,R+'/data/olat').replace('/','_'); os.makedirs(out,exist_ok=True); c=np.array(g.meta['face']['origin']) if g.meta.get('face') else np.array([0,0,-1.])
    keep=out+'/baseline.npz'; key=json.dumps([[n,D[k].tolist()] for n,k in pick.items()])
    if '--redo' in flags or not os.path.exists(keep) or str(np.load(keep)['key'])!=key: np.savez_compressed(keep,key=key,im=np.stack([np.round(x*255).astype('u1') for x in Baseline()(g,[D[k] for k in pick.values()])]))
    if arg0=='base': return print('baseline kept:',keep,flush=True)
    json.dump(dict(dim=0,fill=0,curve='camera' if old else 'none',lamps=[dict(id=n,pos=(c+1.4*(D[k]*([-1,1,1] if mir else 1))).tolist(),radius=.04,rgb=[4]*3) for n,k in pick.items()]),open(out+'/jobs.json','w')); subprocess.run(['npx','tsx','tools/lampdump.ts',stage(d),out+'/jobs.json',out],check=True,cwd=os.environ.get('C12_ENGINE',R)) # C12_ENGINE: a frozen copy of the project, so the engine cannot change between people
    import torch,lpips; net=lpips.LPIPS(net='alex',model_path=R+'/data/models/lpips/alex.pth',verbose=False); ten=lambda x:torch.from_numpy(np.ascontiguousarray(x)).permute(2,0,1)[None].float()*2-1; rows=[]
    A=lambda k:np.fromfile(f'{out}/{k}.f16',np.float16).reshape(H,W,4)[...,:3]; alb=A('albP')
    ready=np.load(keep)['im'].astype('f4')/255; raw={}
    for (n,k),b in zip(pick.items(),ready):
        real=o['lights'][ids[k]]; e=.5/max(np.percentile(real.mean(-1)[face],90),1e-5); real=real*e
        ours=np.fromfile(f'{out}/lamp_{n}.f16',np.float16).reshape(H,W,4)[...,:3].astype('f4'); os.remove(f'{out}/lamp_{n}.f16'); os.remove(f'{out}/mul_{n}.f16'); lam=g.color*cv2.resize(g.lit(D[k]),(W,H))[...,None]
        fit=lambda x,f=face:x*float((x*real)[f].sum()/max((x*x)[f].sum(),1e-9)); P=[real]+[fit(x) for x in (ours,lam,lin(b))]; S=[to_srgb(np.clip(x,0,1))*a for x in P]; ys,xs=np.nonzero(a[...,0]>.5); box=np.s_[ys.min():ys.max()+1,xs.min():xs.max()+1]
        with torch.no_grad(): lp=[float(net(ten(S[0][box]),ten(x[box]))) for x in S[1:]]
        err=lambda x,f:float(np.abs(np.clip(x,0,1.5)-np.clip(real,0,1.5))[f].mean()/real[f].mean()); er=[err(x,face) for x in P[1:]]; en=[err(fit(x,skin),skin) for x in P[1:]]; rows.append((os.path.relpath(d,R+'/data/olat'),group(d),n,lp,er,en)); raw[n]=np.stack([x[box] for x in P]).astype('f2'); old or cv2.imwrite(f'{out}/{n}{"_mirrored" if mir else ""}.jpg',(np.hstack([x[box] for x in S])*255).astype('u1')[...,::-1])
    json.dump(rows,open(f'{out}/{tag}.json','w'),indent=1); np.savez(f'{out}/{tag}.npz',dir=np.array([D[k] for k in pick.values()]),face=face[box],skin=skin[box],alb=alb[box],photo=g.color[box].astype('f2'),n=cv2.resize(g.n,(W,H))[box].astype('f2'),**raw)
if run: [one(d,o) for d in F for o in ((False,) if arg0=='base' else (False,True))]
if arg0=='base': sys.exit()
read=lambda tag:[r for d in F if os.path.exists(f:=R+'/out/checks/c12/'+os.path.relpath(d,R+'/data/olat').replace('/','_')+f'/{tag}.json') for r in json.load(open(f))]; rows=read(TAG); good=bool(rows); names=('ours','plain','PIXLRelight')
def line(t,rs):
    q=np.array([r[3]+r[4]+r[5] for r in rs]); m=q.mean(0); ok=m[0]<min(m[1:3]) and m[3]<min(m[4:6]); print(('ok   ' if ok else 'FAIL ')+f'C12 {t} ({len(rs)} pictures): LPIPS '+', '.join(f'{n} {v:.3f}' for n,v in zip(names,m))+'; face light error '+', '.join(f'{n} {v:.3f}' for n,v in zip(names,m[3:6]))+'; with neck '+' / '.join(f'{v:.3f}' for v in m[6:])+f'; ours best {int((q[:,0]==q[:,:3].min(1)).sum())} / {int((q[:,3]==q[:,3:6].min(1)).sum())}'); return ok
for k in sorted({r[1] for r in rows}): good&=line('skin '+k,[r for r in rows if r[1]==k])
for k in WANT:
    s=[r for r in rows if r[2]==k]; s and line('  lamp '+k,s)
if rows: good&=line('all',rows)
if was:=read(TAG+'_old'): line('all, old input',was)
sys.exit(0 if good else 1)
