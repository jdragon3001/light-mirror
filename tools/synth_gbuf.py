"""Analytic test scene: a ball head with a nose in front of a wall and desk. Exact depth and normals."""
import numpy as np, json, os, sys
from PIL import Image
o=sys.argv[1] if len(sys.argv)>1 else 'data/gbuf/synth'; os.makedirs(o,exist_ok=True)
W,H=1280,720; fov=np.radians(42); f=.5*H/np.tan(fov/2)
y,x=np.mgrid[0:H,0:W]; d=np.stack([(x+.5-W/2)/f,-(y+.5-H/2)/f,-np.ones_like(x,float)],-1)
D=np.full((H,W),np.inf); N=np.zeros((H,W,3)); A=np.zeros((H,W)); P=np.zeros((H,W),np.uint8)
def sph(c,r,part,sc=(1,1,1)):
    global D,N,A,P
    s=np.array(sc); dd=d/s; cc=np.array(c)/s; a=(dd**2).sum(-1); b=(dd*cc).sum(-1); q=b*b-a*((cc**2).sum()-r*r); h=q>0
    t=np.where(h,(b-np.sqrt(np.maximum(q,0)))/a,np.inf); m=t<D; n=(dd*t[...,None]-cc)/s; n/=np.linalg.norm(n,axis=-1,keepdims=True)+1e-9
    D=np.where(m,t,D); N=np.where(m[...,None],n,N); A=np.where(m,1,A); P=np.where(m,part,P)
np.seterr(all='ignore')
sph((0,0,-.65),.1,1,(.8,1.1,.95)); sph((0,-.01,-.552),.018,1,(.8,1.3,1.2)); sph((0,-.33,-.72),.2,5,(1.1,.95,.6))
bg=np.full((H,W),1.6); bn=np.zeros((H,W,3)); bn[...,2]=1
desk=-.24/np.minimum(d[...,1],-1e-6); m=(desk<bg)&(d[...,1]<0); bg=np.where(m,desk,bg); bn[m]=[0,1,0]
fg=np.isfinite(D); D=np.where(fg,D,bg); N=np.where(fg[...,None],N,bn)
col=np.where(P[...,None]==1,[.55,.33,.24],[.1,.13,.2]); bc=np.where(m[...,None],[.3,.2,.12],[.45,.43,.4])
def shade(c,n): return np.clip(c*.12*(.7+.3*n[...,1:2]),0,1)
enc=lambda c:(np.where(c<=.0031308,c*12.92,1.055*np.maximum(c,1e-9)**(1/2.4)-.055)*255).astype(np.uint8)
B=enc(shade(bc,bn)); C=np.where(fg[...,None],enc(shade(col,N)),B)
Image.fromarray(C).save(o+'/color.png'); Image.fromarray(B).save(o+'/bg_color.png')
for n,a in dict(depth=D,normal=N,alpha=A,bg_depth=bg,bg_normal=bn).items(): a.astype('f4').tofile(f'{o}/{n}.f32')
P.tofile(o+'/parts.u8'); json.dump(dict(width=W,height=H,fovY=float(fov),maps={},source='synthetic'),open(o+'/meta.json','w'))
