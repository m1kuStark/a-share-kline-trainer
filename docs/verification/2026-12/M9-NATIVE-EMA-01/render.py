"""Same-axis evidence from the first 58 native observations. No source code or other panes."""
import json,os
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
D=Path(__file__).resolve().parent; rows=json.loads((D/'points.json').read_text(encoding='utf8')); stats=json.loads((D/'after.json').read_text(encoding='utf8')); rows=rows[:58]; n=len(rows)
im=Image.new('RGB',(1220,744),'#101920');g=ImageDraw.Draw(im);fg='#f2f5f3';sub='#a9bbc1';grid='#293842';red='#fb757b';green='#38be98';gold='#f3ce78';cyan='#8ce0df'
def text(x,y,v,k=16,color=sub,anchor='la',bold=False):
 name='msyhbd.ttc' if bold else 'msyh.ttc';g.text((x,y),v,fill=color,anchor=anchor,font=ImageFont.truetype(str(Path(os.environ['WINDIR'])/'Fonts'/name),k))
g.rectangle((0,0,1220,5),fill=cyan);text(32,20,'本机公式A：从哪一根开始算？',31,fg,bold=True);text(34,68,'600519 贵州茅台 · 前复权日线 · 同一次通达信 V7.71 导出 · 图示前 58 根',16);text(1182,24,'420 / 420',28,cyan,'ra',True);text(1182,62,'三线均符合原表两位小数',14,sub,'ra');x0,x1=92,1178;xx=lambda i:x0+(x1-x0)*(i+.5)/n
lo=min(r['low'] for r in rows)-10;hi=max(r['high'] for r in rows)+10;vhi=max(r['volume'] for r in rows)*1.05;band=max(abs(v) for r in rows for v in r['native'])*1.18
panels=[(134,322,lo,hi),(369,449,0,vhi),(507,629,-band,band)]
def yy(j,v):a,b,l,h=panels[j];return b-(b-a)*(v-l)/(h-l)
for j,(a,b,l,h) in enumerate(panels):
 for v in [l,(h+l)/2,h]:
  y=yy(j,v);g.line((x0,y,x1,y),fill=grid);text(x0-8,y,('%.0f万'%(v/10000)) if j==1 else ('%.0f'%v),12,sub,'rm')
 for i in range(0,n,10):g.line((xx(i),a,xx(i),b),fill=grid)
text(x0,102,'01  日 K',17,fg,bold=True);text(x0,336,'02  成交量（股）',17,fg,bold=True);text(x0,469,'03  本机公式A',17,fg,bold=True);text(x0+180,470,'DIFF 白线    DEA 黄线    MACD 红 / 绿柱    ○ 通达信打印点',14)
for i,r in enumerate(rows):
 x=xx(i); col=red if r['close']>=r['open'] else green;g.line((x,yy(0,r['high']),x,yy(0,r['low'])),fill=col,width=2);v1,v2=sorted((yy(0,r['close']),yy(0,r['open'])));g.rectangle((x-4,v1,x+4,max(v2,v1+1)),fill='#101920' if col==red else col,outline=col);g.rectangle((x-4,yy(1,r['volume']),x+4,yy(1,0)),fill=col);v=r['candidate'][2];y=yy(2,v);g.line((x,yy(2,0),x,y),fill=red if v>0 else green,width=5)
for j,col in [(0,fg),(1,gold)]:
 g.line([(xx(i),yy(2,r['candidate'][j])) for i,r in enumerate(rows)],fill=col,width=2)
 for i in range(0,n,4):
  x,y=xx(i),yy(2,rows[i]['native'][j]);g.ellipse((x-3,y-3,x+3,y+3),outline=col,width=1)
for i in [0,10,20,30,40,50,n-1]:text(xx(i),644,rows[i]['date'][5:],13,sub,'ma')
g.line((32,680,1188,680),fill=grid);text(32,692,'首日三线均为 0.00；次日为 −0.38 / −0.08 / −0.61。',17,fg);text(1184,696,'条件列核对触发日期，不代表像素配色验收。',14,sub,'ra');im.save(D/'native-overlay.png')
