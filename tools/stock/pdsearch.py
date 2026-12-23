"""Public-domain photo candidates by caption, through Hugging Face's open search service. pdsearch.py <outdir> <query>...
PD12M (CC0 / public domain mark) and Megalith-10M (Flickr pictures marked free of copyright). Drops art and children by caption;
the final choice is made by eye."""
import json,sys,os,re,time,subprocess,urllib.parse
out,qs=sys.argv[1],sys.argv[2:]; os.makedirs(out,exist_ok=True); ix=out+'/index.json'; idx=json.load(open(ix)) if os.path.exists(ix) else {}
curl=lambda *a:subprocess.run(['curl','-sfL','-m','90','--retry','3','--retry-all-errors',*a],capture_output=True).stdout
NO=re.compile(r'\b(paint\w*|drawing|illustrat\w*|engrav\w*|etching|poster|statue|sculpture|cartoon|anime|digital|render\w*|print|boys?|girls?|child\w*|kids?|bab(y|ies)|toddlers?|teen\w*|students?|book cover|stamp|black and white|president|senator|mosaic|sketch|mannequin|doll)\b',re.I)
YES=re.compile(r"\b(man|woman|men|women|person|face|his|her)\b",re.I)
for q in qs:
  n=0
  for ds in ('Spawning/PD12M','aipicasso/megalith-10m-florence2'):
    for off in (0,100):
        b=curl('https://datasets-server.huggingface.co/search?'+urllib.parse.urlencode(dict(dataset=ds,config='default',split='train',query=q,length=100,offset=off)))
        try: rows=json.loads(b)['rows']
        except Exception: print('fail',ds,q,b[:120],flush=True); continue
        for r in rows:
            r=r['row']; u=r.get('url') or r.get('url_highres') or r.get('image_url') or next((v for v in r.values() if isinstance(v,str) and v.startswith('http')),None); c=r.get('caption') or max((v for v in r.values() if isinstance(v,str)),key=len)
            if not u or NO.search(c) or not YES.search(c) or min(r.get('width') or 9999,r.get('height') or 9999)<800: continue
            k=re.sub(r'\W','',u)[-20:-4]
            if k not in idx: idx[k]=dict(url=u,caption=c,license=r.get('license','Megalith-10M: Flickr, no known copyright limits'),source=r.get('source',ds),page=r.get('url_source',''),q=q); n+=1
        time.sleep(1)
  print(q,n,flush=True); json.dump(idx,open(ix,'w'),indent=0)
for k,v in ({} if '--index-only' in sys.argv else idx).items():
    o=f'{out}/{k}.jpg'
    if os.path.exists(o): continue
    u=re.sub(r'_[a-z]\.jpg$','_n.jpg',v['url']) if 'staticflickr' in v['url'] else v['url']
    b=curl(u)
    if b: open(o+'.t','wb').write(b); os.rename(o+'.t',o)
print('DONE',len(idx))
