"""Derived scan textures (4K): Emily linear albedo EXR + pore height + lip mask; Lee lip mask. Run with Blender's Python:
blender -b --python tools/blender/prep_scans.py"""
import OpenImageIO as o, numpy as np, os
C='data/truth/_cache/'; b='data/src/emily/tex/x/Textures/Color_raw/00_diffuse_unlit_raw.exr'; R=4096
def save(a,p,fmt='half'):
    a=np.ascontiguousarray(a if a.ndim==3 else a[...,None]).astype(np.float32); s=o.ImageSpec(a.shape[1],a.shape[0],a.shape[2],fmt); i=o.ImageOutput.create(p); i.open(p,s); i.write_image(a); i.close()
def blur(a,w):
    s=o.ImageSpec(a.shape[1],a.shape[0],a.shape[2] if a.ndim==3 else 1,'float'); B=o.ImageBuf(s); B.set_pixels(o.ROI(),np.ascontiguousarray(a if a.ndim==3 else a[...,None]).astype(np.float32))
    k=o.ImageBufAlgo.make_kernel('gaussian',w,w); return o.ImageBufAlgo.convolve(B,k).get_pixels(o.FLOAT)
a=o.ImageBufAlgo.resize(o.ImageBuf(b),roi=o.ROI(0,R,0,R,0,1,0,3)).get_pixels(o.FLOAT)[...,:3]; a=np.clip(a,.003,1); save(a,C+'emily_albedo.exr')
l=(a@np.array([.2126,.7152,.0722]))[...,None]; h=np.clip(.5+.5*np.log(l/np.maximum(blur(l,25),1e-3)),0,1); save(h,C+'emily_pores.png','uint8')
def lips(rgb,c,r,p,t0,t1):
    H=rgb.shape[0]; y,x=np.mgrid[0:H,0:H]/H*1024; e=((x-c[0])/r[0])**2+((y-c[1])/r[1])**2
    q=blur((rgb[...,0]/np.maximum(rgb[...,1],1e-3))[...,None],15)[...,0]; m=np.clip((q-t0)/(t1-t0),0,1)*np.clip((1.15-e)/.3,0,1); print(p,'rg',np.percentile(q[e<1],[5,50,95]),np.percentile(q[(e>1.3)&(e<2)],[5,50,95])); save(blur(m[...,None],9),p,'uint8')
lips(a,(512,630),(98,76),C+'emily_lips.png',2.15,2.6)
L=o.ImageBufAlgo.colorconvert(o.ImageBuf('data/src/lee/Map-COL.jpg'),'sRGB','linear').get_pixels(o.FLOAT)[...,:3]
lips(L,(512,478),(62,22),C+'lee_lips.png',2.0,2.5)
