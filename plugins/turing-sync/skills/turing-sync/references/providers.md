# 接入已有目标，或初始化空库

先核对知识库的归属和可见范围。**按下表填写仓库、目录或接口地址**，不要填网站展示页、插件市场或带口令的链接。每份本机 Sync 配置同时选用一个目标，切换后会影响共用它的工程。只问配置方法时，停在说明这一步。

## 一、选择服务

| Manager 中的服务 | 示例地址（请换成自己的地址） | 需要准备 |
| --- | --- | --- |
| GitHub · `github` | `https://github.com/owner/notes.git` 或 `git@github.com:owner/notes.git` | HTTPS 凭据或指定 SSH 密钥 |
| GitLab · `gitlab` | `https://git.example.org/team/group/notes.git` | 支持多级群组和自托管。SSH 使用站点给出的 `git@` 克隆地址 |
| 远程 Git SSH · `ssh` | `ssh://user@host.example.org:2222/srv/git/notes` | 使用实际用户名、端口、路径和指定密钥，保留服务端原有后缀 |
| WebDAV · `webdav` | `https://dav.example.org/knowledge/` | 已有目录、HTTPS、凭据别名。Sync 会定位到 `hub.json` |
| 本机或挂载目录 · `local` | `D:\Knowledge\Team` 或 `/mnt/team/notes` | 当前系统账号可访问的专用目录 |
| Windows 共享目录 · `smb` | `\\nas\share\notes` | 先在系统中登录可信的共享服务器。其他系统请先挂载，再选本机目录 |
| SFTP · `sftp` | `sftp://writer@nas.example.org:2222/notes/` | 本机 OpenSSH、专用密钥、经核对的主机公钥。服务端需支持 SFTP v3 和 `posix-rename@openssh.com` |
| HTTPS API · `api` | `https://kb.example.org/api/hub` | 填完整接口地址。支持匿名访问或通过别名使用 Basic 认证 |

在 Manager 的「设置 → 知识库」填写地址，再核对连接方式。**不要把私钥、密码、令牌写入聊天、工具参数、页面或仓库。**

- **Git HTTPS**。先在本机 Git 凭据管理器中按仓库完成授权。Sync 不会弹出登录框。不要把账号或令牌拼进地址。
- **Git SSH**。GitHub 和 GitLab 可点「一键转为 SSH」。GitHub 只用表中两种地址格式。GitLab 或自建 Git 使用非标准端口时，请用服务方提供的 SSH 地址。已有配对密钥可以复用，或选本机私钥文件的绝对路径。确需新建时，点「生成专用密钥」并确认。生成的是无口令 Ed25519 密钥，请保护本机账户。只复制**公钥**到目标账号的公钥设置或交给服务器管理员。
- **主机验证**。GitHub.com 和 GitLab.com 的标准 22 端口有预置记录。其他服务器或端口请从可信途径取得主机公钥和指纹，核对后将主机记录添加到 Manager 指定的 `known_hosts`。自定义端口用 `[主机名]:端口`。不一致时停止，不关闭校验。
- **WebDAV**。取一个本机别名，如 `TEAM`。Windows 点「复制凭据名称」，在系统「凭据管理器 → Windows 凭据 → 添加普通凭据」中设置。其他环境可由本机凭据服务注入 `RTA_HUB_TEAM_URL`、`RTA_HUB_TEAM_USER` 和 `RTA_HUB_TEAM_PASSWORD`，URL 必须对应完整的规范化索引地址。只给 Sync 传别名 `credentialRef`。服务需要支持强 ETag 和条件写入，首次探测缺失索引还需要父目录支持 PROPFIND。

- **本机、SMB 和 SFTP**。填写目录，不加 `hub.json`。初始化前请确认目录已存在且为空。其他文件不会入库。写入时会临时创建锁目录和暂存文件。共享目录需支持独占创建和原子替换，本机与 SMB 初始化还需支持硬链接。网盘客户端无法在不同电脑间即时传递文件锁，等上一台设备同步完成后再换机写入。
- **HTTPS API**。请向服务管理员确认接口支持 RestArt Hub 协议。首次匿名 GET 必须带回 `X-RestArt-Hub: 1`，才会按需发送凭据。读取成功须返回同一标记、强 ETag 和原样的 Hub JSON。未初始化时应返回带标记的 404。创建用 `If-None-Match: *`，更新用 `If-Match`。条件不符的 GET 和 PUT 必须返回 412。成功创建返回 201，更新返回 200 或 204。别名为 `TEAM` 时，凭据环境变量是 `RTA_API_TEAM_URL`、`RTA_API_TEAM_USER` 和 `RTA_API_TEAM_PASSWORD`。Windows 也可用管理器给出的独立凭据名称。普通网页不能直接当作接口。

## 二、先测试，再保存

1. 在 Manager 点「测试连接」。这一步会读取远端，不会保存配置，也不能证明能写入。点「保存」，核对目标后点「确认执行」。保存只改本机设置。手选 Git 分支时会重新联网核对该分支。
2. 不用 Manager 时先读 `sync_git_profile`。若 `configured=false`，先取得用户选定的目标。经授权测试候选地址时调用 `sync_git_probe`，带 `provider`、`url`、对应的 `keyPath` 或 `credentialRef`，以及 `expectedProfile`。该值是当前配置的 `profile`，未配置时传空字符串。测试已保存的目标时，省略候选地址和认证参数。
3. 用户明确批准保存时，带原候选字段和 `confirm=true` 调用 `sync_git_configure`。再读 `sync_git_profile`，核对规范化地址和新的 `profile`。发现目标已变化，停止并重新预览。

### 只检查连接

Sync 0.11.2 起，给 `sync_git_probe` 传 `connectionOnly=true` 即可快速检查 Git 连接。它只读取远端引用，不下载分支历史。非空仓库返回 `indexStatus=unchecked`，省略 `hub`。这时还不知道有没有索引。空仓库返回 `indexStatus=absent`、`empty=true` 和 `hub=false`。

需要检查 Git 索引时，省略 `connectionOnly` 或传 `false`。这会下载目标分支的历史并检查仓库里的文件。其他服务仍按原方式核对目录或接口和索引，结果见下表。两种检查都不会创建索引。

### 选择仓库分支

- GitHub、GitLab 和远程 Git SSH 默认跟随远端 HEAD。不要猜测默认分支名称。Manager 中点「获取分支」，或用 `sync_git_probe` 读取 `defaultBranch` 和 `branchNames`。从列表中选择后，再检查目标分支的索引。
- 自动模式省略 `branch` 或传空字符串。手选时，把所选分支名传给探测和配置操作。保存后用 `sync_git_profile` 核对 `branch`（自动模式为 `HEAD`）和 `defaultBranch`（尚未核实时可为空）。非 Git 连接不要传这个参数。
- 切换分支需重新核对授权和刷新镜像。不同分支的队列与回执相互独立。旧版配置没有指定分支时改为跟随默认分支，旧队列不会自动迁移。

## 三、看探测结果选路径

| 实际状态 | 下一步 |
| --- | --- |
| `hub=true` | 已有索引。**跳过初始化**，获准后刷新并验证格式。 |
| Git 显示 `empty=true` 且 `hub=false` | 仅普通空仓库可单独确认初始化。个人站点需先完成网站配置。 |
| Git 显示 `empty=false` 且 `hub=false` | 仓库已有网站、README、标签或其他历史，不可用空库模板。保留原分支，交由管理员评估，或另选空库。 |
| WebDAV 显示 `empty=true` 且 `hub=false` | 缺少 `hub.json`，父目录可读。可另行批准创建索引。不会新建目录。 |
| 本机、SMB 或 SFTP 显示 `empty=true` | 目录为空。需另行批准创建 `hub.json`。 |
| HTTPS API 显示 `empty=true` | 服务返回带 `X-Restart-Hub: 1` 的 404。创建前需另行批准。普通 404 无法证明接口可用。 |
| 访问失败、格式错误或无法判断 | 停止。先查地址、权限与已有内容，不能当成空库。 |

**首次创建**。先说明会写入哪些资源。只有用户单独同意向该目标创建公开索引后，才调用 `sync_git_init`，原样带上已保存的 `profile`、`public=true`、`confirm=true`。Manager 的保存按钮不执行初始化。初始化成功后核对返回的 `branch` 和 `head`，再探测并刷新。写入结果不明时不要重试。

- **普通 Git 仓库**使用所选分支的 `hub/index.json`。初始化空库只创建首个 `main` 分支。普通 GitHub 空库同时写入 `hub/index.html` 模板，Pages 部署需单独配置。已有仓库不会另建分支。
- **GitHub 个人网站**使用 `owner/owner.github.io` 仓库。默认分支的镜像从 `https://owner.github.io/hub/index.json` 读取。网站构建会把原生条目和获准追加的条目合并为线上索引。Git 只读写 `public/hub/entries.json`，不要覆盖生成的线上索引。手选非默认分支时，只在本地浏览该分支的增量文件或 `hub/index.json`，不能写入。Git 推送成功后不检查网站部署。
- **目录与接口**只写各自的索引，不创建网站。

## 四、确认读得回来

获准后，点「刷新本机镜像」并确认，或调用 `sync_git_refresh`，带当前 `profile` 和 `confirm=true`。无需项目编号。核对 `head`、`received` 和 `pulled`。第一项是本次读取的版本，后两项是总条数和新增条数。刷新不会发布项目记录。已有数据时继续做[检索验收](troubleshoot.md)，空库可以试做[第一条定稿](publish.md)。

**实现定位** · `hub-address.mjs` 校验地址，`hub-profile.mjs` 区分配置，`hub.mjs` 检查目标与确认。`hub-git.mjs` 的 `withHub` 核对目标历史，`bootstrap` 生成空库，`hub-dav.mjs` 处理 WebDAV 和 HTTPS API，`hub-folder.mjs` 与 `hub-sftp.mjs` 处理文件夹。
