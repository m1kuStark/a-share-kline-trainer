"""Independent arithmetic controls (stdlib struct, not the TS kernel); draw the terminal series on one axis.
No native code/private formula text is copied. The chart is an evidence diagram, not a product screenshot.
Usage: py report.py <original-screen-export> <final-after.json> <output.png>
"""
import hashlib, json, struct, sys
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

def f32(x): return struct.unpack('<f',struct.pack('<f',x))[0]
def render_decimal(x): return str(Decimal.from_float(x).quantize(Decimal('.01'),rounding=ROUND_HALF_UP))

def main(src, receipt_path, out):
    receipt=json.loads(Path(receipt_path).read_text(encoding='utf-8-sig')); data=Path(src).read_bytes()
    assert receipt['ok'] and receipt['mutation'] is None and hashlib.sha256(data).hexdigest()==receipt['tableSha256']
    lines=[line for line in data.decode('gb18030').splitlines() if line.strip()]
    headers=[x.strip() for x in lines[1].split('\t')]; rows=[[x.strip() for x in row.split('\t')] for row in lines[2:-1]]
    def series(h):
        assert headers.count(h)==1; return [r[headers.index(h)] for r in rows]
    dates=[datetime.strptime(s,'%Y/%m/%d').date().isoformat() for s in series('时间')]; assert (len(rows),dates[0],dates[-1])==(receipt['bars'],receipt['from'],receipt['to'])
    close=list(map(float,series('收盘'))); vol=[float(s)/100 for s in series('成交量')]; models={}
    for col,inp,n,shift in [('本机公式B.私列L',close,5,0),('本机公式B.私列M',close,10,0),('本机公式C.私列AH',vol,5,1)]:
        native=series(col); assert native[:n-1+shift]==['']*(n-1+shift); models[col]={}
        for model in ('double-reverse','float32-final-only','float32-oldest-first','float32-newest-sum-only','float32-newest-first'):
            different=[0,0]; outside=0
            for i in range(n-1+shift,len(rows)):
                samples=inp[i+1-shift-n:i+1-shift]; acc=0.0
                for val in (samples if model=='float32-oldest-first' else reversed(samples)):
                    acc=f32(acc+f32(val)) if model.startswith(('float32-oldest','float32-newest')) else acc+val
                value=acc/n if model in ('double-reverse','float32-newest-sum-only') else f32(acc/n)
                if render_decimal(value)!=native[i]: different[i>=len(rows)//2]+=1
                if value<float(native[i])-.005 or value>float(native[i])+.005: outside+=1
            models[col][model]={'printedDifferencesByHalf':different,'outsideHalf':outside}
        assert models[col]['float32-newest-first']=={'printedDifferencesByHalf':[0,0],'outsideHalf':0}
    print(json.dumps(models,ensure_ascii=True,indent=2))
    W,H=1100,806;im=Image.new('RGB',(W,H),'#101921');d=ImageDraw.Draw(im)
    def font(size,bold=False): return ImageFont.truetype('C:/Windows/Fonts/msyh'+('bd' if bold else '')+'.ttc',size)
    def txt(at,text,size=16,color='#dae5e9',bold=False,anchor=None): d.text(at,text,font=font(size,bold),fill=color,anchor=anchor)
    teal='#73d5c9'; dim='#9bb0bc'; grid='#33444e'; red='#fa7d74'; green='#4cb599'; gold='#ffbe69'; blue='#82b9ff'
    txt((38,24),'公式核对   /   600519 贵州茅台',18,teal,True);txt((38,55),'三条均线的数值与暖机空格，逐柱一致',32,'#f2f5f6',True)
    txt((40,108),f"同次通达信日线原表 · 前复权 · {dates[0]} 至 {dates[-1]} · {len(dates)} 根",17,dim)
    cols=[('本机公式B.私列L','5 日收盘均线'),('本机公式B.私列M','10 日收盘均线'),('本机公式C.私列AH','昨日 5 日均量')]
    for k,(col,title) in enumerate(cols):
        a=receipt['scoped'][col];x=38+k*345;d.rounded_rectangle((x,152,x+331,228),6,fill='#1c2b34');txt((x+13,159),title,17,'#ebf1f3',True)
        txt((x+13,191),f"{a['compared']} 个数值  ·  {a['bothEmpty']} 个空格  ·  0 差异",15,teal)
    n=48;x0,x1=112,1042;xx=lambda i:x0+(i+.5)*(x1-x0)/n
    txt((39,248),f"起算窗口前 {n} 根   {dates[0]} — {dates[n-1]}",17,'#ebf1f3',True)
    def numeric(col): return [float(x) if x else None for x in series(col)[:n]]
    o,h,l,c=map(numeric,['开盘','最高','最低','收盘']); v=vol[:n]; av5=numeric(cols[0][0]); av10=numeric(cols[1][0]); vv=numeric(cols[2][0]); dif,dea,hist=map(numeric,['本机公式A.DIFF','本机公式A.DEA','本机公式A.MACD']); ticks=(0,9,19,29,39,47)
    def axes(y0,y1,lo,hi,lab,zero_floor=False):
        pad=(hi-lo)*.07 or 1; hi+=pad;lo=0 if zero_floor else lo-pad;yy=lambda val:y1-(val-lo)*(y1-y0)/(hi-lo)
        for v0 in [lo,(lo+hi)/2,hi]:
            y=yy(v0);d.line((x0,y,x1,y),fill=grid);txt((99,y),f'{v0:,.0f}',12,dim,anchor='rm')
        for idx in ticks:d.line((xx(idx),y0,xx(idx),y1),fill='#25353d')
        txt((39,y0-28),lab,15,dim);return yy
    def curve(vals,yy,color):
        for i in range(1,n):
            if vals[i-1] is not None and vals[i] is not None:d.line((xx(i-1),yy(vals[i-1]),xx(i),yy(vals[i])),fill=color,width=2)
    py=axes(306,440,min(l),max(h),'日 K · 元');txt((766,274),'━ 5 日',15,gold);txt((866,274),'━ 10 日',15,blue)
    for i in range(n):
        color=red if c[i]>=o[i] else green;x=xx(i);d.line((x,py(l[i]),x,py(h[i])),fill=color);a,b=sorted([py(o[i]),py(c[i])]);d.rectangle((x-4,a,x+4,max(a+1,b)),outline=color,fill='#101921' if c[i]>=o[i] else color)
    curve(av5,py,gold);curve(av10,py,blue)
    vy=axes(487,571,0,max(v),'成交量 · 手',zero_floor=True);txt((766,454),'━ 昨日 5 日均量',15,gold)
    for i,a in enumerate(v):d.rectangle((xx(i)-4,vy(a),xx(i)+4,vy(0)),fill=red if c[i]>=o[i] else green)
    curve(vv,vy,gold)
    my=axes(617,704,min(0,*dif,*dea,*hist),max(0,*dif,*dea,*hist),'参照 · 原表 MACD');txt((766,584),'━ DIFF',15,blue);txt((866,584),'━ DEA',15,gold)
    d.line((x0,my(0),x1,my(0)),fill=dim)
    for i,a in enumerate(hist):
        top,bottom=sorted([my(a),my(0)]);d.rectangle((xx(i)-3,top,xx(i)+3,bottom),fill=red if a>=0 else green)
    curve(dif,my,blue);curve(dea,my,gold)
    for i in ticks:txt((xx(i),716),dates[i][5:],13,dim,anchor='mt')
    d.line((38,752,1062,752),fill=grid);txt((39,765),'图线取自原表；计数取自训练器逐格核对。仅证明这三列，不代表两份完整公式通过。',15,dim)
    im.save(out)
if __name__=='__main__': main(*sys.argv[1:])
