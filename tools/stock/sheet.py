"""Contact sheets: sheet.py <outprefix> <cols> <cellw> <cellh> <file>...  (labels = first 6 letters of the name)"""
import sys,os
from PIL import Image,ImageDraw,ImageOps
pre,c,w,h=sys.argv[1],*map(int,sys.argv[2:5]); fs=sys.argv[5:]; rows=5; n=c*rows
for k in range(0,len(fs),n):
    S=Image.new('RGB',(c*w,rows*(h+12))); d=ImageDraw.Draw(S)
    for j,f in enumerate(fs[k:k+n]):
        try: im=ImageOps.exif_transpose(Image.open(f)).convert('RGB'); im.thumbnail((w,h))
        except Exception: continue
        x,y=j%c*w,j//c*(h+12); S.paste(im,(x,y)); d.text((x+2,y+h),os.path.basename(f).split('.')[0][:12],fill=(255,255,0))
    S.save(f'{pre}{k//n}.jpg',quality=85); print(f'{pre}{k//n}.jpg')
