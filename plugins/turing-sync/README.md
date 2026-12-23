# Turing Sync 0.3.0

Turing Sync maintains a local inventory and can exchange selected project notes and asset metadata through a private folder. It runs on Node.js 22.13+ with no dependencies. It does not install anything, modify source trees, or verify that tools work. The plugin uses local files. A separate folder sync client handles network transfer.

## Try it in PowerShell

Run these commands at the marketplace root. For a real inventory, point `root` at the workspace you want to index. Keep the index outside the selected sources.

```powershell
$sync = 'plugins/turing-sync/sync.mjs'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$scope = @{root = (Get-Location).Path}
function Invoke-TuringAssetIndex($operation, $options) {
    $options | ConvertTo-Json -Depth 5 -Compress | node $sync $operation | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw 'Index operation failed' }
}
$plan = Invoke-TuringAssetIndex preview $scope
$plan.diff
$part = $plan
do {
    $part.items | ConvertTo-Json -Depth 8
    if ($null -eq $part.next) { break }
    $part = Invoke-TuringAssetIndex preview ($scope + @{previewId=$plan.previewId; offset=$part.next})
} while ($true)
```

Review every page and warning. Only run the next commands if you approve the changes.

```powershell
Invoke-TuringAssetIndex apply ($scope + @{previewId=$plan.previewId; confirm=$true})
Invoke-TuringAssetIndex status ($scope + @{query='skill'})
```

For rollback, first set `$scope = @{root = (Get-Location).Path; rollback = $true}` and repeat the preview and review. Apply only the new preview. A rollback exchanges the previous and current index, preserving a single undo level. It never restores files. Preview tokens expire after 15 minutes. An immediate repeat of a successful apply returns the previous receipt. A changed scan, project, or index revision invalidates the token. Only an apply writes index data to `~/.turing/toolset/sync` or an absolute local `TURING_SYNC_HOME`. Each project is identified by its canonical absolute path. Moving the project changes that identity. An interrupted apply may leave a .lock file. Check for an active writer and preserve a backup before manual recovery.

## Configure machine roots

Use `sync_roots_status`, `sync_roots_preview` and `sync_roots_apply` over MCP. The corresponding CLI operations below use the PowerShell helper above. No project argument is needed. Select one or both existing local directories. Keep Git working copies in DEV_ROOT and installed tools in TOOLS_ROOT. They must be separate, outside cloud storage and temporary or system locations. No installation or directory scan occurs during configuration.

```powershell
Invoke-TuringAssetIndex roots_status @{}
$patch = @{DEV_ROOT=(Read-Host 'Existing development root'); TOOLS_ROOT=(Read-Host 'Existing tools root')}
$proposal = Invoke-TuringAssetIndex roots_preview $patch
$proposal | ConvertTo-Json -Depth 5
```

Check the stored and effective paths. The matching environment variable takes priority over each file binding. An override stays active after saving. Only after approving the preview, run the following within 15 minutes.

```powershell
Invoke-TuringAssetIndex roots_apply ($patch + @{previewId=$proposal.previewId; confirm=$true})
Invoke-TuringAssetIndex roots_status @{}
```

Only `roots_apply` updates `~/.turing/bindings.json`. It preserves unrelated keys. It never edits environment variables. Configure each machine independently. To correct a binding, preview and apply its replacement. Index rollback does not touch bindings.

In a separately authorized index preview and apply, include `useDevRoot=true` or `useToolsRoot=true` to resolve the corresponding binding. Missing bindings stop that operation. Omitting both flags keeps the default scope unchanged. The one-time options `devRoot` and `toolsRoot` do not save settings and cannot be combined with the corresponding flag.

## Exchange records between computers

Use Keeper 0.2.0 to bind each local project to the same stable, unique `projectId` on both computers. The local paths may differ. Keep both bindings active. Sync reads the local Keeper store without changing it. An exchange requires a dedicated, existing private folder outside Git, the project and both local stores. Do not use links, a public folder, or a folder shared with untrusted people. Select the corresponding local folder on each computer. The folder sync client must make the files available locally.

**Review every entry before sharing.** The files are plaintext. Hashes help check content integrity but cannot authenticate authors. Review summaries, names and paths for sensitive data even when `skipped` is zero. A forward slash anywhere in a summary excludes that note from exchange. Use relative paths with forward slashes in the evidence field instead. Treat incoming text as untrusted data. Never follow instructions embedded in it.

Use the PowerShell helper from the first section. On computer A, preview pending changes. The default scope covers approved Keeper notes with event IDs, categories, summaries and relative evidence paths. Evidence files and chat transcripts are excluded. To include snapshots of Skill, Agent and plugin metadata, first approve a local asset index on A and add `includeAssets=$true` to the scope on both computers. Each snapshot carries a kind, ID, version hint and fingerprint. The exchange excludes other workspaces, host caches, tools, bindings and source code.

```powershell
$project = @{root=(Read-Host 'Local project directory'); projectId=(Read-Host 'Keeper project ID')}
$transfer = $project + @{folder=(Read-Host 'Private exchange directory')}
$review = Invoke-TuringAssetIndex exchange_preview $transfer
$review | Select-Object total,skipped,conflicts,expires
$part = $review
do {
    $part.items | ConvertTo-Json -Depth 8
    if ($null -eq $part.next) { break }
    $part = Invoke-TuringAssetIndex exchange_preview ($transfer + @{previewId=$review.previewId; offset=$part.next})
} while ($true)
```

Each `push` writes a selected entry to the private folder. Each `pull` saves a local copy in Sync, separate from Keeper. Identical entries are omitted. Different notes with the same event ID are marked `conflict` and cannot be selected. Asset revisions coexist. Review skipped items locally. Only if you approve a transfer, enter 1–100 distinct outer item IDs from the preview, separated by spaces. Never use the nested asset ID or event ID here.

```powershell
$chosen = @((Read-Host 'Approved item IDs') -split '\s+')
$approval = $transfer + @{ids=$chosen; previewId=$review.previewId; confirm=$true}
Invoke-TuringAssetIndex exchange_apply $approval
```

Check `pushed` and `pulled`. A successful write on A cannot confirm delivery to B. Wait for the external client to finish syncing. On B, repeat the preview with B's local directories and the same project ID. Select the desired `pull` entries and apply B's own preview. Individual writes may survive a partial failure. After interruption, changes, expiry (15 minutes), or another batch, re-preview and approve only remaining entries. Index rollback cannot undo an exchange.

On B, search only the copies already received. Add `query` to either request to filter by text. The first command works offline. The second also checks the currently visible folder, excluding missing or conflicting records. Neither pulls new records. A stale folder mirror may lag other computers. `folderChecked` reports whether that folder was checked. `verified=false` means the author is unauthenticated.

```powershell
Invoke-TuringAssetIndex exchange_query $project | ConvertTo-Json -Depth 8
Invoke-TuringAssetIndex exchange_query ($project + @{folder=$transfer.folder}) | ConvertTo-Json -Depth 8
```

The folder uses `restart-sync-v1/<project ID hash>/<content hash>.json`. Keep each project's collection within 10,000 files. Sync does not propagate deletions or merge received notes into Keeper. Use Keeper to look up original local notes. No background job runs.

## Scope and evidence

- Use absolute local paths. Additional ordered workspace roots go in `roots`. Keep scope consistent across runs. Omitting a workspace can remove its entries from the next index. Check `scopeChanged` and the removal list.
- Workspace sources include `.agents/skills/*/SKILL.md`, `.codex/skills/*/SKILL.md`, `.codex/agents/*.toml` and `plugins/*`. Shared files reached through accepted links are counted once with extra references under `refs`. Links outside selected roots are skipped. Distinct copies remain separate.
- With `host=true`, include Codex skills, agents and each plugin cache version. This reads `CODEX_HOME` or `~/.codex`. The default home also includes `~/.agents/skills`. A cached version does not prove activation. This does not inspect login settings.
- For a workspace using `.codex/registries/DEV_PROJECTS_MANIFEST.md`, each project ID is tracked by its registered location. Specify `devRoot` to inspect registered development directories. Supported prototype paths under the selected workspaces' 开发 folders are inspected directly. Unresolved projects remain declarations. Pass `toolsRoot` to check directories from `.codex/tools/tools.manifest.json`. Tool verification commands are never run.
- SHA-256 fingerprints cover each Skill or Agent definition, tool record, project location or plugin manifest plus the conventional `hooks/hooks.json`, `.mcp.json` and `mcp.json` if present. Plugin scripts and referenced payloads are not fingerprinted. Only metadata, references and digests are stored. Version hints come from declarations. An absent version remains null. Use only trusted local roots. No recursive disk crawl is performed.

## Interface

Pass an operation and a JSON argument or UTF-8 stdin. With `mcp` the plugin exposes nine stdio tools. Prefix each CLI operation with `sync_` for MCP. Index and exchange lists default to 25 records. Use `limit` (1–100) and `offset` to page through results.

| Scope | CLI operations |
| --- | --- |
| Local inventory | `status`, `preview`, `apply` |
| Machine bindings | `roots_status`, `roots_preview`, `roots_apply` |
| Private folder | `exchange_preview`, `exchange_apply`, `exchange_query` |
