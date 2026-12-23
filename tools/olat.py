"""Real faces under many known lights -> data/olat/<set>/<subject>/{base.png,lights/<id>.png,meta.json}, and the loader.

  .venv/bin/python tools/olat.py ict [subject...]              USC ICT Facial Reflectance Field Demo
  .venv/bin/python tools/olat.py polar <zip id> <take> <cam>   POLAR

base.png   the face under all lights at once (even light), sRGB curve, 8 bit.
lights/*   one light each, 16 bit, LINEAR light, in the same units: base_linear = sum(weight * light) .
meta.json  lights[id].stage = unit vector face->lamp in the rig's own axes; .dir = the same in camera space
           (x right, y up, z to the viewer), filled in by tools/olat_calib.py. No .dir means not calibrated.
Loader: load(folder) -> dict(base, lights{id: linear float32 HxWx3}, meta).
"""
import sys,os,json,glob,subprocess,zipfile,io
import numpy as np,cv2
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); D=lambda *p:os.path.join(ROOT,'data',*p)
to_srgb=lambda x:np.where(x<=.0031308,x*12.92,1.055*np.maximum(x,1e-9)**(1/2.4)-.055)
to_lin=lambda x:np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4)
def wide(a):
    """Black bars left and right, to 16:9 like a webcam: gbuffer.py cuts off heads in tall pictures."""
    k=max(0,(round(a.shape[0]*16/9)-a.shape[1]+1)//2); return np.pad(a,((0,0),(k,k),(0,0)))
def load(d,ids=None):
    m=json.load(open(os.path.join(d,'meta.json'))); r=lambda p:wide(cv2.imread(p,-1)[...,::-1])
    return dict(base=to_lin(r(os.path.join(d,'base.png')).astype('f4')/255).astype('f4'),meta=m,
        lights={i:r(os.path.join(d,'lights',i+'.png')).astype('f4')/65535*m['light_scale'] for i in (ids or m['lights'])})
def save(d,ims,weights,stage,extra,keep):
    """ims[k]: linear pictures. Gain puts the 97th percentile of the even-light person at 0.8."""
    even=sum(w*i for w,i in zip(weights,ims)); lum=even.mean(-1); g=.8/np.percentile(lum[lum>.1*np.percentile(lum,95)],97)
    os.makedirs(os.path.join(d,'lights'),exist_ok=True); cv2.imwrite(os.path.join(d,'base.png'),np.round(to_srgb(np.clip(even*g,0,1))*255).astype('u1')[...,::-1])
    scale=float(max(np.percentile(ims[k],99.99) for k in keep)*g*1.02); L={}
    for k in keep:
        i=f'{k:03d}'; cv2.imwrite(os.path.join(d,'lights',i+'.png'),np.round(np.clip(ims[k]*g/scale,0,1)*65535).astype('u2')[...,::-1]); L[i]=dict(stage=[round(float(v),5) for v in stage[k]],weight=float(weights[k]))
    h,w=lum.shape; json.dump(dict(width=w,height=h,curve='linear',base_curve='srgb',light_scale=scale,lights=L,**extra),open(os.path.join(d,'meta.json'),'w'),indent=1)
def ict(s):
    exe=D('scratch_data','fdd'); os.makedirs(os.path.dirname(exe),exist_ok=True); raw=D('scratch_data',s+'_l2.f32')
    if not os.path.exists(exe): subprocess.run(['clang','-O2','-o',exe,os.path.join(ROOT,'tools/facedemo_decode.c')],check=True)
    P,T,H,W=map(int,subprocess.run([exe,D('raw/facedemo/x',f'face-{s}/faces/{s}/level2.map'),raw],check=True,capture_output=True,text=True).stdout.split())
    a=np.maximum(np.memmap(raw,'f4','r',shape=(P*T,H,W,3))[:,::-1],0); r,c=np.divmod(np.arange(P*T),T); pol=(r+.5)*np.pi/P; az=c*2*np.pi/T
    stage=np.stack([np.sin(pol)*np.sin(az),np.cos(pol),-np.sin(pol)*np.cos(az)],-1) # the demo's own convention (main.cpp 259-261)
    save(D('olat/ict',s),a,np.sin(pol),stage,dict(source='USC ICT Facial Reflectance Field Demo, https://vgl.ict.usc.edu/Research/FaceDemo/',rig='512 directions, 11.25 deg apart, about 1 light at a time'),[k for k in range(P*T) if r[k]%2==0 and 2<=r[k]<=11 and c[k]%2==0]); os.remove(raw)
def polar(z,take,cam):
    Z=zipfile.ZipFile(D('raw/polar',z+'.zip')); rows=[l.split() for l in open(D('raw/polar/light_157.txt')) if l.strip()]; ims=[]; st=[]
    left={'C03','C04','C05','C06','C07','C10','C14','C15','C21','C22','C23'}
    for n,_,el,az in rows:
        im=cv2.imdecode(np.frombuffer(Z.read(f'{take}/{cam}/{n}'),'u1'),1)[...,::-1].astype('f4')/255
        ims.append(np.rot90(im,1 if cam in left else -1).copy()); e,a=np.radians(float(el)),np.radians(float(az)); st.append([np.cos(e)*np.sin(a),np.sin(e),np.cos(e)*np.cos(a)])
    save(D('olat/polar',f'{z}_{take}_{cam}'),ims,np.ones(len(ims)),np.array(st),dict(source='POLAR, https://huggingface.co/datasets/Rex0191/POLAR, CC BY-NC-SA 4.0',rig='156 LED lights'),range(len(ims)))
if __name__=='__main__':
    if sys.argv[1]=='ict':
        for s in sys.argv[2:] or 'tim paul hp eric westley jessica andrew emily'.split(): ict(s); print(s,flush=True)
    else: polar(*sys.argv[2:])
