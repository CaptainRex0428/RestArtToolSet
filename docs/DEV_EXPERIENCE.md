# Development notes

## Sync 0.3.0 · Windows exchange fixture

- Symptom. Node.js 24.13.1 on Windows exited with status 0xC0000409 in the first two-device exchange test.
- Cause. The failure was isolated to the recursive directory copy in the test fixture with non-ASCII directory names. The native cause remains unconfirmed.
- Fix. Simulate the transport by copying individual immutable JSON files between two isolated folders. Re-run the exchange suite and the full suite.
- Scope. This concerns the test harness. The plugin leaves transport to the user's private folder provider.

## Sync 0.4.0 · Git configuration isolation on Windows

- Symptom. Git for Windows rejected the device path supplied as its global configuration file before repository initialization.
- Cause. Node's Windows null device name failed Git's configuration path handling.
- Fix. Set GIT_CONFIG_GLOBAL to a nonexistent file under the fresh temporary bare repository and disable system configuration in the child process. Run the isolated Git suite.
- Scope. Keep the local Git process settings unchanged. The child process explicitly selects SSH or the credential helper for its GitHub profile.

## Sync 0.5.1 · Git preflight and dependency messages

- Symptom. A missing Git executable produced the same failure message as network or authorization problems, sometimes after creating local lock directories.
- Cause. Git subprocess failures were reported only at the operation level.
- Fix. Check a supported executable before entering the Git workflow. Distinguish missing, outdated, uncertain, authentication and network results without returning stderr. Test CLI, MCP and the four Git operations in isolation.
- Scope. The local version check cannot validate credentials. No external check is needed for offline actions. Node itself must start before a JavaScript plugin can issue a reminder.

## Keeper 0.3.2 / Sync 0.5.2 · sidebar authority and standalone caches

- Symptom. Standalone Hook fixtures failed to import the project policy. A disabled project channel could also make a later merge appear already reviewed.
- Cause. The hand-built cache omitted a shared module. A remote version alone cannot track which channels have reconciled.
- Fix. Ship identical policy modules in both packages, exercise the standalone cache and preserve a separate last-merged value for each channel. Bind grants to a local epoch, including prior knowledge approvals.
- Boundary. Older binaries have no assignment enforcement. Keep legacy evidence per directory and combine only explicitly authorized reads. Keep permissions and recovery plans off the wire.

## Manager 0.1.0 · independent installation and folder changes

- Symptom. An installation with only Keeper and Sync had no browser entry. A subsequent folder move could initially display the previous job's completion.
- Cause. A separate development dashboard is unavailable from an installed plugin cache. The browser also retained a completed status while the next job was submitted.
- Fix. Package Manager with its own MCP and local assets. Open the dashboard on demand. Clear the previous result at confirmation and follow the Sync journal. Test a fresh installation, an initial binding and a second move in the same isolated session.
- Boundary. A successful browser launch does not grant project access. Verify companion versions, scope and effective roots separately. A completed move verifies the transferred tree and managed references only. Check external applications separately.

## Manager 0.1.1 / Turing MCP 0.1.1 · marketplace changes

- Symptom. The local plugin inventory could not report new marketplace versions or distinguish new offerings from upgrades.
- Cause. Installed metadata described the local checkout only. Reusing an unconditional marketplace upgrade would bypass version review.
- Fix. Share one updater per Manager service. Separate manual checks, reviewed settings, upgrades for already installed packages and explicit installation of a single new package. Revalidate the displayed versions and revision at confirmation. Publish the same installation verifier in Manager and Turing MCP.
- Boundary. Update preferences stay on this machine. A status poll cannot keep an idle page alive. Keep the previous cache and any unresolved recovery directory until the installed versions and the local configuration have been verified.

## Manager 0.1.1 · Windows catalog contention

- Symptom. Parallel tests intermittently reported a failed update with the old version still installed.
- Cause. Filesystem instrumentation showed EPERM when renaming the original marketplace to its recovery location.
- Fix. On Windows, wait 250 ms after a sharing error and retry that rename once only after rechecking directory identity, policy, cancellation, the installed and staged content and the absent destination. Keep modified cache data for review during rollback.
- Boundary. Never repeat a plugin installation, cleanup or an ambiguous switch. Persistent contention leaves the original market in place. Changed data, a revoked approval or a recovery journal must stop the operation.

## Manager 0.1.2 · private settings and local folders

- Symptom. The same project appeared under two navigation paths. After combining private settings, applying one change could erase unrelated edits. Windows also returned root paths with different casing from the input.
- Cause. The inner project switch did not update the outer page. Each status refresh replaced the entire form. Sync resolves environment overrides and normalizes effective paths.
- Fix. Keep project selection in the top-level page. Retain only edited settings groups in memory and clear only the applied group. Display the resolved roots and recheck the current directory before opening. Compare Windows paths with path.relative in tests.
- Boundary. Never retain a review ticket or automatic consent with drafts. Check current permissions, directory identity and migration status independently of path equivalence. Use isolated homes and a fake folder launcher in tests.

## Manager 0.2.0 · local resource views

- Symptom. Cache versions looked like active installs, host and external rows could appear under a project, and two-line list labels overlapped.
- Cause. Files alone cannot establish a grant. A saved Sync snapshot can include several workspaces, aliases and host entries. CSS grid shrank rows to fit the scroll container.
- Fix. Keep identifiers scoped by source and version. Read saved indexes only on request via the current Sync gate, restrict rows to the requested primary workspace, recheck the revision and discard stale results. Use max-content rows and collapse package contents. Fade dense background links separately from selected links.
- Boundary. No source scans, uploads or execution from the inventory. Explicit assignments, registered references and observed metadata carry different meanings. Show truncation and keep the detail list accessible without Canvas.

## Manager 0.2.0 · isolated executable paths

- Symptom. The integrity check reported a missing Sync script despite a successful isolated index test.
- Cause. A filename nested inside the process arguments was resolved relative to the test file. The script exists in the fixture cache.
- Fix. Resolve the cache entry first and verify it is a regular file before starting the test command.
- Boundary. Only the test fixture provides the path. Do not modify the checker or launch a user's installed plugin.

## Manager 0.3.0 · marketplace diagnostics

- Symptom. An intermittent Git transport failure, an unusable Git executable and unreadable cache files could all produce the same network warning.
- Cause. Marketplace discovery discarded the error category before the dashboard could distinguish a retryable read from a local or persistent failure.
- Fix. Classify safe error categories, keep the last verified result and retry a transient discovery read once in a fresh directory within the original deadline.
- Boundary. Do not retry authentication, certificate verification, validation, checkout, installation or writes. Keep raw diagnostics and credentials out of the page.

## Sync 0.5.4 · selecting a knowledge repository

- Symptom. A new user inherited the old implicit destination. Treating a previously saved marketplace URL as a fatal parsing error also prevented its correction.
- Cause. Missing settings and an explicit selection produced identical profiles. Approval validity depended on both the profile and its epoch.
- Fix. Return an unconfigured status until selection, retain existing valid profiles and rotate the epoch on first selection or change. A legacy marketplace address stays inactive until explicitly replaced. Recheck the expected profile under the save lock.
- Boundary. Manager reviews one local Sync profile. No automatic probe, initialization, grant or queue transfer. Use isolated local repositories to verify pending items cannot reactivate.

## 2026-12-25 · Manager local visualization and selection

- Symptom — Opening the graph could highlight an unrelated project before a click. Hover and departure could switch highlights repeatedly.
- Cause — The shared selection inherited the host focus or the first list result. Graph selection also fell back to its first visible point on a miss.
- Fix — Pass a target only from an explicit detail action. Reset ordinary graph entry and never substitute the first visible node. Use a single graph and list, matching market identity plus direct component and plugin assignments. Count distinct recorded resources per project and apply relation filters within the project membership set.
- Boundary — A matching name, version constraint, neighbouring project, cached component or saved index does not establish installation, access or use. Local browsing cannot grant permissions.

## 2026-12-25 · Keep graph selections separate from camera controls

- Symptom — Picking or clearing a resource moved a zoomed view, stopped the star field and could flip links while rotating.
- Cause — Selection drove the camera offset and motion state. Link bends depended on the current projection. Detail expansion, narrow-screen auto-scroll and clearing filters could independently move the viewport.
- Fix — Keep camera state independent of selection. Blend old and new direct links, use stable world-space bends and preserve the graph frame while replacing the detail panel or revealing a hidden neighbour.
- Boundary — Zoom, explicit focus, filter and reset remain user controls. Respect manual pause and reduced motion. Check the canvas rectangle, scroll position and camera at non-default zoom in both renderers.

## 2026-12-26 · Project star map hover and viewport

- Symptom — Links required a click. Zooming cut off stars and links inside the window, while the dust continued to its edges.
- Cause — Rendering depended on the inspector selection. WebGL scissored data to the stage and the 2D overlay used stage dimensions.
- Fix — Use viewport coordinates across both renderers and hit testing, keeping the stage as the initial camera frame. Draw quiet dashed arcs between visible records. Recheck hover while the sky moves and pin the inspector independently on click.
- Boundary — Check mouse leave, touch selection, manual pause, reduced motion and wheel zoom in both renderers. Controls and the resource list must remain interactive over the sky.

## 2026-12-25 · Project centres and stable connection tiers

- Symptom — A snapshot with two sidebar projects and 49 package-component links could show bright plugin galaxies beside two bare project stars.
- Cause — The renderer skipped empty systems and treated installed plugin containment as a separate galaxy. Filtering could also remove evidence used for sizing.
- Fix — Reserve a distinct centre for every project, including unassigned projects. Use distinct direct targets to choose one of five tiers and the union with immediate package contents to size each system. Carry aggregate counts across filters and revalidate an explicitly requested index on refresh.
- Boundary — A sidebar entry, a shared name or a cached plugin cannot establish a project assignment. The restricted market view exposes only permitted nodes and links. A changed grant, missing index or truncated snapshot can change the counts.

## 2026-12-26 · Rolling back optional package switches

- Symptom — A second approved change to project plugin switches could make rollback report SCOPE_DRIFT even when nobody edited the file outside Manager.
- Cause — The original record stored the appended text length once. Later changes between true and false altered that length, and optional packages could add more flags.
- Fix — Reparse the managed prefix, apply the same edits to the prefix alone, and record the current difference in length. The regression changes two packages before restoring the exact prior bytes.
- Boundary — Native scope is local and separate from authorization. Shared roots, nested roots, changed files and unreviewed settings still fail closed.

## 2026-12-26 · Assignments across grouped plugins

- Symptom — A legacy assignment could accidentally select every sibling skill. Identical names could also obscure which project supplied a reference.
- Cause — Package identity and direction identity no longer have a one-to-one relationship. Matching on display name alone loses the origin.
- Fix — Keep old direction IDs as individual items. Encode whole packages only after explicit selection. Keep exclusions independent. Scope graph sources by project and authorized root, and match package ID, version and skill before merging.
- Boundary — Discard stale sources on access changes. Assignment does not authorize installation, execution, publishing or synchronization.

## 2026-12-26 · Per-project activation on a fresh profile

- Symptom — Reauthorizing a migrated project failed when the new user profile had no Codex directory yet. A global switch could also disagree with local feature discovery.
- Cause — Reading optional plugin flags assumed that a user configuration directory existed. Inventory described the device defaults while queries needed the project override.
- Fix — Treat a missing final user directory as an empty configuration on read. Compare a managed project's recorded file and digest before resolving a package or looking up its references. Exercise rollback with the real project record and a fresh profile.
- Boundary — Parent directories and existing files still need to pass the physical checks. Ambiguous TOML, stale overrides and absent grants block the affected operation.

## 2026-12-26 · Indirect dependencies and local rules

- Symptom — Two identical skill entries performed different checks.
- Cause — A second-level reference pointed to different material.
- Fix — Check bounded references recursively, compare content and dependency digests and preserve the reviewed origin in local proposals. Recheck the package fingerprint even if the entry text is unchanged.
- Boundary — Dynamic and external references need a separate review. Verify behavior on real inputs before relying on an adaptation.

## 2026-12-26 · Project notes and explicit knowledge capture

- Symptom — Completion reminders could prolong a conversation and turn an ordinary note into a knowledge candidate.
- Cause — The completion hook and wording heuristics lacked a separate boundary for project notes.
- Fix — Remove the Stop hook. Deduplicate optional, evidence-based suggestions at wrap-up. Require knowledgeRequested on the explicit knowledge path. Keep project notes local.
- Boundary — A user can decline reminders. A knowledge draft still needs separate transfer and publication approvals.

## 2026-12-26 · Matching mesh counts across a GLB export

- Symptom — A cube with eight mesh vertices exported as 24 vertices while retaining twelve triangles and the same dimensions.
- Cause — UV seams and split face normals can require distinct vertex attributes for a shared position.
- Fix — Compare evaluated triangles, bounds, instances and appearance. Record what the inspection covered before diagnosing a change in geometry.
- Boundary — Metadata alone cannot verify compressed payloads, shading or the final render.

## 2026-12-26 · Versioned tool directories

- Symptom — An existing program in a versioned subdirectory still appeared unconfigured.
- Cause — The first missing candidate directory interrupted the search.
- Fix — Check whether each candidate's parent exists before verifying its physical path and single-link file. Test FFmpeg with a bin directory only under the version.
- Boundary — Discovery establishes file presence. Verify the version, license and actual execution separately.

## 2026-12-26 · Private Distill material and Git

- Symptom — A blanket Git staging command could include private draft material.
- Cause — The project index mixed runtime requirements with local evidence, history and candidate records.
- Fix — Keep a minimal project manifest. Isolate durable records by local project and directory. Use the plugin temporary root only for a disposable list of digests after approval. Test staging and reconstruct another device's working files from the Git index.
- Boundary — Check the approved adaptation files before sharing them. Existing mixed layouts require an explicit review. Changing local paths never moves or deletes old records.

## 2026-12-26 · Opening a changed temporary directory

- Symptom — An earlier dashboard could display a path that had become a Git checkout or changed effective location.
- Cause — A settings override and physical directory state can change independently while the page stays open.
- Fix — Recheck the approved source and physical path before opening. Protect Git worktrees, cloud folders, active projects, durable records and machine roots from overlap.
- Boundary — A pending directory may be selected but cannot open until it exists. No host environment variable changes.

## 2026-12-26 · Preselection and newly activated skills

- Symptom — Installed packages without skills could be mistaken for usable tools, and an existing whole-package assignment could include a future capability.
- Cause — The list of stable direction IDs was also used as a list of executable skills.
- Fix — Verify active entries against package metadata and the shipped index. Capture active members on local authorization and intersect that snapshot with the current selection on every lookup or adaptation.
- Boundary — Empty packages expose no skill entry. Project assignments can travel between devices. Approval stays local. The original 3D pilot keeps its existing member mapping.

## 2026-12-26 · Reopening a selected contribution

- Symptom — A saved candidate could appear absent during a promotion preview.
- Cause — Sync resolves private operations asynchronously, while some registry operations return directly.
- Fix — Await the exact proposal read, verify the selected candidate and its current content again before applying, and test using the actual Distill and Sync commands.
- Boundary — A reviewed proposal is local evidence. It confers no authorization to publish or change project grants.

## 2026-12-26 · Automatic retrieval and saved Hub mirrors

- Symptom — An installed hook could appear enabled without firing, and a read-only Hub refresh could leave a project query empty.
- Cause — The host tracks trust separately. A refreshed repository-wide snapshot lives apart from the per-project publication receipt.
- Fix — Inspect the host hook list in an isolated installation, provide an explicit search fallback, and compare only the authorized project subset of the configured mirror with the local receipt. Refuse divergent snapshots. Distinguish unknown age, missing snapshot, stale data and zero matches.
- Boundary — The prompt hook does not set trust, send queries or write to the repository. Only fixed text and counts enter hook context. Retrieved material remains untrusted evidence.

## 2026-12-26 · Skill metadata on Windows

- Symptom — A new worktree failed a Keeper cold-cache assertion on unchanged text.
- Cause — Local checkout conversion changed the name header line ending to CRLF.
- Fix — Normalize CRLF before comparing the exact expected header.
- Boundary — Preserve actual source and installed bytes. Marketplace fingerprint checks stay exact.

## 2026-12-26 · Evidence and project-local organization

- Symptom — An adaptation could replace an entry used as design evidence. A similar tool name could be mistaken for an identical source.
- Cause — An approval could omit the structure choice and the origin of each item.
- Fix — Include the current preference, source identity and classification in the review. Check originals before resolving aliases. Separate external tool records for Catalog review from local skill and tool references.
- Boundary — Recheck mixed indexes, changed evidence and revoked permissions. A tool declaration grants no license, installation or new marketplace capability.

## 2026-12-26 · Per-request source verification

- Symptom — Repeating the full market scan before each individual lookup dominated prompt latency.
- Cause — Each local command rehashed even unrelated packages after the initial inventory.
- Fix — Preserve full entry and exit checks. Re-read configuration, grants, relevant installed bytes and sources before each call. Recheck the full set for cross-package skill searches.
- Boundary — No persistent cache. Reject drift or revocation, even when the changed package was unrelated to the last lookup. Unlinked folders exit before any companion process starts.

## 2026-12-26 · Project declarations in Manager

- Symptom — Locally declared skills were missing from the project graph. A shared directory could make two distinct projects look identical.
- Cause — The graph drew assignments and host components without resolving project declarations. A folder identifies a location, while grants and assignments belong to a project ID.
- Fix — Keep the directory warning separate from project editing. Inspect fixed declaration locations under the exact live Sync preview grant. Retain evidence labels and join saved skills only on project, root, folder and ID. Traverse visible edges by depth without crossing another project's private scope.
- Boundary — A declaration is evidence of a reference or configuration only. Never infer execution, scan a sidebar path without authorization, follow links, or write shared native settings. Keep unavailable, denied and empty results distinct.

## 2026-12-26 · Sidebar privacy regression fixture

- Symptom — The no-Sync privacy test rejected the serialized sidebar graph.
- Cause — The proposed discovery status contained the forbidden junction name as a substring.
- Fix — Use the precise status `unmapped` on both sides of the API. Keep the original privacy assertion intact.
- Boundary — A sidebar record alone supplies no permission to read a directory. Exercise the entire serialized response with links and hard links present.

## 2026-12-26 · 业务包市场安装入口

- Symptom — Design、3D 和其他业务包已在市场清单中，却没有「＋」安装入口，只能从项目配置进入。
- Cause — Manager 将业务包安装错误地绑定到项目级分配，`installPlan` 也排除了 feature package。
- Fix — 市场层允许所有已登记业务包使用统一的「＋ 安装」动作。安装只写入本机插件状态，项目授权和技能可用性仍由工程配置单独决定。
- Boundary — 不因为安装业务包而授予任何项目权限，也不自动下载业务工具或激活待蒸馏技能。安装后仍需在工程配置中分配并授权。

## 2026-12-26 · Manager 自动读取 Codex 项目注册表

- Symptom — 换机后 Manager 星图能显示插件资源，却显示 0 个项目。工程配置页要求宿主再次提供 `list_projects` 或手动导入，无法直接看到 Codex 已有项目。
- Cause — Manager 只消费 `manager_open` 的可选快照，没有读取 Codex 本机的项目元数据。Codex 将项目编号、名称和多根目录保存在 `CODEX_HOME/state_*.sqlite`，旧版只在宿主显式传递快照时才可见。
- Fix — Manager 启动时只读 `projects` 与 `project_roots` 表，缺少状态库时回退解析 `CODEX_HOME/config.toml` 的 `[projects.<path>]` 段落。保留 Codex 项目 ID、多根目录和共享目录的独立项目边界，宿主快照只作为补充。没有读取项目正文、自动关联、授权或上传。
- Boundary — 项目发现只提供本机只读候选。绑定、分配、授权和结构整理仍需逐项预览确认。状态库读取失败时保留空候选或配置回退，不扫描未知目录。

## 2026-12-26 · Manager 0.7.4 保留非 UUID 项目编号

- Symptom — Codex 当前通常使用 UUID，但项目注册表并未要求所有版本都使用 UUID。发现器若把非 UUID 编号替换为路径哈希，会破坏 Codex 项目原有身份，并可能让共享根目录的两个项目被合并。
- Cause — 初版只保留 UUID，其他编号回退为首个根目录的稳定哈希。
- Fix — 对任何非空字符串项目编号原样保留，仅在编号缺失时才用根目录稳定哈希。新增非 UUID 编号测试，仍保持共享根目录按项目 ID 独立。
- Boundary — 发现器只读 Codex 元数据，不把项目编号当作授权或绑定依据。项目关联、分配和授权仍需 Manager 的独立确认。

## 2026-12-27 · Turing MCP 0.4.0 · Local usage evidence

- Symptom — An assigned skill could look used, concurrent observations could collide, and Windows path casing could split one local skill across two identities.
- Cause — Discovery and lookup show availability. A post-tool event can represent an unsuccessful attempt or carry only untrusted text. SQLite sidecars are transient during a write.
- Fix — Use a separate opt-in PostToolUse hook. Resolve the exact authorized root and source, verify live fingerprints and preserve on-disk names. Deduplicate by scoped invocation ID, serialize inserts with a bounded local lock and recheck authorization and sidecars inside it. Treat plain text as an unknown outcome.
- Boundary — Read-only searches do not produce observations. MCP calls belong to tools. Entry reads and script attempts carry separate outcomes. No transcript backfill, knowledge submission or permission inheritance. An empty report gives no evidence of non-use.

## 2026-12-27 · Project links across graph scopes

- Symptom — An authorized project's explicit skill reference was missing from both graph views. A native project override could also hide an observed action.
- Cause — The global branch omitted declarations while the market branch filtered references after resolving them. User defaults were mistaken for effective project switches.
- Fix — Build one permission-checked graph, project the exact market identities, and recheck native switches per root. Join observed records only to the matching project, source and version. Use separate labels for entry reads, script runs and MCP calls.
- Boundary — Unlinked projects remain visible without filesystem discovery. Never execute a disabled Sync CLI. Reject ambiguous names, nested project boundaries, revoked authorization and stale evidence. Absence of observable records cannot prove non-use.

## 2026-12-27 · Sidebar IDs through dashboard bootstrap

- Symptom — A single non-UUID project could prevent an entire valid discovery snapshot reaching the dashboard.
- Cause — Discovery retained the original identifier but workspace ingestion still required UUIDs.
- Fix — Validate exact sidebar identifiers with the Sync allowlist throughout ingestion and reference lookup. Count and skip invalid automatic rows independently.
- Boundary — Reject malformed host submissions as a unit. Do not infer a project ID from its label or merge peers sharing a directory.

## Manager 0.9.0 · 启动会话与面板生命周期

- 现象　启动任务结束后，已打开的本机面板可能断开。浏览器进程启动成功也不能证明星图已加载。
- 根因　MCP 的标准输入关闭时直接停止了同进程的 HTTP 服务。之前仅检查了系统打开浏览器的请求。
- 修法　用独立进程运行临时回环服务。MCP 断开只释放控制通道，显式关闭和页面空闲过期仍会停止服务。首屏成功读取清单并可见后，页面在原会话内发送一次加载回执。
- 边界　回执只证明本次页面加载。自动归档或删除还须在任务结束后独立核验。缺少支持、证据或明确的删除确认时保留会话。

## Manager 0.9.0 · Windows 目录占用

- 现象　关闭启动任务后，Windows 偶尔无法清理隔离目录，报告 EPERM。
- 根因　独立进程继承启动目录，即使关闭监听，退出前仍会占用原路径。
- 修法　启动子进程时使用 Node 可执行文件所在目录作为工作目录，插件入口始终使用绝对路径。
- 边界　不在运行时目录写入配置或缓存。用独立 MCP 进程退出后的真实 HTTP 请求及超时断开验证。

## Manager 0.9.0 · 共享宿主的识别和写入限制

- 现象　同版 Codex 在独立服务上能完成握手，在共享宿主上却可能被误判为不兼容。即便核验通过，独立服务仍可能遇到 active writer 错误。
- 根因　共享宿主的 userAgent 前缀取决于首个接入的客户端。原服务持有会话写入权时，第二个服务不能代为写入。thread/list 的 includeAttachedThreads 参数也不能用于无搜索词查询。
- 修法　核对本机配置根与协议版本，允许不同的客户端名前缀。优先使用默认本机控制通道，独立服务受限时保留会话。无搜索词时只按目标 ID 和具体关系查询，省略 includeAttachedThreads。
- 边界　钩子检查通过不代表已有写入权。握手或请求失败后不切换写入服务，不直接操作 Codex 存储。未确认结果时不自动重试。

## Manager 0.9.0 · Windows 归档导致面板中断

- 现象　面板能跨过 MCP 标准输入关闭，真实 Windows 宿主归档时却仍可能中断。
- 根因　归档时宿主会回收 MCP 进程树。单独使用 detached 不能保证进程在该场景下继续运行。MCP 工作目录也可能是安装目录，不能用来认定项目归属。
- 修法　用已信任的 UserPromptSubmit 钩子为符合条件的请求预热一个独立进程。只在回环地址监听，通过一次性双向校验后接收请求。PostToolUse 核实该次调用后才转交快照，页面加载后才出具回执。
- 边界　无唯一对应关系、超时、钩子未受信或回执缺失时保留会话。未接到请求的预热进程在 120 秒后退出。验证时分别覆盖输入关闭和真实归档。

## Manager 0.10.0 · Windows 专用密钥生成

- 现象　隔离环境中的 Windows OpenSSH 退出码为 255，没有输出错误详情。
- 根因　最小环境缺少系统 OpenSSH 所需的 ProgramData。
- 修法　Windows 上为指定的系统 ssh-keygen 保留 ProgramData。用隔离用户目录分别验证生成、再次使用和拒绝覆盖。
- 边界　生成专用密钥需单独确认。只通过参数数组调用，不经过 shell，不回退到个人默认密钥或代理。只把核验过的公钥发给页面。

## Manager 0.10.0 · Sync 版本兼容检查

- 现象　Sync 升到 0.8.0 后，项目管理仍报告版本不兼容。
- 根因　项目管理的版本检查只认可 0.6 和 0.7 系列，独立于知识库连接检查。
- 修法　将已验证的 0.8 系列加入项目管理的兼容范围。以后升级 Sync 时同时核对项目、知识库和自动任务的版本检查，并回归测试。
- 边界　旧版 Sync 可继续使用原有项目功能。多来源知识库需要 Sync 0.8.0，不能仅凭项目管理通过就推断其他功能可用。

## Manager 0.10.1 · 核实启动时的技能读取与状态检查

- 现象　新对话只说「打开管理器」，星图正常打开，对话却仍留在侧边栏。
- 根因　宿主可能先用 PowerShell 读取技能，再查项目、打开面板、确认运行状态。会话摘要只将读取标为 command，原先的钩子也只核对了打开面板的调用。
- 修法　限定本次安装目录和单条只读命令，在内存中比对技能全文。通过 thread/items/read 单独核对这条命令是否正常退出，不请求输出。将同轮的读取、项目查询、打开和状态检查按顺序与调用编号逐项核对。面板刚启动时 sessions 可能为 0，仍须独立取得页面加载回执。
- 边界　只允许直接调用。额外操作、输出截断、调用失败、证据缺失或钩子未受信时保留会话。启动记录不保存命令、输出或项目路径。永久删除仍需事先单独确认，并在归档后复核。

## Keeper 0.4.2、Turing MCP 0.4.2 与 Sync 0.8.1 · 区分本机保存和知识库回执

- 现象　Keeper 返回保存成功后，调用方仍不知道这一条是否已到目标知识库。只看同步总数，也分不清哪条是本次推送、哪条在目标端原本就有。
- 根因　本机保存、确认发布、排队和目标端读回分属不同操作。以前的本机结果缺少后续指引，项目汇总和镜像命中也不能证明某一版推送成功。
- 修法　Keeper 只返回本机处理结果和下一步。Sync 在目标端读回后保存逐条核验依据。Turing MCP 按项目、目标、知识编号、版本和内容标识核对回执，区分本次推送和目标已有。
- 边界　私有草稿不外传，公开须另批。过期、权限变化、冲突、旧版缺少回执或写入结果不明时，不报成功也不直接重发。只读查询不刷新远端。

## Turing MCP 0.4.4 · 独立安装包中的知识契约换行

- 现象　恢复暂存内容后，Catalog 与 Keeper 的同一份知识契约未通过逐字节比对。
- 根因　Git 索引中的三份文件都是 LF。本机启用了自动换行转换，只有新检出的 Catalog 副本变成了 CRLF。
- 修法　在 .gitattributes 中明确指定 Keeper、Sync、Catalog 的 knowledge-contract.mjs 使用 LF，按 Keeper 母版复核三个文件的字节。
- 边界　只约束这三个文件，不改机器设置。若正文不同，先查母版和版本，不靠忽略空白放宽测试。

## Turing MCP 0.4.4 · 保留预览的原始拒绝原因

- 现象　引用过期设计且本机缺少 Distill 时，原本的 STALE_DESIGN 被 MISSING 抢先返回。
- 根因　新增的知识库检索在正式预览之前检查权限，并直接抛出了预检结果。
- 修法　只有原预览可用时才附加检索。预检不通过就跳过检索，由原预览按原顺序复核设计证据和授权。
- 边界　复核顺序不扩大权限。知识库查询仍要独立授权，不能读取其他项目，授权变化时停止。

## Manager 0.11.0 · Sync 0.9 的工程配置与旧 SSH 设置

- 现象　Sync 升到 0.9.0 后，Manager 读取工程配置时返回 COMPAT。用未指定密钥的旧 SSH 设置测试连接，还会报 extended is not defined。
- 根因　工程配置的版本检查只接受到 Sync 0.8。连接检查直接引用了另一个函数里的版本标记。
- 修法　在 workspace.mjs 中把 Sync 0.9 加入已验证范围。knowledge.mjs 从当前配置视图读取能力标记。用隔离安装复测工程分配、索引和缺少 SSH 密钥的旧设置。
- 边界　不放行未知版本。旧 SSH 设置仍需先选密钥，不能用新版连接方式绕过项目授权。

## Sync 0.9.0 与 Manager 0.11.0 · SFTP 中文目录的地址长度

- 现象　较长的中文目录首次生成配置时通过检查，再读取同一配置却返回 SFTP_TARGET。
- 根因　首次只检查输入长度，保存时会对路径做百分号编码并补上结尾斜线。编码后的地址可能超过 2048 个字符。
- 修法　两端都在生成配置前检查编码后的完整地址。回归测试覆盖 2048 个字符的地址往返读取，以及超过限制时拒绝保存。
- 边界　这项检查只保证地址能按同一规则读取。具体目录的名称长度和访问权限仍由服务器决定。

## 3D 0.2.0 · 区分旧包、当前技能和待蒸馏方向

- 现象　拆出 Gamer 后，工具安装测试在预览时返回 INSTALL_SOURCE。技能索引的硬链接测试也提前报错，没走到引用检查。
- 根因　测试给旧版 3D 填入了新方向列表，把待蒸馏方向也当成可执行技能。另一个用例把 pack.json 本身做成了硬链接，读取包清单时就会拒绝。
- 修法　安装测试从当前 3D 包读取技能和方向，按实际可用技能构建独立索引。旧版兼容测试保留原有八项清单。硬链接用例单独创建外部文件，只改变被测引用。
- 边界　不放宽包清单和引用的校验。旧版的游戏技能标识不授予 Gamer 权限，项目须另行分配和授权。

## Manager 0.12.0 与 Sync 0.10.0 · 个人站主分支和公开索引

- 现象　个人站已经发布知识条目，旧版 Manager 仍可能显示空库。改用网站分支后，旧的单文件提交逻辑又会漏掉站点源码。
- 根因　Sync 固定读写独立分支，网站从主分支构建。两处的内容、队列和回执都可能不同。网站原生条目更新后，原有内容编号也会变化。
- 修法　读取 Git 的远端 HEAD，手选分支只接受已有名称。个人站默认分支通过 HTTPS 读取网站索引，按快照更新原生条目。获准写入时从原树生成提交，只追加到已有的 public/hub/entries.json。推送前核对目标和旧提交，推送后读回验证。旧审批留在原配置中。
- 边界　个人站的其他分支只读。默认分支换名后重新测试并保存。若历史无关，明确选择目标分支以使用独立镜像。Git 回执只证明该版本已进入仓库，网站部署结果须另行核对。

## Manager 0.12.1 · 项目关联、授权与侧栏状态

- 现象　已关联并选包的项目仍可能报 PROJECT_NOT_AUTHORIZED。检查原生开关时也可能遇到 SCOPE_TOML_CONFLICT。
- 根因　关联和分配不会授予访问权限。侧栏编号变化后，旧的本机记录仍可能占用相同目录。解析器还把 Codex 写入的 hooks.state 表误当成插件开关。
- 修法　识别标准 Hook 状态表，保留原文。优先核对本次打开时的侧栏列表。仅在两边的完整目录集合唯一匹配时建议重新关联。用户确认后保留业务编号、选包与同目录资产引用，再单独授权。
- 边界　重叠目录仍需指定业务编号。找不到侧栏编号不代表项目已归档，读取不完整时不推断归档。本机归档只影响列表，不改 Codex、项目文件或授权。

## Manager 0.13.1 · 检查与 Sync 的版本兼容性

- 现象　升级到 Sync 0.11.0 后，旧版 Manager 读取项目列表会报 COMPAT。
- 根因　Manager 对项目设置接口另有版本检查，原先只接受到 Sync 0.10.x。单独更新插件清单不会改变这项判断。
- 修法　兼容范围增加 0.11.x。回归测试从 Sync 的 requirements.json 读取随仓库发出的版本，调用项目状态接口，同时抽查历史版本。
- 边界　未验证的新版本和预发布版仍会被拦截。后续升级需核对设置与回退接口后再调整范围，不自动改动项目授权。

## Manager 本机测试 · fetch 报 bad port

- 现象　两轮回归中，临时目录用例都曾在打开本机面板时出现 `TypeError: fetch failed`，底层报错为 `bad port`。
- 根因　测试用的服务调用 `server.listen(0, host)`，端口由系统临时分配。Node 的 fetch 在发出请求前拒绝了目标端口。日志没有记下端口号，无法确认具体值。
- 修法　在新的隔离目录运行 `node --test --test-name-pattern="^plugin temporary folder" tests/manager.test.mjs`，重新启动测试服务。本轮复测通过。
- 边界　这是复验方法，未更改 Manager 的端口选择逻辑。若再次出现，记录失败的端口号和 Node 版本，避免把本机连接失败误判为目录权限问题。

## Manager 0.13.2 与 Sync 0.11.2 · 连接成功后还要检查索引

- 现象　Git 能列出分支，Manager 测试连接仍可能超时。服务器目录能打开，刷新却提示失败，难以判断是权限不足还是缺少索引。
- 根因　原来的 Git 测试会拉取分支历史再检查文件。网络操作超时后，子进程可能仍占用临时仓库。目录和接口缺少索引时，部分错误会被归为地址或网络问题。
- 修法　Manager 测试 Git 时传 `connectionOnly=true`，只读引用。Sync 区分读取引用、下载历史和索引校验失败，并在超时时清理本次 Git 子进程。访问目录和接口仍检查索引，缺失时提示单独初始化。
- 边界　新版 Manager 遇到旧版 Sync 时提示升级，不自动退回耗时的 Git 全量检查。`indexStatus=unchecked` 不能说明索引缺失。目录不存在、权限不足或普通网页返回 404 都不能触发初始化。推送结果不明时，先核对远端记录和回执，不自动重发。

## Manager 集成测试 · 同步 CLI 检查后连接重置

- 现象　检查安装预览失效的用例两次在撤回授权后的请求处报 `ECONNRESET`。
- 根因　测试进程要等前面的同步 CLI 返回才能继续处理 HTTP。请求间隔较长，复用空闲连接时可能遇到服务端关闭套接字。
- 修法　仅在这个用例里给请求设置 `Connection: close`，每次重新连接。原有权限校验和断言不变，单独复测通过。
- 边界　未改 Manager 的生产服务和超时设置。不能据此推断用户的远端服务器断开，也不能自动重试写操作。

## Manager 0.14.0 · 分配、授权与整理偏好

- 现象　重复保存相同的分配，可能导致刚授予的权限消失。条件不满足时，提示只出现在页面顶部。滚到「项目结构」后只能看到灰色开关。
- 根因　原界面没有先比较分配内容。保存分配会重置授权和整理偏好。授权缺项没有显示在对应按钮旁边，禁用整组控件后也无法解释缺少哪一步。
- 修法　分别比较已保存的分配和授权与当前勾选项。分配不变就不提交。把提示放到对应操作旁，保存后重新读取并核对结果。整理条件不足时说明原因，引导用户去分配功能或授权。
- 边界　真正改变分配仍会撤销原本机授权并重置整理偏好。勾选或跳转不授予权限。打开本地知识库只读取已保存的镜像，不要求项目分配，也不提供授权或写入操作。

## Manager 0.15.0 · 离线网页与索引版本

- 现象　简版能读到索引条目，但缺少线上页面的文章、字体、图片和关联网络。仅检查索引也会漏掉网页样式的更新。
- 根因　索引描述公开记录。网站构建还会生成独立的文章页面、动态模块和样式文件，更新它们不一定改变索引。
- 修法　确认刷新后分别核对索引摘要和网页清单版本，按需下载并逐个校验文件。用独立本机地址提供原始字节。实测两个入口均能打开同一版本的页面，430 项本机构建文件的 HTTP 响应与清单逐项相符。
- 边界　下载失败时保留已有副本，目标或索引不同时不能沿用。脚本摘要改变需重新审核。浏览器按来源隔离存储，端口变化可能影响收藏和最近阅读。外链保留，用户主动点击可能联网。

## Manager 0.15.1 · 按项目核对功能包

- 现象　整包分配时单项列表可以为空，安装页仍要求逐包选择。多个包共用一个工具时，逐个确认还会让后续预览失效。
- 根因　分配保存在项目的包列表和单项列表里。安装预览绑定整份工具收据，第一次写入会改变收据版本。
- 修法　按项目编号和所选目录读取已保存的分配，扣除排除项。整份计划在锁内重新核对，同一工具版本只下载一次，按包分别登记引用，一次写入收据。
- 边界　安装权限与技能调用权限分开核验。待蒸馏的包跳过，部分分配只处理插件。后续插件安装失败时恢复工具和收据，已由 Codex 安装的插件仍保留，刷新后再核对。

## 文件交换测试 · 隔离模拟设备

- 现象　六项交换测试都在绑定模拟项目时返回 `PROJECT_NOT_AUTHORIZED`。
- 根因　测试只向 Keeper 传入记录目录，核对项目授权时仍可能读取外层 Sync 状态。
- 修法　让 Keeper 和 Sync 共用各自模拟设备的临时用户目录、Codex 目录和插件状态目录，调用结束后恢复原环境。
- 边界　只调整测试环境，保留原有权限检查和断言。

## Keeper 0.4.6 · 沿用项目关联

- 现象　项目已经关联并授权，第一次查阅记录仍要求单独绑定目录。多目录项目还要逐个操作。
- 根因　旧流程把本机记录文件是否存在当作项目是否可用的依据。
- 修法　按项目编号、实际目录和操作权限核对访问范围。新目录按零条记录读取，首次确认保存时在锁内重新核验并写入。两个项目共用同一目录时分别读取各自的记录。
- 边界　旧库只按同项目同目录沿用，冲突或文件损坏时停止。暂停、撤权、共享目录歧义和知识传输审批仍独立生效。未纳管的旧目录保留原有流程。

## Sync 0.11.4 · 逐条确认线上入库

- 现象　Git 分支已写入，个人站点的索引还没有该版。共享目录也可能在另一台设备收到文件前就能读回。
- 根因　传输回执能说明上次操作的结果，无法证明网站部署完成或同步客户端已上传文件。
- 修法　单独记录线上回读的目标、项目、知识编号、版本和内容标识。个人站点核对 HTTPS 索引。获准后可只读复查，无需运行队列。
- 边界　仅在授权有效、同版内容一致且核验未超过 24 小时时确认入库。本机和 SMB 目录不签发线上回执。即使线上已有同版，也不能据此认定是本次推送。

## Sync 0.12.0 · Git 单条发布

本节取代 0.11.4 对 Git 目标的验收规则。指定分支推送成功即完成，无需回查 HTTPS 索引，Git 回执不再受 24 小时时限约束。

- 现象　Git 已接受提交，后续查询或落盘失败却把结果改成未知。
- 根因　以前把传输、网站部署和本机回执合并判断。
- 修法　按明确授权只提交指定版本，保存分支和提交号。Git 推送成功即结束。本机记录失败另报提示。
- 边界　旧版未标记和私有来源禁止发布。用户另行改写的文本无法靠指纹完全识别。其他协议保留原核验规则。

## Sync 0.12.0 · 站点来源

- 现象。蒸馏定稿可预览，写入站点前却报 `GIT_SITE_CONTENT`。
- 根因。旧来源使用冒号，触发站点对协议的检查。
- 修法。新定稿采用 `distill/<id>/v<version>/<sha256>`，新旧标识均核对当前公开版本与正文。用隔离裸库校验完整链路。
- 边界。保留站点检查，私有修订阻止旧预览和旧队列继续发送。

## Turing MCP 0.6.1 / Sync 0.12.1 · Lookup after duplicate project cleanup

- Symptom. Automatic search still requested a project ID after the user removed a duplicate directory mapping.
- Cause. The resolver treated a retained entry in `ambiguousRoots` as proof of a current conflict.
- Fix. Check current mappings for one exact root match before an automatic read. Verify the active link, grants, operation assignment and protected directory boundaries.
- Limits. Keep the historical marker intact. Do not infer a project for overlapping roots, writes or usage observation from this exception.

## Sync 0.13.0 / Manager 0.16.0 · One library, two checksums

- Symptom. Updating a directory without changing the underlying content made an otherwise valid offline site unavailable. Multiple projects could share a single source ID, and a solution could show a generic badge.
- Cause. The mirror reconstructed an items-only file to validate an entire site. The reader also used source project IDs and renderer kinds as catalog facets.
- Fix. Verify the full canonical document against the site receipt, verify the items digest separately, and use catalog labels for grouping, filtering and badges. Keep the standalone reader projections identical. Update the Manager compatibility range and include intake dependencies in isolated package fixtures.
- Limits. Readers never rewrite legacy sources. Content IDs, permission checks and history links use the original namespace. A Git acknowledgement ends delivery. An optional public page read belongs only to a requested single-link preview.

## Design 0.2.0 / MCP 0.7.2 · 两项设计方法的分配

- 现象。按四个原有方向生成的清单忽略了新增的方法。宽泛匹配还会把大学申请、原型链、珠宝或 Demo 故障当作设计任务。
- 根因。一个功能包可包含独立于方向的技能。方向名、包名和项目实际授权的技能集合用途不同，孤立的关键词也不足以判断任务。
- 修法。保留四个方向与原 ID，在 Design 的技能索引中另列两种方法。按用户要作的决定匹配任务，具名方法优先。用隔离项目验证单选、组合、排除、撤权和旧版清单。
- 边界。旧版预选不授予新方法。没有所选方法的权限时，不自动换成另一个方法。单纯调整版式、翻译或排期不触发通用设计流程。

## Sync 0.13.2 · 在包含大量媒体的 GitHub Pages 仓库发布文章

- 现象。分支探测成功，拉取网站数据却超时。仅过滤下载仍可能在生成 Git 目录树时超时。
- 根因。全量获取会下载无关的历史素材。部分获取后，Git 默认还会检查未修改的文件内容，在本地命令中隐式触发网络请求。
- 修法。对个人 Pages 仓库获取提交和目录树，再单独获取已核验路径的索引对象。禁用隐式补取。沿用父树中未变的对象 ID，写入新索引并核对差异只有该文件。隔离测试同时检查媒体内容未传输、远端原文件保留、父提交连续。
- 边界。保留目录、索引、授权和分支检查，不改其他目标的拉取策略。推送前的读取失败不能算入库。推送结果不明时仅核对原回执，不能自动重发。

## Export 0.1.1 · 单独分发设计技能

- 现象。带有自定义项目检查开头的技能无法作为独立技能导出。完整性检查还把动态缓存目录中的脚本当成仓库根下的文件。
- 根因。导出只替换逐字匹配的标准授权段，额外的标题和措辞改变了匹配。旧测试另写了启动脚本文件名，未核对包内服务声明。
- 修法。两项设计技能沿用已发布的项目检查段，保留原授权要求。测试先核对缓存中的服务声明和入口文件，再启动服务。实际拆包检查单项导出只含所选技能及其引用。
- 边界。不得为了方便导出而放宽自定义授权段检查，也不把未选的配套技能或本机配置带入分享包。

## 基础插件 · 跨平台检出的依赖检查脚本

- 现象。Windows 上更新部分插件后，七份依赖检查脚本的内容校验出现两个结果。
- 根因。已有副本采用 LF，刚检出的副本采用 CRLF，Git 中实际指向同一份对象。
- 修法。将基础插件的 requirements.mjs 检出行尾固定为 LF，重新核对各包文件字节及实际安装索引。
- 边界。只统一共享脚本，不改用户的 Git 配置，不放宽文件一致性测试。

## Development 0.3.0 · 通用开发规范与方向状态

- 现象。Catalog 未标出已收录的引擎开发。通用开发规范启用后，旧方向表和项目勾选框仍会让人误以为需要逐项目分配。
- 根因。独立包各自保存方向状态，旧测试只对照 Distill 和业务包。项目编辑器把所有方向都当作项目技能。
- 修法。用各包 `pack.json` 交叉核对 Distill、Catalog 和 Sync。当前六个方向已有技能。通用规范随 Development 启用，保留旧项目选择，匹配任务只给固定提示，不占用专家分工。
- 边界。市场收录不代表本机已安装。方法提示不证明已经执行，也不授予项目访问权。引擎技能仍需单独核对项目分配与授权。

## Method selection and legacy import

- Symptom. Multiple methods for one direction competed for the same slot. Combining goals could also turn a negative clause into a positive match.
- Cause. The standard entry represented the whole direction, while the planner split requests before preserving constraints.
- Fix. Validate additional method IDs against their direction and the active index. Retain exact grant snapshots. Rank by task, separate creation from review and check exclusions before dispatch. Exercise a hundred synthetic methods and verify single-item approval, graph ownership, conflict handling and both orders of exclusion.
- Boundary. The host verifies dependencies and resolves ambiguity. The package still has file, byte and skill limits. An approval snapshot only covers the items it recorded.

## Import identity and references

- Symptom. Underscored agent names were empty after parsing. Quoted multiline Skill descriptions disappeared. Inline workspace paths were resolved under the Skill folder.
- Cause. The stored ID grammar doubled as the input grammar, and parsing assumed one physical line per field and one base for all links.
- Fix. Normalize valid legacy aliases on input, keep the original name locally, handle common scalar forms and bound workspace lookup. Check name collisions independently from the report size.
- Boundary. Keep strict stored identifiers, reject unsafe paths and leave uncertain template references for review. Retain the original source bytes.

## Manager and Sync compatibility

- Symptom. Membership and workspace operations returned COMPAT for Sync 0.14.0.
- Cause. The Manager allowlist ended at 0.13.x.
- Fix. Admit the 0.14 minor series and test both the previous series and the current package.
- Boundary. Keep prereleases and unknown future versions outside the allowlist.

## Distill private evidence and resource URIs

- Symptom. Local methods were blocked by a flagged dependency or a resource URI.
- Cause. Source and output had one rejection path. A drive pattern matched the last letter of the resource scheme.
- Fix. Recognize the exact scheme and restrict flagged evidence to explicitly scoped, private, templated workflow candidates with fresh approval.
- Boundary. Structural coverage and excerpt checks cannot prove correctness or de-identification. Review the method and run independent fixture tests before use.

## MCP search during parallel integration tests

- Symptom. The Operations test read `routing.tasks` from a search reply without `routing`.
- Cause. The gateway returned `TIMEOUT` at different queries during concurrent runs. Each ordinary child call has at most six seconds, subject to the remaining request deadline.
- Fix. Inspect the original error and rerun the same read-only test in isolation on the same snapshot with the same assertions.
- Boundary. A timeout leaves authorization and routing unverified. Keep the deadline and never substitute an empty task list or replay writes.

## Workflow methods in independently assigned feature packages

- Symptom. The Manager graph reported a truncated view after a feature release and portable exports rejected the new entries.
- Cause. Existing solution projections still named the previous package version. Export recognizes a fixed project authorization paragraph before converting it to a local instruction.
- Fix. Recompute both solution projections with the package versions, keep the exact pilot authorization paragraph and put method combination rules in a separate paragraph. Pin executable example digests and exercise routing, assignment and export.
- Boundary. Test only reviewed local fixtures. An index match grants no permission. Passing a numerical example does not verify an engine, an exported game, a print sample or a production configuration.

## Marketplace card checks for newly populated packages

- Symptom. The marketplace prompt test rejected a package with live methods and no starter prompts. One natural-language prompt produced an ambiguous task.
- Cause. Previously empty packages had no prompt list. Generic wording matched overlapping evidence topics.
- Fix. Tie prompts to the released methods, check every new prompt through the existing task planner, and update outdated feature counts in the card text.
- Boundary. A starter prompt never substitutes for project authorization. Empty packages still omit prompts.

## Scoped business routing exclusions

- Symptom. An interview-only request that ruled out sales follow-up still selected Sales.
- Cause. The matcher interpreted the negated action as a separate positive goal.
- Fix. Recognize the additional negative forms next to business actions. Distinguish a Media package veto from exclusion of its main entry.
- Boundary. A prohibition on sending or contacting customers still allows an explicitly requested local draft. Test both outcomes without changing project grants.

## Specialist requests and missing assignments

- Symptom. A learning-outcome review also selected the general teaching entry. Without the specialist, a shared review term could select an unrelated delivery method.
- Cause. Clause splitting separated the plan from the outcome, and fallback scoring still accepted generic wording.
- Fix. Keep the teaching-plan review with the outcome method and test missing assignments against the full business catalog.
- Boundary. Explicit selections and independent goals keep their own scopes. An unavailable specialist cannot grant its sibling.

## Bundle checks after all nine feature packages gained skills

- Symptom. The three-root bundle test expected an empty package even after Career shipped.
- Cause. The test used the current marketplace as a historical fixture.
- Fix. Check ready selections without grants for the current nine packages. Recreate the empty Career release in an isolated marketplace and verify preservation separately.
- Boundary. Keep the original ticket cancellation, revision and authorization checks. No installer behavior changed.

## Portable examples and the export scanner

- Symptom. Exporting the repository check example raised LOCAL_PATH even though it used synthetic inputs. The web and ZIP examples had similar literals.
- Cause. The scanner also examines fenced code. A literal null device path and adjacent escapes in path validation expressions resembled machine paths.
- Fix. Use the platform null device (NUL for Git on Windows), express backslash as a single character escape, and build the synthetic drive prefix separately. Test each complete method with the unchanged archive validator and run its pinned examples.
- Boundary. Exportability does not authorize file access. Inspect each release path independently of the Git listing and reject links, including an in-tree directory link to an external file. Keep parent traversal and link tests separate.

## Short queries and ordered handoffs in task search

- Symptom. Standalone exam and research requests returned no specialist. Two tasks joined by “再做” could produce an ambiguous match.
- Cause. The patterns required longer phrases, and the goal splitter missed this connector even though the order check recognized it.
- Fix. Match the short labels exactly and split before the second action. Check skill IDs on search result objects and assert sequential order.
- Boundary. Keep unrelated research, job interviews and configuration outside these routes. Missing grants must not activate a sibling skill.

## Design entry names, reference search and specialist precedence

- Symptom. Exact lookups for turing-design and turing-image returned sibling references. A slide layout request also tied with page layout.
- Cause. Tokenization split the package name and method prefixes into shared words. Two equally weighted intents matched the same deliverable.
- Fix. Resolve a complete Design entry name or ID before matching words, retaining the existing grant check. Prefer the requested slide deck or specific check over generic layout.
- Boundary. A missing or denied entry yields no replacement. Preserve free-text searches, separately assigned design methods, other packages and project revocation.

## Development entry routing and versioned solution checks

- Symptom. Website creation selected Sync, Agent orchestration tied with unrelated tools, and some development phrases returned nothing. A later exclusion also masked the first veto in mixed requests. Updating the Development version then caused SOLUTION_INDEX_INVALID during skill index generation.
- Cause. Free-text scoring matched shared words in other packages. A separate exclusion list omitted aliases and privileged one phrasing regardless of position. The skill index writer validates the separate solution index against the package version without refreshing it.
- Fix. Resolve the requested development entry or check before scoring eligible skills. Use the same aliases for exclusions, honor the earliest valid veto and ignore existing tool names used as instruments. Refresh the Development solution index with solutionIndex(dir,{write:true}), inspect the version-only change, then rebuild and verify all skill indexes.
- Boundary. Retain project grants and revocation, read-only acceptance, guidance-only development rules, and existing knowledge-site and media routes. Do not regenerate solution hashes to accept unreviewed content.

## 3D entry lookup and assignment

- Symptom. Animation and rigging tied with project tools, texture creation selected a review, and UV coverage failed to route. In native MCP search, an exact Chinese label still returned retargeting and historical files even when skill_find was precise.
- Cause. The general splitter divided compound labels and discarded shared production verbs. The skills source ranked separate words before the complete label. Existing checks also shared these words.
- Fix. Recognize the requested entry or specialist before filtering by availability, keep compound targets together and pass the known slot ID to the skills source for exact labels. Test both task orders, disabled entries, cross-project access and 0.4.0 upgrades.
- Boundary. Resolve only the approved item. Keep the previous 23 independent, preserve read-only diagnostics, keep all other sources on bounded keywords and never execute search results.

## Animation round trips and material sampling

- Symptom. In the wind-vane fixture, headless Godot 4.7.1 replay ran one frame longer per cycle than the expected 24 frames. A glTF material could omit the UV set and multipliers despite having valid texture input.
- Cause. Keys from 1/24 to 25/24 seconds span one second, but the player retained the initial hold. Core glTF defaults are UV set 0 and factors of 1 when absent.
- Fix. Check the imported duration and sample matching phases across wraparound. Trimming the confirmed unintended lead-in on a copy restored a one-second period. Across 31 samples, the reported maximum nearest-point distance between 26 CPU-recomputed points and the same-phase Blender reference was 3.73e-8 m. Check the actual UV set, transform overrides and linear channels, preserving explicit zero factors.
- Boundary. Keep intentional holds. The headless geometry comparison does not verify GPU rendering. A declared but missing image or required UV set fails the check even when a constant approximation looks similar.

## Portable examples and local path detection

- Symptom. An animation assertion containing a slash-delimited root label was rejected by the portable archive check.
- Cause. The regular expression resembled an absolute home-directory path.
- Fix. The example now asserts the more specific anchor drift diagnostic. Re-run the fixed examples, individual exports and the combined archive.
- Boundary. Keep path checks intact. Do not exempt example code from privacy checks.

## Modeling requests and host availability

- Symptom. A new object with a GLB output constraint was treated as a file audit. A detailed brief could also exceed the goal limit after each measurement and surface detail became a separate goal. Later audit clauses suppressed the earlier creation step.
- Cause. Format terms had a specialist but modeling verbs lacked geometry context. Splitting happened before distinguishing delivery constraints from goals, and review intent was applied to the whole request.
- Fix. Recognize modeling actions and scope, retain explicit review goals, and mark each task independently. Use a fixed host reference only for the approved 3D skill on compatible versions. Verify the exported guide and all its internal links without executing Markdown. Count the two new portable choices in the export test and keep all five project-bound omissions.
- Boundary. Reject unrelated kinds of models. A reference is not an installation, enabled host capability, Blender connection or project grant. Keep read-only requests and explicit opt-outs outside host loading.

## Catalog references versus tools

- Symptom. An upstream repository ending in a clone suffix was absent from search despite matching the canonical source. The Manager reference row also offered a tool collection action that only accepts installable recipes.
- Cause. Search used a raw substring, comparison omitted the clone suffix and the UI rendered the same controls for different kinds.
- Fix. Compare canonical repository keys for GitHub case, optional clone suffix and final slash. Prefer matching saved records and preserve their exact content and review digests. Label built-in skill references separately in Manager.
- Boundary. Do not migrate existing projects, change release recipes or infer installation from a source. Preserve rollback and the original collection button for tools.

## 2027-01-02 — Offline modeling references and split briefs

- Symptom. A new installation could locate the modeling entry but could not read its methods. Some object requests named the model format only in the deliverable list.
- Cause. The first design depended on an optional global skill. Matching each clause independently lost the connection between the creation verb and requested file.
- Fix. Index the licensed, pinned text in six topic maps with exact source keys. Check all 94 entries, 175 references, guide, version and license against fixed digests in standalone export tests. Associate an explicit model deliverable with a creation clause and preserve the original evidence.
- Boundary. One upstream FBX example used an absolute output path and a Blender operator resembling an internal export command. Preserve its settings as text and a relative example without changing archive or dependency checks. Software, native opt-outs, approvals and separate review tasks retain their own checks.

## 2027-01-02 — Static hook text and resource names

- Symptom. The prompt privacy check matched a tool name even with no user text interpolated.
- Cause. A package-specific name was embedded in shared privileged guidance.
- Fix. Refer only to the returned hostLoad index in shared guidance. Keep the specific name in the approved task response.
- Boundary. Keep the original hook privacy assertion and project checks. A missing grant must still suppress the task.

## 2027-01-02 · 动作制作、工具依赖和本机目录

- 现象。连续描述「待机、慢走、快跑、检查滑步、导出 Godot GLB」容易拆成多个任务。Windows 上同一个工具目录改用正斜杠或加尾斜杠时，工具缺失也会被报告为校验失败。
- 根因。既有分流按局部动作和引擎词分别匹配。工具目录先按原文和解析后的地址比较，分隔符差异也会触发拒绝。
- 修法。把动作、接触检查和交付格式作为同一目标核对。按项目实际授权选择「动画与绑定」依赖。先统一本机分隔符、去掉单个尾斜杠，再核验绝对路径、祖先目录、文件数量及固定 Git 目录树。用隔离项目测试禁用、撤权和版本冲突，用临时小目录树验证安装、复用和回退。
- 边界。独立骨骼复核、非人形动作、指定其他工具或只咨询时不执行。真实安装只接受固定提交。测试用目录树仅供临时副本读取，正式校验必须拒绝。搜索不下载软件，工具可用也不表示动作已经生成。

## 2027-01-02 · GLB 动作名称在引擎导入后变化

- 现象。Godot 将展示名 `Wave, small` 改成 `Wave_ small`，脚本按原名播放时找不到该动作。
- 根因。展示名中的标点会被引擎替换，各软件处理方式不同。
- 修法。按原始动作 ID 生成唯一 ASCII 名称，保留 `_loop`。自有素材用内容摘要和片段序号命名。原名和 ID 留在 `report.source`，引擎按 `report.clips[].name` 播放。只改 GLB 的动画名称，保留二进制曲线和骨名。
- 边界。运行时测试用 Blender 和 Godot 重开内置角色、根运动、外部回导和 55 骨改名样例。改名样例仅模拟骨名差异，未验证用户角色、真实 Mixamo、UE 或 Unity。

## 2027-01-02 · 只查动作与项目覆盖规则

- 现象。「只帮角色搜一下挥手动作」被归到预览。仅凭已授权的检索结果也无法判断项目覆盖规则是否过期。
- 根因。口语检索词和否定导出的表达覆盖不全。技能候选只检查分配和权限，项目规则还需要单独解析。
- 修法。找动作只允许搜索，明确只预览时不提供导出。指定视频迁移动作时要求提供动作源。检索返回执行入口前、命令执行前及运行时复验都调用 Sync 的功能包解析，核对有效版本、已选动画技能和覆盖冲突。
- 边界。测试用临时四文件目录和 2113 条合成索引走通中文搜索，不依赖真实动作资产。新增插件仍需安装后授权。独立缓存中的说明只能直接链接本包资源。

## 2027-01-02 · 工作流授权与版本切换

- 现象。技能命中时，项目里同名工作流的覆盖规则仍可能过期。将 Sync 升到 0.15.0 后，旧版 Manager 的工程配置会拒绝这个版本。
- 根因。路由只知道已分配的技能，无法单凭命中判断工作流是否可用。Manager 的兼容列表也只列到 Sync 0.14.x。
- 修法。Sync 在同一份安装清单上核对分配、授权和覆盖冲突。MCP 按包读取工作流索引，本地整理前后复核授权、版本和覆盖规则。Manager 接受 Sync 0.15.x，保留对未知版本的拦截。
- 边界。检索只提供参考。历史版本的结构不能证明当前版本能运行。RSS 去重只处理传入的数据，不连接来源站点。访问 n8n 实例走单独的授权流程。

## 2027-01-02 · 工作流跨服务检索

- 现象。问 Telegram 收到消息后如何写进表格，首条结果只含 Slack 和表格。长句末尾的 Notion 也会丢失。
- 根因。通用检索只取前八个词。工作流原先对各词分别计分，普通词命中积累的分数会压过目标服务。
- 修法。只在本机工作流检索中扩大分词范围。先匹配所需服务，再按节点间的有向路径、触发器和步数排序。用全部九个包验证中文问句、编号检索、登记分页和撤权。
- 边界。连通性来自注明版本的部分节点图。无法据此确认写入、摘要或定时等操作已实现。搜到参考不会自动访问实例。

## 2027-01-02 · 工作流提示长度

- 现象。增加工作流提醒后，授权项目的 Hook 输出超过 440 字符的测试上限。
- 根因。短提示重复了检索工具中的详细分派规则，还需为可选的通用开发提示和 JSON 包装预留空间。
- 修法。保留本机快照、工作流只读参考、核权与分派限制。详细规则留在检索工具中。按完整 JSON 计数，普通任务为 332 字符，带开发提示时为 419 字符。
- 边界。Hook 只附固定提示，不写入用户原文、命中内容、项目路径或敏感信息。提示不能代替授权。

## 工作流页面更新后的离线脚本核验

- 现象。新索引可以读取，下载同版离线页面却返回 SCRIPT，页面退回简版阅读器。
- 根因。工作流详情和目录共用的脚本重新打包，四个文件的摘要都已改变。仅检查索引和模板无法覆盖离线载入。
- 修法。对照同一提交的普通构建与干净 LF 构建，按实际脚本字节登记已复核的 SHA-256，保留旧版。发布前将 TURING_TEST_HUB_DIST 指向待验的 dist 绝对路径，运行 node --test tests/manager-offline-site.test.mjs，核对清单、资源包、索引和缓存回读。
- 边界。只允许逐个审核过的脚本。远程清单不授予信任，同名文件或声明正确但内容变化的脚本仍须拒绝。比较版本时区分索引摘要与页面资源摘要，图标的换行差异也会影响后者。

## 2027-01-02 · 工作流草稿隔离与离线验证

- 现象。两条记录引用同一份流程时，仅凭流程编号和原文定位草稿会相互覆盖。Manager 重开后也可能读不到上次保存的布局。
- 根因。简版阅读器和建库模板通过地址片段切换条目，页面路径不变。浏览器又按来源隔离存储，本机服务的临时端口可能变化。
- 修法。用项目和条目 ID 区分草稿，保留原版内容指纹，避开临时会话标识。分别测试两个项目中的同一份流程，再把包含坐标的草稿文件从模板导入独立端口的 Manager。完整镜像另用真实构建包核对脚本与内容摘要。
- 边界。保存和恢复需要同一浏览器来源，跨端口使用导出的草稿文件。Hub JSON 保持原有 schema，编辑不改索引。模板测试里的简易节点只能检验阅读视图，交互须在真实浏览器里核对。

## 2027-01-02 · Manager 本机测试偶发 bad port

- 现象。一次全量预验中，知识库目标配置测试在 tests/manager.test.mjs 的 fixture 首次 fetch 时中断。Undici 报 bad port，尚未进入目标配置逻辑。
- 根因。服务监听端口 0，由系统分配临时端口。系统分配的动态端口范围与 Fetch 禁用端口可能重合，实际端口未记录。
- 修法。用原断言单独复跑目标用例，并让最终全量测试重新分配本机端口。这两次都通过了该用例。
- 边界。复跑只验证本次功能，没有消除随机端口被拒绝的可能。未调整系统端口范围、网络策略或浏览器限制，未记录会话入口。

## 2027-01-02 · n8n 交接与执行状态

- 现象。原始演示流程可以启动，但使用原执行编号查询时，实例可能返回空记录。
- 根因。隐私优先示例关闭了手动执行和成功执行的保存。启动请求被接受，不能据此确认执行成功。
- 修法。只在 Hub 交接演示文件中启用这两项记录。分别验证导出内容、已授权项目的实际手动运行和不带节点数据的状态查询。Manager 仅在实例返回 success 时显示成功。
- 边界。Development 包的原始示例和用户已有实例设置都不改。若实例未保存历史，提醒用户到实例核对，绝不自动重发。原版摘要只定位镜像内容，执行仍需独立项目授权、实例清单中的手动版本、用户确认和一次性票据。

## 2027-01-02 · 工作室跨端口保存与授权恢复

- 现象　Manager 重启换端口后，浏览器草稿看似消失。多个窗口也可能用较旧的整库内容覆盖较新的记录。
- 根因　浏览器按来源隔离存储，端口属于来源。缺少修订检查时，最后保存的窗口决定整库内容。
- 修法　仅受信 Manager 会话读固定私有目录。用户点保存后，先校验整库、比对内容摘要，再持锁原子替换并回读。调度独立绑定项目、流程、输入和当前等待步骤，每次回报只消费一张票据。第二版交接码包含类型、能力编号和判断条件。
- 边界　网站与离线页继续使用浏览器存储，不能调用 Manager。冲突后先导出草稿，再刷新。保留第一版兼容码。导入、静态校验和同意运行副本互相独立，恢复信息不授予执行权限。

## 2027-01-02 · 目录断点刷新会退出工作室

- 现象　Sync 网页加载索引后，旋转屏幕跨过 820 像素会跳回目录。慢速索引还会推迟直接打开工作室。
- 根因　目录响应式刷新与点击导航共用回调，都会清空地址片段。首次渲染又依赖索引请求结束。
- 修法　共享目录标明断点事件。工作室打开时仅重绘目录，保留编辑节点和地址。直接访问工作室时先渲染，再加载索引。
- 边界　用户主动点击目录仍切换视图。加载或切换索引不保存草稿、不触发调度。

## 2027-01-02 · 隔离插件的运行器路径校验

- 现象　原生工作流的授权恢复实测通过，完整性检查却报告根目录缺少 workflow-run.mjs。
- 根因　检查器把子进程调用行中的文件名字面量当作相对路径，忽略了隔离缓存的动态插件目录。
- 修法　从已安装的测试插件入口构建运行器路径，逐次断言它是绝对路径且指向普通文件，再调用同一子进程。
- 边界　不改检查器和项目授权，保留隔离安装、撤权、失败及恢复的全部断言。

## 2027-01-02 · 工作流说明的空条件

- 现象　五步示例的起点、汇合和输出在文字说明里额外出现了没有判断编号的“否”分支。
- 根因　第二版用空字符串表示无条件。可选链仍会对空字符串调用 split，得到的数组被当成有效条件。只比较同一生成器的两次结果无法发现这种语义错误。
- 修法　仅拆分非空条件。按每步的预期文案独立断言两种版本的起点、普通步骤、汇合、输出以及第二版的正反分支、审批与复核。
- 边界　只修正说明，不改变流程对象、交接码、执行器或项目权限。示例版本仍为 1.0.0，生成器随 MCP 补丁升级。

## 2027-01-02 · 切换工作流模板后的原版与副本

- 现象：从知识条目或工作室连续查看两份模板，点「还原原版」或「复制原版」会取到最初打开的流程。
- 根因：画布切换了数据，恢复和新建仍引用入口对象。入口还负责旧版草稿键和 n8n 交接。
- 修法：独立记录当前来源、方向和标签，切换前检查未保存内容。复制使用新 ID 和参考状态。只有回到原条目才恢复该条目的交接入口。更新公开原件后运行 `node build-workflow-index.mjs --write`，再运行 `node build-skill-index.mjs` 核对两处投影。
- 边界：模板只收随包流程与 MCP 示例。浏览器副本、本机管理器的保存记录、知识条目和第三方索引彼此独立。

## 2027-01-02 · Manager 简版阅读页跨断点

- 现象：打开知识库中的工作流，从桌面宽度缩到手机宽度后，编辑器被目录替换。
- 根因：目录组件发出的 resize 通知和筛选操作共用同一回调，都会打开目录。
- 修法：阅读页处于前台时，跨断点只重绘后台目录，保留当前画布和编辑状态。
- 边界：只影响 Manager 简版阅读页。切换条目仍检查未保存的改动。

## 2027-01-02 · 工作流的来源字段与脚本引用

- 现象：技能携带有效原生流程时，Distill 报 UNSAFE_REFERENCE。
- 根因：脚本引用识别把 JSON 中 source 键与值之间的冒号读作脚本参数。
- 修法：确认目标位置在通过契约校验的原生流程内，再跳过该属性的命令判定。保留其他内容的路径、动态表达式和链接检查。
- 边界：仅适用于技能与智能体。无关 JSON、流程之后的脚本和外部链接仍按原规则检查。

## 2027-01-02 · 工作流副本保留项目范围

- 现象：从项目流程复制原版后，副本可能失去项目范围。
- 根因：项目副本与普通草稿共用了保存路径。
- 修法：保留 base.project，隐藏全局保存和调度入口，服务端再次核对项目范围。
- 边界：项目副本只供导出。用户另行导入时按新操作处理，原项目授权不随文件转移。
