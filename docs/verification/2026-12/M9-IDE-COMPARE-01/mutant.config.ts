// Evidence-only fault injection. Vite transforms the product in memory for ONE mutant;
// the application, the real vitest config, the oracle tests and private files stay unchanged.
import { defineConfig, mergeConfig } from 'vitest/config'
import base from '../../../../server/vitest.config'
const mutation=process.env.M9_COMPARE_MUTATION
const changes:Record<string,[string,string]>={
  wide:['tolerance=0.5*10**-digits','tolerance=5*10**-digits'],
  dates:["if(a!==b)record('condition'","if(false)record('condition'"],
}
if(!mutation || !(mutation in changes)) throw new Error('Select wide or dates')
const [before,after]=changes[mutation]
export default mergeConfig(base,defineConfig({plugins:[{name:'comparison-negative-control',enforce:'pre',transform(code,id){
  if(!id.replaceAll('\\','/').endsWith('/web/src/nativeExportComparison.ts'))return
  if(code.split(before).length!==2)throw new Error('Mutation anchor missing or ambiguous')
  return code.replace(before,after)
}}]}))
