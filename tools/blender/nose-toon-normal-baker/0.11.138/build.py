"""Run with Python 3.11+. Default output stays in memory. --zip PATH creates an optional source-only install archive."""
import argparse,ast,hashlib,io,json,sys,zipfile
from pathlib import Path
HERE=Path(__file__).resolve().parent
def check(ok,message):
 if not ok:raise ValueError(message)
def pack():
 spec=json.loads((HERE/'source-lock.json').read_text(encoding='utf8'))
 source=HERE/'src';module=spec['module']
 expected=spec['sources']
 check(len(expected)==91 and module=='nose_toon_normal_baker','Wrong source revision')
 check({p.relative_to(source).as_posix() for p in source.rglob('*.py')}==set(expected),'Source file list changed')
 buffer=io.BytesIO()
 with zipfile.ZipFile(buffer,'w',compression=zipfile.ZIP_STORED) as z:
  for name,sha in sorted(expected.items()):
   p=source/name
   check(p.resolve().is_relative_to(source.resolve()) and p.parent==source/module and p.suffix=='.py' and not p.is_symlink(),name)
   raw=p.read_bytes();raw.decode('utf-8-sig')
   check(hashlib.sha256(raw).hexdigest()==sha,name+' differs from upstream')
   compile(raw,name,'exec',dont_inherit=True)
   if name==module+'/__init__.py':
    info=next(ast.literal_eval(n.value) for n in ast.parse(raw).body if isinstance(n,ast.Assign) and getattr(n.targets[0],'id','')=='bl_info')
    check(info['version']==(0,11,138) and info['blender']==(4,5,0),'Version mismatch')
   zi=zipfile.ZipInfo(name,(1980,1,1,0,0,0));zi.create_system=3;zi.external_attr=0o100644<<16
   z.writestr(zi,raw)
 with zipfile.ZipFile(buffer) as z:
  check(len(z.namelist())==len(expected) and z.testzip() is None,'Zip validation')
  for n in z.namelist():check(hashlib.sha256(z.read(n)).hexdigest()==expected[n],n)
 return buffer.getvalue()
if __name__=='__main__':
 parser=argparse.ArgumentParser()
 parser.add_argument('--zip',type=Path,help='Optional output outside the source tree. Will not overwrite.')
 args=parser.parse_args()
 payload=pack()
 print('Verified 91 Python sources. Source-only ZIP, bytes:',len(payload),'sha256:',hashlib.sha256(payload).hexdigest())
 if args.zip:
  check(args.zip.suffix.lower()=='.zip' and not args.zip.resolve().is_relative_to(HERE),'Choose a .zip outside tool/')
  with args.zip.open('xb') as f:f.write(payload)

