/** Revokes independent research when another UI creates a training. No symbol, date, source or file is sent. */
const CHANNEL='trainer-training-activity', START='started'
export function notifyTrainingStarted<T>(response:T):T {
  if(typeof window==='undefined')return response
  window.dispatchEvent(new Event(CHANNEL))
  try{const channel=new BroadcastChannel(CHANNEL);channel.postMessage(START);channel.close()}catch{/* local status polling is the fallback */}
  return response
}
export function observeTrainingStarted(revoke:()=>void){
  window.addEventListener(CHANNEL,revoke);let channel:BroadcastChannel|undefined
  try{channel=new BroadcastChannel(CHANNEL);channel.onmessage=e=>{if(e.data===START)revoke()}}catch{/* still poll local status */}
  return ()=>{window.removeEventListener(CHANNEL,revoke);channel?.close()}
}
