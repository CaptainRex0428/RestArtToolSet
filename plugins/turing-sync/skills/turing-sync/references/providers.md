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

1. 在 Manager 点「测试连接」。这一步会读取远端，不会保存配置，也不能证明能写入。核对结果后点「预览保存」，确认目标再保存。保存只改本机设置。
2. 不用 Manager 时先读 `sync_git_profile`。若 `configured=false`，先取得用户选定的目标。经授权测试候选地址时调用 `sync_git_probe`，带 `provider`、`url`、对应的 `keyPath` 或 `credentialRef`，以及 `expectedProfile`。该值是当前配置的 `profile`，未配置时传空字符串。测试已经保存的目标用 `sync_git_probe` 空参数。
3. 用户明确批准保存时，带原候选字段和 `confirm=true` 调用 `sync_git_configure`。再读 `sync_git_profile`，核对规范化地址和新的 `profile`。发现目标已变化，停止并重新预览。

## 三、看探测结果选路径

| 实际状态 | 下一步 |
| --- | --- |
| `hub=true` | 已有数据分支或索引。**跳过初始化**，获准后刷新并验证格式。 |
| Git 显示 `empty=true` 且 `hub=false` | 远端确实无引用才适合初始化。若是空的 SHA-256 仓库，按下方管理员流程处理。 |
| Git 显示 `empty=false` 且 `hub=false` | 仓库已有网站、README、标签或其他历史，不可用空库模板。保留原分支，交由管理员评估，或另选空库。 |
| WebDAV 显示 `empty=true` 且 `hub=false` | 缺少 `hub.json`，父目录可读。可另行批准创建索引。不会新建目录。 |
| 本机、SMB 或 SFTP 显示 `empty=true` | 目录为空。需另行批准创建 `hub.json`。 |
| HTTPS API 显示 `empty=true` | 服务确认索引不存在。创建前需另行批准。 |
| 访问失败、格式错误或无法判断 | 停止。先查地址、权限与已有内容，不能当成空库。 |

**首次创建**。先说明会写入哪些资源。只有用户单独同意向该目标创建公开索引后，才调用 `sync_git_init`，原样带上已保存的 `profile`、`public=true`、`confirm=true`。Manager 的保存按钮不执行初始化。初始化成功后核对返回的 `branch` 和 `head`，再探测并刷新。写入结果不明时不要重试。

- **空 GitHub 仓库**会同时创建 `codex/knowledge` 和 `gh-pages` 两个分支。前者只有 `hub/index.json`，后者包含 `index.html` 与 `.nojekyll`。模板已生成不意味着网站已上线。若需要公开网页，另行批准并在仓库 Pages 设置中选择 `gh-pages` 分支根目录，以实际发布地址为准。模板通过公开地址读取数据，不携带凭据，不能把私有仓库变成可匿名读取的网站。
- **空 GitLab 或自建 Git**只创建数据分支 `codex/knowledge`。**WebDAV**只创建 `hub.json`。本机、SMB、SFTP 和 HTTPS API 同样只写索引，不附带网站。
- **已有网站的 `/hub/`** 属于原网站的路由。主站可在同一仓库的站点分支中保留这个页面，只读数据分支的公开索引。没有现成页面就需要单独开发和部署。Sync 不改首页，也不会替现有网站生成 `/hub/`。首页不挂入口，公开地址和数据仍可访问。
- **已有仓库缺分支，或空 Git 使用 SHA-256**。空库探测无法推断对象格式，自动初始化默认按 SHA-1 处理。经仓库所有者批准，由管理员在匹配的对象格式下创建独立、无父提交的 `codex/knowledge` 分支。初始树只有普通文件 `hub/index.json`，内容精确为 `{"schema":1,"items":[]}`，UTF-8 无 BOM、无尾换行。不要从主站分支派生，不复制网站文件。此后只让 Sync 线性追加，禁止改写历史。

## 四、确认读得回来

获准后，点「刷新本机镜像」并确认，或调用 `sync_git_refresh`，带当前 `profile` 和 `confirm=true`。无需项目编号。核对 `head`、`received` 和 `pulled`。第一项是本次读取的版本，后两项是总条数和新增条数。刷新不会发布项目记录。已有数据时继续做[检索验收](troubleshoot.md)，空库可以试做[第一条定稿](publish.md)。

**实现定位** · `hub-address.mjs` 校验地址，`hub-profile.mjs:12` 区分配置，`hub.mjs` 检查目标与确认。`hub-git.mjs:131` 校验提交历史，`hub-git.mjs:202` 生成空库，`hub-dav.mjs` 处理 WebDAV 和 HTTPS API，`hub-folder.mjs` 与 `hub-sftp.mjs` 处理文件夹。
