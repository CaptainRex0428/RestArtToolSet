# Godot 中文字体的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function auditGlyphs({override,theme,defaultFont,fonts,text,dynamic,dynamicComplete,build,run}){
  const first=override??theme??defaultFont
  if(typeof text!=='string'||!Array.isArray(dynamic)||!dynamic.every(t=>typeof t==='string'))throw TypeError('text samples')
  const wanted=[...new Set((text+dynamic.join('')).replace(/\s/gu,''))]
  const chain=[],covered=new Set()
  let unknown=false
  function visit(name){
    if(chain.includes(name))return
    chain.push(name)
    const font=fonts&&Object.hasOwn(fonts,name)?fonts[name]:null
    if(!name||typeof font?.glyphs!=='string'||!Array.isArray(font.fallbacks)){unknown=true;return}
    for(const c of font.glyphs)covered.add(c)
    for(const next of font.fallbacks)visit(next)
  }
  visit(first)
  const missing=wanted.filter(c=>!covered.has(c))
  const tested=!!build&&run?.build===build&&run.observed===true&&typeof run.glyphs==='string'
  const exported=tested?wanted.filter(c=>!run.glyphs.includes(c)):[]
  const status=exported.length||(!unknown&&missing.length)?'fail':
    unknown||!wanted.length||!tested||dynamicComplete!==true?'pending':'pass'
  return {status,chain,missing,exported}
}

const data={text:'你好',dynamic:['猫'],dynamicComplete:true,defaultFont:'base',fonts:{base:{glyphs:'你好猫',fallbacks:[]},local:{glyphs:'你',fallbacks:[]}},build:'b1',run:{build:'b1',observed:true,glyphs:'你好猫'}}
assert.equal(auditGlyphs(data).status,'pass')
assert.deepEqual(auditGlyphs({...data,override:'local'}).missing,['好','猫'])
assert.equal(auditGlyphs({...data,override:'local',fonts:{...data.fonts,local:{glyphs:'你',fallbacks:['base']}}}).status,'pass')
assert.equal(auditGlyphs({...data,run:null}).status,'pending')
assert.deepEqual(auditGlyphs({...data,run:{...data.run,glyphs:'你好'}}).exported,['猫'])
```
