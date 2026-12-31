"""Validate chat projection invariants with isolated synthetic records."""

import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile


def run_scan_cli(script, workspaces, codex, output):
    command = [sys.executable, str(script.resolve()), "scan", "--codex-home", str(codex),
               "--output-dir", str(output), "--incremental"]
    for workspace in workspaces:
        command.extend(["--workspace-root", str(workspace)])
    completed = subprocess.run(command, capture_output=True, check=False)
    assert completed.returncode == 0, completed.stderr.decode("utf-8", errors="replace")
    return json.loads((output / "manifest.json").read_text(encoding="utf-8"))


def validate_scope_and_worktrees(module, script, root):
    left, right = root / "left" / "shared", root / "right" / "shared"

    def run_git(workspace, *args):
        completed = subprocess.run(["git", "-C", str(workspace), *args], capture_output=True, check=False)
        assert completed.returncode == 0, completed.stderr.decode("utf-8", errors="replace")

    for workspace, content in ((left, "left"), (right, "right")):
        workspace.mkdir(parents=True)
        run_git(workspace, "init", "--quiet")
        (workspace / "tracked.txt").write_text(content + "\n", encoding="utf-8")
        run_git(workspace, "add", "tracked.txt")
        run_git(workspace, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Fixture: initial")
    linked = root / "linked-worktree"
    run_git(left, "worktree", "add", "--detach", str(linked), "HEAD")
    (linked / "tracked.txt").write_text("modified-worktree\n", encoding="utf-8")
    codex = root / "codex"
    sessions = codex / "sessions"
    sessions.mkdir(parents=True)
    ids = [f"{n:08d}-1111-4111-8111-111111111111" for n in range(1, 5)]

    def session(name, tid, cwd, message):
        records = [{"type": "session_meta", "payload": {"id": tid, "cwd": str(cwd)}},
                   {"type": "event_msg", "payload": {"type": "user_message", "message": message}}]
        target = sessions / (name + ".jsonl")
        target.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")
        return target

    session("a-primary", ids[0], linked, "primary-only " + "padding " * 200)
    a_copy = session("a-copy", ids[0], root / "unrelated", "codex://threads/" + ids[1])
    session("b-first", ids[1], root / "unrelated", "only-first-copy " + "padding " * 20 + "codex://threads/" + ids[2])
    session("b-last", ids[1], root / "unrelated", "only-last-copy")
    session("c", ids[2], root / "unrelated", "transitive-copy-reference-found")
    session("unrelated", ids[3], root / "unrelated", "UNRELATED_BODY_MUST_STAY_EXCLUDED")
    output = root / "evidence"
    result = run_scan_cli(script, [left, right], codex, output)
    assert {r["id"] for r in result["threads"]} == set(ids[:3])
    assert result["selected_source_files"] == 5 and result["excluded_files"] == 1
    assert not result["unresolved_thread_references"] and not result["parse_error_count"]
    texts = []
    for row in result["threads"]:
        records = [row, *(copy["evidence"] for copy in row["other_local_copies"] if copy.get("evidence"))]
        texts.extend((output / record["messages_path"]).read_text(encoding="utf-8") for record in records)
    combined = "\n".join(texts)
    assert "only-first-copy" in combined and "only-last-copy" in combined
    assert "transitive-copy-reference-found" in combined and "UNRELATED_BODY_MUST_STAY_EXCLUDED" not in combined
    repositories = {module.normalized(r["root"]): r for r in result["repositories"]}
    assert set(repositories) == {module.normalized(p) for p in (left, right, linked)}
    left_head = repositories[module.normalized(left)]["commands"]["head"]["file"]
    right_head = repositories[module.normalized(right)]["commands"]["head"]["file"]
    assert left_head != right_head and (output / left_head).read_bytes() != (output / right_head).read_bytes()
    linked_diff = repositories[module.normalized(linked)]["commands"]["unstaged"]["file"]
    assert "modified-worktree" in (output / linked_diff).read_text(encoding="utf-8")
    repeated = run_scan_cli(script, [right, left], codex, output)
    assert {r["root"]: r["storage_key"] for r in repeated["repositories"]} == {
        r["root"]: r["storage_key"] for r in result["repositories"]}
    with a_copy.open("ab") as stream:
        stream.write(b'{"unfinished":')
    malformed = run_scan_cli(script, [left, right], codex, root / "malformed-evidence")
    assert malformed["parse_error_count"] == 1
    assert sum(len(r["parse_errors"]) for r in malformed["threads"]) == 0
    assert {r["id"] for r in malformed["threads"]} == set(ids[:3])


def main():
    path = Path(__file__).with_name("sync_experience.py")
    spec = importlib.util.spec_from_file_location("ta_rex_sync_validation", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with tempfile.TemporaryDirectory(prefix="ta-rex-sync-validation-") as temporary:
        root = Path(temporary)
        source = root / "session.jsonl"
        rows = [
            {"type": "session_meta", "payload": {"id": "fixture", "cwd": str(root),
                                                       "base_instructions": "not a user decision"}},
            {"type": "response_item", "timestamp": "t1", "payload": {"type": "message", "role": "user",
             "id": "u1", "content": [{"type": "input_text", "text": "继续任务"}]}},
            {"type": "response_item", "timestamp": "t2", "payload": {"type": "message", "role": "user",
             "id": "u2", "content": [{"type": "input_text", "text": "继续任务"}]}},
            {"type": "response_item", "payload": {"type": "message", "role": "assistant", "channel": "analysis",
             "content": [{"type": "output_text", "text": "HIDDEN_REASONING_MUST_NOT_BE_EXPORTED"}]}},
            {"type": "response_item", "payload": {"type": "message", "role": "developer",
             "content": [{"type": "input_text", "text": "DEVELOPER_MUST_NOT_BE_EXPORTED"}]}},
            {"type": "response_item", "timestamp": "t3", "payload": {"type": "message", "role": "assistant",
             "id": "a1", "content": [{"type": "output_text", "text": "实际完成记录"}]}},
            {"type": "event_msg", "timestamp": "t3", "payload": {"type": "agent_message", "message": "实际完成记录"}},
            {"type": "response_item", "timestamp": "t4", "payload": {"type": "message", "role": "user",
             "content": [{"type": "input_text", "text": "Bearer " + "A" * 50}]}},
            {"type": "response_item", "payload": {"type": "function_call_output", "output": "error: retained tool evidence"}},
        ]
        data = b"".join((json.dumps(r, ensure_ascii=False) + "\n").encode("utf-8") for r in rows)
        source.write_bytes(data)
        row = {"id": "fixture", "path": str(source), "bytes_at_discovery": len(data), "title": "fixture",
               "other_local_copies": []}
        source.write_bytes(data + b'{"active_incomplete_line":')
        result = module.parse_thread(row, root / "output")
        messages = [json.loads(line) for line in (root / "output" / result["messages_path"]).read_text(encoding="utf-8").splitlines()]
        assert [r["text"] for r in messages].count("继续任务") == 2
        assert [r["text"] for r in messages].count("实际完成记录") == 1
        text = "\n".join(r["text"] for r in messages)
        assert "HIDDEN_REASONING" not in text and "DEVELOPER_MUST_NOT" not in text
        assert "A" * 50 not in text and "REDACTED" in text
        assert result["snapshot_boundary_bytes"] == len(data) and result["sha256_at_boundary"] == hashlib.sha256(data).hexdigest()
        assert result["grew_during_scan"] and not result["parse_errors"]
        assert result["tool_records"] == 1
        assert module.reusable_thread(row, result, root / "output")
        for part in module.evidence_paths(result):
            evidence = root / "output" / part
            original = evidence.read_bytes()
            evidence.write_bytes(original + b"tampered")
            assert not module.reusable_thread(row, result, root / "output"), part
            evidence.write_bytes(original)
            evidence.unlink()
            assert not module.reusable_thread(row, result, root / "output"), part
            evidence.write_bytes(original)
        assert module.reusable_thread(row, result, root / "output")
        previous_version = dict(result, scanner_version="obsolete")
        assert not module.reusable_thread(row, previous_version, root / "output")
        alternate = root / "alternate.jsonl"
        alternate_data = data + (json.dumps({"type": "event_msg", "payload": {
            "type": "agent_message", "message": "divergent archived copy"}}) + "\n").encode("utf-8")
        alternate.write_bytes(alternate_data)
        copy_row = dict(row, other_local_copies=[{"path": str(alternate), "bytes_at_discovery": len(alternate_data)}])
        result = module.parse_thread(copy_row, root / "copies-output")
        assert result["other_local_copies"][0]["relationship"] == "divergent-copy"
        assert module.reusable_thread(copy_row, result, root / "copies-output")
        copy_evidence = root / "copies-output" / result["other_local_copies"][0]["evidence"]["messages_path"]
        original = copy_evidence.read_bytes()
        copy_evidence.write_bytes(original + b"tampered")
        assert not module.reusable_thread(copy_row, result, root / "copies-output")
        copy_evidence.write_bytes(original)
        alternate.write_bytes(alternate_data[:-1] + b" ")
        assert not module.reusable_thread(copy_row, result, root / "copies-output")
        codex = root / "isolated-codex"
        sessions = codex / "sessions"
        sessions.mkdir(parents=True)
        (sessions / "fixture.jsonl").write_bytes(data)
        output = root / "cli-output"
        command = [sys.executable, str(path.resolve()), "scan", "--workspace-root", str(root),
                   "--codex-home", str(codex), "--output-dir", str(output), "--incremental"]

        def scan_fixture():
            completed = subprocess.run(command, capture_output=True, check=False)
            assert completed.returncode == 0, completed.stderr.decode("utf-8", errors="replace")
            manifest = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
            assert manifest["unique_threads"] == 1 and not manifest["parse_error_count"]
            return manifest["threads"][0]

        first = scan_fixture()
        assert not first.get("incremental_reused")
        assert scan_fixture()["incremental_reused"]
        messages_path = output / first["messages_path"]
        original = messages_path.read_bytes()
        messages_path.write_bytes(original + b"corrupted-cache")
        assert not scan_fixture().get("incremental_reused")
        assert messages_path.read_bytes() == original
        projection = output / first["projections"][0]
        original_projection = projection.read_bytes()
        projection.unlink()
        assert not scan_fixture().get("incremental_reused")
        assert projection.read_bytes() == original_projection
        validate_scope_and_worktrees(module, path, root / "scope-and-worktrees")
    print(json.dumps({"status": "passed", "checks": ["distinct repeated user messages retained",
          "cross-format mirrors deduplicated", "hidden/developer content excluded", "credentials redacted",
          "snapshot boundaries and hashes exact", "growing active file bounded", "tool evidence indexed",
          "incremental source and every projection hash verified", "missing or tampered evidence reparsed",
          "scanner version invalidates old cache", "divergent copy source and evidence integrity verified",
          "isolated CLI unchanged reuse and corrupted/missing projection repair verified",
          "divergent source references expand transitive closure", "referenced out-of-scope threads retain every local copy",
          "discovered worktree Git diffs collected", "same-name Git roots use stable unique evidence directories",
          "copy parse failures included in top-level error count"]}, indent=2))


if __name__ == "__main__":
    main()
