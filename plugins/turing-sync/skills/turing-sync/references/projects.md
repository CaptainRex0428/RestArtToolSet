# 项目设置、功能包和本机目录

## Sidebar projects

Read sync_private_status. Identify the requested sidebar project using its stable projectId and its local roots. Never infer consent from a matching path, an assigned item, a remote project, or a prior machine. Use sync_private_preview for settings, link, assign, authorize, sync, restore, remove or rollback. For remote reads confirm the intended destination and scope first. Show the exact changes, destination, conflicts, deletions and revoked grants. Resolve conflicts with a fresh preview. Only with explicit per-preview approval repeat the unchanged input with previewId and confirm=true in sync_private_apply. Never put secrets into arguments. Keep public Hub approvals separate.

Pass projectId and one authorized root to project operations. Respect exclusions, scope denials and absent mappings. Never fall back to a legacy executable. For authorized recovery or contribution use the corresponding sync_recovery_* or sync_contribution_* tools. Show the plan and submit the exact approved preview including expiresAt. This only saves local plans or proposals. It grants no installation or publication rights.

For a local contribution, discover metadata first. Only when the user explicitly selects up to eight IDs for comparison, request review={scope,tests} with those IDs. For a single authorized Distill candidate supply review={scope,tests,candidate:{id,version,sha256,rootIndex}} without ids. Do not include secrets, claim a test was run on the basis of user-supplied notes, or reconstruct missing baseline text. Show reviewed text and origin, then ask before saving local plain text. Reopen only the requested local review by passing proposalId to sync_contribution_status.

For the optional plugin temporary directory use sync_temp_status, sync_temp_preview with TURING_TEMP_ROOT (null restores the default), and sync_temp_apply only after approval with matching input, previewId and confirm=true. Never change system TMP or TEMP. Do not put records, candidates, evidence or credentials in temporary storage.

## Package resolution

For a requested topic lookup use `sync_skill_find` with a short query and optional pluginId and limit. Return selected relative reference paths only. Never load every linked document into the conversation.

Before applying a feature pack, read `sync_pack_resolve` with the authorized root, projectId and exact installed pluginId. Only effective items are available. Do not infer grants from the pack, its dependency graph, project overlap or user preferences. Check installation and native enablement separately. If a changed base, organization lock or modified overlay conflicts, leave all files intact and ask for a targeted adaptation review. For reverse contributions identify the precise package, capability, baseline and local changes. A local proposal does not authorize moving code to a market or a knowledge base. Use only items with ready status. Pending directions have no content. A new skill in needsApproval requires a fresh local project grant.

## Project visibility and asset references

For local Codex plugin visibility use sync_scope_status, then sync_scope_preview for one project root. Read sync_roots_status first and require valid=true for project configuration. Explain the file, affected packages and whether a change affects every project on this device. Keep project grants and user defaults separate. Use rollback or restoreDefaults for managed changes only.

For registry requests use sync_asset_status and sync_asset_preview with an explicit authorized projectId. Registration, attachment and detachment require separate decisions. Treat source, install and verify as inert descriptions. Never execute them. Manager handles device-wide administration.

After approval of one exact preview, use the matching sync_scope_apply or sync_asset_apply with the unchanged request, previewId, expiresAt and confirm=true. Recheck status. Never submit machine paths or private catalog records to another device or the public Hub.

## Machine bindings

Use sync_roots_status (CLI roots_status) to report stored and effective DEV_ROOT (Git worktrees) and TOOLS_ROOT (installed tools). Environment variables take priority. Never invent a path or copy another machine's binding. Ask for the missing absolute path. Keep these directories separate and outside synced storage.

For a configuration request pass only the requested keys to sync_roots_preview (CLI roots_preview). Explain the proposed before and after values, including any environment override. After explicit approval repeat the same keys with previewId and confirm=true via sync_roots_apply (CLI roots_apply). Recheck status. This changes only ~/.turing/bindings.json. Never edit environment variables. Setting a binding grants no scan, installation or network permissions.

For a populated or managed root use Manager to review the move, affected references, progress and recovery paths. Roll back managed native settings first. Reauthorize moved projects only after verifying the new paths. Never change the binding alone or attempt a physical move through MCP.
