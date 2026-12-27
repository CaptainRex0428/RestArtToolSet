import {launchEvent} from './launch-policy.mjs'
import {cliPath} from './launch-policy-app.mjs'
try{
 let bytes=0
 const blocks=[]
 for await(const chunk of process.stdin){
  bytes+=chunk.length
  if(bytes>1048576)break
  blocks.push(chunk)
 }
 if(bytes<=1048576){
  const sid=launchEvent(JSON.parse(Buffer.concat(blocks).toString('utf8').replace(/^\uFEFF/,'')))
  if(sid&&cliPath())(await import('./panel-bridge.mjs')).startLaunchBridge(sid)
 }
}catch{/* No model context or error output. */}
