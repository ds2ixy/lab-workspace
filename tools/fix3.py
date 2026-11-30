# hide flattened table text using OCR of the chunk's table images
import re,base64,gzip,json,sys
p=sys.argv[1]; s=open(p).read()
m=re.search(r'(<script id="regdata" type="application/octet-stream">)(.*?)(</script>)',s,re.S)
d=json.loads(gzip.decompress(base64.b64decode(m.group(2).strip())))
def ocr(f):
    try: return open('/tmp/allimg/txt/'+f+'.txt').read()
    except: return ''
NUM=re.compile(r'\d[\d,.]*\d|\d')
def bigr(t):
    b=set()
    for w in re.findall(r'[가-힣]{2,}',t):
        for i in range(len(w)-1): b.add(w[i:i+2])
    return b
tot=0
for k in ('rules','handbook'):
    for c in d[k]:
        c[6:]=[]
        if not c[4]: continue
        O=' '.join(ocr(f) for f in c[4]); onum=set(NUM.findall(O.replace(' ',''))) | set(NUM.findall(O)); obg=bigr(O)
        # split into sentence-ish segments by line and by bullet marks
        out=[]; hid=0
        for ln in c[3].split('\n'):
            segs=re.split(r'(?=\[ ?적용 기준|¡|※|\[별표|\[표)',ln)
            keep=[]
            for sg in segs:
                nums=[x for x in NUM.findall(sg) if len(x)>=2]
                bg=bigr(sg)
                nm=sum(1 for x in nums if x in onum)/max(1,len(nums))
                bm=len(bg&obg)/max(1,len(bg))
                prose = bool(re.match(r'\s*(¡|※|\[ ?적용|•|-|·|ㅇ|○|①|②|③)',sg)) or bool(re.search(r'(함|음|됨|다)(\.|\s*$)',sg))
                tabular = len(sg)>=60 and not prose and ((len(nums)>=4 and nm>=0.5) or (bm>=0.7 and len(bg)>=15))
                if tabular:
                    mm=re.match(r'\s*((?:\d+\.|[ⅠⅡⅢⅣⅤ]\.|\[별표\s*\d+\]|\[표\s*\d+\])[^0-9∙•·]{2,40}?)(?=\s(?:구\s*분|이동|거점|\d|1급|\S+\s*\d))',sg)
                    pre=mm.group(1).strip() if mm else ''
                    keep.append((pre+' ' if pre else '')+'▣ 표는 위 원문 이미지 참고\n'); hid+=1
                else: keep.append(sg)
            out.append(''.join(keep))
        if hid: c.append('\n'.join(out)); tot+=1
b64=base64.b64encode(gzip.compress(json.dumps(d,ensure_ascii=False,separators=(',',':')).encode(),9)).decode()
s=s[:m.start(2)]+b64+s[m.end(2):]
open(p,'w').write(s); print('chunks with hidden tables',tot)
for c in d['rules']:
    if c[2]==233 and len(c)>6: print('---',c[1][:30]); print(c[6][:500])
