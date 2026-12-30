# 保留项目上下文，只替换敏感部分

助手负责选别名、写说明和核对预览。用户只需说明要保留什么、哪些部分不能公开。文档默认保留项目名、业务背景、模块、相对目录、已获准展示的实现、报错和复测结果。内部记录可以保留 Source/Renderer/Private/Frame.cpp 这样的相对路径。交接时还要通过接收端检查，若被拦截，说明限制，请用户核准可分享的新版本，保留本机原文。

以下示例只隐藏引擎实现。用已授权项目的真实证据替换示例的证据选择项。交给 turing_distill_preview 时放在 input 中，外层的 root 和 projectId 只用于本机路由。

~~~json
{
  "action": "record",
  "id": "frame-check",
  "paths": ["docs/notes.md"],
  "template": [
    {
      "alias": "ENGINE_ADAPTER_01",
      "role": "帧提交接口",
      "replace": "接入目标引擎的帧提交函数，保持帧号和错误码的含义",
      "verify": "用空帧和有效帧各试一次，核对错误码和提交次数"
    }
  ],
  "record": {
    "type": "method",
    "title": "FrameBridge 逐帧检查",
    "steps": ["从 Source/Renderer/Frame.cpp 读取帧号", "调用 ENGINE_ADAPTER_01，记录返回码"],
    "variants": [{"name": "单帧", "implementation": "把帧号和画面传给 ENGINE_ADAPTER_01，失败时保留原帧。", "test": "空帧应返回 E_FRAME_404，有效帧应只提交一次。", "result": "未运行，待接入后验证。", "boundary": "只覆盖单帧提交。"}],
    "limits": "并行提交需另测。"
  }
}
~~~

仅在 record、candidate、solution 有需要时使用 template。每份声明表含 1 至 16 项。别名只用 PATH_ROOT_01、PROJECT_01、ENGINE_ADAPTER_01 这三类，编号从 01 到 99。同一对象在图、步骤、示例和方案元数据里用同一别名。不同对象分别编号。role 最长 100 字符，replace 和 verify 各 300 字符。保留公开实现，私有引擎只描述接口、输入输出和失败处理。不要提交原值对照、凭据或私有源码。

预览时核对相对路径、条目编号、实现边界和验证步骤。模板只写私有成果，不整理工程。真实来源由本机索引复核，SOURCE_01 等编号按来源顺序指向证据。确认后用原参数和预览凭据保存。换项目后逐项接入，再验证正常输入、失败输入和回退。未运行的测试不得写成通过。
