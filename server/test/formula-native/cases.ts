import { bars, samples } from './samples'

// Compare complete results, including internal numeric locals, NaN gaps and ordered drawing events.
export const cases: typeof samples = [
  ...samples,
  { name: 'math', source: 'X:=ABS(-C); A:POW(X,2)+SQRT(X); B:ROUND2(LOG(X)+SIN(C),2); I:1/0; J:-1/0; K:0/0; Z:-0;' },
  { name: 'windows', source: 'A:HHV(H,5)-LLV(L,4); B:REF(C,2); D:SMA(C,5,2); E:SUM(C,3); F:WMA(C,4); G:DMA(C,0.2);' },
  { name: 'logic', source: 'X:=C>REF(C,1); A:IFN(X,1,2); B:BARSLAST(X); D:COUNT(X,5); E:EVERY(X,2) OR EXIST(X,3); F:FILTERX(X,3); G:BACKSET(X,2);' },
  { name: 'statistics', source: 'A:STD(C,4); B:VARP(C,5); D:SLOPE(C,3); E:FORCAST(H,4); F:RELATE(C,L,5); G:AVEDEV(C,5);' },
  { name: 'technical', source: 'A:SAR(4,2,20); B:CCI(5); D:ROC(5); E:MTM(3); F:OBV; G:TR(); J:RSI(C,6);' },
  { name: 'patterns', source: 'A:UPNDAY(C,2); B:LAST(C>O,3,1); D:BETWEEN(C,L,H); E:WINNER(C,V,H,4); F:COST(C,V,50,5); G:VALUEWHEN(C>17,L);' },
  { name: 'fields', source: 'A:OPEN+HIGH+LOW+CLOSE; B:AMOUNT/VOL; D:YEAR*10000+MONTH*100+DAY; E:WEEKDAY; F:CURRBARSCOUNT; G:TOTALBARSCOUNT(); I:ISLASTBAR; J:BARSTATUS(); K:TIME;' },
  { name: 'events', source: `T:=VARCAT('价',VAR2STR(C,1)); F:=CON2STR(C,2); DRAWTEXT(C>16,H,T),COLORRED; DRAWICON(C>17,L,1); DRAWTEXT_FIX(ISLASTBAR,0,0,0,F); STICKLINE(C>17,C,O,2,0),COLORGREEN; X:C,NODRAW;` },
  { name: 'market', source: `A:FINANCE(3); B:FINANCE(1); D:INBLOCK('样本'); E:CODELIKE('60'); F:NAMELIKE('示'); G:"SZ000001$CLOSE";`,
    options: { contextMode: 'provided', stockContext: { code: '600001', name: '示例', industry: null },
      blockNames: ['样本'], financeValue: () => 51, crossSymbolBars: () => bars.slice(2) } },
  { name: 'references', source: 'X:=N+1; A:AUX.UP(X); B:"AUX.UP#WEEK"; D:KDJ.K(9,3,3);',
    options: { parameters: [{ name: 'N', min: 1, max: 8, defaultValue: 2 }], parameterOverrides: { N: 4 },
      seriesTimeframe: '1D', auxiliaryFormulas: { AUX: { source: 'UP:MA(C,P);', parameters: [{ name: 'P', min: 1, max: 9, defaultValue: 3 }] } } } },
  { name: 'blank', source: 'X:=MISSING;\nY:=X+1;\nA:Y;\nB:FROMOPEN;\nD:C;' },
]
export const fallback = { name: 'styleWithoutComma', source: 'A:MA(C,3) COLORRED;' }
