"""Offline recovery. Pack scoped files, verify digests, restore to a new directory."""
from __future__ import annotations
import argparse
import hashlib
import json
import posixpath
from pathlib import Path, PurePosixPath
import re
import stat
import tempfile
import zipfile

PLUGIN = Path(__file__).resolve().parents[3]
SKILLS = ("ta-rex", "ue-substrate", "toon-development", "ue-material-agent")
RENDER = ("ExcludeSelfDynamicShadow","ToonEye","ToonNPRShadow","ToonHair")
DOCS = tuple(prefix + folder for prefix in (".agents/project-documents/Docs/Rendering/", "Docs/Rendering/") for folder in RENDER)
EXT = {".py",".mjs",".js",".md",".txt",".toml",".json",".yaml",".yml",".ush",
       ".hlsl",".usf",".png",".svg",".csv",".ps1",".patch",".zip",".log"}
MAX = 128 * 1024 * 1024
HEADER = "restore-index.json"


def check(condition, why):
    if not condition:
        raise ValueError(why)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def pathname(s):
    check(isinstance(s,str) and 0<len(s)<400, "Bad name")
    parts=s.split("/")
    check(all(re.fullmatch(r"[\w.-]+",p) and not p.endswith(".") and
              not re.fullmatch(r"(?i)(con|prn|aux|nul|com\d|lpt\d)(\..*)?",p)
              and (not p.startswith(".") or p in (".codex-plugin",".agents",".codex")) for p in parts), "Unsafe path: "+s)
    check(PurePosixPath(s).suffix in EXT and s!=HEADER,"Unexpected extension: "+s)
    return s


def regular(p):
    info=p.lstat()
    check(not stat.S_ISLNK(info.st_mode) and not (getattr(info,"st_file_attributes",0)&0x400)
          and (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode) and info.st_nlink==1), "Link or special file: "+str(p))


def walk(root,p):
    regular(p)
    if p.is_dir():
        for child in sorted(p.iterdir()):
            if child.name not in ("__pycache__",):
                yield from walk(root,child)
    else:
        key=pathname(p.relative_to(root).as_posix())
        check(p.stat().st_size<=MAX and p.resolve()==p.absolute(), "Unexpected input: "+str(p))
        yield key,p.read_bytes()


def verify_tree(files,kind):
    check(0<len(files)<=4096 and sum(map(len,files.values()))<=MAX, "Unexpected recovery size")
    check(len(set(k.casefold() for k in files))==len(files),"Case collision")
    for k in files:
        pathname(k)
    if kind=="project":
        expected={".agents/skills/"+s+"/SKILL.md" for s in SKILLS}|{".codex/agents/ta-rex.toml"}
        check(expected<=files.keys(),"Incomplete TA project")
        check(all(k==".codex/agents/ta-rex.toml" or any(k.startswith(".agents/skills/"+s+"/") for s in SKILLS)
                  or any(k.startswith(doc+"/") for doc in DOCS) for k in files),"Unrelated project file")
        for k,b in files.items():
            if not (k.startswith(".agents/skills/") and k.endswith(".md")):
                continue
            for target in re.findall(r"(?<!!)\[[^\]\n]*\]\(([^)\n]+)\)", b.decode("utf-8-sig")):
                name=target.strip().strip("<>").split("#",1)[0].replace("%20"," ")
                if not name or re.match(r"(?:[a-zA-Z][\w+.-]*:|/)",name):
                    continue
                key=posixpath.normpath(posixpath.join(posixpath.dirname(k),name))
                check(key in files or any(f.startswith(key+"/") for f in files),"Broken link from "+k+" to "+key)
    else:
        check(kind=="plugin","Invalid bundle kind")
        plugin=json.loads(files[".codex-plugin/plugin.json"])
        index=json.loads(files["skill-index.json"])
        pack=json.loads(files["pack.json"])
        check(plugin["name"]==pack["id"]==index["pluginId"]=="turing-three-d","Wrong plugin")
        check(plugin["version"]==pack["version"]==index["version"],"Mixed versions")
        check(set(pack["skills"])=={s["skillId"] for s in index["skills"]},"Skill set differs")
        for skill in index["skills"]:
            for f in skill["files"]:
                key="skills/"+skill["skillId"]+"/"+f["path"]
                check(sha(files[key].replace(b"\r\n",b"\n"))==f["sha256"],"Changed "+key)
        solutions=json.loads(files["solutions-index.json"])
        check(solutions["version"]==plugin["version"] and solutions["pluginId"]==plugin["name"],"Mixed solution index")
        for solution in solutions["solutions"]:
            parent=PurePosixPath(solution["path"]).parent
            check(solution["skillId"] in pack["skills"],"Unassigned solution")
            for f in solution["files"]:
                key=(parent/f["name"]).as_posix()
                data=files[key].replace(b"\r\n",b"\n")
                check(sha(data)==f["sha256"] and len(data)==f["bytes"],"Changed solution: "+key)
        for doc in [k for k in files if k.endswith("/references/sources.json")]:
            for row in json.loads(files[doc]):
                buf=files[(PurePosixPath(doc).parent.parent/row["path"]).as_posix()].replace(b"\r\n",b"\n")
                offset=row["offset"]
                check(sha(buf[offset:offset+row["length"]])==row["sha256"],"Changed evidence: "+row["original"])
    return {k:sha(v) for k,v in sorted(files.items())}


def collect(project=None):
    root=Path(project).absolute() if project else PLUGIN
    regular(root)
    if project:
        for k in (".agents",".agents/skills",".codex",".codex/agents"):
            regular(root/k)
        paths=[root/".agents/skills"/s for s in SKILLS]+[root/".codex/agents/ta-rex.toml"]
        paths.extend(root/doc for doc in DOCS if (root/doc).exists())
    else:
        paths=[root]
    kind="project" if project else "plugin"
    files={}
    for p in paths:
        check(p.resolve()==p.absolute(),"Unexpected link in source path")
        for k,b in walk(root,p):
            check(k not in files,"Duplicate member")
            files[k]=b
    return kind,files,verify_tree(files,kind)


def read(file,pin=None):
    regular(file)
    check(file.stat().st_size<=MAX,"Oversized bundle")
    import io
    data=file.read_bytes()
    if pin is not None:
        check(sha(data)==pin,"Wrong archive digest")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        entries=z.infolist()
        check(len(entries)<=4097 and len(set(z.namelist()))==len(entries),"Too many or repeated entries")
        check(sum(x.file_size for x in entries)<=MAX+1024*1024,"Expanded bundle too large")
        for item in entries:
            check(not item.flag_bits&1 and stat.S_IFMT(item.external_attr>>16) in (0,stat.S_IFREG),"Non-file member")
            if item.filename!=HEADER:
                pathname(item.filename)
        header=json.loads(z.read(HEADER))
        files={name:z.read(name) for name in z.namelist() if name!=HEADER}
    check(set(header)=={"schema","kind","files"} and header["schema"]==1,"Invalid header")
    check(verify_tree(files,header["kind"])==header["files"],"Manifest mismatch")
    return header["kind"],files,sha(data)


def pack(output,project=None):
    kind,files,index=collect(project)
    dest=output.absolute()
    check(dest.resolve()==dest and not dest.is_relative_to(PLUGIN),"Bad output")
    if project:
        check(not dest.is_relative_to(Path(project).resolve()),"Keep archive outside the source project")
    with zipfile.ZipFile(output,"x",zipfile.ZIP_DEFLATED) as z:
        for k,v in sorted(files.items()):
            z.writestr(k,v)
        z.writestr(HEADER,json.dumps({"schema":1,"kind":kind,"files":index},sort_keys=True))
    return read(output)


def restore(bundle,dest,pin):
    check(re.fullmatch("[0-9a-f]{64}",pin),"Missing external digest")
    kind,files,sig=read(bundle,pin)
    dest=dest.absolute()
    check(not dest.exists() and not dest.is_symlink() and dest.resolve()==dest and dest.parent.is_dir(),"Choose an unused destination")
    regular(dest.parent)
    with tempfile.TemporaryDirectory(dir=dest.parent,prefix="restore-") as td:
        stage=Path(td)/"verified"
        for name,b in files.items():
            f=stage/name
            f.parent.mkdir(exist_ok=True,parents=True)
            with f.open("xb") as h:
                h.write(b)
        check(dict(walk(stage,stage))==files,"Changed after extraction")
        check(not dest.exists() and not dest.is_symlink(),"Destination now occupied")
        stage.rename(dest)
    return kind,files,sig


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    commands=ap.add_subparsers(dest="command",required=True)
    for key in ("inventory","check","pack","verify","restore"):
        q=commands.add_parser(key)
        if key in ("inventory","check","pack"):
            q.add_argument("--project",type=Path,help="Optional project with the original four skills and agent")
        if key in ("pack","verify","restore"):
            q.add_argument("bundle",type=Path)
        if key=="restore":
            q.add_argument("dest",type=Path)
            q.add_argument("--sha256",required=True)
    a=ap.parse_args()
    if a.command=="pack":
        kind,files,sig=pack(a.bundle,a.project)
    elif a.command=="restore":
        kind,files,sig=restore(a.bundle,a.dest,a.sha256)
    elif a.command=="verify":
        kind,files,sig=read(a.bundle)
    else:
        kind,files,digests=collect(a.project)
        sig=sha(json.dumps(digests,sort_keys=True).encode())
    out={"kind":kind,"count":len(files),"sha256":sig}
    if a.command=="inventory":
        out["members"]=digests
    print(json.dumps(out,ensure_ascii=False))


if __name__=="__main__":
    main()
