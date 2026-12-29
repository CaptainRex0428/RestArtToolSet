# 双尺寸 PNG 图标校验

RestArtToolSet 9c54985 的 tests/market-prompts.test.mjs 在同一轮检查中读取卡片与输入框图标。下例提取其中的尺寸、分块校验和解压检查，增加路径限制。复用前核实代码使用权，不带走原图。只核对文件名会漏掉互换的图片，只读尺寸会漏掉损坏的数据块。

## 输入与流程

在 Node.js 22.13 以上的隔离目录准备 .codex-plugin/plugin.json 和 assets 目录。清单 interface.logo 指向 ./assets/icon.png，interface.composerIcon 指向 ./assets/composer.png。前者宽高各 256，后者各 64。迁移到其它规范时一起改规格数组和测试图。每张上限 2 MB。先核对固定路径和尺寸，再查每块 CRC、结束块与解压上限。只在人工复核后，将下面两段按顺序放进同一个 .mjs 文件，从待检查包根运行。第一段可独立放进候选，传入界面配置和两份 Buffer。第二段只用于受控本地检查。

```js
import assert from 'node:assert/strict'
import {crc32,inflateSync} from 'node:zlib'

function checkIcons(ui,images){
  for(const [key,name,size] of [['logo','icon',256],['composerIcon','composer',64]]){
    assert.equal(ui[key],'./assets/'+name+'.png','PATH '+key)
    const png=images[key]
    assert.ok(Buffer.isBuffer(png)&&png.length>=33&&png.length<=2000000,'SIZE '+key)
    assert.equal(png.subarray(0,16).toString('hex'),'89504e470d0a1a0a0000000d49484452','PNG '+key)
    assert.equal(png.readUInt32BE(16),size,'WIDTH '+key)
    assert.equal(png.readUInt32BE(20),size,'HEIGHT '+key)
    const data=[]
    let done=false
    for(let pos=8;pos<png.length;){
      assert.ok(pos+12<=png.length,'TRUNCATED '+key)
      const length=png.readUInt32BE(pos),end=pos+8+length
      assert.ok(end+4<=png.length,'TRUNCATED '+key)
      const tag=png.toString('latin1',pos+4,pos+8)
      assert.equal(crc32(png.subarray(pos+4,end)),png.readUInt32BE(end),'CRC '+key)
      if(tag==='IDAT')data.push(png.subarray(pos+8,end))
      pos=end+4
      if(tag==='IEND'){
        assert.ok(length===0&&pos===png.length,'END '+key)
        done=true
      }
    }
    assert.ok(done&&data.length>0,'MISSING '+key)
    assert.ok(inflateSync(Buffer.concat(data),{maxOutputLength:size*(size*8+8)}).length>size,'DATA '+key)
  }
  return 'OK'
}
```

```js
import fs from 'node:fs'
function readLocal(dir,name,max){
  assert.ok(fs.lstatSync(dir).isDirectory(),'DIRECTORY')
  const file=dir+'/'+name
  const stat=fs.lstatSync(file)
  assert.ok(stat.isFile()&&stat.nlink===1&&stat.size<=max,'LOCAL FILE')
  return fs.readFileSync(file)
}
const ui=JSON.parse(readLocal('.codex-plugin','plugin.json',65536).toString('utf8')).interface
console.log(checkIcons(ui,{
  logo:readLocal('assets','icon.png',2000000),
  composerIcon:readLocal('assets','composer.png',2000000)
}))
```

## 复测与排错

- 使用正确的两张图时输出 OK。把大图复制到小图位置，WIDTH composerIcon 会指出错误。按小尺寸重新导出再跑，两张图都要复核。
- 保留尺寸但改动数据块的字节，CRC 会指出损坏。回到原始图重新导出，避免单改校验值掩盖问题。
- 清单引用上级目录时出现 PATH。将有权使用的图放回对应包，修正相对路径。读取端只打开固定文件，拒绝链接。
- 仅用于静止、可信的本地副本。没有处理并发替换，也不验证全部 PNG 语义、视觉质量、跨包重复或桌面端是否展示。需要跨包去重时回到原测试，比较解压后的内容摘要。
