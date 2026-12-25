# 审核一条记录

- 用户需要核对原始出处、作者、许可证及准确版本。涉及自动安装时，还要核对与目标平台一致的发行文件和 SHA-256。只有链接时可保留待审记录。
- 区分本地使用、修改、分发和商业使用。列出作者要求的署名和第三方声明，保留原项目链接。存在争议或缺证据时暂停审核，明确缺哪项。
- 把核验材料与 catalog_status 返回的 record 对照。资料有误时先预览 replace，保存后重新核验。内置记录不可由本地同名项覆盖。
- 用户已核对并同意审核后，才向 catalog_preview 传 action=review、id、verified=true 及原项目参数。核对 changes 后获得本次确认，再将原输入、previewId、expiresAt 和 confirm=true 交 catalog_apply。

审核只对当前记录有效。输出记录的 id、fingerprint、未验证的运行条件和可选下一步。没有明确要求时只留在项目内。
