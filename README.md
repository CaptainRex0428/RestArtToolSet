# RestArtToolSet

Codex 插件市场 · 0.2.0 · Node.js 22.13+ · 无需安装 npm 依赖

| 插件 | 用途 | 使用说明 |
| --- | --- | --- |
| Turing Keeper | 绑定项目目录，预览、保存和查询带文件依据的项目记录，可随时暂停 | [命令与示例](plugins/turing-keeper/README.md) |
| Turing Sync | 配置开发与工具目录，比较本机资源清单，确认后更新索引，可回退一版 | [命令与示例](plugins/turing-sync/README.md) |

两个插件可单独安装。数据分别保存在本机 `~/.turing/toolset/keeper/` 和 `~/.turing/toolset/sync/`，按项目实际目录隔离。换目录后需重新绑定或建索引。插件不上传资料。Sync 只更新索引，不改源文件，也不安装依赖。

## 添加市场

仓库和市场显示名为 **RestArtToolSet**，市场标识为 `restart-toolset`。首次接入时，选择 Git 仓库或本地目录作为市场来源。

从公开仓库添加市场时，运行以下命令。

```powershell
codex plugin marketplace add CaptainRex0428/RestArtToolSet --ref main
```

如果已在本机克隆仓库，也可直接从仓库根目录添加本地来源。添加后请保留这个目录。

```powershell
codex plugin marketplace add (Get-Location).Path
```

## 安装与试用

在 Codex 插件目录选择 **RestArtToolSet**，点击所需插件旁的「＋」。也可以在命令行单独执行其中一行。

```powershell
codex plugin add turing-keeper@restart-toolset
codex plugin add turing-sync@restart-toolset
```

安装后新开任务。如需 Keeper 的只读提醒，请在 Codex 中审阅并信任其 Hook。不开启提醒也能使用 MCP 或命令行。

- 试用 Keeper 时，可以说「用 Turing Keeper 查看当前项目绑定状态」。首次绑定前核对目标目录与项目编号。
- 试用 Sync 时，可以说「用 Turing Sync 预览当前项目的资源差异，暂不写入」。检查每页变化与移除项，再决定是否保存。

使用 Git 来源时，可用 `codex plugin marketplace upgrade restart-toolset` 刷新市场目录，再核对所需插件的版本与启用状态。刷新目录不代表已完成插件升级。

## 按用途找插件

以下八类是市场规划。目前可安装的只有基础能力里的 **Keeper** 和 **Sync**。

| 分类 | 插件 |
| --- | --- |
| 基础能力 | AI Hub、Keeper、Sync、Manager |
| 设计与创作 | Design、Writing、Image、Presentation |
| 数字艺术与技术 | 3D、Garment、Unreal、GameDev |
| 工程与开发 | Development、Web、AI Engineering、Automation |
| 影音与自媒体 | Video、Audio、Media |
| 教学与研究 | Education、Exam、Research |
| 机构与管理 | Project、Governance、Operations |
| 简历与求职 | Career |

Career 计划按求职过程组织材料，从分析岗位要求、针对岗位调整简历、挑选作品集案例，到准备面试和复盘投递。可复用的检查表和模板可以单独整理。个人简历、联系方式、面试记录与投递明细应留在本机，避免进入公开仓库。

## 本机配置与项目入库

1. **设置目录**。告诉 Sync「查看本机目录配置，先预览修改」。`DEV_ROOT` 指向开发项目的 Git 工作副本所在目录，`TOOLS_ROOT` 指向共享工具和运行时所在目录。环境变量优先，其次读取 `~/.turing/bindings.json`。没有配置时不猜路径。先用 `sync_roots_status` 查看，传入要改的字段调用 `sync_roots_preview`，确认后再用 `sync_roots_apply` 保存。换电脑时分别配置。
2. **选择项目**。在项目根目录随时告诉 Keeper「把这个项目加入知识库，项目编号为 demo」。绑定只对这个目录生效。信任 [Keeper 的三个 Hook](plugins/turing-keeper/README.md#自动提醒) 后，助手会收到查询和收尾提醒。每条摘要都要附上文件依据，经你确认才能保存。
3. **更新资源索引**。请 Sync 预览指定项目中的 Skill、Agent、插件等资源变化。要核对清单中登记的开发项目或工具目录，再显式传入 `useDevRoot: true` 或 `useToolsRoot: true`。检查范围、新增、变化和移除项，确认后更新本机索引。回退只恢复上一版索引，源文件保持原样。

例如你改了一个 Skill，Sync 能比较定义文件的指纹。为什么改、怎么验证，可以由 Keeper 另存为一条项目记录。当前两份数据各自保存在本机，Sync 不读取 Keeper 记录，也不会把它们传到另一台电脑。

### 跨设备同步规划

先把同步规则和记录格式留在插件工程里，分开维护规则与数据，暂不另建知识库仓库。以后 Codex、Claude 等入口可沿用同一套规则。公开市场只分发插件，项目资料需要单独授权的私有存储。

计划按稳定的项目和资源编号同步已批准的摘要、文件引用与资源清单差异。离线时先在本机排队，联网后按上次成功回执增量同步。另一台电脑重新绑定本地目录后，按编号对照版本。两边都改过的条目交给你选择。外部资源保留来源链接和版本，安装权限单独确认。

## 从源码开发

进入自己的开发目录，克隆仓库，然后在 Codex 中将 `RestArtToolSet` 作为独立项目打开。已有工作副本时直接进入仓库，先检查工作树和远端，再更新当前分支。

```powershell
git clone https://github.com/CaptainRex0428/RestArtToolSet.git
Set-Location RestArtToolSet
node --version
node --test
```

后续开发前，在干净的 `main` 分支上同步远端。若本地有未提交的修改或分支已分叉，请先处理差异。

```powershell
git status -sb
git pull --ff-only origin main
node --test
```

提交前核对暂存范围。市场入口在 `.agents/plugins/marketplace.json`，不要提交本机控制目录、凭据、缓存或项目记忆。请阅读 [AGENTS.md](AGENTS.md) 了解独立打包和隔离测试要求。

## 工程经验

Codex CLI 0.174.0 在 Windows 上能列出插件，却可能在 MCP 握手时关闭连接。测试发现，直接把 `${PLUGIN_ROOT}` 写入 MCP 参数时该变量未展开。两个插件均在自己的 `.mcp.json` 里指定 `"cwd": "."` 并使用相对脚本路径。0.1.0 隔离复验发现 Keeper 7 个、Sync 3 个工具。此做法适用于本工程的 stdio 启动配置，Hook 仍按独立事件配置执行。
