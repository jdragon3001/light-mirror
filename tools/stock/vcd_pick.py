"""First-frame thumbnails of a varied sample of VCD2 clips, for choosing by eye."""
import csv,random,subprocess,sys,os
from concurrent.futures import ThreadPoolExecutor
B='https://vcdpublic.blob.core.windows.net/vcd2/'
r=[x for x in csv.DictReader(open('data/vcd2/vcd2_metadata.csv')) if x['vcd2_benchmarking'] in('none','TH') and int(x['video_resolution'].split('x')[0])>=1280]
random.seed(3)
pick=[]
def take(f,n):
    c=[x for x in r if f(x) and x not in pick]; random.shuffle(c); pick.extend(c[:n])
F=lambda x:float(x['token_light_percent'] or 0)
take(lambda x:F(x)>=.4,40)
take(lambda x:x['ethnicity_simplified']=='Black',25)
take(lambda x:x['ethnicity_simplified'] in('Asian','Mixed','Other'),25)
take(lambda x:x['log_scenario_id']=='S02',20)
take(lambda x:x['mos_category']=='High',20)
def go(x):
    h=os.path.basename(x['relative_path'])[:12]; o=f'data/stock/_cand/vcd/{h}.jpg'
    if os.path.exists(o): return h
    subprocess.run(['ffmpeg','-v','error','-y','-rw_timeout','40000000','-i',B+x['relative_path'],'-vf','select=gte(n\\,15)','-frames:v','1','-q:v','2',o],timeout=150)
    print(h,x['log_scenario_id'],x['ethnicity_simplified'],x['token_light_percent'],os.path.exists(o),flush=True)
def safe(x):
    try: go(x)
    except Exception as e: print('fail',e.__class__.__name__,flush=True)
with ThreadPoolExecutor(10) as p: list(p.map(safe,pick))
