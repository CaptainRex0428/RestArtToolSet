"""Read workspace Codex transcripts and Git evidence into a local-only sync snapshot."""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys


DEFAULT_THREADS = [
    "01a143c4-aced-7521-bf48-bb872931dd99", "01a133f8-ad7a-7ae0-a582-0d9c48a5eb59",
    "01a0c868-4380-71e1-a0dc-acfaafdb234d", "01a0c30b-65d7-7580-a70f-6e213c07a237",
    "01a0c30a-7930-7870-a52f-716991d6edae", "01a0c309-cb14-7050-9253-cc746955f37e",
    "01a0c865-8899-7003-bfa0-cf9b89686615", "01a0c30b-c7cc-7631-adb6-4d4233bc6880",
]
CORE_THREADS = set(DEFAULT_THREADS[3:])
SCANNER_VERSION = "2.3"
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", re.I)
SECRET_PATTERNS = [
    (re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*"), "Bearer [REDACTED]"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}"), "[REDACTED_KEY]"),
    (re.compile(r"(?i)((?:api[_-]?key|access[_-]?token|auth[_-]?token|password|client[_-]?secret)"
                r"[\"']?\s*[:=]\s*[\"']?)([^\s\"',;}{]{8,})"), r"\1[REDACTED]"),
    (re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END [^-]+-----"),
     "[REDACTED_PRIVATE_KEY]"),
    (re.compile(r"(https?://)[^\s/@:]+:[^\s/@]+@", re.I), r"\1[REDACTED]@"),
]
DOMAIN_RULES = {
    "rendering-toon": r"toon|substrate|shader|hair|skin|eye|normal|lumen|光照|渲染|材质|法线|阴影|眼睛|头发",
    "ui-interaction": r"\bumg\b|slate|widget|\bUI\b|界面|交互|按钮|设计规范|figma",
    "gameplay-network": r"mover|prediction|gas|iris|gameplay|goap|statetree|玩法|移动|网络|关卡|道具|角色能力",
    "tools-build-plugins": r"插件|编译|build|plugin|打包|git|技能|skill|agent|工具|日志|nxlog|崩溃|发布",
    "art-media": r"生图|图片|美术|texture|贴图|音频|视频|seedance|banana|luban|模型生成",
}
KEY_EVIDENCE = re.compile(r"(?i)error|fatal|warning|exception|assert|fail|passed|succeed|exit.?code|"
                          r"commit|[0-9a-f]{12,40}|回滚|修复|错误|失败|成功|确认|不支持|fallback|TODO")
SENSITIVE_FILE = re.compile(r"(?i)(?:^|/)(?:\.env(?:\..*)?|auth[^/]*\.json|credentials[^/]*|"
                            r"instance\.json|[^/]*\.(?:pem|key|pfx|sqlite|db))$")
TEXT_SUFFIXES = {".md", ".txt", ".json", ".toml", ".yaml", ".yml", ".py", ".ps1", ".sh",
                 ".cpp", ".h", ".cs", ".lua", ".usf", ".ush", ".ini", ".uplugin", ".uproject",
                 ".js", ".mjs", ".cjs", ".xml", ".csv", ".ts"}


def now():
    return datetime.now(timezone.utc).isoformat()


def redact(value):
    for pattern, replacement in SECRET_PATTERNS:
        value = pattern.sub(replacement, value)
    return value


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def digest(path, size=None):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        remaining = size
        while remaining is None or remaining > 0:
            data = stream.read(1024 * 1024 if remaining is None else min(1024 * 1024, remaining))
            if not data:
                break
            value.update(data)
            if remaining is not None:
                remaining -= len(data)
    return value.hexdigest()


def evidence_paths(row):
    return [*row.get("projections", []), row.get("messages_path"), row.get("tools_path")]


def evidence_valid(row, output):
    paths = evidence_paths(row)
    recorded = row.get("evidence_sha256", {})
    if not all(paths) or set(paths) != set(recorded):
        return False
    try:
        root = output.resolve()
        for part in paths:
            path = (output / part).resolve()
            path.relative_to(root)
            if not path.is_file() or digest(path) != recorded[part]:
                return False
        return True
    except (OSError, ValueError):
        return False


def reusable_thread(row, old, output):
    if not old or old.get("scanner_version") != SCANNER_VERSION:
        return False
    if old.get("snapshot_boundary_bytes") != row["bytes_at_discovery"] or not evidence_valid(old, output):
        return False
    try:
        if old.get("sha256_at_boundary") != digest(Path(row["path"]), row["bytes_at_discovery"]):
            return False
        copies = {normalized(c["path"]): c for c in row.get("other_local_copies", [])}
        old_copies = {normalized(c["path"]): c for c in old.get("other_local_copies", [])}
        if set(copies) != set(old_copies):
            return False
        for key, copy in copies.items():
            previous = old_copies[key]
            if copy["bytes_at_discovery"] != previous["bytes_at_discovery"]:
                return False
            if digest(Path(copy["path"]), copy["bytes_at_discovery"]) != previous.get("sha256"):
                return False
            if previous.get("evidence") and not evidence_valid(previous["evidence"], output):
                return False
        return True
    except OSError:
        return False


def normalized(path):
    return str(path).replace("\\", "/").rstrip("/").casefold()


def within(path, root):
    path, root = normalized(path), normalized(root)
    return path == root or path.startswith(root + "/")


def git(root, *arguments):
    result = subprocess.run(["git", "-C", str(root), *arguments], capture_output=True, check=False)
    return result.returncode, result.stdout, result.stderr


def worktree_roots(roots):
    actual = set(map(str, roots))
    for root in roots:
        code, output, _ = git(root, "worktree", "list", "--porcelain")
        if code == 0:
            for line in output.decode("utf-8", errors="replace").splitlines():
                if line.startswith("worktree "):
                    actual.add(line[len("worktree "):])
    return list({normalized(value): value for value in sorted(actual)}.values())


def metadata(path):
    try:
        with path.open("rb") as stream:
            for index in range(25):
                line = stream.readline()
                if not line:
                    break
                try:
                    item = json.loads(line)
                except (ValueError, UnicodeError):
                    continue
                if item.get("type") == "session_meta":
                    payload = item.get("payload", {})
                    return {key: payload.get(key) for key in (
                        "id", "session_id", "cwd", "runtime_workspace_roots", "timestamp", "thread_source")}
    except OSError:
        pass
    return {}


def context_cwds(path, roots):
    matches = set()
    try:
        with path.open("rb") as stream:
            for line in stream:
                if not re.search(rb'"type"\s*:\s*"turn_context"', line[:250]):
                    continue
                try:
                    item = json.loads(line)
                except (ValueError, UnicodeError):
                    continue
                if item.get("type") == "turn_context":
                    cwd = item.get("payload", {}).get("cwd")
                    matches.update(root for root in roots if cwd and within(cwd, root))
    except OSError:
        pass
    return sorted(matches)


def thread_sources(group):
    ordered = sorted(group, key=lambda r: (r["bytes_at_discovery"], r["mtime_ns_at_discovery"], r["path"]), reverse=True)
    primary = dict(ordered[0])
    primary["other_local_copies"] = [{k: r[k] for k in ("path", "bytes_at_discovery")} for r in ordered[1:]]
    eligible = [r for r in ordered if r.get("selection_reason")]
    if eligible and not primary.get("selection_reason"):
        primary.update(selection_reason="same-thread-copy", selected_via=eligible[0]["path"])
    primary["workspace_matches"] = sorted({match for r in ordered for match in r.get("workspace_matches", [])})
    return primary


def discover(roots, session_roots, requested, title_path):
    titles = {}
    if title_path.is_file():
        with title_path.open(encoding="utf-8") as stream:
            for line in stream:
                try:
                    row = json.loads(line)
                    titles[row.get("id")] = row.get("thread_name", "")
                except ValueError:
                    continue
    candidates = sorted({p.resolve() for root in session_roots if root.is_dir() for p in root.rglob("*.jsonl")})
    selected, excluded = [], []
    for path in candidates:
        meta = metadata(path)
        match = UUID.search(path.name)
        tid = meta.get("id") or meta.get("session_id") or (match.group(0) if match else path.stem)
        matches = [root for root in roots if meta.get("cwd") and within(meta["cwd"], root)]
        saved = any(within(path, Path(root) / "CodexContext/threads") for root in roots)
        contexts = [] if matches or saved or tid in requested else context_cwds(path, roots)
        reason = "explicit-thread" if tid in requested else "cwd-workspace" if matches else (
            "workspace-saved-transcript" if saved else "turn-context-cwd" if contexts else None)
        row = {"id": tid, "path": str(path), "title": redact(titles.get(tid, "")),
               "cwd": meta.get("cwd"), "workspace_matches": sorted(set(matches + contexts)),
               "bytes_at_discovery": path.stat().st_size, "mtime_ns_at_discovery": path.stat().st_mtime_ns,
               "metadata_timestamp": meta.get("timestamp"), "selection_reason": reason,
               "thread_source": meta.get("thread_source"),
               "explicit": tid in requested, "priority_core": tid in CORE_THREADS}
        (selected if reason else excluded).append(row)
    grouped = defaultdict(list)
    for row in selected + excluded:
        grouped[row["id"]].append(row)
    available = {tid: thread_sources(group) for tid, group in grouped.items()}
    selected_ids = {r["id"] for r in selected}
    unique = [row for tid, row in available.items() if tid in selected_ids]
    selected_sources = sum(len(grouped[tid]) for tid in selected_ids)
    unique.sort(key=lambda r: (not r["explicit"], not r["priority_core"], r["metadata_timestamp"] or "", r["id"]))
    return {"candidate_files": len(candidates), "selected_source_files": selected_sources,
            "excluded_files": len(candidates) - selected_sources, "unique_threads": len(unique),
            "selected_snapshot_bytes": sum(r["bytes_at_discovery"] for r in unique),
            "requested_missing": sorted(set(requested) - selected_ids), "threads": unique,
            "available_threads": available}


def text_content(value):
    if isinstance(value, str):
        return value
    if not isinstance(value, list):
        return ""
    result = []
    for part in value:
        if not isinstance(part, dict):
            continue
        typ = str(part.get("type", ""))
        if typ.lower() in {"text", "input_text", "output_text"}:
            result.append(str(part.get("text", "")))
        elif "image" in typ.lower() or "audio" in typ.lower() or "video" in typ.lower():
            result.append(f"[attachment:{typ}; binary/remote content not copied]")
    return "\n".join(result)


def visible_message(item):
    outer, payload = item.get("type"), item.get("payload", {})
    if not isinstance(payload, dict):
        return None
    typ = payload.get("type")
    if outer == "response_item" and typ == "message" and payload.get("role") in {"user", "assistant"}:
        if payload.get("channel") == "analysis":
            return None
        return payload.get("role"), text_content(payload.get("content")), payload.get("id"), payload.get("channel"), "response"
    if outer == "event_msg" and typ == "item_completed":
        nested = payload.get("item", {})
        if not isinstance(nested, dict) or nested.get("phase") == "analysis":
            return None
        if nested.get("type") in {"UserMessage", "AgentMessage"}:
            role = "user" if nested["type"] == "UserMessage" else "assistant"
            return role, text_content(nested.get("content")), nested.get("id"), nested.get("phase"), "event"
    if outer == "event_msg" and typ in {"user_message", "agent_message"}:
        return ("user" if typ == "user_message" else "assistant"), str(payload.get("message", "")), None, None, "event"
    if outer == "event_msg" and typ == "task_complete" and payload.get("last_agent_message"):
        return "assistant", str(payload["last_agent_message"]), None, "task_complete", "receipt"
    return None


def tool_record(item, lineno, source_bytes):
    payload = item.get("payload", {})
    if not isinstance(payload, dict):
        return None
    typ = payload.get("type")
    value = None
    name = payload.get("name")
    if item.get("type") == "response_item" and typ in {
        "function_call_output", "custom_tool_call_output", "function_call", "custom_tool_call"}:
        value = payload.get("output", payload.get("arguments", payload.get("input", "")))
    elif item.get("type") == "event_msg" and typ == "item_completed":
        nested = payload.get("item", {})
        if isinstance(nested, dict) and nested.get("type") in {"CommandExecution", "FileChange", "McpToolCall"}:
            typ = nested.get("type")
            name = nested.get("tool", nested.get("command", ""))
            value = nested.get("aggregated_output", nested.get("stdout", nested.get("changes", "")))
    if value is None:
        return None
    if not isinstance(value, str):
        value = json.dumps(value, ensure_ascii=False)
    evidence = []
    for line in value.splitlines():
        if KEY_EVIDENCE.search(line) and not any(s in line for s in (
            '"base_instructions"', '"encrypted_content"', '"raw_content"', '"developer_instructions"')):
            evidence.append(redact(line[:2000]))
        if sum(map(len, evidence)) > 12000:
            break
    return {"line": lineno, "kind": typ, "tool_name": redact(str(name or ""))[:500],
            "source_bytes": source_bytes, "output_utf8_bytes": len(value.encode("utf-8")),
            "output_sha256": hashlib.sha256(value.encode("utf-8")).hexdigest(),
            "key_evidence_lines": evidence,
            "coverage": "完整工具记录已解析；仅脱敏关键行投影，非模型逐字深读全部输出"}


class Projection:
    def __init__(self, directory, chunk_bytes=200000):
        self.directory, self.chunk_bytes = directory, chunk_bytes
        directory.mkdir(parents=True, exist_ok=True)
        self.handle = None
        self.number, self.bytes = 0, 0
        self.paths = []

    def write(self, value):
        size = len(value.encode("utf-8"))
        if self.handle is None or self.bytes + size > self.chunk_bytes:
            if self.handle:
                self.handle.close()
            self.number += 1
            path = self.directory / f"dialogue-{self.number:03}.md"
            self.handle = path.open("w", encoding="utf-8")
            self.paths.append(path.name)
            self.bytes = 0
        self.handle.write(value)
        self.bytes += size

    def close(self):
        if self.handle:
            self.handle.close()


def parse_thread(row, output):
    path, boundary = Path(row["path"]), row["bytes_at_discovery"]
    storage = row.get("storage_key", row["id"])
    directory = output / "threads" / storage
    for old in directory.glob("dialogue-*.md"):
        old.unlink()
    projection = Projection(directory)
    types, roles, raw_roles = Counter(), Counter(), Counter()
    errors, visible, tools, duplicates = [], 0, 0, 0
    hashes, ids, last_messages, search_text = hashlib.sha256(), set(), [], []
    referenced_threads, first_user_summary = set(), ""
    offset, lineno = 0, 0
    messages = (directory / "messages.jsonl").open("w", encoding="utf-8")
    tool_output = (directory / "tool-evidence.jsonl").open("w", encoding="utf-8")
    with path.open("rb") as stream:
        while offset < boundary:
            line = stream.readline(boundary - offset)
            if not line:
                break
            hashes.update(line)
            offset += len(line)
            lineno += 1
            try:
                item = json.loads(line)
            except (ValueError, UnicodeError) as error:
                errors.append({"line": lineno, "offset_end": offset, "error": type(error).__name__,
                               "possible_active_partial_line": offset == boundary and not line.endswith(b"\n")})
                continue
            payload = item.get("payload", {})
            subtype = payload.get("type") if isinstance(payload, dict) else None
            types[str(item.get("type")) + "/" + str(subtype)] += 1
            record = visible_message(item)
            if record:
                role, text, msgid, phase, origin = record
                raw_roles[role] += 1
                if text:
                    fingerprint = (role, hashlib.sha256(text.encode("utf-8")).hexdigest())
                    identity = (role, msgid, fingerprint[1])
                    duplicate = identity in ids if msgid else False
                    previous = last_messages[-1] if last_messages else None
                    if previous and fingerprint == previous["fingerprint"]:
                        mirrored = origin != previous["origin"] and {origin, previous["origin"]} <= {"event", "response"}
                        duplicate = duplicate or mirrored and lineno - previous["line"] <= 3
                        duplicate = duplicate or origin == "receipt" and role == "assistant" and lineno - previous["line"] <= 10
                    if duplicate:
                        duplicates += 1
                    else:
                        if msgid:
                            ids.add(identity)
                        last_messages.append({"fingerprint": fingerprint, "origin": origin, "line": lineno})
                        clean = redact(text)
                        referenced_threads.update(re.findall(r"codex://threads/([0-9a-f-]{36})", clean, re.I))
                        roles[role] += 1
                        visible += 1
                        scaffold = any(s in clean[:500] for s in ("# AGENTS.md instructions", "<environment_context>", "<skill>", "<INSTRUCTIONS>"))
                        if role == "user" and not scaffold and not first_user_summary:
                            first_user_summary = clean[:300]
                        if not scaffold and len("".join(search_text)) < 100000:
                            search_text.append(clean)
                        entry = {"line": lineno, "role": role, "phase": phase, "id": msgid,
                                 "timestamp": item.get("timestamp"), "text": clean,
                                 "original_text_sha256": fingerprint[1]}
                        messages.write(json.dumps(entry, ensure_ascii=False) + "\n")
                        projection.write(f"\n## L{lineno} | {role} | {phase or 'message'} | {item.get('timestamp', '')}\n\n{clean}\n")
            tool = tool_record(item, lineno, len(line))
            if tool:
                tool_output.write(json.dumps(tool, ensure_ascii=False) + "\n")
                tools += 1
    projection.close()
    messages.close()
    tool_output.close()
    sample = row.get("title", "") + "\n" + "\n".join(search_text)
    domains = [name for name, rule in DOMAIN_RULES.items() if re.search(rule, sample, re.I)] or ["other-workspace"]
    title_sample = row.get("title") or first_user_summary
    primary_domains = [name for name, rule in DOMAIN_RULES.items() if re.search(rule, title_sample, re.I)]
    row.update({"sha256_at_boundary": hashes.hexdigest(), "snapshot_boundary_bytes": boundary,
                "bytes_parsed": offset, "lines": lineno, "record_types": dict(types),
                "visible_messages": visible, "visible_roles": dict(roles), "raw_visible_roles": dict(raw_roles),
                "mirror_message_duplicates": duplicates, "tool_records": tools, "parse_errors": errors,
                "grew_during_scan": path.stat().st_size != boundary,
                "size_after_scan": path.stat().st_size, "domains": domains,
                "primary_domains": primary_domains or domains, "first_user_summary": first_user_summary,
                "projections": [f"threads/{storage}/{name}" for name in projection.paths],
                "messages_path": f"threads/{storage}/messages.jsonl",
                "tools_path": f"threads/{storage}/tool-evidence.jsonl",
                "referenced_thread_ids": sorted(referenced_threads - {row["id"]}),
                "scanner_version": SCANNER_VERSION,
                "deduplication": "same message id+content or adjacent cross-format event/response mirror only; same-format repeated user text retained",
                "read_coverage": "all snapshot JSONL records machine-parsed; all visible messages projected; semantic review separately tracked"})
    row["evidence_sha256"] = {part: digest(output / part) for part in evidence_paths(row)}
    for copy in row.get("other_local_copies", []):
        copy_path = Path(copy["path"])
        copy["sha256"] = digest(copy_path, copy["bytes_at_discovery"])
        same_prefix = copy["sha256"] == digest(path, copy["bytes_at_discovery"])
        copy["relationship"] = "identical-content" if copy["sha256"] == row["sha256_at_boundary"] else (
            "byte-prefix-covered-by-primary" if same_prefix else "divergent-copy")
        if copy["relationship"] == "divergent-copy":
            alternate = {**row, "path": copy["path"], "bytes_at_discovery": copy["bytes_at_discovery"],
                         "other_local_copies": [], "storage_key": row["id"] + "/copies/" + copy["sha256"][:12]}
            alternate = parse_thread(alternate, output)
            copy["evidence"] = {key: alternate[key] for key in (
                "visible_messages", "tool_records", "lines", "parse_errors", "projections", "messages_path", "tools_path", "evidence_sha256",
                "referenced_thread_ids", "grew_during_scan", "bytes_parsed")}
            row["referenced_thread_ids"] = sorted(set(row["referenced_thread_ids"]) | set(alternate["referenced_thread_ids"]))
            def visible_hashes(message_path):
                with (output / message_path).open(encoding="utf-8") as records:
                    return [(item["role"], item["original_text_sha256"]) for line in records if (item := json.loads(line))]
            copy["visible_message_sequence_identical"] = visible_hashes(row["messages_path"]) == visible_hashes(alternate["messages_path"])
    dump(directory / "manifest.json", row)
    return row


def git_snapshot(root, output):
    root_key = (root.name or "workspace") + "--" + hashlib.sha256(normalized(root.resolve()).encode("utf-8")).hexdigest()[:12]
    directory = output / "git" / root_key
    directory.mkdir(parents=True, exist_ok=True)
    commands = {
        "head": ["rev-parse", "HEAD"], "branch": ["branch", "--show-current"],
        "refs": ["for-each-ref", "--format=%(refname)%09%(objectname)%09%(committerdate:iso-strict)%09%(subject)"],
        "worktrees": ["worktree", "list", "--porcelain"],
        "status": ["status", "--porcelain=v1", "-z", "--untracked-files=all"],
        "staged": ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--binary"],
        "unstaged": ["diff", "--no-ext-diff", "--no-textconv", "--binary"],
        "head_worktree": ["diff", "HEAD", "--no-ext-diff", "--no-textconv", "--binary"],
        "first_parent_history": ["log", "--first-parent", "--since=2026-01-01", "--format=%H%x09%aI%x09%cI%x09%s", "--name-status"],
        "all_refs_history": ["log", "--all", "--format=%H%x09%P%x09%aI%x09%cI%x09%s"],
    }
    result = {"root": str(root), "storage_key": root_key, "started_at": now(), "commands": {}}
    status = b""
    for name, arguments in commands.items():
        code, stdout, stderr = git(root, *arguments)
        if name == "status":
            status = stdout
        text = stdout.decode("utf-8", errors="replace")
        if name == "status":
            text = text.replace("\0", "\n")
        file = directory / (name + (".patch" if name in {"staged", "unstaged", "head_worktree"} else ".txt"))
        file.write_text(redact(text), encoding="utf-8")
        result["commands"][name] = {"args": arguments, "exit_code": code, "bytes": len(stdout),
                                    "sha256": hashlib.sha256(stdout).hexdigest(),
                                    "file": file.relative_to(output).as_posix(),
                                    "stderr": redact(stderr.decode("utf-8", errors="replace"))[:2000]}
    untracked = []
    fields = status.split(b"\0")
    for part in fields:
        if not part.startswith(b"?? "):
            continue
        relative = part[3:].decode("utf-8", errors="replace")
        path = root / relative
        if relative.replace("\\", "/").startswith("TA-Rex/sync/"):
            continue
        row = {"path": relative, "sensitive_name_excluded": bool(SENSITIVE_FILE.search(relative.replace("\\", "/")))}
        if path.is_file() and not path.is_symlink() and not row["sensitive_name_excluded"]:
            row.update(bytes=path.stat().st_size, sha256=digest(path), text_candidate=path.suffix.lower() in TEXT_SUFFIXES)
            if row["text_candidate"] and not within(path, root / "TA-Rex/releases") and not within(path, root / "CodexContext"):
                data = path.read_bytes()
                if b"\0" not in data:
                    projected = directory / "untracked-text" / relative
                    projected.parent.mkdir(parents=True, exist_ok=True)
                    projected.write_text(redact(data.decode("utf-8", errors="replace")), encoding="utf-8")
                    row["text_projection"] = projected.relative_to(output).as_posix()
        untracked.append(row)
    dump(directory / "untracked-inventory.json", untracked)
    result.update(finished_at=now(), untracked_files=len(untracked))
    dump(directory / "manifest.json", result)
    return result


def write_indexes(output, discovery, results):
    domains = defaultdict(list)
    for row in results:
        for domain in row.get("primary_domains", row.get("domains", [])):
            domains[domain].append(row["id"])
    dump(output / "domain-batches.json", dict(domains))
    lines = ["# 工作区聊天同步索引（本地证据，不随插件分发）", "",
             "所有入选快照完整JSONL解析并导出可见消息；模型语义深读必须另行记录。", "",
             "| 聊天 | 标题 | 消息 | 工具记录 | 字节 | 域 |", "|---|---|---:|---:|---:|---|"]
    for row in results:
        title = (row.get("title") or row.get("first_user_summary", "")[:100]).replace("|", "\\|").replace("\n", " ")
        marker = "**核心** " if row["priority_core"] else "指定 " if row["explicit"] else ""
        lines.append(f"| {marker}[{row['id']}](threads/{row['id']}/dialogue-001.md) | {title} | "
                     f"{row.get('visible_messages', 0)} | {row.get('tool_records', 0)} | "
                     f"{row['bytes_at_discovery']} | {', '.join(row.get('primary_domains', row.get('domains', [])))} |")
    (output / "index.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def scan(args):
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    (output / ".gitignore").write_text("*\n!.gitignore\n", encoding="utf-8")
    roots = [p.resolve() for p in args.workspace_root]
    matches = worktree_roots(roots)
    codex_root = args.codex_home or Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex")))
    session_roots = [codex_root / "sessions", codex_root / "archived_sessions"]
    session_roots += [root / "CodexContext/threads" for root in roots]
    session_roots += args.session_root or []
    requested = args.thread or []
    discovery = discover(matches, session_roots, requested, codex_root / "session_index.jsonl")
    available_threads = discovery.pop("available_threads")
    dump(output / "discovery.json", discovery)
    print(json.dumps({"phase": "discovered", **{k: v for k, v in discovery.items() if k != "threads"}},
                     ensure_ascii=False), flush=True)
    previous = {}
    if args.incremental and (output / "manifest.json").is_file():
        previous = {row["id"]: row for row in json.loads((output / "manifest.json").read_text(encoding="utf-8")).get("threads", [])}
    results = []
    for index, row in enumerate(discovery["threads"], 1):
        old = previous.get(row["id"])
        if reusable_thread(row, old, output):
            row = {**old, **{key: value for key, value in row.items() if key != "other_local_copies"},
                   "incremental_reused": True}
        else:
            row = parse_thread(row, output)
        results.append(row)
        if row["explicit"] or index % 25 == 0:
            print(json.dumps({"phase": "thread", "index": index, "id": row["id"],
                              "visible": row["visible_messages"], "lines": row["lines"],
                              "title": row.get("title", ""), "domains": row.get("domains")}, ensure_ascii=False), flush=True)
        write_indexes(output, discovery, results)
    visited = {row["id"] for row in results}
    unresolved_references = set()
    cursor = 0
    while cursor < len(results):
        source = results[cursor]
        cursor += 1
        for tid in source.get("referenced_thread_ids", []):
            if tid in visited:
                continue
            visited.add(tid)
            available = available_threads.get(tid)
            if not available:
                unresolved_references.add(tid)
                continue
            row = {**available,
                   "selection_reason": "visible-thread-reference", "reference_from": source["id"],
                   "explicit": False, "priority_core": False}
            results.append(parse_thread(row, output))
            print(json.dumps({"phase": "reference-closure", "id": tid, "from": source["id"]}, ensure_ascii=False), flush=True)
    write_indexes(output, discovery, results)
    repositories = [git_snapshot(Path(root), output) for root in matches]
    divergent_copies = [copy for row in results for copy in row.get("other_local_copies", []) if copy.get("evidence")]
    selected_sources = sum(1 + len(row.get("other_local_copies", [])) for row in results)
    summary = {"schema": "ta-rex-sync/1", "collected_at": now(), "workspace_roots": list(map(str, roots)),
               "resolved_worktree_roots": matches, "candidate_files": discovery["candidate_files"],
               "selected_source_files": selected_sources, "unique_threads": len(results),
               "excluded_files": discovery["candidate_files"] - selected_sources,
               "requested_missing": discovery["requested_missing"],
               "unresolved_thread_references": sorted(unresolved_references), "scanner_version": SCANNER_VERSION,
               "snapshot_bytes": sum(r["bytes_parsed"] for r in results), "lines": sum(r["lines"] for r in results),
               "all_parsed_source_bytes": sum(r["bytes_parsed"] for r in results) + sum(c["bytes_at_discovery"] for c in divergent_copies),
               "all_parsed_source_lines": sum(r["lines"] for r in results) + sum(c["evidence"]["lines"] for c in divergent_copies),
               "divergent_local_copies_parsed": len(divergent_copies),
               "visible_messages": sum(r["visible_messages"] for r in results),
               "tool_records": sum(r["tool_records"] for r in results),
               "parse_error_count": sum(len(r["parse_errors"]) for r in results) + sum(len(c["evidence"]["parse_errors"]) for c in divergent_copies),
               "growing_threads": [r["id"] for r in results if r["grew_during_scan"]],
               "coverage": "all selected snapshot JSONL machine-parsed; visible message projections complete; semantic review and runtime validation are separate",
               "threads": results, "repositories": repositories}
    dump(output / "manifest.json", summary)
    print(json.dumps({k: v for k, v in summary.items() if k not in {"threads", "repositories"}}, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    cmd = commands.add_parser("scan")
    cmd.add_argument("--workspace-root", type=Path, action="append", required=True)
    cmd.add_argument("--session-root", type=Path, action="append")
    cmd.add_argument("--thread", action="append")
    cmd.add_argument("--codex-home", type=Path)
    cmd.add_argument("--output-dir", type=Path, required=True)
    cmd.add_argument("--incremental", action="store_true")
    args = parser.parse_args()
    try:
        scan(args)
    except (OSError, ValueError, KeyError) as error:
        print(json.dumps({"status": "failed", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
