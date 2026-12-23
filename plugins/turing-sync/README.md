# Turing Sync

Turing Sync compares local asset definitions with the last approved index for a project. It runs on Node.js 22.13+ with no dependencies or network access. It does not install anything, modify source trees or verify that tools work.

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

## Scope and evidence

- Use absolute local paths. Additional ordered workspace roots go in `roots`. Keep scope consistent across runs. Omitting a workspace can remove its entries from the next index. Check `scopeChanged` and the removal list.
- Workspace sources include `.agents/skills/*/SKILL.md`, `.codex/skills/*/SKILL.md`, `.codex/agents/*.toml` and `plugins/*`. Shared files reached through accepted links are counted once with extra references under `refs`. Links outside selected roots are skipped. Distinct copies remain separate.
- With `host=true`, include Codex skills, agents and each plugin cache version. This reads `CODEX_HOME` or `~/.codex`. The default home also includes `~/.agents/skills`. A cached version does not prove activation. This does not inspect login settings.
- For a workspace using `.codex/registries/DEV_PROJECTS_MANIFEST.md`, each project ID is tracked by its registered location. Specify `devRoot` to inspect registered development directories. Supported prototype paths under the selected workspaces' 开发 folders are inspected directly. Unresolved projects remain declarations. Pass `toolsRoot` to check directories from `.codex/tools/tools.manifest.json`. Tool verification commands are never run.
- SHA-256 fingerprints cover each Skill or Agent definition, tool record, project location or plugin manifest plus the conventional `hooks/hooks.json`, `.mcp.json` and `mcp.json` if present. Plugin scripts and referenced payloads are not fingerprinted. Only metadata, references and digests are stored. Version hints come from declarations. An absent version remains null. Use only trusted local roots. No recursive disk crawl is performed.

## Interface

The index CLI accepts `status`, `preview` or `apply` followed by JSON or UTF-8 stdin. With `mcp` it serves `sync_status`, `sync_preview`, `sync_apply` and the three binding tools over stdio. `status` and `preview` return up to 25 records by default. Set `limit` to 1–100 and `offset` to the next starting position. The index records local asset references. It has no remote synchronization or dependency installer.
