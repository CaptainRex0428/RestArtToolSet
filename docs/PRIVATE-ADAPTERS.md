# Private settings adapters

Sync moves a single JSON document, up to 1,000,000 UTF-8 bytes, between approved devices. Review project labels, selected components and preferences before any transfer. Paths, grants, credentials, running schedules, project files, proposals, notes and knowledge are outside this document. The file is plaintext. Account access, folder permissions and provider history matter. An administrator or collaborator who can read the destination can read the settings.

These adapters are independent of the public Hub and of private knowledge exchange. Keep the original device intact until the other device can read and review the same revision. Do not upload a whole Sync home.

## Choose one private destination

Supply `target` to the settings preview. To save it, repeat the exact arguments and the approved preview ID with `confirm: true`. Setting a destination does not send content. A sync or restore preview can **read** that destination. Only applying an approved sync may write it. Always use a new preview after changing a destination or resolving a conflict.

| Type | Target fields | Local requirements |
| --- | --- | --- |
| `folder` | `folder` is an existing absolute path to a dedicated private directory | An existing sync client must make the files available locally. Select each computer's own path to the same folder. |
| `git` | `url` such as `https://github.com/example-owner/settings-vault` | Initialized private GitHub repository and `RTA_PRIVATE_GITHUB_TOKEN` with repository metadata and appropriate contents access. |
| `webdav` | `url` such as `https://storage.example.org/me/settings/` | `RTA_PRIVATE_DAV_URL` pointing to this exact HTTPS directory, `RTA_PRIVATE_DAV_USER` and `RTA_PRIVATE_DAV_PASSWORD`. Requires Basic authentication over HTTPS. |
| `s3` | `url` such as `https://example-bucket.s3.us-west-1.amazonaws.com/settings/` and `region` such as `us-west-1` | `RTA_PRIVATE_S3_URL` pointing to this exact HTTPS directory, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, optional `AWS_SESSION_TOKEN`, and system curl 8.4+ with AWS SigV4. |

Use an existing local credential provider to inject the named environment variables into the process running Sync. Reopen the launcher after changes. Never send credential values to a chat, a URL, the Manager settings form or a configuration file. No automatic provisioning or uploading of credentials takes place.

- **Folder.** Sync reads or atomically replaces `restart-settings-v1.json` on the local filesystem. The directory must be separate from projects, Git, the home root and plugin stores. Avoid aliases, junctions, symlinks, hard links and shared public paths. The lock and content digest coordinate local writers only. Separate devices with delayed replication can diverge. Wait for your sync client to finish and inspect any conflict copies before continuing. A conflicting file or a remaining lock blocks Sync. Preserve both versions and confirm no writer is running before recovering a stale lock.
- **GitHub.** Sync checks the authenticated repository identity and private visibility again before each read and write. It uses the [Contents API](https://docs.github.com/en/rest/repos/contents) on the default branch at `.restart-toolset/restart-settings-v1.json`. Creation omits the SHA, updates require the previous blob SHA. The public marketplace, Pages repository names and `codex/knowledge` as default branch are blocked. No branch switch, local clone or force push occurs. Use a dedicated private repository. Never change it to public.
- **WebDAV and S3.** Sync accesses only `restart-settings-v1.json` below the approved directory. The server must support [conditional writes](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1) and strong ETags. Initial creation uses `If-None-Match: *`. Updates use `If-Match` with the reviewed ETag. A read-only negative precondition probe rejects a server that ignores a mismatched validator on GET before updates. A probe cannot prove that the server implements conditional PUT correctly. Use only providers that explicitly support this behavior. If a successful PUT omits its validator, Sync performs a single readback and compares the stored document. Some providers deny a missing-object request rather than returning 404. Check read and listing permissions if the first preview is denied.
- **S3 details.** The URL includes the bucket hostname or path and the optional prefix. Use a private bucket with public access blocked. [System curl](https://curl.se/docs/manpage.html#--aws-sigv4) signs requests, receives credentials through standard input and never follows redirects. Windows uses the existing System32 executable, other hosts use `/usr/bin/curl`. See [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html). Redirects, presigned URLs, custom proxies and arbitrary executables are unsupported.

The adapters cannot verify the sharing policy of a local directory, DAV server or bucket. Review access with your storage provider before use. Automated tests use independent local fixtures and simulated remote responses. They do not establish live provider compatibility with your account.

## Recovery and review

For the following CLI names, prefix `sync_` when invoking MCP. Start with a linked project and explicitly grant the relevant local operation. An unlinked record stays pending until mapped to the correct sidebar project.

1. `recovery_status` accepts `projectId` and optional `devicePackages`, `deviceItems`, `deviceVersions`, `candidateRoot`. The lists are inventory evidence from the caller, never an execution grant. Without evidence, status is unknown. Exclusion rules and individual Keeper or Sync MCP permissions are not software requirements. Group legacy directions by physical package ID. A package marked `content: pending` can be installed and assigned before any skills are available. Check planned components against the actual market before offering installation.
2. `recovery_preview` shows the local roots, missing entries and target directory. `recovery_apply` stores the reviewed plan locally. Rebinding requires its own approved link operation. The plan never clones, installs or runs anything.
3. `contribution_preview` accepts `projectId`, `destination` (`project`, `company` or `generic`) and optional selected `ids`. The first scan shows candidate baseline fingerprints as additions. An approved selection updates only those baseline entries. After selecting a subset, preview again with those IDs before applying.
4. `contribution_apply` saves a **local proposal** with its destination, relative paths, root indices and before/after digests. By default no document bodies enter the proposal. No publishing, remote writes or source edits take place. Any later sharing requires a separate review of the source and permissions.
5. `contribution_status` normally takes `projectId`. It returns the proposal count, pending changes, skipped paths count and up to 20 recent proposals. A row's `current` flag compares its saved digest and any declared origin with the current definition. Treat skipped or stale definitions as unresolved.

For both kinds of plan, replay the original input with the returned `previewId`, `expiresAt` and `confirm: true` within 15 minutes. Changing the approved project, local registry revision, candidate selection or current fingerprints invalidates that preview. Records live in the local private Sync directory under a binding-specific file. A different root set or sidebar ID receives a separate baseline.

The scanner inspects conventional project-level skill definitions, Codex agent TOML files, hook manifests and direct hook scripts. It does not recurse into repository history, installed dependencies or bundled project subtrees. It skips links, oversized definitions and sensitive-looking names. No discovered script is run. Review the first baseline carefully, especially for third-party definitions already present in conventional folders.

## Failure handling

- `PRIVATE_CONFLICT`, `PRIVATE_STALE_PREVIEW`: inspect both sides, resolve concurrent edits and preview again.
- `PRIVATE_CREDENTIALS`, `PRIVATE_AUTH`, `PRIVATE_NOT_PRIVATE`: check local credential scope, exact destination, permissions and private visibility.
- `PRIVATE_ETAG`: strong validators or conditional access are unavailable. Choose a compatible endpoint.
- `PRIVATE_UNSAFE`, `PRIVATE_INVALID`, `PRIVATE_SIZE`: inspect the location, selected document and size limit.
- `PRIVATE_OFFLINE`, `PRIVATE_STORAGE`, `PRIVATE_DRIVER`, `PRIVATE_TRANSPORT`, `PRIVATE_TIMEOUT`: inspect the local folder or system client, connectivity and remote status.

A failed response can follow a successful write. Inspect the destination before trying again. No adapter automatically retries an ambiguous upload.

### Local content review

Select up to eight exact change IDs from discovery and supply `review` with a short scope and 1–8 test notes. For one Distill candidate instead omit ids and supply an exact local selection as shown below. Check that the zero-based rootIndex matches the authorized directory. The candidate must be current and its evidence intact. This requires the Distill search operation as well as the Sync and contribution grants.

```json
{"projectId":"portfolio","destination":"generic","review":{"scope":"Map labels","tests":["Checked small and large maps"],"candidate":{"id":"map-check","rootIndex":0,"version":1,"sha256":"<use the exact digest returned by distill_search>"}}}
```

Review the proposed text, origin, hashes and the replacement hunk. A new entry shows its additions. A reviewed baseline permits a line comparison. A digest-only baseline cannot recover previous text and returns no diff. Test notes are supplied evidence and never executed. Items are limited to 32 KiB each and the review to 256 KiB. An approved review stores the selected content in plain text in this local Sync profile. Protect that directory. Use the returned proposalId with projectId in contribution_status to reopen an exact review. General status omits candidate proposals and all review bodies. This is independent of publication, installation and transfer.

## Promote one reviewed skill

Maintainers can run `node promote-pack-slot.mjs` from the source checkout. Send one JSON object on standard input. Use a saved generic contribution containing one new reviewed Distill skill with current source evidence.

```json
{"action":"preview","projectId":"example","proposalId":"<64 hex digits>","pluginId":"turing-design","skillId":"turing-writing"}
```

Read the proposed entry and `references/method.md` in full. Check rights, privacy, reusable scope and test results. The tool records user-supplied notes and cannot establish those facts. After explicit approval, submit the same selection with action set to `apply`, the returned previewId, expiresAt and confirm set to true. This updates the local package, patch version and index. It performs no Git operation, installation, grant or knowledge write.

Before release, update the package README and Sync's catalog.json. Set only the released direction to available. Leave unfilled siblings pending so recovery reports partial coverage. Bump Sync and regenerate its index too. Update the relevant tests, run `node build-skill-index.mjs` and `node --test`, then follow the normal publication review. Each consumer updates the installed package and reviews the newly available skill before granting access per project.
