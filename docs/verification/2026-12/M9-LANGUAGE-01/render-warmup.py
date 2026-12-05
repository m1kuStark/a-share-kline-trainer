"""Render the probe's first 64 bars with gaps preserved. No private formula source is read."""
import json, os, math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
root=Path(__file__).resolve().parent
j=json.loads((root/'macd-warmup.json').read_text(encoding='utf-8'))
rows=j['points']; n=len(rows); assert n==j['displayed']==64
fontroot=Path(os.environ['WINDIR'])/'Fonts'
def font(sz,bold=False):return ImageFont.truetype(str(fontroot/('msyhbd.ttc' if bold else 'msyh.ttc')), sz)
im=Image.new('RGB',(1240,768),'#10191d'); g=ImageDraw.Draw(im)
white='#edf2ef'; soft='#9badb1'; gray='#63787d'; accent='#edb573'; up='#f1696d'; down='#36ba91'; grid='#26373c'; line='#41565b'
def txt(x,y,s,sz=15,fill=soft,bold=False,anchor='la'):g.text((x,y),s,fill=fill,font=font(sz,bold),anchor=anchor)
g.rectangle((0,0,1240,5), fill=accent)
txt(36,22,'本机公式A｜从第一根 K 线看暖机',31,white,True)
txt(38,75,'600519 贵州茅台  ·  日线  ·  前复权归档   /   2001-08-27 至 '+j['cutoff'],16,soft)
txt(1203,32,'M9  /  数值对照',18,accent,True,'ra');txt(1203,77,'同一时间轴  ·  前 64 根',15,soft,False,'ra')
x0,x1=96,1194
x=lambda i:x0+(x1-x0)*(i+0.5)/n
hi=max(r['h'] for r in rows); lo=min(r['l'] for r in rows); pad=(hi-lo)*.09; lo-=pad;hi+=pad
volhi=max(r['volume'] for r in rows)*1.08
nums=[v for r in rows for v in (r['dif'],r['dea'],r['macd']) if v is not None]; bound=max(map(abs,nums))*1.14
panels=[(166,338,lo,hi),(379,459,0,volhi),(520,660,-bound,bound)]
def coord(v,p):t,b,low,high=p;return b-(v-low)/(high-low)*(b-t)
for idx,(t,b,l,h) in enumerate(panels):
 g.rectangle((x0,t,x1,b),fill='#152126',outline=grid)
 cuts=4 if idx==0 else 2
 for k in range(cuts+1):
  v=l+(h-l)*k/cuts; yy=coord(v,panels[idx]);g.line((x0,yy,x1,yy),fill=line if idx==2 and k==1 else grid)
  label=('{:.1f}M'.format(v/1e6) if idx==1 else '{:.2f}'.format(v));txt(x0-10,yy,label,12,soft,False,'rm')
 for pos in [0,15,31,47,63]:g.line((x(pos),t,x(pos),b),fill=grid)
txt(x0,132,'K 线｜归档价格',16,white,True);txt(x1,133,'红涨绿跌　阳空阴实',13,soft,False,'ra')
txt(x0,346,'成交量｜原表单位：股',15,white,True)
txt(x0,473,'指标输出',16,white,True);txt(x0+112,475,'DIFF',14,white,True);txt(x0+176,475,'DEA',14,accent,True);txt(x0+237,475,'MACD 柱',14,soft,True)
w=(x1-x0)/n*.27
for i,r in enumerate(rows):
 xx=x(i); color=up if r['c']>=r['o'] else down
 g.line((xx,coord(r['h'],panels[0]),xx,coord(r['l'],panels[0])),fill=color,width=1)
 a,b=sorted([coord(r['o'],panels[0]),coord(r['c'],panels[0])]);g.rectangle((xx-w,a,xx+w,max(a+1,b)),outline=color,fill='#152126' if r['c']>=r['o'] else color,width=1)
 g.rectangle((xx-w,coord(r['volume'],panels[1]),xx+w,panels[1][1]),fill=color)
 if r['macd'] is not None:
  a,b=sorted([coord(0,panels[2]),coord(r['macd'],panels[2])]);g.rectangle((xx-w*.78,a,xx+w*.78,max(a+1,b)),fill=up if r['macd']>=0 else down)
for key,col in [('dif',white),('dea',accent)]:
 prev=None
 for i,r in enumerate(rows):
  if r[key] is None:prev=None;continue
  pt=(x(i),coord(r[key],panels[2]))
  if prev:g.line((prev,pt),fill=col,width=2)
  prev=pt
for idx,key,label,align in [(25,'dif','第 26 根 · DIFF','ra'),(33,'dea','第 34 根 · DEA 与柱','la')]:
 xx=x(idx)
 for yy in range(panels[2][0],panels[2][1],9):g.line((xx,yy,xx,yy+3),fill=gray)
 yy=coord(rows[idx][key],panels[2]);g.ellipse((xx-3,yy-3,xx+3,yy+3),fill=accent if idx==33 else white)
 txt(xx-7 if align=='ra' else xx+7,497,label,13,accent,False,align)
for pos in [0,15,31,47,63]:txt(x(pos),672,rows[pos]['date'][5:],13,soft,False,'ma')
g.line((36,712,1204,712),fill=grid);txt(38,724,'用 64 根单独重算，与 520 根结果的前 64 根逐点一致。空值未补零。前复权归档可出现负价，不是当时的成交价。',13,soft)
txt(1203,749,'候选数值图，不是通达信原屏或逐柱验收结论。',12,accent,False,'ra')
im.save(root/'macd-warmup.png', optimize=True)
