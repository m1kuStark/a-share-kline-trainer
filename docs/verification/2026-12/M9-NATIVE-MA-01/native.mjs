/** Verification only. Hash-pin the terminal originals, check the AST of each isolated line,
 * then read its unmodified cells by unique heading. Never run this projection in the product. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { FormulaEngine } from '../../../../web/src/formula-engine/FormulaEngine.ts'
import { parseScreenExport, decodeScreenExport } from '../../../../web/src/nativeExportComparison.ts'

const originals = {
  table:'5c468427f75b03279ca19afccbb08800c83ef3fcdb038f4cb84a3a1e1e79a98c',
  formulaB:'750bd635498cddca105490d398bc2f9ea0895507ab66b535467e2a24289fa139',
  formulaC:'ab744e1dc171e5f388365d2a34aef24f44906a9deb1b06234e42c22f3d239075',
}
// The local originals keep their own file names; locate them by content hash instead of by name.
const locate=(dir,sha)=>{
  for(const entry of readdirSync(dir,{withFileTypes:true})){
    if(!entry.isFile())continue
    const bytes=readFileSync(join(dir,entry.name))
    if(createHash('sha256').update(bytes).digest('hex')===sha)return bytes
  }
  throw new Error(`local original not found in ${dir}: sha256 ${sha}`)
}

export function auditColumn(dates, native, candidate) {
  assert(dates.length > 0 && dates.length === native.length && native.length === candidate.length, 'column axes do not match')
  let compared = 0, bothEmpty = 0, maskDifferences = 0, printedDifferences = 0, outsideHalf = 0, first = null, firstFinite = null
  for(let i=0;i<dates.length;i++) {
    const text=native[i], value=candidate[i]
    assert(text==='' || /^[+-]?\d+\.\d{2}$/.test(text), 'unexpected native cell')
    assert(typeof value==='number' && (Number.isFinite(value)||Number.isNaN(value)), 'non-finite result is not a missing value')
    if(text==='') {
      if(Number.isNaN(value)){bothEmpty++; continue}
    } else if(!Number.isNaN(value)) {
      compared++; firstFinite??=i+1
      if(value<Number(text)-.005 || value>Number(text)+.005) outsideHalf++
      if(value.toFixed(2)===text) continue
      printedDifferences++; first??={date:dates[i],bar:i+1,kind:'printed',native:text,value}; continue
    }
    maskDifferences++; first??={date:dates[i],bar:i+1,kind:'mask',native:text||null,value:Number.isNaN(value)?null:value}
  }
  return {compared,bothEmpty,firstFinite,printedDifferences,maskDifferences,outsideHalf,first}
}
export function witness(dir, mutation) {
  const read=sha=>decodeScreenExport(locate(dir,sha))
  const t=parseScreenExport(read(originals.table)), engine=new FormulaEngine(), dates=t.bars.map(b=>b.date)
  assert.deepEqual([t.code,dates.length,dates[0],dates.at(-1)],['600519',420,'2025-03-12','2026-12-01'])
  const market=t.bars.map(({open,high,low,close,volume,date})=>({open,high,low,close,volume,timestamp:Date.parse(date+'T00:00:00Z')}))
  const scoped={}, observations={}
  for(const [formula, fragment, dependencies, sha] of [
    ['本机公式B','MA1:MA(C,5); MA2:MA(C,10);',['C'],originals.formulaB],
    ['本机公式C','私列AH:REF(MA(V,5),1); VOLUME:VOL;',['V','VOL'],originals.formulaC],
  ]) {
    const body=engine.parse(read(sha)).body
    for(const node of engine.parse(fragment).body) {
      const hits=body.filter(n=>n.type==='OutputDeclaration' && n.name===node.name)
      assert(hits.length===1 && isDeepStrictEqual(hits[0].value,node.value), 'source output not mapped independently')
      assert(!body.slice(0,body.indexOf(hits[0])).some(n=>['VariableDeclaration','OutputDeclaration'].includes(n.type)&&dependencies.includes(n.name.toUpperCase())), 'market operand is shadowed')
    }
    const result=engine.evaluate(fragment,market,{dialect:'tdx-a-share-v1',seriesTimeframe:'1D'})
    for(const {name,data} of result.outputs) {
      const heading=formula+'.'+name, col=t.headers.indexOf(heading)
      assert(col>=0 && t.headers.lastIndexOf(heading)===col, 'ambiguous or absent heading')
      const native=t.rows.map(row=>row[col]); const values=data.slice()
      if(name==='MA2' && mutation==='cent')values[9]=Number(native[9])+.01
      if(name==='私列AH' && mutation==='mask')values[0]=0
      const audit=auditColumn(dates,native,values)
      ;(name==='VOLUME'?observations:scoped)[heading]=audit
    }
  }
  // Assertions about shape keep an accidentally dropped column or all-empty series from passing.
  assert.deepEqual(Object.keys(scoped),['本机公式B.私列L','本机公式B.私列M','本机公式C.私列AH'])
  const shape=[[416,4],[411,9],[415,5]]
  const ok=Object.values(scoped).every((a,i)=>!a.printedDifferences && !a.maskDifferences && !a.outsideHalf && a.compared===shape[i][0] && a.bothEmpty===shape[i][1] && a.firstFinite===shape[i][1]+1)
  return {scope:'three independent outputs, not either complete formula',tableSha256:originals.table,symbol:t.code,from:dates[0],to:dates.at(-1),bars:dates.length,mutation:mutation??null,ok,scoped,observations}
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [dir,mutation]=process.argv.slice(2); if(!dir || (mutation!==undefined && !['cent','mask'].includes(mutation)))throw Error('usage: native.mjs <local-original-directory> [cent|mask]')
  const r=witness(dir,mutation); console.log(JSON.stringify(r,null,2));process.exitCode=r.ok?0:1
}
