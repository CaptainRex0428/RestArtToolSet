"""Exercise ZIP integrity and isolated installation without touching a UE project."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


def run(script, *args, expect=0):
    result = subprocess.run([sys.executable, "-X", "utf8", str(script), *map(str, args)],
                            capture_output=True, encoding="utf-8")
    if result.returncode != expect:
        raise RuntimeError(f"Unexpected return code {result.returncode}: {result.stdout}{result.stderr}")
    return json.loads(result.stdout if expect == 0 else result.stderr)


def tree(path):
    return {str(p.relative_to(path)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in path.rglob("*") if p.is_file()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--engine-root", type=Path, help="另验证已安装游戏工作区与分离引擎的二次打包")
    parser.add_argument("--previous-zip", type=Path, help="验证从已分发旧版本按基线升级与本地修改保护")
    args = parser.parse_args()
    source_script = Path(__file__).with_name("ta_rex.py")
    checks = []
    verified = run(source_script, "verify", args.zip)
    checks.append("zip member identities and all content hashes")
    with tempfile.TemporaryDirectory(prefix="ta-rex-distribution-") as temporary:
        root = Path(temporary)
        unpacked = root / "unpacked"
        with zipfile.ZipFile(args.zip) as archive:
            archive.extractall(unpacked)
        bundle = unpacked / "ta-rex"
        script = bundle / "skills/ta-rex/scripts/ta_rex.py"
        target = root / "new-project"
        target.mkdir()
        (target / "AGENTS.md").write_text("# Existing project instructions\n", encoding="utf-8")
        first = run(script, "install", "--bundle-root", bundle, "--target-root", target,
                    "--with-project-tools")
        before = tree(target)
        second = run(script, "install", "--bundle-root", bundle, "--target-root", target,
                     "--with-project-tools")
        if tree(target) != before or second["written"] != 0 or second["policy_updated"]:
            raise RuntimeError("Reinstallation changed the target")
        if not (target / "AGENTS.md").read_text(encoding="utf-8").startswith("# Existing project instructions\n"):
            raise RuntimeError("Existing project policy was lost")
        checks.append("fresh isolated install, readback, existing policy preservation and idempotency")
        conflict = root / "conflict-project"
        conflict.mkdir()
        file = conflict / ".agents/skills/ta-rex/SKILL.md"
        file.parent.mkdir(parents=True)
        file.write_text("existing user skill", encoding="utf-8")
        conflict_before = tree(conflict)
        failed = run(script, "install", "--bundle-root", bundle, "--target-root", conflict, expect=1)
        if failed["status"] != "failed" or tree(conflict) != conflict_before:
            raise RuntimeError("Conflict installation wrote files")
        checks.append("conflicting target rejected before any file write")
        ancestor_target = root / "ancestor-conflict"
        ancestor_target.mkdir()
        (ancestor_target / ".agents").write_text("existing regular file", encoding="utf-8")
        ancestor_before = tree(ancestor_target)
        run(script, "install", "--bundle-root", bundle, "--target-root", ancestor_target, expect=1)
        if tree(ancestor_target) != ancestor_before:
            raise RuntimeError("Ancestor-directory conflict left a partial installation")
        checks.append("ancestor-directory conflict rejected before writing the agent")
        tampered = root / "tampered.zip"
        with zipfile.ZipFile(args.zip) as archive, zipfile.ZipFile(tampered, "w") as output:
            for item in archive.infolist():
                data = archive.read(item)
                if item.filename == "ta-rex/skills/ta-rex/SKILL.md":
                    data += b"\nunauthorized change\n"
                output.writestr(item, data)
        run(script, "verify", tampered, expect=1)
        checks.append("content tampering rejected")
        traversal = root / "traversal.zip"
        with zipfile.ZipFile(traversal, "w") as archive:
            archive.writestr("ta-rex/../escape.txt", b"escape")
        run(script, "verify", traversal, expect=1)
        checks.append("path traversal rejected")
        skills = sorted(p.parent.name for p in (target / ".agents/skills").glob("*/SKILL.md"))
        if len(skills) != verified["skills"]:
            raise RuntimeError("Installed skill count differs from verified bundle")
        checks.append("all bundled skills installed and agent definition present")
        if not (target / ".codex/agents/ta-rex.toml").is_file():
            raise RuntimeError("Agent definition was not installed")
        if args.previous_zip:
            previous_unpacked = root / "previous"
            run(source_script, "verify", args.previous_zip)
            with zipfile.ZipFile(args.previous_zip) as archive:
                archive.extractall(previous_unpacked)
            previous_bundle = previous_unpacked / "ta-rex"
            previous_script = previous_bundle / "skills/ta-rex/scripts/ta_rex.py"
            upgrade_target = root / "upgrade-project"
            run(previous_script, "install", "--bundle-root", previous_bundle, "--target-root", upgrade_target)
            upgraded = run(script, "install", "--bundle-root", bundle, "--target-root", upgrade_target,
                           "--previous-bundle-root", previous_bundle)
            if upgraded.get("upgraded_from_verified_baseline", 0) == 0:
                raise RuntimeError("Version upgrade did not replace any prior file")
            unchanged = tree(upgrade_target)
            run(script, "install", "--bundle-root", bundle, "--target-root", upgrade_target)
            if tree(upgrade_target) != unchanged:
                raise RuntimeError("Upgraded installation is not idempotent")
            protected_target = root / "locally-modified-upgrade"
            run(previous_script, "install", "--bundle-root", previous_bundle, "--target-root", protected_target)
            protected_file = protected_target / ".agents/skills/ta-rex/SKILL.md"
            protected_file.write_bytes(protected_file.read_bytes() + b"\nlocal user change\n")
            protected_before = tree(protected_target)
            run(script, "install", "--bundle-root", bundle, "--target-root", protected_target,
                "--previous-bundle-root", previous_bundle, expect=1)
            if tree(protected_target) != protected_before:
                raise RuntimeError("Upgrade changed a locally modified installation")
            checks.append("verified previous-version upgrade, policy migration and local-change protection")
        if args.engine_root:
            run(target / ".agents/skills/ta-rex/scripts/ta_rex.py", "check", "--engine-root", args.engine_root,
                "--workspace-root", target)
            repacked = root / "repacked"
            run(target / ".agents/skills/ta-rex/scripts/ta_rex.py", "pack", "--engine-root", args.engine_root,
                "--workspace-root", target, "--project-root", target, "--output-dir", repacked)
            second_zip = next(repacked.glob("*.zip"))
            second_verified = run(script, "verify", second_zip)
            if second_verified["skills"] != verified["skills"]:
                raise RuntimeError("Repacking lost skills")
            checks.append("installed project with separate engine can validate and repack all skills/tools")
    result = {"status": "passed", "zip": str(args.zip.resolve()), "checks": checks,
              "skills": skills, "first_install_written": first["written"],
              "runtime_scope": "isolated file/CLI validation; no UE build, Editor or game tests"}
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
