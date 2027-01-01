# 学习诊断的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

export function learningReview({goal,threshold,self,work,change,delta,control,trial}){
  const unit=n=>Number.isFinite(n)&&n>=0&&n<=1
  const text=s=>typeof s==='string'&&!!s.trim()
  if(!text(goal)||!unit(threshold)||!unit(delta)||!delta||self!=null&&!unit(self))throw Error('scale')
  const observed=r=>r?.goal===goal&&text(r.ref)&&text(r.rubric)&&unit(r.score)
  if(!observed(work))return {status:'need-work'}
  const gap=Math.max(0,threshold-work.score),calibration=self==null?null:self-work.score
  const result={gap,calibration,status:gap?'needs-contrast':'met-on-task'}
  if(!gap||!text(change))return result
  const distinct=(a,b)=>text(a)&&text(b)&&a.normalize('NFKC').trim()!==b.normalize('NFKC').trim()
  const paired=observed(control)&&observed(trial)&&distinct(control.ref,trial.ref)&&
    control.rubric===work.rubric&&trial.rubric===work.rubric&&
    text(control.level)&&control.level===trial.level&&control.seconds>0&&
    Number.isFinite(control.seconds)&&control.seconds===trial.seconds&&
    control.condition==='none'&&trial.condition===change&&change!=='none'&&
    distinct(control.task,trial.task)
  if(!paired)return result
  const difference=trial.score-control.score
  return {...result,difference,status:difference+Number.EPSILON>=delta?'retest':'not-supported'}
}

const work={goal:'contrast',ref:'w',score:.4,rubric:'r'}
const control={...work,ref:'c',task:'one',level:'same',seconds:60,condition:'none'}
const trial={...control,ref:'t',task:'two',condition:'cue',score:.7}
const d={goal:'contrast',threshold:.8,self:.9,work,control,trial,change:'cue',delta:.3}
assert.equal(learningReview(d).status,'retest')
assert.equal(learningReview(d).calibration,.5)
assert.equal(learningReview({...d,work:null}).status,'need-work')
assert.equal(learningReview({...d,trial:{...trial,seconds:90}}).status,'needs-contrast')
assert.equal(learningReview({...d,trial:{...trial,score:.4}}).status,'not-supported')
for(const patch of [{ref:'c '},{task:'one '},{ref:'c ',task:'one '}])assert.equal(learningReview({...d,trial:{...trial,...patch}}).status,'needs-contrast')
```
