"""Turn light directions from the rig's axes into camera space. olat_calib.py <olat folder>...
Two views of the same face must agree: (1) surface normals measured from the many lights, in rig axes;
(2) normals guessed from base.png alone by tools/gbuffer.py, in camera axes (<folder>/gbuf). The rotation between
them is the camera. Writes lights[id].dir and calib{} into meta.json, and calib.jpg to check by eye."""
import sys,os,json,numpy as np,cv2
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from olat import load,to_srgb
def measured(I,L):
    """I: lights x pixels. Per pixel keep the lit, not shiny middle of the values; twice, to drop shadowed lights."""
    lo,hi=np.percentile(I,50,0),np.percentile(I,95,0); w=((I>np.maximum(lo,.01*I.max()))&(I<=hi)).astype('f4'); n=None
    for _ in range(4):
        A=np.einsum('kp,ki,kj->pij',w,L,L)+1e-4*np.eye(3); b=np.einsum('kp,ki->pi',w*I,L); n=np.linalg.solve(A,b[...,None])[...,0]
        fit=L@n.T; w=((np.abs(I-fit)<.12*np.linalg.norm(n,axis=1)+1e-4)&(fit>0)&(I>.004*I.max())).astype('f4')
    r=np.linalg.norm(n,axis=1); return n/np.maximum(r,1e-6)[:,None],r,w.sum(0)
def solve(d):
    o=load(d); m=o['meta']; ids=list(o['lights']); L=np.array([m['lights'][i]['stage'] for i in ids],'f4'); g=json.load(open(d+'/gbuf/meta.json')); gw,gh=g['maps']['normal']
    q=np.fromfile(d+'/gbuf/normal.f32','f4').reshape(gh,gw,3); pt=np.fromfile(d+'/gbuf/parts.u8','u1').reshape(gh,gw)
    I=np.stack([cv2.resize(o['lights'][i],(gw,gh),interpolation=cv2.INTER_AREA)[...,1] for i in ids]); skin=cv2.erode((pt==1).astype('u1'),np.ones((5,5)))>0
    n,r,c=measured(I[:,skin],L); q=q[skin]; ok=(c>12)&(r>np.percentile(r,10))&(q[:,2]>.25); n,q=n[ok],q[ok]; w=np.ones(len(n))
    for _ in range(30):
        U,_,V=np.linalg.svd((q*w[:,None]).T@n); R=U@np.diag([1,1,np.linalg.det(U@V)])@V; e=np.degrees(np.arccos(np.clip((q*(n@R.T)).sum(1),-1,1))); w=1/(1+(e/12)**2)
    halves=[]
    for h in (np.arange(len(n))%2==0,np.arange(len(n))<len(n)//2,np.arange(len(n))>=len(n)//2):
        U,_,V=np.linalg.svd((q*w[:,None])[h].T@n[h]); H=U@np.diag([1,1,np.linalg.det(U@V)])@V; halves.append(float(np.degrees(np.arccos(np.clip((np.trace(R.T@H)-1)/2,-1,1)))))
    back=R.T@[0,0,1.]
    for i,s in zip(ids,L): m['lights'][i]['dir']=[round(float(v),5) for v in R@s]
    m['calib']=dict(R=R.round(5).tolist(),median_deg=round(float(np.median(e)),2),pixels=int(ok.sum()),top_bottom_halves_differ_deg=[round(x,2) for x in halves[1:]],
        camera_azimuth=round(float(np.degrees(np.arctan2(back[0],-back[2]))%360),1),camera_elevation=round(float(np.degrees(np.arcsin(back[1]))),1),roll=round(float(np.degrees(np.arctan2(R[0,1],R[1,1]))),1))
    json.dump(m,open(d+'/meta.json','w'),indent=1); print(d,{k:v for k,v in m['calib'].items() if k!='R'},flush=True)
    want=[(-.9,0,.3),(-.5,0,.85),(0,0,1),(.5,0,.85),(.9,0,.3),(0,.8,.6),(0,-.6,.8)]; D=np.array([m['lights'][i]['dir'] for i in ids]); row=[to_srgb(np.clip(o['base'],0,1))]
    h,wd=row[0].shape[:2]; cut=slice(max(0,wd//2-h*3//8),wd//2+h*3//8); row[0]=row[0][:,cut]
    for v in want:
        k=int(np.argmax(D@(np.array(v)/np.linalg.norm(v)))); im=o['lights'][ids[k]]; im=to_srgb(np.clip(im/np.percentile(im,99.3),0,1))[:,cut].copy(); h,wd=im.shape[:2]; s=wd*.11; p=(int(s*1.3),int(h-s*1.3)); cv2.circle(im,p,int(s),(.5,)*3,2); cv2.circle(im,(int(p[0]+D[k][0]*s),int(p[1]-D[k][1]*s)),int(s*.22),(1.,.9,0.) if D[k][2]>0 else (.3,.3,1.),-1); row.append(im)
    cv2.imwrite(d+'/calib.jpg',(np.concatenate([cv2.resize(x,(240,round(240*x.shape[0]/x.shape[1]))) for x in row],1)*255).astype('u1')[...,::-1])
def pool(ds):
    """Same camera, many faces: the middle of their rotations is better than any one of them."""
    Ms=[json.load(open(d+'/meta.json')) for d in ds]; Q=np.array([m['calib']['R'] for m in Ms]); w=np.ones(len(Q)); ang=lambda a,b:np.degrees(np.arccos(np.clip((np.trace(a.T@b)-1)/2,-1,1)))
    for _ in range(20): U,_,V=np.linalg.svd((Q*w[:,None,None]).sum(0)); R=U@np.diag([1,1,np.linalg.det(U@V)])@V; e=np.array([ang(R,q) for q in Q]); w=1/(1+(e/4)**2)
    for d,m,x in zip(ds,Ms,e):
        for l in m['lights'].values(): l['dir']=[round(float(v),5) for v in R@np.array(l['stage'])]
        m['calib'].update(R_pooled=R.round(5).tolist(),own_differs_deg=round(float(x),2)); json.dump(m,open(d+'/meta.json','w'),indent=1); print(d,'differs from the pooled camera by %.1f deg'%x)
a=[x.rstrip('/') for x in sys.argv[1:]]
if a[0]=='--pool': pool(a[1:])
else: [solve(d) for d in a]
