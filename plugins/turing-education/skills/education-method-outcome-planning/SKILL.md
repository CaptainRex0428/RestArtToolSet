---
name: education-method-outcome-planning
description: "课程目标与课时安排。教学计划、学习成果、练习设计和考核标准。课程目标已经确定，需要分配课时、练习和考核时使用。检查学习者能否在给定时间内交出可评判的成果。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-education`。仅在 `status=ready` 且 `items` 含 `education-method-outcome-planning` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 从学习成果反推教学安排

课程目标已经确定，需要分配课时、练习和考核时使用。检查学习者能否在给定时间内交出可评判的成果。

1. 为每项结果指定独立的考核证据，例如一张标注图。沿评价标准反推学习者需要练习的动作，再安排讲解和反馈。
2. 按先修顺序排活动。同一活动覆盖多个目标时只占一行。讲解、练习、考核、反馈、休息分别用 teach、practice、assess、feedback、break 标记。各行含活动编号、分钟数及关联目标编号，考核行还要填证据名称。
3. 调用 planOutcomes，逐个核对练习早于有效考核。没有标准、未安排练习或证据不足时，把目标编号列为缺口。总时长超过预算时先删减非必要讲解或拆课，保留考核机会。

按[课程目标与课时安排 · 教学计划、学习成果、练习设计和考核标准](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
