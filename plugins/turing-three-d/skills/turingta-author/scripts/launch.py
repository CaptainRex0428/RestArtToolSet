"""Isolated Windows job runner. An existing editor must use its controlled live bridge."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

def require(ok,why):
    if not ok:
        raise RuntimeError(why)

def offline():
    if sys.platform!='win32':
        raise RuntimeError("Use the commandlet's job API on this platform")
    result=subprocess.run(["tasklist.exe","/FO","CSV","/NH"],capture_output=True,check=True)
    require(not re.search(rb'(?im)^"UnrealEditor(?:-Cmd)?\.exe"',result.stdout), "Editor in use; use the approved live bridge")

def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('action',choices=['preview','inspect','apply','verify'])
    for arg in ('job','editor','project'):
        cli.add_argument('--'+arg,required=True,type=Path)
    cli.add_argument('--approval')
    cli.add_argument('--null-rhi',action='store_true',help='Data only. No GPU validation.')
    a=cli.parse_args()
    require((a.action=='apply')==(a.approval is not None),'Only apply requires --approval from preview')
    project,exe,src=(f.resolve(strict=True) for f in [a.project,a.editor,a.job])
    require(project.suffix=='.uproject' and exe.name.lower()=='unrealeditor-cmd.exe','Select assigned project and matching editor')
    require(exe.parent.parent.parent.name=='Engine','Select Engine/Binaries/Win64/UnrealEditor-Cmd.exe')
    build=(exe.parent.parent.parent/'Build/Build.version').resolve(strict=True)
    data=src.read_bytes()
    require(len(data)<131072,'Manifest too large')
    def unique(items):
        require(len(dict(items))==len(items),'Duplicate manifest key')
        return dict(items)
    spec=json.loads(data.decode('utf-8-sig'),object_pairs_hook=unique)
    require(type(spec) is dict,'One object per job')
    offline()
    root=project.parent/'Saved/Codex/MaterialJobs'
    require(root.resolve()==root,'Unexpected job directory link')
    root.mkdir(exist_ok=True,parents=True)
    job=Path(tempfile.mkdtemp(prefix="ta-",dir=root))
    manifest=job/'manifest.json'
    manifest.write_text(json.dumps(spec,ensure_ascii=False,allow_nan=False),encoding='utf-8')
    worker=Path(__file__).with_name('material_job.py').resolve()
    runner=Path(__file__).resolve()
    host=hashlib.sha256(b'\x00'.join([str(exe).encode(),str(project).encode(),build.read_bytes(),
        project.read_bytes(),str(a.null_rhi).encode(),worker.read_bytes(),runner.read_bytes()])).hexdigest()
    def launch(mode):
        offline()
        log=job/(mode+'.log')
        script=job/(mode+'.py')
        dest=job/(mode+'.json')
        script.write_text(
            "import sys,json,runpy,hashlib\nfrom pathlib import Path\nsys.dont_write_bytecode=True\n"
            f"m=runpy.run_path({str(worker)!r})\n"
            f"j=json.loads(Path({str(manifest)!r}).read_text(encoding='utf-8'))\n"
            f"host={host!r}\n"
            "def bind(token):return hashlib.sha256((host+token).encode()).hexdigest()\n"
            + ("preview=m['run'](j)\n"
               f"if bind(preview['approval'])!={a.approval!r}:raise RuntimeError('Changed preview or wrong project')\n"
               "r=m['run'](j,'apply',preview['approval'])\n" if mode=='apply' else f"r=m['run'](j,{mode!r})\n")
            + "if 'approval' in r:r['approval']=bind(r['approval'])\n"
            f"Path({str(dest)!r}).write_text(json.dumps(r,ensure_ascii=False),encoding='utf-8')\n",encoding='utf8')
        cmd=[str(exe),str(project),'-run=PythonScript','-Script='+str(script),'-EnablePlugins=PythonScriptPlugin',
             '-Unattended','-NoSplash','-NoP4','-NoSound','-NoLiveCoding','-stdout','-FullStdOutLogOutput','-abslog='+str(log)]
        cmd+=['-NullRHI','-NoShaderCompile'] if a.null_rhi else ['-AllowCommandletRendering']
        with (job/(mode+'.stdout')).open('xb') as stdout:
            code=subprocess.run(cmd,cwd=str(exe.parent),stdout=stdout,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NO_WINDOW).returncode
        errors=re.compile(r'(?:Log(?:Python|Material|ShaderCompilers|MaterialEditor|SavePackage|Linker|AssetRegistry|PackageName):\s*(?:Fatal|Error)|Failed to compile Material|Fatal error:)',re.I)
        require(not code and dest.exists() and log.exists() and not errors.search(log.read_text('utf8',errors='replace')),
                f"{mode} failed or incomplete; inspect {job}, do not retry blindly")
        return json.loads(dest.read_text('utf8'))
    result={'job':str(job),'dataOnly':a.null_rhi,'result':launch(a.action)}
    if a.action=='apply':
        result['independent']=launch('verify')
        require(result['result']['after']==result['independent']['before'] and result['independent']['registry'],
                'Saved package changed during verification')
    print(json.dumps(result,ensure_ascii=False))

if __name__=='__main__':
    main()
