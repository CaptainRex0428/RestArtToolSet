# 材质资产写入与验收

## 入口

先确认当前任务明确指定要创建或编辑的资产。检查引擎关联、项目目录、编辑器实例、插件版本、源码控制和既有修改。核对 .uproject 实际加载的引擎，Windows 路径与 Linux 路径不可互换。不要编辑项目文件来开启插件。命令行入口仅适用于 Windows 且当前没有其他 Unreal Editor。实际渲染需要可用 RHI。NullRHI 只作数据核验。

已有匹配编辑器时使用项目提供的已连接服务。先核对会话里的工程、地图、材质对象和未保存状态，明确变更范围并使用事务。诊断前后比较脏状态。没有受控通道时保留计划，禁止创建第二个进程或结束已有进程。项目 nextgame-ui 声明的 unreal-editor 服务与 NxUEAgent 由工程维护，Turing 不代为启动、接管或授予写入。注册了服务仍需核对实际连接与允许的工具。

## 一个文件对应一个目标

使用 [示例](example.json) 的 JSON 对象。package 是 /Game 下的长包名，action 取 create 或 edit。目标类不匹配、重名、落盘与注册表冲突、父级错误、未知字段和未找到的参数都会终止操作。参数名区分拼写，大小写冲突也会拒绝。

| kind | 参数要求 | 保留项与核验 |
|---|---|---|
| M | scalar 连接 Roughness、Metallic 或 Specular。vector 连接 BaseColor 或 EmissiveColor。 | 现有图只改唯一且直接连到指定材质属性的参数。重新编译并核对错误数组。 |
| MF | scalar 或 vector，pin 对应唯一命名输出 | 保持现有连线与输出身份。更新函数，复查表达式和输出连接。 |
| MI | parent 为已存在的 /Game 材质或实例。支持 scalar、vector、texture、static_switch。 | 不替换已有父级。核对全局参数名与类型，逐项读取有效值，更新实例。纹理引用传长包名，静态开关传布尔值。与继承值相同不证明写入了显式覆写。 |
| MPC | scalar 或 vector，无 pin | 写入现有结构的 default_value，保留其他条目，避免删除重建导致 GUID 改变。 |

向量使用四个线性分量。当前通用脚本不重构任意已有图，也不批量清理未知表达式。复杂图、分层参数、Substrate 闭包、材质域和静态排列按历史 ue-material-agent 合同，在同一授权下编写专用 Editor API 作业，先读回图拓扑并核对分支签名，保留事务和独立复核。禁止拼写 .uasset 字节或修改类默认对象。

## 用法

在技能目录运行，替换尖括号。脚本本身不授予权限。编辑已有包前在版本管理或隔离副本保留可回滚的版本。审核时确认工程、引擎、操作、参数、目标和任务文件完全一致。每次只保存一个目标。

```powershell
$jobArgs = @('--editor','<UnrealEditor-Cmd.exe>','--project','<project.uproject>','--job','<manifest.json>')
py -3 -B scripts/launch.py preview @jobArgs
py -3 -B scripts/launch.py apply @jobArgs --approval '<preview.result.approval>'
py -3 -B scripts/launch.py inspect @jobArgs
py -3 -B scripts/launch.py verify @jobArgs
```

只核对已存在资产时用 inspect。verify 另比较预期值。preview 不保存资产。apply 比较引擎与工程标识、脚本、操作数据、目标和引用摘要，状态变化需查看新预览。先用对应 API 更新或编译，确认保存后再用独立进程重开读回。只有读回值、注册表、连线和落盘摘要都正确才交付。每次在 Saved/Codex/MaterialJobs 保存作业及日志，日志仅供本机。遇到已保存但复核失败时不要重发，先核对目标状态，再按已授权范围恢复原版本。
