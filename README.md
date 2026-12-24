# RestArtToolSet

Codex 插件市场 · Node.js 22.13+ · 无需安装 npm 依赖

| 插件 | 用途 | 使用说明 |
| --- | --- | --- |
| Turing Keeper 0.3.1 | 绑定项目，随手记灵感，按版本整理知识，也能保存带文件依据的项目记录 | [命令与示例](plugins/turing-keeper/README.md) |
| Turing Sync 0.5.1 | 配置开发与工具目录，更新本机资源索引，通过私有目录交换记录，按条目授权发布到 GitHub | [命令与示例](plugins/turing-sync/README.md) |

两个插件可单独安装。Keeper 和 Sync 默认把数据分别保存在本机 `~/.turing/toolset/keeper/` 和 `~/.turing/toolset/sync/`，按项目实际目录隔离。换目录后需重新绑定或建索引。同步项目记录需要本机已有且未暂停的 Keeper 绑定。只查看公开知识库时，无需绑定项目。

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

## 仓库更新后怎样升级

如果添加的是 Git 来源，在每台电脑上刷新市场，再检查已安装插件的 `version` 和 `enabled`。

```powershell
codex plugin marketplace upgrade restart-toolset
codex plugin list --marketplace restart-toolset --json
```

升级后请新开任务。当前版本的 Keeper 提供 12 个 MCP 工具，Sync 提供 21 个。请先在每台电脑升级，再开始分享结构化知识。旧记录和资源清单仍然可用。旧版 Sync 遇到新版知识条目时可能拒绝读取，需升级后重试。已经部署的独立空库网页需要另行更新模板。

如果添加的是本地目录，请先更新该目录中的源码，再核对插件版本。

## 插件需要哪些工具

Keeper 和 Sync 共用已有的 Node.js 22.13.0 或更高正式版，无需各装一份。第一次使用时，在 PowerShell 运行 `node --version`。如果命令无法运行，两款插件的 MCP、Keeper 提醒和本地 Manager 都可能无法启动。请先核对 Node.js 的安装位置和 PATH，重新打开 PowerShell 与 Codex 后再试。

在 Codex 中可以说「检查 Keeper 和 Sync 需要的工具」。对应的只读自检是 `keeper_requirements_status` 和 `sync_requirements_status`。Manager 可用时，也可以打开「工具检查」，处理提示后点「重新检测」。检查不会下载或安装软件。

- **Git**。使用 Git 来源添加或更新市场时需要 Git。Sync 在探测仓库、初始化空库、刷新公开索引和运行项目同步前，也会检查 Git 是否达到 2.29.0。这个门槛来自隔离仓库用到的 [git init --object-format](https://git-scm.com/docs/git-init/2.29.0)。日常记灵感、查询本机索引和私有目录交换不要求 Git。
- **异常提示**。未找到 Git 时先检查 PATH。无法确认版本时运行 `git --version`，核对输出和执行权限。若提示仓库认证或网络异常，请分别检查访问权限、凭据或连接。操作中断后先看远端状态再决定是否重试。
- **后续插件**。开发者随包附上 [工具清单](docs/REQUIREMENTS.md)，Manager 就能按同一规则显示现有检测类型。新增工具类别或检测方式需要更新检测器。是否安装、启用、信任插件或执行外部操作，由你另行决定。

## 按用途找插件

打开 Manager 的「功能包」可按用途查看[分类清单](plugins/turing-sync/catalog.json)。**Keeper 和 Sync 可单独安装**。AI Hub 是浏览知识的网页入口，Manager 是本机管理入口。其余七类共 22 项仍在规划中，清单本身不表示本机已安装。

| 分类 | 功能包与入口 |
| --- | --- |
| 01 基础能力 | 📚 AI Hub · 知识检索、项目资料、关联查询<br>🧠 Keeper · 项目记忆、经验沉淀、灵感记录<br>🔄 Sync · 资产发现、版本管理、跨设备同步<br>⚙️ Manager · 本地管理、安装配置、环境检测 |
| 02 设计与创作 | 🎨 Design · 视觉设计、UI、排版、设计规范<br>✍️ Writing · 文本创作、中文润色、标题、文案<br>🖼️ Image · AI 绘图、ComfyUI、图像处理<br>📊 Presentation · PPT、信息图、数据可视化 |
| 03 数字艺术与技术 | 🧊 3D · Blender、建模、材质、资产流程<br>🧵 Garment · 服装设计、版型、Marvelous Designer<br>🎮 Unreal · UE、Shader、技术美术<br>🕹️ GameDev · Godot、游戏设计、玩法与开发 |
| 04 工程与开发 | 💻 Development · 编程规范、Git、测试、工程治理<br>🌐 Web · 网站、前端、交互、浏览器测试<br>🤖 AI Engineering · Agent、Skill、MCP、Hooks 开发<br>🔧 Automation · 自动化、脚本与工作流 |
| 05 影音与自媒体 | 🎬 Video · 视频制作、剪辑、口播、动画<br>🎵 Audio · 音乐、配音、转录、制谱<br>📱 Media · 小红书、公众号、知乎、B站、抖音 |
| 06 教学与研究 | 🎓 Education · 教学、课程、教研、课件<br>📝 Exam · 考研、题库、组卷、答案生产<br>🔬 Research · 论文、资料检索、研究与分析 |
| 07 机构与管理 | 🗂️ Project · 项目管理、里程碑、任务与交接<br>📁 Governance · 文件治理、资产登记、权限与审核<br>🏢 Operations · 机构运营、业务流程、经营管理 |
| 08 简历与求职 | 💼 Career · 简历、岗位匹配、作品集、面试准备 |

Career 计划按求职过程组织材料，从分析岗位要求、针对岗位调整简历、挑选作品集案例，到准备面试和复盘投递。可复用的检查表和模板可以单独整理。个人简历、联系方式、面试记录与投递明细应留在本机，避免进入公开仓库。

## 先记灵感，再决定是否分享

在绑定的项目里，你可以说「把这个想法存成私有草稿，先给我看预览」。只需要正文或来源，不用先做文件。想法成熟后，沿用同一编号保存新版。默认查询只显示最新版，标为已过时后，旧版也不会重新出现。要回顾演变过程，可以要求查看历史版本。

| 内容板块 | 适合保存的内容 |
| --- | --- |
| 灵感库 | 闪念、问题、创作方向 |
| 项目库 | 目标、阶段成果、下一步 |
| 知识库 | 概念、原理、可复用的说明 |
| 经验库 | 遇到的问题、修法和适用范围 |
| 工作流库 | 操作步骤、检查项、交付条件 |
| AI 能力库 | Skill、Agent、插件的用法和关联编号 |
| 工具库 | 运行条件、版本选择和使用方法 |
| 参考资源库 | 资料出处、链接、采用理由 |
| 作品与案例库 | 作品过程、取舍、复盘 |
| 管理方法库 | 项目协作、审批和文件管理方法 |

每条知识还可按用途场景和资产主类查找。比如「面试作品集如何选案例」可放在作品与案例库，场景选简历与求职，资产主类选知识与规范。填上相关知识和能力编号后，可在支持关联浏览的界面按项目、场景、资产类型或关联网络查看。

- **私有**。草稿默认只保存在本机。保存时先预览，确认后才写入。
- **共享**。审阅后可改为共享。用 Sync 预览和确认时都要带上 `includeKnowledge: true`，仅选中并确认的条目才会进入私有同步目录。
- **公开候选**。内容须经过审阅，验证状态为已验证或采用中。设为公开后，还要在 GitHub 发布预览里逐条确认。只有加入待发列表的条目才会在获授权的同步中发布。

改为私有、标为已过时或保存新版后，旧版的待发批准失效。暂停后恢复项目、切换仓库后再切回、从旧版升级时也需检查失效的待发编号。用 `sync_git_status` 查看，再用 `sync_git_cancel` 取消失效项。若仍要发布，请重新预览并确认。**本机改为私有无法撤回已发出的副本、公开网页上的旧内容或 Git 历史。** 发现误发时先停用相关同步，再联系仓库管理者处理。

## 本机配置与项目入库

1. **设置目录**。告诉 Sync「查看本机目录配置，先预览修改」。`DEV_ROOT` 指向开发项目的 Git 工作副本所在目录，`TOOLS_ROOT` 指向共享工具和运行时所在目录。环境变量优先，其次读取 `~/.turing/bindings.json`。没有配置时不猜路径。先用 `sync_roots_status` 查看，传入要改的字段调用 `sync_roots_preview`，确认后再用 `sync_roots_apply` 保存。换电脑时分别配置。
2. **选择项目**。在项目根目录随时告诉 Keeper「把这个项目加入知识库，项目编号为 demo」。绑定只对这个目录生效。信任 [Keeper 的三个 Hook](plugins/turing-keeper/README.md#自动提醒) 后，助手会收到查询和收尾提醒。每条摘要都要附上文件依据，经你确认才能保存。
3. **更新资源索引**。请 Sync 预览指定项目中的 Skill、Agent、插件等资源变化。要核对清单中登记的开发项目或工具目录，再显式传入 `useDevRoot: true` 或 `useToolsRoot: true`。检查范围、新增、变化和移除项，确认后更新本机索引。回退只恢复上一版索引，源文件保持原样。

例如你改了一个 Skill，Sync 可以比较定义文件的指纹。为什么改、怎么验证，可以由 Keeper 另存为一条项目记录。保存记录或更新索引后，仍由你决定哪些内容可以发到另一台电脑。

## 换一台电脑继续项目

准备一个两台电脑都能访问的私有同步目录。它需要独立于 Git 仓库、项目和插件的本机数据目录，不能使用链接。两台电脑的本地路径可以不同。Sync 读写本地文件，电脑之间的传输由你已有的同步客户端完成。

1. **两台电脑分别绑定。** 用 Keeper 把各自的项目目录绑定到同一个项目编号，例如 `demo`。不同项目要用不同编号。
2. **在电脑 A 选出要分享的记录。** 可以说「用 Sync 预览 demo 和这个私有目录之间的差异，先别写入」。提供本机目录后，检查 `sync_exchange_preview` 列出的摘要、事件编号和证据文件相对路径。明确选中要发出的 `push` 条目，确认后再用 `sync_exchange_apply` 写入。每次最多选 100 条，预览 15 分钟内有效。
3. **在电脑 B 接收。** 等同步客户端把文件传到 B 后，再用 B 的项目目录和私有目录重新预览。选中需要的 `pull` 条目并确认。收到的副本保存在 B 的 Sync 中，不会覆盖 Keeper 记录。两边同一事件编号下的内容有出入时，预览会标出冲突，先核对再处理。
4. **继续工作。** 可以说「用 Sync 找出 demo 已收到的测试记录，帮我接着做」。`sync_exchange_query` 不带 `folder` 时可离线查本机副本。带上 `folder` 时还会核对当前可见的目录，排除已缺失或冲突的记录。查询不会自动接收新内容。

默认只交换项目记录。要一起核对 Skill、Agent 或插件，在发送端先确认本机索引，两端预览和执行时都加上 `includeAssets: true`。交换的资源信息包括类型、编号、版本提示和指纹。不同版本可以并存，源码和证据文件正文留在原处。Sync 不安装资源，也不会自动合并或删除记录。

旧式项目记录的摘要中只要出现正斜杠 `/`，Sync 就会跳过这条记录。文件路径请填在证据字段里，可用 `docs/guide.md` 这样的相对路径。

**目录里的文件是明文。** 分享前请逐条检查摘要和文件名。自动筛查可能漏掉敏感信息，内容哈希也无法证明发送者身份。索引回退不能撤回已分享的记录。中断或过期后，请重新预览剩余条目再确认。完整示例见 [Sync 操作说明](plugins/turing-sync/README.md#exchange-records-between-computers)。

## GitHub 公开知识库

默认知识库位于 [CaptainRex0428.github.io](https://github.com/CaptainRex0428/CaptainRex0428.github.io) 的独立分支 `codex/knowledge`，网页从这个分支读取 `hub/index.json`。插件市场和知识库各自更新。私有目录里的收件、电脑配置和项目源文件不随知识库发布。

- **选仓库**。用 `sync_git_profile` 查看当前地址。可以换成自己的 GitHub 仓库，通过 SSH 或 HTTPS 连接。换仓库后，待发条目留在原配置下。请在本机管理凭据，别把私钥或令牌发到对话里。
- **查看公开内容**。用 `sync_git_refresh` 刷新本机公开索引。此操作不发送项目记录。需要定时检查时，让已获授权的管理器调用它。
- **发布项目记录**。先用 `sync_git_preview` 核对目标、项目编号、摘要和证据路径。要包含资源信息时，再选择 `includeAssets`。只有明确同意公开的条目才可用 `sync_git_queue` 加入待发列表。授权同步后，`sync_git_run` 先检查远端，再提交仍符合条件的条目。两边同号异文时暂停发布该条。
- **换电脑继续**。在另一台电脑绑定同一项目编号，核对仓库后运行项目同步。如果那台电脑已有获批的待发条目，这一步也会发送它们。用 `sync_git_query` 查询本机保存的公开项目记录，使用前请核对来源和本地文件。

**公开内容可能长期保留在 Git 历史里。** 发布前请逐条去除个人信息、客户资料、凭据和敏感文件名。取消待发仅影响尚未发出的条目。首次使用空仓库时，可单独确认创建网页模板和空索引。GitHub Pages 仍需在仓库设置里启用。详见 [连接、初始化与发布说明](plugins/turing-sync/README.md#public-github-hub)。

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
