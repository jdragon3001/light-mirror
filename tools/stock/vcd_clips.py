"""Fetch the first part of chosen VCD2 clips (lossless FFV1, so a file prefix plays). Resumes. Two at a time, no decoding."""
import os,subprocess,time
from concurrent.futures import ThreadPoolExecutor
B='https://vcdpublic.blob.core.windows.net/vcd2/raw/mkv/'
L=[l.strip().split('/')[-1] for l in open('data/vcd2/raw_mkv_list.txt')]
PICK='616c6fadf129 fb4c83172331 7b26b9b46ef3 bc8766750010 e84ea7eae33e 660c889ca656 aa5f3a44fd58 71e22a082b30 64cd95b926af f6ec110afe82 80b162bc1d07 807941e681ec'.split()
WANT=36_000_000; STEP=2_000_000
def go(h):
    u=B+next(x for x in L if x.startswith(h)); o=f'data/stock/_cand/vcdraw/{h}.mkv'; bad=0
    if os.path.exists(f'data/vcd2/{h}.mkv') and os.path.getsize(f'data/vcd2/{h}.mkv')>=WANT: return
    while bad<40:
        n=os.path.getsize(o) if os.path.exists(o) else 0
        if n>=WANT: break
        t=o+'.seg'
        c=subprocess.run(['curl','-s','-m','120','--connect-timeout','15','-r',f'{n}-{n+STEP-1}','-w','%{http_code}','-o',t,u],capture_output=True,text=True).stdout
        if c=='416': break
        if c=='206' and os.path.getsize(t): open(o,'ab').write(open(t,'rb').read())  # a cut-off range is still a true prefix
        else: bad+=1; time.sleep(3)
    print(time.strftime('%T'),h,os.path.getsize(o) if os.path.exists(o) else 0,flush=True)
with ThreadPoolExecutor(2) as p: list(p.map(go,PICK))
print('DONE',flush=True)
