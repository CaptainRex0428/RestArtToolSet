# Move the local development and tool folders

Open **Turing Manager** and choose the directory settings. Use the installed Sync 0.5.3 or a compatible later version. Both roots belong to this computer. Set them on each device separately.

| Binding | Use |
| --- | --- |
| `DEV_ROOT` | Local development projects and Git worktrees |
| `TOOLS_ROOT` | Shared installed tools |

## Before you confirm

1. Close applications using the folders. Launch Manager outside both trees, with a Node runtime outside the folders being moved. Keep a separate backup. Check that you have permission to move the **entire** selected directory, including hidden files, untracked data and unrelated subfolders.
2. Select two independent local roots. You may use an existing directory for initial setup. For a move choose an empty destination or a new directory in an existing parent. Direct replacements, merges, aliases and overlapping trees are blocked. Environment variables take precedence over local bindings. Change conflicting variables separately, reopen Codex, then review the effective values.
3. Review the source and destination, affected projects, memory entries, counts, storage needs and warnings. Restore any managed native project overrides first. Move settings do not change account trust or rewrite arbitrary code, Git remotes, shell profiles, virtual environments or user files.
4. Confirm that exact preview within 15 minutes. Changed inputs, registry state or source metadata invalidate the preview. Keep the source idle through completion.

## During a move

Sync shows progress per stage. In the copy stage a same-volume move reads and hashes the source, then renames it. For a cross-volume move Sync streams the files to a private staging directory, retains the original tree under a recovery name on its original volume and promotes the staged tree. Verification compares a second SHA-256 manifest of relative paths and file contents before changing references. Check the recovery paths shown on completion. A previously empty destination may also appear there.

A same-volume rename can carry an external absolute directory link as an opaque entry. Sync never descends through links. Other links, hard links, special files and nested volumes may require manual handling. Use the original installer for tools tied to a particular path or dependent on platform-specific filesystem metadata. The copy check covers file content, directory entries and names. It cannot prove that an application still runs.

During the initial scan and copying, cancellation requests stop work at a checkpoint. Resume rechecks the same approval and restarts the affected work from the beginning. A partial staging directory can remain in the recovery list. Once directory names are changing, Sync disables cancellation. A normal failure attempts to restore the old names and settings. If an interruption occurs during cutover, preserve **both** locations, the journal and local settings. Inspect the current binding and the listed paths before taking any further action. Never retry an uncertain commit or remove a recovery copy automatically.

## After verification

- Sync updates machine bindings and mapped local project roots. Asset rows use logical paths and resolve through the new binding.
- Affected projects retain their identity. Their execution grants are cleared and the local approval epoch changes. Managed Keeper records are copied to the new project-specific store with a new approval epoch. The previous records remain on disk. Confirm the new paths, review permissions and grant access again.
- Open the relocated folders in the Codex sidebar, check trust and reconcile project identities. Rebuild local indexes as needed. Previous proposals, publication approvals, schedules and caches do not transfer as new authority.
- Private settings and the public Hub remain separate. This workflow does not upload files or modify other devices.

## Local CLI contract

The Manager uses Sync CLI operations with UTF-8 JSON on standard input. Physical moves are not MCP operations.

| Operation | Input |
| --- | --- |
| `roots_move_preview` | Requested `DEV_ROOT` and/or `TOOLS_ROOT` absolute paths. Both effective roots are required at completion. |
| `roots_move_apply` | Exact requested paths plus `previewId`, `expiresAt` and `confirm: true` after review. |
| `roots_move_status` | Empty object. Read from a separate process while the operation runs. |
| `roots_move_cancel` | Current job `id` and `confirm: true` when `canCancel` is true. |
| `roots_move_resume` | Same job `id` and `confirm: true` when `canResume` is true. |

The local journal is `~/.turing/root-move.json`. It contains private paths and job metadata. Keep it local. The original `roots_preview` and `roots_apply` remain available for initial bindings and empty directories. They cannot silently detach a populated root.
