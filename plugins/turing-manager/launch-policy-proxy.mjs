// "codex app-server proxy" transports raw WebSocket bytes over stdio.
// No TCP listener, URL argument, configurable endpoint or auth material.
import {createHash,randomBytes} from 'node:crypto'

const requireValid=ok=>{if(!ok)throw Error('PRESERVE')}
function frame(data,opcode){
 const mask=randomBytes(4),payload=Buffer.from(data)
 requireValid(payload.length<=65535)
 const prefix=payload.length<126?Buffer.from([128|opcode,128|payload.length]):
  Buffer.from([128|opcode,254,payload.length>>>8,payload.length&255])
 for(let i=0;i<payload.length;i++)payload[i]^=mask[i%4]
 return Buffer.concat([prefix,mask,payload])
}

export function proxyTransport(child,receive,stop){
 const key=randomBytes(16).toString('base64')
 const expected=createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
 let buffer=Buffer.alloc(0),connected=false,closed=false
 const send=text=>child.stdin.write(frame(text,1))
 const decode=new TextDecoder('utf-8',{fatal:true})
 function read(data){
  if(closed)return
  try{
   buffer=Buffer.concat([buffer,data])
   if(!connected){
    const i=buffer.indexOf('\r\n\r\n')
    requireValid(buffer.length<=8192)
    if(i===-1)return
    const headers=buffer.subarray(0,i).toString('ascii').split('\r\n')
    requireValid(headers.shift()==='HTTP/1.1 101 Switching Protocols'&&
      headers.some(h=>/^upgrade: websocket$/i.test(h))&&headers.some(h=>/^connection: upgrade$/i.test(h))&&
      headers.some(h=>/^sec-websocket-accept: /i.test(h)&&h.split(': ')[1]===expected))
    connected=true
    buffer=buffer.subarray(i+4)
    send(initial)
   }
   while(buffer.length>=2){
    // Uncompressed, unfragmented server text messages and keepalives only.
    const opcode=buffer[0]
    let length=buffer[1],offset=2
    requireValid([129,137,138].includes(opcode)&&length<128&&(opcode===129||length<126))
    if(length>=126){
     offset=length===126?4:10
     if(buffer.length<offset)return
     length=offset===4?buffer.readUInt16BE(2):Number(buffer.readBigUInt64BE(2))
     requireValid(length<1048576)
    }
    if(buffer.length<offset+length)return
    const content=buffer.subarray(offset,offset+length)
    buffer=buffer.subarray(offset+length)
    if(opcode===129)receive(decode.decode(content))
    if(opcode===137)child.stdin.write(frame(content,10))
   }
  }catch{closed=true;stop()}
 }
 let initial
 child.stdout.on('data',read)
 return {
  write(text){
   if(connected)return send(text)
   requireValid(!initial)
   initial=text
   child.stdin.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: '+
    key+'\r\nSec-WebSocket-Version: 13\r\n\r\n')
  },
  close(){closed=true;child.stdout.off('data',read)}
 }
}
