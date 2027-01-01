# 从零搭建知识库

先决定谁应该看到这条内容。只给自己在一个项目里查，Keeper 就够用。要在几台设备间交换选定的共享记录，可以用[私有文件夹交换](exchange.md)。多个项目可以共用一个 Hub，各自按授权检索和发布本项目的条目。**Hub 只接收获准公开的版本**，即使用自建服务器也一样。

在 Codex 里可以用这句话开始。

> 帮我搭建知识库。我有一个空的 GitHub 仓库，先讲步骤，不要连接或写入。

如果你想自己开发网页，先看[建站手册](develop.md)。要先看看效果，按[本机示例](kit.md)试做，不必先准备仓库。

要搭建流程目录，先看[工作流库搭建方法](workflows.md)。本机示例里有一条可以改写的建库流程。新建空库时不会添加这条示例。

## 第一次搭建

1. **准备目标**。GitHub、GitLab 和自建 Git SSH 用仓库克隆地址。想从普通空仓库开始，建库时不加 README、许可或忽略文件。WebDAV、本机或挂载目录、SMB 和 SFTP 使用已有专用目录，初始化前先确认目录为空。HTTPS API 要填兼容接口的完整地址。普通网站首页无法证明有写入接口。不要把插件市场当作知识库。
2. **装好要用的插件**。在 Codex 的 RestArtToolSet 市场点「＋」安装 Turing Sync。想在页面里配地址就加 Manager。要从项目整理定稿就加 Keeper。需要在对话中跨插件搜索、预览和查回执再加 Turing MCP。装好后新开任务。
3. **先核对地址**。对 Manager 说「打开管理器」，进入「设置 → 知识库」。输入地址，按[目标接入指南](providers.md)核对连接方式。普通 HTTPS 地址可手选 WebDAV 或兼容 API。Git 默认跟随远端主分支，也可点「获取分支」选择已有分支。点「测试连接」，再点「保存」，核对后确认。已有 Hub 直接刷新。只有确认为空且获准创建时才初始化。第一次刷新成功且 `received=0` 也可以是有效空库。
4. **先预览一条示例**。在获准的测试项目中按[首条记录示例](publish.md)准备预览。如果只想练习预览，可跳过地址配置，在这里停下。实际发布前核准这条内容和目标。用 `turing_knowledge_publish` 单独发布时，项目队列里的其他条目不会一起发送。
5. **分别验收**。Git 以指定分支推送成功为准，成功后停止，不回查远端、不等待网页。其他目标按各自的回执判断。

## 软件从哪里来

| 用途 | 来源、安装与核验 |
| --- | --- |
| 运行插件 | 先用 `node --version` 核对 Node.js 稳定版 ≥ 22.13.0。缺少时从 [Node.js](https://nodejs.org/) 选满足要求的稳定版安装，重启 Codex。无需在项目里装 npm 依赖。 |
| 发现插件 | 在 Codex 的插件市场添加 [RestArtToolSet](https://github.com/CaptainRex0428/RestArtToolSet)，或按下方命令添加。用列表核对已安装、已启用与版本，安装不授予项目权限。 |
| 使用 Git 目标 | `git --version` 需要 Git ≥ 2.29.0。缺少时从 [Git](https://git-scm.com/downloads) 或系统软件包管理器安装。非 Git 存储不依赖 Git。SFTP 需 OpenSSH 和事先核实的主机公钥。 |
| Git 身份验证 | HTTPS 用 [Git Credential Manager](https://github.com/git-ecosystem/git-credential-manager)，优先核对 Git 安装中已有的组件，运行 `git credential-manager --version`。SSH 用系统 OpenSSH 客户端，缺少时从系统可选功能或软件源安装，用 `ssh -V` 核对。两种方式任选其一。 |

首次添加市场时才用第一行。第二行只读清单，不安装缺少的包。

```powershell
codex plugin marketplace add CaptainRex0428/RestArtToolSet --ref main
codex plugin list --marketplace restart-toolset --available --json
```

从 Sync 0.11.0 起，插件包内就有这份指南。要在界面配置这八种存储方式，请使用 Manager 0.13.1 或更高版本。单条发布请使用 Sync 0.12.0、Keeper 0.4.8、Turing MCP 0.6.0 和 Manager 0.15.3 或更高版本。运行时已启动且用户要求环境检查时，可调用 `sync_requirements_status`。缺依赖只说明缺项、来源和验证方法，不自行下载安装。

## 复用这套架构

**规则放在插件，内容放在用户选择的目标。** 安装包携带技能、接口和校验规则。项目保留自己的证据、草稿和授权。Sync 在本机保存目标设置、队列和镜像，远端保存已批准的内容。网页只负责展示。Manager 的本地星图读取本机资料，不随 Hub 发布。

下面是一次定稿的实际路径。复制代码块内的 Mermaid 文本即可改图。实线是数据或查询路径，虚线是条件或配置。

```mermaid
flowchart TD
  A["用户指定一条定稿"] -->|整理并核对| B["Keeper 本机预览"]
  A --> C["Turing MCP 单条发布预览"]
  C -->|批准这条内容和目标| S["Sync"]
  B -->|用户批准本机保存| D["Keeper 项目版本"]
  D -->|私有或未获准| E["留在项目"]
  D -->|公开版本| F["Sync 发布预览"]
  M["Manager 本机配置"] -.->|指定目标| F
  F -->|逐条批准公开| Q["本机队列"]
  Q -->|获准运行项目同步| S["Sync"]
  S -->|按目标执行同步| H["Git 已选分支、目录索引或 HTTPS API"]
  S -->|结果不明| U["停止重发并核对"]
  S -->|Git 指定分支推送成功| R["项目回执"]
  S -->|其他目标按协议核实| R
  H -->|获准刷新| L["本机只读镜像"]
  H -.->|GitHub 公开数据可选展示| W["网站"]
  C -->|按条查结果| R
  C -->|按项目检索| L
```

Distill 从获准的工程文件提炼方法、图和经验，Catalog 核对外部工具的用途、来源、版本、许可与安装条件。两者是编写和维护资料的工具，不是读者搭建 Hub 的先决条件。要贡献通用技能，走独立的代码审核流程，不能把待审脚本当作知识条目自动安装。

**包内依据** · 从 Sync 插件根目录查看。运行条件见 `requirements.json`，工具入口见 `sync.mjs`，队列、回执与镜像见 `hub.mjs`。Git、WebDAV 与兼容接口、本机与共享目录、SFTP 的接入实现分别见 `hub-git.mjs`、`hub-dav.mjs`、`hub-folder.mjs`、`hub-sftp.mjs`。展示模板位于 `template/index.html`，个人站点镜像读取见 `hub-site.mjs`。
