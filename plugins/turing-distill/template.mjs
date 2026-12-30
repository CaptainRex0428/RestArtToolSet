import {check,clean,keys,list,sensitive} from './scope.mjs'

// Declarations describe how to replace an interface. There is deliberately
// no field for its local value, source code or a reversible substitution map.
const fields={alias:32,role:100,replace:300,verify:300}
const prefix='(?:PATH_ROOT|PROJECT|ENGINE_ADAPTER)'
const aliasPattern=new RegExp('^'+prefix+'_(?:0[1-9]|[1-9][0-9])$')
export const templateSchema={type:'array',minItems:1,maxItems:16,
  description:'仅用于 record、candidate、solution。由助手填写别名、用途、替换方法和验证步骤，禁止传入原值。',
  items:{type:'object',additionalProperties:false,required:Object.keys(fields),
    properties:Object.fromEntries(Object.entries(fields).map(([key,maxLength])=>
      [key,{type:'string',minLength:1,maxLength,...(key==='alias'?{pattern:aliasPattern.source}:{})}]))}}
const invisible=/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/
const normalized=s=>s.normalize('NFKC')
const folded=s=>normalized(s).replaceAll('\\','/').toLowerCase()
const reject=ok=>check(ok,'UNSAFE_TEMPLATE')
const pathLike=/(?:[a-z]:[\\/]|\\\\|file:\/|(?:^|[\s("'=:\x60])(?:~?\/[^\s/]+\/|\.\.[\\/])|%(?:2f|5c|3a)|\$\{?(?:HOME|USERPROFILE)\b)/i
const credential=/(?:password|passwd|secret|api[-_]?key|authorization|cookie|token|密码|密钥|令牌)["'\s]*(?:=|:|：)|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[\w-]{8,}\.[\w-]+\.[\w-]+|\/\/[^\s/]+:[^\s/]+@/i
const internal=/(?:^|\n)\s*#\s*include\b|(?:UCLASS|UFUNCTION|GENERATED_BODY|IMPLEMENT_MODULE)\s*\(|\b\w+::\w+\s*\([^)]*\)\s*(?:const\s*)?\{/i
function strings(value,visit){
  if(typeof value==='string')visit(value)
  else if(value&&typeof value==='object')for(const child of Object.values(value))strings(child,visit)
}
function tokens(value,visit){
  const words=normalized(value).match(/[A-Za-z0-9_]+/g)||[]
  for(const word of words){
    if(/(?:PATH_ROOT_|ENGINE_ADAPTER_|PROJECT_\d)|^(?:PATH|PROJ|ENGIN)\w*_\d{2}$/i.test(word))visit(word)
  }
  reject(!/\b(?:PATH[- ]ROOT|ENGINE[- ]ADAPTER|PROJECT)[- ]\d+/i.test(value))
}
export function templatePolicy(ctx,input,scan){
  const declarations=input.template
  list(declarations,16)
  const aliases=new Set(),roles=new Set(),used=new Set()
  const reusable=input.action!=='record'
  const engine=declarations.some(d=>d?.alias?.startsWith?.('ENGINE_ADAPTER_'))
  const restricted=[ctx.root,...(reusable?scan.report.files.map(f=>f.path):[]),input.designRef?.designId,input.designRef?.contentId].filter(Boolean).map(folded)
  const project=folded(ctx.projectId)
  const sourceLines=new Set()
  if(engine)for(const file of scan.files.values()){
    if(!/(?:^|\/)(?:Private|Internal)\/|\.(?:cpp|h|hpp|inl)$/i.test(file.path))continue
    for(const line of file.raw.split('\n')){
      const key=line.replace(/\s/g,'')
      if(key.length>=16&&/[;{}]|::|#include/.test(key))sourceLines.add(key)
    }
  }
  function safe(value){
    const text=normalized(value),lower=folded(value)
    reject(!sensitive.test(text)&&!pathLike.test(text)&&!credential.test(text)&&(!engine||!internal.test(text)))
    reject(!invisible.test(value))
    for(const line of text.split('\n'))reject(!sourceLines.has(line.replace(/\s/g,'')))
    reject(!restricted.some(raw=>lower.includes(raw)))
    // Match project identifiers at token boundaries, including slug segments.
    if(!reusable)return
    const content=lower.replace(/(?:path_root|project|engine_adapter)_\d{2}\b/g,'')
    for(let at=content.indexOf(project);at>=0;at=content.indexOf(project,at+1)){
      reject(/[a-z0-9]/.test(content[at-1]||'')||/[a-z0-9]/.test(content[at+project.length]||''))
    }
  }
  for(const entry of declarations){
    keys(entry,Object.keys(fields))
    for(const [k,n] of Object.entries(fields)){
      const value=clean(entry[k],n)
      reject(value===value.trim()&&!/[`<>]/.test(value))
      safe(value)
    }
    const role=folded(entry.role)
    reject(aliasPattern.test(entry.alias)&&!aliases.has(entry.alias)&&!roles.has(role))
    aliases.add(entry.alias)
    roles.add(role)
  }
  const declared=name=>reject(aliases.has(name))
  strings(declarations,s=>tokens(s,declared))
  const item=input[input.action]
  // Source selectors are private. Only a reference number is rendered.
  const visible=Array.isArray(input.record?.variants)?
    {...item,variants:item.variants.map(({source,...rest})=>rest)}:item
  strings([input.id,visible],s=>{
    safe(s)
    reject(!/\b(?:PATH_ROOT|ENGINE_ADAPTER)_(?:[a-z]+|\d+[A-Za-z_])\b/i.test(s))
    tokens(s,name=>{declared(name);used.add(name)})
    reject(!/##\s*(?:证据|替换与验证)|\b(?:SOURCE|DESIGN_REF)_\d+/i.test(s))
  })
  reject(used.size===aliases.size)
  return text=>{
    safe(text)
    tokens(text,name=>{if(!/^(?:SOURCE|DESIGN_REF)_\d+$/.test(name))declared(name)})
  }
}
export function instructions(template){
  if(!template)return ''
  return '\n\n## 替换与验证\n\n'+template.map(d=>'- '+d.alias+' · '+d.role+'\n  - 替换方式　'+d.replace+'\n  - 验证方法　'+d.verify).join('\n')+'\n'
}
export const sourceName=i=>'SOURCE_'+String(i+1).padStart(2,'0')
