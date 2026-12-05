"""Independent exact oracle for both sides of decimal half-quanta. Public synthetic numbers only."""
from fractions import Fraction
from pathlib import Path
import hashlib, json, math, subprocess, sys

cases=[]
for d in range(7):
    scale=10**d
    for integer in [0,1,-1,9,-9,25,-25,125,-125,905,-905,123456,-123456,10**13+1,-10**13-1,10**15,-10**15]:
        # integer is the printed value in units of its last decimal place. Rows satisfy the existing distinguishability guard.
        if abs(integer/scale)*sys.float_info.epsilon>=0.5/scale: continue
        digits=str(abs(integer)).zfill(d+1); text=('-' if integer<0 else '')+(digits[:-d]+'.'+digits[-d:] if d else digits)
        for direction in [-1,1]:
            boundary=Fraction(2*integer+direction,2*scale); nearest=float(boundary)
            for x in [math.nextafter(nearest,-math.inf),nearest,math.nextafter(nearest,math.inf)]:
                cases.append([text,x,d,abs(Fraction.from_float(x)-Fraction(text))<=Fraction(1,2*scale)])
for x in [0.0,-0.0,math.ulp(0.0),-math.ulp(0.0),sys.float_info.max,-sys.float_info.max]:
    cases.append(['0.000000',x,6,abs(Fraction.from_float(x))<=Fraction(1,2*10**6)])
encoded=json.dumps(cases,separators=(',',':'),allow_nan=False).encode();script="import{readFileSync}from'node:fs';import{printedDifference}from'./web/src/nativeExportComparison.ts';const rows=JSON.parse(readFileSync(0,'utf8')); console.log(JSON.stringify(rows.map(([p,x,d])=>printedDifference(p,x,.5*10**-d)===null)));"
# Extra argument runs the unmodified old function (supplies its tolerance); the fixed implementation uses the original printed text.
run=subprocess.run(['node','--import','tsx','--input-type=module','-e',script],input=encoded,capture_output=True,check=True);actual=json.loads(run.stdout); assert len(cases)==len(actual)
miss=[{'printed':p,'binary64Hex':float(x).hex(),'digits':d,'expectedInside':ok,'actualInside':got} for (p,x,d,ok),got in zip(cases,actual) if ok!=got];print(json.dumps({'oracle':'fractions.Fraction(printed text) vs Fraction.from_float(binary64), inclusive half-quantum; independent of engine output','fixturesSha256':hashlib.sha256(encoded).hexdigest(),'checked':len(cases),'falseMatches':sum(not x['expectedInside'] for x in miss),'falseDifferences':sum(x['expectedInside'] for x in miss),'mismatchExamples':miss[:4]},indent=2));sys.exit(int(bool(miss)))
