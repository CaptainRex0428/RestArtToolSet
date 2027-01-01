# 动作库来源和交付署名

依据 [Crayon Humans v0.1.0 固定提交](https://github.com/hyp3rclaw/crayon-humans/tree/ecaa46b1ecac1da9aa24472ba515ad17c90b91c9) 的 [骨架说明](https://github.com/hyp3rclaw/crayon-humans/blob/ecaa46b1ecac1da9aa24472ba515ad17c90b91c9/docs/rig.md)、[导出说明](https://github.com/hyp3rclaw/crayon-humans/blob/ecaa46b1ecac1da9aa24472ba515ad17c90b91c9/docs/export.md) 和 [分项署名](https://github.com/hyp3rclaw/crayon-humans/blob/ecaa46b1ecac1da9aa24472ba515ad17c90b91c9/CREDITS.md) 整理。上游为 hyp3rclaw/crayon-humans，Copyright 2026 Crayon。

## 动作数如何复核

固定版本的 `site/clips.json` 有 51 条，`site/moves.json` 有 2119 条。按 `site/app.js` 的 HOME 调整分类，剔除 HIDDEN 中的 57 条后，有 2113 个唯一可见 ID。只按需读取可信安装中的索引，不从项目脚本生成或执行索引。这个数不含用户导入动作，也不保证每个动作都适配当前角色。

## 按实际使用的内容核对

- Crayon 的原创美术、角色中由其提供的部分及自制动作按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 保留来源、许可链接和变更说明。在作品片尾或说明等可见处写 “Made with Crayon Humans by Crayon”。用户添加的部分另核权。
- CMU 有 1311 条。保留数据库来源和上游说明，不能把运动数据单独转售，改格式也一样。
- Mesh2Motion 有 157 条，原来源为 CC0。统计含手臂经过调整的 `climb-ladder`，仍要核对改编部分。
- Rocketbox 有 436 条。每份副本保留 Microsoft 的完整 MIT 声明，不能只附网址。
- HOLD 有 207 条。保留同版署名文件中的完整 HOLD 段落，包含 RAI Institute、Boston Dynamics、数据集来源、CC BY 4.0、改编内容和不背书说明。随游戏交付时也要保留。
- 标为 `Made by hand` 的两条按 Crayon 自制动作核对。第三方角色、衣物、贴图和自带动作另查对应许可。

上游主体代码采用 Apache-2.0，Blender 插件采用 GPL-3.0-or-later。再分发代码时按具体组件保留许可、通知及改动记录。交付前逐项对照动作来源与实际署名文件，缺少必要声明或授权不明时先停止相关分发。
