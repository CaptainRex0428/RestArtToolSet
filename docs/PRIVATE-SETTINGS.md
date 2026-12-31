# Private settings and sidebar project protocol

For automatic read-only lookup after removing a duplicate mapping, use Keeper 0.4.9, Sync 0.12.1, Manager 0.15.4, Turing MCP 0.6.1, Distill 0.3.3 and Catalog 0.2.6. Open a new task after upgrading. This protocol controls operations inside these versions. Host visibility depends on trusted local configuration and a new task. These controls cannot disable old executables or revoke another plugin's access. A person with write access to local settings or the plugin code can change the policy. Protect the user profile.

## Review a change

In Manager, use the top-level project page to assign and grant access and the matrix to inspect permissions. Private settings has two views, private sync and recovery. The separate knowledge tab configures the local Sync GitHub profile. Private settings do not transport that profile or its credentials. Preview scope, destination and preferences separately. Other unsaved edits remain in the tab until discarded, reloaded in the browser or closed. Sync and connection checks use the saved configuration. A draft never grants approval.

Use the Sync package CLI with a JSON object on standard input, or prefix its commands with `sync_` for MCP. Start with `private_status` and an empty object. Read `projects`, `target`, `switches`, `preferences`, `pending`, the local `revision`, `remoteVersion` and `history`. The first read creates no files. Keep this response local. It includes machine paths.

For each change call `private_preview` with the exact action and arguments. Show the user the current and proposed settings (`next`), destination, `changes`, any `conflicts` and the incoming data. Sync and restore previews can **read** the configured destination. Only after explicit review repeat the request unchanged in `private_apply`, adding `previewId` and `confirm: true`. The review expires after 15 minutes. If local or remote state changes, review again. The same immediate successful request returns its prior receipt. A new command invalidates earlier approvals. Check the current state after interruption. Never blindly retry a remote write.

Example inputs, each for a separate preview, with paths and IDs supplied by the local user:

```json
{"action":"settings","switches":{"projects":true},"preferences":{"theme":"dark","language":"zh","packages":["turing-keeper"]}}
```

```json
{"action":"link","projectId":"portfolio","name":"Portfolio","sidebarId":"device-slot-7","roots":["/local/work/art","/local/work/text"],"packages":["turing-keeper","turing-sync"],"items":["exclude:sync_apply"]}
```

```json
{"action":"authorize","projectId":"portfolio","grants":["keeper","sync"]}
```

## Mapping and permissions

After removing a duplicate mapping, use the exact linked directory as the project root. Turing MCP can also resolve that root from an ordinary subdirectory unless a checkout or a separate native scope intervenes. Automatic read-only lookup requires a single current match, an active link, the required local grants and an assigned operation. Shared or nested roots still block automatic selection. The registry retains the previous conflict in `ambiguousRoots`. This exception does not extend to writes or usage observation.

- `link` uses a stable, non-sensitive project ID across machines. Omit it only to generate an ID for a new project. Enter the existing ID when associating another device. The local sidebar ID must be unique. A project can list 1 to 32 local directories. Repeat link to change the mapping. If several projects share a path, specify the project ID. A detached or previously managed path cannot silently regain legacy access.
- `assign` replaces a project's `packages` and `items`. Package IDs come from the planning catalog. Keeper, Sync, Turing MCP, Distill and Catalog implement project operations. Manager administers this device. Other IDs describe desired assets. They do not execute code. Item types are `skill`, `agent`, `tool`, `plugin`, `hook`, `mcp`, `exclude`, `project`, `template` or `script`, followed by a colon and a stable ID. Never use a URL, credential, personal identifier or path.
- A package ID such as `turing-three-d` selects every member except exclusions. A legacy direction like `garment` or an explicit item like `skill:turing-garment` selects only that skill. Project assignment is separate from device installation and native visibility. Manager remains an account-level preference. Older Manager entries remain readable and removable.
- Version selection uses `version:turing-keeper@0.4.0` or `version:turing-sync@0.7.0` alongside an assigned package, plugin or operation. Use one exact three-part baseline per package. The project value overrides personal preferences. Set `@market` to explicitly follow the marketplace. Absent preferences default to the marketplace. Older documents without pins still work. Pass installed versions as `deviceVersions` keyed by plugin ID to recovery. A mismatch or unknown version is a reason to review before installing. The plugin never installs, downgrades or runs multiple copies per project.
- A whole package enables its operations, subject to local grants. Use `mcp:keeper_query` to allow just event lookup or `mcp:keeper_knowledge_query` for local knowledge search. Use `exclude:sync_apply` to disable index writes even when the full Sync package is assigned. Exclusions win. A managed project needs no `keeper_bind`. An authorized query may read an empty store without permission to call status or bind. Read-only hooks stay silent without a matching status permission and an active, unambiguous project mapping.
- `authorize` replaces `grants` on the selected device. The choices are `keeper`, `sync`, `knowledge`, `recovery`, `contribution`, `assets`, `mcp`, `packs`, `install`, `distill` and `catalog`. An empty array pauses access. Project knowledge transfer also requires both plugin grants, the knowledge switch, Keeper read permissions, an active matching project scope and the existing operation-specific approvals. Local knowledge stays available to authorized readers when transfer is disabled. Changing assignments, mapping or destination revokes existing grants. A root binding alone confers no authority to transfer data.
- Keeper checks `status`, `bind`, `query`, `preview`, `apply`, `pause`, `resume` and the knowledge and design operations. Sync checks index status/preview/apply, all three exchange operations and all six project Git operations. Global runtime checks, the knowledge catalog, root bindings, profile settings and public refresh remain machine-level operations. Recovery and contribution each require their own grant. See [local plans and storage](PRIVATE-ADAPTERS.md).
- For mapped projects pass `projectId` and the selected `root` on project requests. Keeper queries can add `allRoots: true` to group results by authorized root. Groups preserve duplicate IDs and separate missing, paused and unavailable roots. Mapped roots without records return empty results. Pagination applies per root. All writes use one evidence directory. Existing Keeper files are reused only on an exact ID and path match. Rebuild old path-only indexes under the new project identity. Public approvals never migrate.
- First association enables strict mode. Unmanaged projects lose access while strict mode is active. An explicit legacy exception never restores retired project grants. All packages must use the same local Sync home. Do not install or run older versions alongside project-scoped assignments.

## Local Codex configuration

1. Confirm both effective locations with `roots_status`. See [root migration](ROOT-MIGRATION.md) before moving populated locations.
2. Inspect `scope_status` for a linked projectId. For a single project directory, use `scope_preview` with action `project`, projectId and root. Review the proposed plugin flags in that directory's .codex/config.toml. Shared and nested project boundaries block ambiguous writes. The local execution policy still applies independently.
3. Only after approval repeat the exact input with previewId, expiresAt and confirm=true through `scope_apply`. Repeat for each additional directory. Use action `rollback` for a managed project edit. Resolve unrelated configuration drift before retrying.
4. User-level flags require separate review with `scope_status` and user=true, then action `defaultOff` or `restoreDefaults`. Default-off requires strict mode and an enabled Manager. Check trust and open a new task. Local flags, approvals and trust never transfer with preferences.

## Local asset registry

The catalog holds descriptions only. Registration requires id, kind, name, path, source, version, install and verify. Paths are logical, such as `${TOOLS_ROOT}/Editor` for a tool or `${DEV_ROOT}/Site` for a project. Use an ordinary vendor name or a public HTTPS source without credentials or query strings. Never include secrets. Install and verify are short human instructions. Sync never executes them.

Use `asset_status` with projectId for attached records. A project requires the Sync and assets grants and the assigned operations. Review `asset_preview` with action `register` and asset, or `attach` or `detach` and id. After separate approval use `asset_apply` with the unchanged input, previewId, expiresAt and confirm=true. Registration creates no link. A project can attach only its own records. Another project needs a separate Manager decision.

Manager uses a local CLI option, management=true, to inspect the full catalog with references or register an unassigned record. To attach or detach, include one authorized projectId and the asset id. The project must grant assets. MCP never accepts management. Changing the local project identity, removing it or starting fresh clears its references. The local catalog stays on this machine. The separate inventory export protocol does not read the registry.

## Sync and recovery

`settings` accepts partial `preferences` (theme system/light/dark, language zh/en, package and item lists), partial `switches` and a local `target`. A null target disconnects. See [supported private destinations](PRIVATE-ADAPTERS.md). Preferences start enabled, projects and knowledge transfer start disabled. With no target, all settings remain local. The knowledge switch gates separate existing workflows and never adds content to this document.

Use `{"action":"sync"}` to compare both sides. The initial upload requires review even for an empty destination. The portable schema contains only a version, preferences, project IDs, labels, package and item IDs, and deletion markers. Local paths, sidebar identity, grants, schedules, proposals, credentials and content stay out. Independent project changes merge. Concurrent edits to one project or the preference set require fresh review with `resolutions` keyed by project ID or `$preferences`, choosing `local` or `remote`. Deletion wins over stale edits. Regressed revisions, lost tombstones and changed remote validators stop reconciliation. No background process is started.

| Action | Behavior |
| --- | --- |
| `restore`, mode `fresh` | Retire local mappings, reset preferences and turn off all switches. Retain the configured destination, local history and existing deletion markers. No remote access. No new deletion or inherited plan. |
| `restore`, mode `preferences` | Read preferences only into local settings and leave the project channel off. |
| `restore`, mode `selective` | Restore preferences and selected `projectIds`. Other remote projects remain untouched. |
| `restore`, mode `full` | Restore preferences and eligible projects. Relink missing projects manually. Authority, files, tools and jobs are never restored. |
| `remove`, mode `local` | Hide this project here. Explicit selective restore can recover it. |
| `remove`, mode `unmanage` | End management, grants and local sync participation. Re-enroll via link. |
| `remove`, mode `everywhere` | Queue a tombstone. Confirm project sync to propagate it. Other participating devices consume it on sync. Use a new ID for a new project. |
| `rollback` with a local `revision` | Restore a prior selection without bringing back deleted IDs, grants, old paths or target settings. Review before syncing any resulting differences. |

History stores up to 20 local snapshots subject to a size cap. Recovery uses the last available snapshot or a reviewed private destination. There is no automatic backup of local files. No removal action deletes project files, native sidebar entries, knowledge, Git history or account data. A remote write may succeed before the local receipt is saved. Recheck the remote version and preview the remaining changes in that case.

## Direction preselection

Assigning a pending direction stores the selection. The local packs grant snapshots only active, installed members of slotted packages in `approvedSkills`. A later activation does not expand this grant. Review and authorize again on each affected project and device. The snapshot stays local and is invalidated along with grants. The seven retained 3D skills keep their original assignment model. New 3D directions need explicit local approval.

Game development has moved to `turing-gamer`. Legacy `game-dev` and `skill:turing-game-dev` selections are retained for review only. To select gameplay, assign `skill:turing-gameplay` or the `gameplay` direction and approve the installed skill locally. The actual skill ID remains `turing-game-dev`, so exclusions still use `exclude:turing-game-dev`. An old 3D assignment cannot grant Gamer access.

## Structure preference

After linking, assigning and granting the relevant Distill or Catalog operation, preview and apply `{action:"structure",projectId,allowReorganize,portable}`. A portable preference goes to `.restart/toolset.json` only after the reviewed local action. A project file does not grant access, trigger a move or import paths. On a second device review the binding and local opt-in. Check the effective flag and reason on project status. When local and portable choices disagree, off wins. Re-read the file on each extraction and invalidate a stale preview on changes.
