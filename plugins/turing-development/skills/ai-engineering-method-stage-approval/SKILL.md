---
name: ai-engineering-method-stage-approval
description: "AI 分段计费审批。核对每阶段的计费授权、费用上限、有效期、重复请求和免调用条件。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-development`。仅在 `status=ready` 且 `items` 含 `ai-engineering-method-stage-approval` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，跳过未授权部分。把证据缺口和已验证的结果分开记录。

# AI 分段计费审批

仅做离线核对。给每个阶段指定任务、服务、模型、版本、币种和唯一请求编号。金额用最小货币单位的整数，时刻用同一时区的毫秒时间戳。

1. 先确认是否可直接使用已有合格结果。已有结果、无需服务或已提交但状态不明时，不发起调用。
2. 逐项核对当前阶段和已独立确认的授权记录。按数量和单价计算最高费用，合并已用与已预留金额，核对剩余额度。
3. 每次进入新阶段、变更模型或超出报价时重新核验。保留批准依据和实际回执编号，结果不明先对账。

仅给出审核建议，不接受付款信息、不接触密钥、不调用平台。通过计算不代表获得授权，免调用也不等于可免费请求。

参照[AI 分段计费审批](references/method.md)与[可运行的正反例](references/method-examples.md)核对结果。
