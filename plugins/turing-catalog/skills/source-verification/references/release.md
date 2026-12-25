# 审核便携发行件

只对 kind=tool 的记录设置 releases。source 使用 https://github.com/owner/repo 形式。每个平台最多一个条目，版本用数字分段，tag 必须与这个版本相符。

| 字段 | 核对方式 |
|---|---|
| platform | win32、darwin、linux 之一加连字符和 x64 或 arm64 |
| tag、asset | 发布标签和原始文件名。不得包含路径、重定向链接或命令 |
| format、entry | file 或 zip。entry 是安装目录内的相对入口，ZIP 可有一层统一外目录 |
| sha256、bytes | 原始下载文件的 64 位小写十六进制摘要。字节数已知时一并锁定 |

核对预览列出的实际下载地址。不要把解压后的入口摘要当作整包摘要。没有匹配的发行文件时保留手动配置说明，去掉 releases。目录审核与 Manager 的安装确认分开处理，不直接下载。
