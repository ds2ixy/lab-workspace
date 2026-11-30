import re,base64,gzip,json,sys
p=sys.argv[1]; s=open(p).read()
m=re.search(r'(<script id="regdata" type="application/octet-stream">)(.*?)(</script>)',s,re.S)
d=json.loads(gzip.decompress(base64.b64decode(m.group(2).strip())))
MONEY=re.compile(r'\d{1,3}(?:,\d{3})+')
for k in ('rules','handbook'):
    R=d[k]
    for c in R:
        while len(c)<6: c.append([] if len(c)==4 else "")
    # 1) bleed from previous regulation (별지서식 etc.)
    for i,c in enumerate(R):
        t=c[3]; j=t.find(c[0])
        if i>0 and R[i-1][0]!=c[0] and j>40 and '[시' in t[j:j+80]:
            R[i-1][3]+='\n'+t[:j].strip(); c[3]=t[j:]
            R[i-1][4]=R[i-1][4]+c[4]; c[4]=[]
    # 2) text before a heading that names the chunk -> previous chunk
    for i,c in enumerate(R):
        h=c[1].strip()
        if i>0 and R[i-1][0]==c[0] and re.match(r'^([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]|\[별표|\[표|붙임)',h):
            j=c[3].find(h[:12])
            if j>20:
                R[i-1][3]+='\n'+c[3][:j].strip(); c[3]=c[3][j:]
    # 3) display text: hide flattened table lines when the chunk has table images
    for c in R:
        c[6:]=[]
        if not c[4]: continue
        out=[]; hid=0
        for ln in c[3].split('\n'):
            if len(MONEY.findall(ln))>=6 or len(re.findall(r'\b\d[\d,.]*\b',ln))>=14:
                cut=re.search(r'이동\s*구간|구\s*분|거점\s*구간',ln) or MONEY.search(ln)
                pre=ln[:cut.start()].strip() if cut else ''
                out.append((pre+' ' if pre else '')+'▣ 표는 위 원문 이미지 참고'); hid+=1
            else: out.append(ln)
        if hid: c.append('\n'.join(out))
b64=base64.b64encode(gzip.compress(json.dumps(d,ensure_ascii=False,separators=(',',':')).encode(),9)).decode()
s=s[:m.start(2)]+b64+s[m.end(2):]
def rep(a,b):
    global s
    assert s.count(a)==1,(a[:60],s.count(a)); s=s.replace(a,b)
if 'disp: c[6]' not in s:
    rep('imgs: c[4] || [], aid: c[5] || "" };','imgs: c[4] || [], aid: c[5] || "", disp: c[6] || "" };')
    rep('var c = x.c, vars = x.mv.length ? x.mv : allVars, sn = regSnippet(c.text, vars);','var c = x.c, vars = x.mv.length ? x.mv : allVars, sn = regSnippet(c.disp || c.text, vars);')
open(p,'w').write(s); print('ok')
for c in d['rules']:
    if c[2]==233: print(repr(c[1][:30]), c[4], (c[6][:0] if len(c)>6 else 'nodisp'), c[3][:50].replace('\n',' '))
