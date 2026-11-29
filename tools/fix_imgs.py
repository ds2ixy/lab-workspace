import re,base64,gzip,json,sys,collections
p=sys.argv[1]; s=open(p).read()
m=re.search(r'(<script id="regdata" type="application/octet-stream">)(.*?)(</script>)',s,re.S)
d=json.loads(gzip.decompress(base64.b64decode(m.group(2).strip())))
def toks(t):
    nums=set(re.findall(r'\d[\d,.]{2,}',t))
    ko=re.findall(r'[가-힣]{2,}',t)
    big=set()
    for w in ko:
        for i in range(len(w)-1): big.add(w[i:i+2])
    return nums,big
moved=0; heads=0
for k in ('rules','handbook'):
    R=d[k]
    for c in R:
        while len(c)<5: c.append([])
        if c[4] is None: c[4]=[]
    owner={}
    for i,c in enumerate(R):
        for f in c[4]: owner[f]=i
    ct=[toks(c[3]) for c in R]
    new=collections.defaultdict(list)
    for f,i in owner.items():
        try: t=open('/tmp/allimg/txt/'+f+'.txt').read()
        except: new[i].append(f); continue
        n,bg=toks(t)
        pg=R[i][2]; best=i; bs=-1; orig=None
        for j in range(max(0,i-8),min(len(R),i+9)):
            if R[j][0]!=R[i][0] or abs(R[j][2]-pg)>1: continue
            cn,cb=ct[j]
            sc=len(n&cn)*3+len(bg&cb)/max(1,len(bg))*10
            if j==i: orig=sc
            if sc>bs: bs,best=sc,j
        if (len(n)+len(bg))<4 or orig is None or bs < orig*1.5+2: best=i
        if best!=i: moved+=1
        new[best].append(f)
    for i,c in enumerate(R):
        c[4]=sorted(new.get(i,[]), key=lambda f:[int(x) for x in re.findall(r'\d+',f)])
    # empty heads -> derive from roman/number heading lines
    for c in R:
        if not c[1].strip():
            mm=re.search(r'(?:^|\n)\s*((?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]|\[별표\s*\d+\]|\[표\s*\d+\]|붙임)[.\s][^\n<]{2,30})',c[3])
            if mm: c[1]=re.sub(r'\s+',' ',mm.group(1)).strip()[:40]; heads+=1
b64=base64.b64encode(gzip.compress(json.dumps(d,ensure_ascii=False,separators=(',',':')).encode(),9)).decode()
s=s[:m.start(2)]+b64+s[m.end(2):]
open(p,'w').write(s); print('moved',moved,'heads',heads)
for c in d['rules']:
    if c[2]==233: print(c[1][:40], c[4])
