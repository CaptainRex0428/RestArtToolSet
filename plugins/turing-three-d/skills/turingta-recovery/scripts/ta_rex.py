"""Inventory, validate, package and install the TA-Rex knowledge bundle."""

from __future__ import annotations

import argparse
import ast
from datetime import datetime, timezone
import hashlib
import io
import json
import os
import posixpath
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile
import zipfile


SKILL_ROOT = Path(__file__).resolve().parents[1]
SPEC = json.loads((SKILL_ROOT / "assets/package-spec.json").read_text(encoding="utf-8-sig"))
BEGIN = "<!-- TA-REX:BEGIN -->"
END = "<!-- TA-REX:END -->"
POLICY = """<!-- TA-REX:BEGIN -->
## TA-Rex 技术美术与经验对齐

每次本项目开发或明确要求经验对齐时，先读取 `.agents/skills/ta-rex/SKILL.md`，
检索本次相关的项目经验并由 TA-Rex 统一选择既有 skills / agents。
用户说“同步/总结项目经验”时，按 `.agents/skills/ta-rex/references/synchronization.md` 扫描工作区关联的全部聊天、Git与文件改动，复核核心方案后更新经验；只在当前项目明确授权的范围内进行，经用户选择后才允许跨项目采集。
交付前将新发现、debug过程、失败原因、有效方案、验证与迁移边界写回对应经验文档。
详细经验不设文件大小上限；入口保持精简、按需读取。已有领域 skill 保留单一知识归属。
当前用户要求与本项目规则优先；移植经验须复核目标源码/资产，不把历史状态当作当前验证。
TA-Rex agent 定义位于 `.codex/agents/ta-rex.toml`；无自定义 agent 支持时直接使用 ta-rex skill。
<!-- TA-REX:END -->
"""
SKIP_DIRS = {".git", ".svn", "__pycache__", "node_modules", "Binaries", "Intermediate",
             ".local", ".tmp", ".skillhub", "Saved", "DerivedDataCache"}
SKIP_NAMES = {".env", "instance.json", "auth.json", "credentials.json", "config.local.json",
              "settings.local.json", "Thumbs.db", ".DS_Store"}
ALLOWED_EXT = {".md", ".json", ".toml", ".yaml", ".yml", ".py", ".ps1", ".sh",
               ".mjs", ".cjs", ".js", ".txt", ".png", ".jpg", ".jpeg", ".svg",
               ".tps", ".example", ".uplugin", ".cs", ".cpp", ".h", ".inl", ".docx", ".patch", ".zip"}
TEXT_EXT = ALLOWED_EXT - {".png", ".jpg", ".jpeg", ".docx", ".zip"}
SECRET = re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|"
                    r"\bsk-[A-Za-z0-9_-]{24,}|\bgh[pousr]_[A-Za-z0-9]{25,}|"
                    r"Bearer\s+[A-Za-z0-9._~-]{40,}")
LINK = re.compile(r"(?<!!)\[[^\]\n]*\]\(([^\)\n]+)\)")


def fail(message: str):
    raise ValueError(message)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def json_bytes(value) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def git(root: Path, *args: str) -> str:
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, encoding="utf-8",
                            errors="replace", check=False)
    return result.stdout.strip() if result.returncode == 0 else ""


def engine_root(value: str | None) -> Path:
    candidates = [Path(value)] if value else [Path.cwd(), *SKILL_ROOT.parents]
    for candidate in candidates:
        candidate = candidate.resolve()
        if (candidate / "Engine/Build/Build.version").is_file():
            return candidate
    fail("找不到引擎根目录；请传 --engine-root。")


def safe_member(value: str) -> str:
    name = PurePosixPath(value)
    if not value or name.is_absolute() or ".." in name.parts or "\\" in value or ":" in value:
        fail(f"非法包路径: {value}")
    if any(part in {"", "."} for part in value.split("/")):
        fail(f"非规范包路径: {value}")
    return name.as_posix()


def safe_files(root: Path):
    if root.is_symlink():
        fail(f"来源根目录不能是符号链接: {root.name}")
    for base, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
        for name in sorted(files):
            path = Path(base) / name
            if path.is_symlink():
                fail(f"不收录符号链接: {path.relative_to(root)}")
            if (name in SKIP_NAMES or name.endswith((".pyc", ".pyo", ".log", ".db", ".sqlite"))
                    or name.startswith(".env.") and name != ".env.example"
                    or ".local." in name):
                continue
            if path.suffix.lower() not in ALLOWED_EXT and name not in {".gitignore", ".gitattributes"}:
                continue
            yield path


def skill_meta(path: Path) -> dict:
    content = (path / "SKILL.md").read_text(encoding="utf-8-sig")
    if not content.startswith("---\n") and not content.startswith("---\r\n"):
        fail(f"缺少 skill frontmatter: {path.name}")
    frontmatter = content.split("---", 2)[1]
    name = re.search(r"^name:\s*[\"']?([a-z0-9-]+)[\"']?\s*$", frontmatter, re.M)
    if not name or not re.search(r"^description:\s*\S", frontmatter, re.M):
        fail(f"无效 skill name/description: {path.name}")
    if name.group(1) != path.name:
        fail(f"skill 目录与名称不符: {path.name}")
    return {"name": path.name, "sha256": sha((path / "SKILL.md").read_bytes())}


def sources(engine: Path, project: Path | None, core_only: bool, workspace: Path | None = None):
    workspace = workspace or engine
    rows = []
    for name in SPEC["core_skills"]:
        rows.append(("skills/" + name, workspace / ".agents/skills" / name, "workspace-skill"))
    for relative in SPEC["engine_documents"]:
        installed = workspace / ".agents/project-documents" / relative
        source = installed if installed.is_dir() else (workspace / relative if (workspace / relative).is_dir() else engine / relative)
        rows.append(("project-documents/" + relative, source, "engine-document-archive"))
    if core_only:
        return rows
    if project is None:
        fail("完整包需要 --project-root；只打包核心请显式传 --core-only。")
    codex_home = Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex")))
    for name in SPEC["user_skills"]:
        installed = workspace / ".agents/skills" / name
        source = installed if installed.is_dir() else codex_home / "skills" / name
        rows.append(("skills/" + name, source, "user-skill"))
    for name in SPEC["personal_skills"]:
        installed = workspace / ".agents/skills" / name
        source = installed if installed.is_dir() else Path.home() / ".agents/skills" / name
        rows.append(("skills/" + name, source, "personal-skill"))
    installed_ui = workspace / ".agents/integrations/nextgame-ui"
    ui_source = installed_ui if installed_ui.is_dir() else project / "Tools/CodexMarketplace/plugins/nextgame-ui"
    rows.append(("integrations/nextgame-ui", ui_source,
                 "nextgame-ui-integration"))
    for name in SPEC["project_tools"]:
        rows.append(("project-tools/Tools/" + name, project / "Tools" / name, "project-tool"))
    for name in SPEC["project_plugins"]:
        rows.append(("project-tools/Plugins/" + name, project / "Plugins" / name, "project-plugin-source"))
    return rows


def inventory(engine: Path, project: Path | None, core_only: bool, workspace: Path | None = None) -> dict:
    workspace = workspace or engine
    result = {
        "schema": "ta-rex-inventory/1", "baseline_date": "2026-10-29",
        "collected_at_utc": datetime.now(timezone.utc).isoformat(),
        "scope": "core" if core_only else "full", "knowledge_version": SPEC["version"],
        "workspace": {"name": workspace.name, "head": git(workspace, "rev-parse", "HEAD"),
                      "working_tree": git(workspace, "status", "--short")},
        "engine": {"version": json.loads((engine / "Engine/Build/Build.version").read_text(encoding="utf-8-sig")),
                   "branch": git(engine, "branch", "--show-current"), "head": git(engine, "rev-parse", "HEAD"),
                   "working_tree": git(engine, "status", "--short")},
        "source_roots": [], "external_dependencies": SPEC["external_dependencies"],
        "coverage": "主题文档与自研历史索引已采集；不声明遍历上游所有历史、全部资产或运行验证。",
    }
    for dest, root, kind in sources(engine, project, core_only, workspace):
        row = {"package_path": dest, "kind": kind, "present": root.is_dir()}
        if root.is_dir():
            files = list(safe_files(root))
            row.update(files=len(files), bytes=sum(f.stat().st_size for f in files))
            if dest.startswith("skills/"):
                row["skill"] = skill_meta(root)
            if kind == "nextgame-ui-integration":
                row["skills"] = [skill_meta(root / "skills" / name) for name in SPEC["ui_skills"]]
                row["identity"] = json.loads((root / ".codex-plugin/plugin.json").read_text(encoding="utf-8-sig"))
        result["source_roots"].append(row)
    if project:
        result["project"] = {"name": project.name, "branch": git(project, "branch", "--show-current"),
                             "head": git(project, "rev-parse", "HEAD")}
    result["engine"]["first_parent_2026_history"] = git(
        engine, "log", "--first-parent", "--since=2026-02-01", "--format=%H %cs %s").splitlines()
    return result


def check_links(root: Path) -> list[str]:
    errors = []
    for path in root.rglob("*.md"):
        for match in LINK.finditer(path.read_text(encoding="utf-8-sig")):
            target = match.group(1).strip().strip("<>").split("#", 1)[0]
            if not target or re.match(r"(?:[a-zA-Z][\w+.-]*:|/)", target):
                continue
            if not (path.parent / target.replace("%20", " ")).exists():
                errors.append(f"{path.relative_to(root)} -> {target}")
    return errors


def check(engine: Path, workspace: Path | None = None):
    workspace = workspace or engine
    skills = workspace / ".agents/skills"
    for name in SPEC["core_skills"]:
        skill_meta(skills / name)
    errors = check_links(skills)
    if errors:
        fail("本地文档链接缺失:\n" + "\n".join(errors))
    import tomllib
    agent = tomllib.loads((workspace / ".codex/agents/ta-rex.toml").read_text(encoding="utf-8-sig"))
    if agent.get("name") != "TA-Rex" or not agent.get("description") or not agent.get("developer_instructions"):
        fail("TA-Rex agent 缺少必需字段。")
    for name in ("index.md", "development-standard.md", "record-template.md", "routing.md",
                 "portability.md", "coverage.md"):
        if not (skills / "ta-rex/references" / name).is_file():
            fail(f"缺少知识库文档: {name}")
    return {"status": "passed", "skills": SPEC["core_skills"], "agent": agent["name"],
            "checks": ["frontmatter", "local-markdown-links", "agent-toml", "knowledge-entrypoints"]}


def scan_content(name: str, data: bytes):
    if PurePosixPath(name).suffix.lower() in TEXT_EXT:
        value = data.decode("utf-8-sig", errors="replace")
        if SECRET.search(value):
            fail(f"检测到可能的凭据，停止打包（不输出值）: {name}")
    if PurePosixPath(name).suffix.lower() in {".zip", ".docx"}:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for member in archive.infolist():
                if not member.is_dir() and SECRET.search(archive.read(member).decode("utf-8", errors="replace")):
                    fail(f"归档内检测到可能的凭据，停止打包（不输出值）: {name}")


def portable_markdown(data: bytes, source: Path, destination: str, engine: Path, mappings=()) -> bytes:
    def replace(match):
        target = match.group(1).strip().strip("<>")
        base, separator, anchor = target.partition("#")
        if not base or re.match(r"(?:[a-zA-Z][\w+.-]*:|/)", base):
            return match.group(0)
        resolved = (source.parent / base).resolve()
        for package_root, source_root, _ in mappings:
            if resolved.is_relative_to(source_root):
                packaged = package_root + "/" + resolved.relative_to(source_root).as_posix()
                relative = posixpath.relpath(packaged, posixpath.dirname(destination))
                return match.group(0).replace(match.group(1), relative + (separator + anchor if separator else ""))
        if resolved.is_relative_to(engine / "Docs"):
            packaged = "project-documents/" + resolved.relative_to(engine).as_posix()
            relative = posixpath.relpath(packaged, posixpath.dirname(destination))
            return match.group(0).replace(match.group(1), relative + (separator + anchor if separator else ""))
        if resolved.is_relative_to(engine / "Engine"):
            return "`" + resolved.relative_to(engine).as_posix() + "`"
        return match.group(0)
    original = data.decode("utf-8-sig")
    rewritten = LINK.sub(replace, original)
    return data if rewritten == original else rewritten.encode("utf-8")


def payload_link_errors(payload: dict[str, bytes]) -> list[str]:
    errors = []
    for name, data in payload.items():
        if not name.endswith(".md"):
            continue
        for match in LINK.finditer(data.decode("utf-8-sig")):
            target = match.group(1).strip().strip("<>").split("#", 1)[0]
            if not target or re.match(r"(?:[a-zA-Z][\w+.-]*:|/)", target):
                continue
            resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), target.replace("%20", " ")))
            if resolved not in payload and not any(p.startswith(resolved.rstrip("/") + "/") for p in payload):
                errors.append(f"{name} -> {target}")
    return errors


def manifest_interface():
    return {"displayName": "TA-Rex", "shortDescription": "Rex 的技术美术专家与可迁移开发经验库",
            "longDescription": "统一调度渲染、材质、交互、UI、插件与调试经验，携带既有技能和项目工具源码。",
            "developerName": "Rex", "category": "Productivity", "capabilities": ["Read", "Write"],
            "defaultPrompt": ["使用 TA-Rex 对齐当前工程经验，完成开发并沉淀可迁移的经验。"]}


def build_bundle(engine: Path, project: Path | None, core_only: bool, workspace: Path | None = None) -> dict[str, bytes]:
    workspace = workspace or engine
    check(engine, workspace)
    payload = {}
    provenance = {}
    source_hashes = {}
    source_rows = sources(engine, project, core_only, workspace)

    def add(name: str, data: bytes, source: str):
        name = safe_member(name)
        if name in payload:
            fail(f"包内路径重复: {name}")
        scan_content(name, data)
        payload[name] = data
        provenance[name] = source

    for dest, root, kind in source_rows:
        if not root.is_dir():
            fail(f"必需来源不存在: {kind}/{root.name}")
        if dest.startswith("skills/"):
            skill_meta(root)
        for path in safe_files(root):
            rel = path.relative_to(root).as_posix()
            name = dest + "/" + rel
            original = path.read_bytes()
            data = (portable_markdown(original, path, name, engine, source_rows)
                    if path.suffix == ".md" and kind != "nextgame-ui-integration" else original)
            add(name, data, kind + "/" + root.name + "/" + rel)
            source_hashes[name] = sha(original)
    if not core_only:
        for name in SPEC["ui_skills"]:
            original = payload["integrations/nextgame-ui/skills/" + name + "/SKILL.md"].decode("utf-8-sig")
            frontmatter = "---" + original.split("---", 2)[1] + "---\n"
            wrapper = (frontmatter + "\n# TA-Rex 统一入口\n\n"
                       "本技能委派给随包原样保留的 NextGame UI 实现。先读取并遵循 "
                       f"[实际技能](../../integrations/nextgame-ui/skills/{name}/SKILL.md)，"
                       "以该文件所在目录解析全部脚本、参考与资源；不要相对本包装入口运行原脚本。\n\n"
                       "保留原插件身份、版本、schema、用户授权和验收协议。"
                       "目标工程类、资源、Editor连接与外部依赖按实际环境适配。\n")
            add("skills/" + name + "/SKILL.md", wrapper.encode("utf-8"), "generated-ui-delegation-entry")
    add("agents/ta-rex.toml", (workspace / ".codex/agents/ta-rex.toml").read_bytes(), "workspace-agent")
    if not core_only:
        for name in SPEC["project_tool_documents"]:
            source = project / "Tools" / name
            if not source.is_file():
                fail(f"缺少项目工具说明: {name}")
            destination = "project-tools/Tools/" + name
            original = source.read_bytes()
            data = portable_markdown(original, source, destination, engine, source_rows) if source.suffix == ".md" else original
            add(destination, data, "project-tool-document")
            source_hashes[destination] = sha(original)
    identity = {"name": SPEC["name"], "version": SPEC["version"],
                "description": "Rex 的技术美术专家、统一技能调度与可迁移工程经验库", "author": {"name": "Rex"}}
    portable = {"$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", **identity,
                "extensions": {"com.openai": {"interface": manifest_interface()}}}
    compatibility = {**identity, "skills": "./skills/", "interface": manifest_interface()}
    add("plugin.json", json_bytes(portable), "generated")
    add(".codex-plugin/plugin.json", json_bytes(compatibility), "generated")
    if not core_only:
        add("requirements-tools.txt", b"jsonschema\nPillow>=10.4,<13\nnumpy\npython-docx\n", "observed-tool-imports")
    add("provenance/inventory.json", json_bytes(inventory(engine, project, core_only, workspace)), "generated")
    readme = ("# TA-Rex " + SPEC["version"] + "\n\nRex 的技术美术专家、经验库与统一 skills / agents 入口。\n\n"
              "入口：skills/ta-rex/SKILL.md；经验目录：skills/ta-rex/references/index.md。\n\n"
              "安装、迁移和实际验证边界：skills/ta-rex/references/portability.md。\n\n"
              "安装前：python skills/ta-rex/scripts/ta_rex.py install --bundle-root . --target-root <项目>\n\n"
              "默认安装核心与附带 skills、原UI集成、归档文档、项目 agent 和 AGENTS 路由；--with-project-tools 另安装工具/bridge源码。\n"
              "不覆盖冲突文件，不改 .uproject，不携带凭据，不自动加载商业服务或移植引擎补丁。\n\n"
              "完整性：package-manifest.json 绑定每个文件；provenance/inventory.json 记录来源版本及依赖。\n"
              "当前包由工作树采集，源码/静态/运行/验收状态以各经验文档为准。\n")
    add("README.md", readme.encode("utf-8"), "generated")
    records = [{"path": name, "bytes": len(data), "sha256": sha(data), "source": provenance[name],
                **({"original_sha256": source_hashes[name]} if name in source_hashes else {})}
               for name, data in sorted(payload.items())]
    payload["package-manifest.json"] = json_bytes({"schema": "ta-rex-package/1", "name": SPEC["name"],
                                                  "version": SPEC["version"], "files": records})
    return payload


def validate_payload(payload: dict[str, bytes]) -> dict:
    if len({name.casefold() for name in payload}) != len(payload):
        fail("包内存在大小写冲突路径。")
    for name in payload:
        safe_member(name)
    if "package-manifest.json" not in payload:
        fail("缺少 package-manifest.json。")
    manifest = json.loads(payload["package-manifest.json"])
    if manifest.get("schema") != "ta-rex-package/1" or manifest.get("name") != "ta-rex":
        fail("未知包格式。")
    records = manifest["files"]
    expected = {safe_member(row["path"]): row for row in records}
    if len(expected) != len(records):
        fail("清单路径重复。")
    if set(payload) != set(expected) | {"package-manifest.json"}:
        fail("包成员与清单不一致。")
    for name, row in expected.items():
        if len(payload[name]) != row["bytes"] or sha(payload[name]) != row["sha256"]:
            fail(f"文件完整性校验失败: {name}")
    for required in ("plugin.json", ".codex-plugin/plugin.json", "agents/ta-rex.toml", "skills/ta-rex/SKILL.md"):
        if required not in payload:
            fail(f"包缺少必需文件: {required}")
    portable = json.loads(payload["plugin.json"])
    compatibility = json.loads(payload[".codex-plugin/plugin.json"])
    if any(value.get("name") != manifest["name"] or value.get("version") != manifest["version"]
           for value in (portable, compatibility)):
        fail("插件与清单身份不一致。")
    import tomllib
    role = tomllib.loads(payload["agents/ta-rex.toml"].decode("utf-8-sig"))
    if role.get("name") != "TA-Rex" or not role.get("description") or not role.get("developer_instructions"):
        fail("打包 agent 定义无效。")
    link_errors = payload_link_errors(payload)
    if link_errors:
        fail("包内文档链接缺失:\n" + "\n".join(link_errors))
    skill_count = sum(name.startswith("skills/") and name.count("/") == 2 and name.endswith("/SKILL.md")
                      for name in payload)
    return {"status": "verified", "version": manifest["version"], "files": len(payload),
            "skills": skill_count, "bytes": sum(map(len, payload.values()))}


def read_zip(path: Path) -> dict[str, bytes]:
    payload = {}
    with zipfile.ZipFile(path) as archive:
        for item in archive.infolist():
            if item.is_dir():
                continue
            name = safe_member(item.filename)
            if not name.startswith("ta-rex/"):
                fail("ZIP 必须只有 ta-rex/ 根目录。")
            name = name[len("ta-rex/"):]
            safe_member(name)
            if name in payload:
                fail(f"ZIP 路径重复: {name}")
            if (item.external_attr >> 16) & 0o170000 == 0o120000:
                fail("ZIP 不接受符号链接。")
            payload[name] = archive.read(item)
    return payload


def pack(engine: Path, project: Path | None, core_only: bool, output: Path, workspace: Path | None = None):
    payload = build_bundle(engine, project, core_only, workspace)
    validate_payload(payload)
    output.mkdir(parents=True, exist_ok=True)
    target = output / f"ta-rex-{SPEC['version']}.zip"
    if target.exists():
        fail("输出包已存在；请使用新输出目录或明确处理旧包，避免覆盖已分发文件。")
    with tempfile.NamedTemporaryFile(dir=output, suffix=".tmp", delete=False) as handle:
        temporary = Path(handle.name)
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for name, data in sorted(payload.items()):
                item = zipfile.ZipInfo("ta-rex/" + name, (2026, 10, 29, 0, 0, 0))
                item.compress_type = zipfile.ZIP_DEFLATED
                item.external_attr = 0o100644 << 16
                archive.writestr(item, data)
        result = validate_payload(read_zip(temporary))
        # Exclusive creation also protects concurrently produced releases.
        with target.open("xb") as destination, temporary.open("rb") as source:
            import shutil
            shutil.copyfileobj(source, destination)
    finally:
        temporary.unlink(missing_ok=True)
    digest = sha(target.read_bytes())
    target.with_suffix(".zip.sha256").write_text(f"{digest}  {target.name}\n", encoding="ascii")
    return {**result, "zip": str(target.resolve()), "zip_bytes": target.stat().st_size, "sha256": digest}


def policy_update(original: bytes, previous_policy: str | None = None) -> bytes:
    text = original.decode("utf-8-sig")
    if BEGIN not in text and END not in text:
        return original + ("\n\n" if original else "").encode() + POLICY.encode("utf-8")
    if text.count(BEGIN) != 1 or text.count(END) != 1 or text.index(BEGIN) > text.index(END):
        fail("AGENTS.md 的 TA-Rex 标记不完整或重复。")
    existing = text[text.index(BEGIN):text.index(END) + len(END)]
    if existing.replace("\r\n", "\n").strip() != POLICY.strip():
        if previous_policy and existing.replace("\r\n", "\n").strip() == previous_policy.strip():
            updated = text.replace(existing, POLICY.strip(), 1)
            return updated.encode("utf-8")
        fail("目标已有不同的 TA-Rex 规则；请人工合并，安装不会覆盖。")
    return original


def installed_relative_path(name: str) -> str | None:
    if name.startswith(("skills/", "integrations/", "project-documents/")):
        return ".agents/" + name
    if name == "agents/ta-rex.toml":
        return ".codex/" + name
    if name.startswith("project-tools/"):
        return name[len("project-tools/"):]
    return None


def installed_markdown(data: bytes, name: str, payload: dict[str, bytes]) -> bytes:
    if not name.endswith(".md") or name.startswith("integrations/"):
        return data
    destination = installed_relative_path(name)

    def replace(match):
        target = match.group(1).strip().strip("<>")
        base, separator, anchor = target.partition("#")
        if not base or re.match(r"(?:[a-zA-Z][\w+.-]*:|/)", base):
            return match.group(0)
        resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), base))
        installed = installed_relative_path(resolved)
        if installed and resolved in payload:
            relative = posixpath.relpath(installed, posixpath.dirname(destination))
            return match.group(0).replace(match.group(1), relative + (separator + anchor if separator else ""))
        return match.group(0)

    original = data.decode("utf-8-sig")
    rewritten = LINK.sub(replace, original)
    return data if rewritten == original else rewritten.encode("utf-8")


def install(bundle: Path, target: Path, with_tools: bool, previous_bundle: Path | None = None):
    bundle = bundle.resolve()
    target = target.resolve()
    if bundle == target or bundle in target.parents:
        fail("安装目标不能位于包目录内。")
    payload = {}
    for path in bundle.rglob("*"):
        if path.is_symlink():
            fail("安装来源含符号链接。")
        if path.is_file():
            payload[path.relative_to(bundle).as_posix()] = path.read_bytes()
    validate_payload(payload)
    baseline = {}
    previous_policy = None
    if previous_bundle:
        baseline = {p.relative_to(previous_bundle).as_posix(): p.read_bytes()
                    for p in previous_bundle.rglob("*") if p.is_file() and not p.is_symlink()}
        validate_payload(baseline)
        script_ast = ast.parse(baseline["skills/ta-rex/scripts/ta_rex.py"].decode("utf-8-sig"))
        for node in script_ast.body:
            if isinstance(node, ast.Assign) and any(isinstance(n, ast.Name) and n.id == "POLICY" for n in node.targets):
                previous_policy = ast.literal_eval(node.value)
                break
    pending = []
    skipped = 0
    upgraded = 0

    def preflight_directory(path: Path):
        for parent in [path, *path.parents]:
            if parent.exists() and not parent.is_dir():
                fail(f"目标祖先不是目录，未写入: {parent}")
            if parent.is_symlink():
                fail(f"目标祖先含符号链接，未写入: {parent}")

    preflight_directory(target)
    for name, data in sorted(payload.items()):
        if name.startswith("skills/"):
            dest = target / ".agents" / name
        elif name == "agents/ta-rex.toml":
            dest = target / ".codex" / name
        elif name.startswith(("integrations/", "project-documents/")):
            dest = target / ".agents" / name
        elif with_tools and name.startswith("project-tools/"):
            dest = target / name[len("project-tools/"):]
        else:
            continue
        data = installed_markdown(data, name, payload)
        if not dest.resolve().is_relative_to(target):
            fail("安装路径越过目标目录。")
        preflight_directory(dest.parent)
        if any(parent.is_symlink() for parent in [dest, *dest.parents] if parent != target.parent):
            fail(f"目标路径含符号链接: {dest.relative_to(target)}")
        if dest.exists():
            if not dest.is_file() or dest.read_bytes() != data:
                old = installed_markdown(baseline[name], name, baseline) if name in baseline else None
                if old is None or not dest.is_file() or dest.read_bytes() != old:
                    fail(f"目标文件冲突，未写入: {dest.relative_to(target)}")
                pending.append((dest, data, old))
                upgraded += 1
            else:
                skipped += 1
        else:
            pending.append((dest, data, None))
    policy_file = target / "AGENTS.md"
    if policy_file.exists() and not policy_file.is_file():
        fail("AGENTS.md 不是普通文件，未写入。")
    if policy_file.is_symlink():
        fail("AGENTS.md 不能是符号链接。")
    policy_before = policy_file.read_bytes() if policy_file.exists() else b""
    policy_after = policy_update(policy_before, previous_policy)
    for dest, data, previous_data in pending:
        dest.parent.mkdir(parents=True, exist_ok=True)
        if previous_data is None:
            with dest.open("xb") as handle:
                handle.write(data)
        else:
            if dest.read_bytes() != previous_data:
                fail(f"目标在预检后变化，停止升级: {dest.relative_to(target)}")
            with tempfile.NamedTemporaryFile(dir=dest.parent, suffix=".ta-rex-upgrade", delete=False) as handle:
                temporary = Path(handle.name)
                handle.write(data)
            try:
                os.replace(temporary, dest)
            finally:
                temporary.unlink(missing_ok=True)
    if policy_after != policy_before:
        policy_file.write_bytes(policy_after)
    for dest, data, _ in pending:
        if dest.read_bytes() != data:
            fail(f"安装读回不一致: {dest.relative_to(target)}")
    return {"status": "installed", "target": str(target), "written": len(pending), "identical_skipped": skipped,
            "upgraded_from_verified_baseline": upgraded,
            "project_tools": with_tools, "policy_updated": policy_after != policy_before,
            "runtime_status": "文件安装并读回；未声明客户端重新加载、Editor编译或运行验证。"}


def sync_evidence(workspace: Path, roots: list[Path], threads: list[str], output: Path | None, full: bool):
    workspace = workspace.resolve()
    profile_path = workspace / ".agents/ta-rex-sync.json"
    profile = json.loads(profile_path.read_text(encoding="utf-8-sig")) if profile_path.is_file() else {}
    if profile and profile.get("schema") != "ta-rex-sync-profile/1":
        fail("同步profile格式未知。")
    resolved = {workspace, *[r.resolve() for r in roots]}
    for value in profile.get("workspace_roots", []):
        candidate = (workspace / value).resolve()
        if candidate.is_dir():
            resolved.add(candidate)
    requested = list(dict.fromkeys(profile.get("priority_threads", []) + threads))
    output = output.resolve() if output else workspace / "TA-Rex/sync/latest"
    command = [sys.executable, "-X", "utf8", str(SKILL_ROOT / "scripts/sync_experience.py"), "scan",
               "--output-dir", str(output)]
    for root in sorted(resolved):
        command += ["--workspace-root", str(root)]
    for thread in requested:
        command += ["--thread", thread.removeprefix("codex://threads/")]
    if not full:
        command.append("--incremental")
    completed = subprocess.run(command, check=False)
    if completed.returncode:
        fail(f"同步扫描器退出码: {completed.returncode}")
    summary = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
    if (summary.get("parse_error_count") or summary.get("requested_missing")
            or summary.get("unresolved_thread_references")):
        fail("证据已收集但存在解析错误、指定聊天或引用线程缺失；请读取manifest处理，不能宣称同步完成。")
    return {"status": "evidence-collected", "manifest": str(output / "manifest.json"),
            "threads": summary["unique_threads"], "visible_messages": summary["visible_messages"],
            "semantic_review": "required:逐主题复核可见对话/工具证据/源码与Git，更新经验、状态、索引和迁移包。"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("inventory", "check", "pack"):
        cmd = commands.add_parser(name)
        cmd.add_argument("--engine-root")
        cmd.add_argument("--workspace-root", type=Path, help="知识与agent所在项目根；省略时使用引擎根")
        if name != "check":
            cmd.add_argument("--project-root", type=Path)
            cmd.add_argument("--core-only", action="store_true")
        if name == "inventory":
            cmd.add_argument("--output", type=Path)
        if name == "pack":
            cmd.add_argument("--output-dir", type=Path, required=True)
    commands.add_parser("verify").add_argument("zip", type=Path)
    cmd = commands.add_parser("sync")
    cmd.add_argument("--workspace-root", type=Path, required=True)
    cmd.add_argument("--related-root", type=Path, action="append", default=[])
    cmd.add_argument("--thread", action="append", default=[])
    cmd.add_argument("--output-dir", type=Path)
    cmd.add_argument("--full", action="store_true", help="重建全部投影，不复用相同SHA的解析结果")
    cmd = commands.add_parser("install")
    cmd.add_argument("--bundle-root", type=Path, required=True)
    cmd.add_argument("--target-root", type=Path, required=True)
    cmd.add_argument("--with-project-tools", action="store_true")
    cmd.add_argument("--previous-bundle-root", type=Path, help="只升级仍与此已验证旧包一致的目标文件")
    args = parser.parse_args()
    try:
        if args.command == "verify":
            result = validate_payload(read_zip(args.zip))
        elif args.command == "sync":
            result = sync_evidence(args.workspace_root, args.related_root, args.thread, args.output_dir, args.full)
        elif args.command == "install":
            result = install(args.bundle_root, args.target_root, args.with_project_tools, args.previous_bundle_root)
        else:
            engine = engine_root(args.engine_root)
            project = getattr(args, "project_root", None)
            project = project.resolve() if project else None
            workspace = args.workspace_root.resolve() if args.workspace_root else None
            if args.command == "check":
                result = check(engine, workspace)
            elif args.command == "inventory":
                result = inventory(engine, project, args.core_only, workspace)
                if args.output:
                    args.output.parent.mkdir(parents=True, exist_ok=True)
                    args.output.write_bytes(json_bytes(result))
                    result = {"status": "inventoried", "output": str(args.output.resolve()),
                              "roots": len(result["source_roots"])}
            else:
                result = pack(engine, project, args.core_only, args.output_dir, workspace)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ValueError, OSError, KeyError, zipfile.BadZipFile) as error:
        print(json.dumps({"status": "failed", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
