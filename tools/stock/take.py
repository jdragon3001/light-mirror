"""Fetch chosen Megalith photos at full size into data/stock/lamp and note their source. take.py <flickr photo number>..."""
import json,sys,os,subprocess
ix={v['url'].rstrip('/').split('/')[-1]:v for v in json.load(open('data/stock/_cand/pd/index.json')).values()}; p='data/stock/lamp/sources.json'; S=json.load(open(p)) if os.path.exists(p) else {}
for n in sys.argv[1:]:
    v=ix[n]; o=f'data/stock/lamp/flickr_{n}.jpg'
    if not os.path.exists(o): subprocess.run(['curl','-sfL','-m','90','--retry','3','--retry-all-errors','-o',o,v['img']])
    if os.path.exists(o): S[f'flickr_{n}.jpg']=dict(page=v['url'],licence='listed by Megalith-10M as CC0 / public domain / no known copyright',caption=v['caption'].strip())
json.dump(S,open(p,'w'),indent=1); print(len(S))
