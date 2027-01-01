# Turing 3D 0.6.1

在 RestArtToolSet 市场安装 3D，打开 Manager 的「工程配置」选择项目。点 3D 标题计数旁的 **All** 可以全选或全部取消。只需要一两项时，展开列表逐项勾选。保存分配后，给这个项目授予功能包和 Sync 权限，允许 `sync_pack_resolve` 核对分配结果。技能会核对项目和目录，遇到项目暂停、版本冲突或权限缺失时会停下。

从 0.4.0 升级后，原有 23 项技能的授权范围不变。要用新增的「动画与绑定」或「材质与贴图」，请在 Manager 为当前项目分配所需项并重新授权。

## 给角色选动作

试着说「让这个角色走两步，再挥手」。项目启用「动画与绑定」后，宿主会根据任务选择 Crayon Humans，先查动作、检查角色，再做预览。要交付 GLB，请明确说「导出」。动作片段要按顺序播放时，还需要安排过渡。只想核对滑步时，可以单独做骨骼重定向检查。

1. 先在 Codex 安装并启用 3D、MCP、Sync、Manager，再新开任务。
2. 在 Manager 的「工程配置」为项目分配 3D 的「动画与绑定」、MCP 和 Sync。按单项分配时，MCP 选择 `search` 和 `skill_find`，Sync 选择 `skill_find` 和 `pack_resolve`。保存后授权使用功能包、MCP 和 Sync。在 3D 安装前已预选动画的项目，装好后仍需重新核对授权。
3. 准备好 Git、工具目录和开发目录，获得按项目安装工具与功能包的权限。展开「功能包与配套工具」，选择完整模式，点「核对全部变更」。3D 只勾选「动画与绑定」时，可单独安装 Crayon Humans。
4. 先查[动作来源和素材许可](skills/turing-animation-rigging/references/crayon-origin.md)。准备好本机浏览器后，按[操作示例](skills/turing-animation-rigging/references/crayon.md)指定项目内的角色或动作。结果写入新目录，原件保留。视频和照片只用获准处理的本地素材。

## 用 Blender 制作模型

例如「做一个能导出 GLB 的低模茶壶」。项目获准使用三维建模后，按[建模入口与专项索引](skills/turing-three-d/references/blender.md)自动选读随包的 Blender Skills 1.3.0。新机器无需另装这套技能。已有可信、启用且版本一致的原生入口时可复用。遇到明确禁用或版本冲突时停止。实际制作前仍需确认 Blender 软件与场景权限。

如果已有 GLB，只想检查网格或导出结果，可以单独选择模型复核或导出检查。用户指定其他软件或拒绝使用 Blender Skills 时，跳过这条建模路径。

## 0.5.0 新增的两个入口

以机械臂为例，关节转动时，外壳要跟着转，关节处的软套还要自然弯曲。做完动作，再给外壳和转轴配上不同材质。

- [动画与绑定](skills/turing-animation-rigging/references/example.md)从一个铰链关节开始。对照采样帧检查刚性附件、蒙皮权重和接触点，再看动作循环时能否接上下一帧。
- [材质与贴图](skills/turing-materials-textures/references/example.md)把环境光遮蔽、粗糙度和金属度依次放进同一张图的红、绿、蓝通道。重新读取时，分别核对外壳和转轴的采样值。

这两个示例用内存数据检查计算和读取逻辑。实际交付前，还要在目标软件里回放动作、重载贴图。只想查滑步或计算 UV 覆盖率时，可以单独选用下方的骨骼重定向或 UV 覆盖率方法。排查色偏、丢图时，仍可单独选择材质复核。

玩法设计已迁入 Turing Gamer。需要继续用游戏原型或 Godot 排错时，请在市场单独安装 Gamer，在项目中分配「玩法设计」并重新授权。

## 技术美术与 SDF Normal Baker

按任务选择所需技能，核对当前项目的授权。

- [toon-sdf-normal-baker](skills/toon-sdf-normal-baker/SKILL.md) · 从多角度手绘脸部明暗图构建 NPR SDF 形状预览、拟合可编辑法线，或排查转光变灰、左右镜像错误和跨引擎法线不一致时使用。适用于有明确水平角度和脸部对应关系的角色资产。
- [turingta-route](skills/turingta-route/SKILL.md) · 把离线资产保留、源码收录和二进制转换交给 turingta-transfer，按 TA 和渲染TA 拆分角色搭建、特效TA 制作与调试、着色排查及跨层复现。
- [turingta-material](skills/turingta-material/SKILL.md) · TA 层角色搭建、骨架与装备装配、材质实例和 DCC 往返核验。
- [turingta-payload](skills/turingta-payload/SKILL.md) · 渲染TA 层检查材质数据通路、BSDF、Pass、源码和调试证据。涵盖虹膜穿边、发片逆光发白、脸身高光分流、暗侧重复累加、闭包读写错位。
- [turingta-lookdev](skills/turingta-lookdev/SKILL.md) · TA 层验收角色镜头和灯光，渲染TA 层分离材质、光照和显示响应。涵盖远近亮度跳变、无缝扫光和参数图卡。
- [turingta-shadow](skills/turingta-shadow/SKILL.md) · 核对逐灯投影、几何深度、轮廓阴影和自遮挡的合成。底色与曝光检查使用外观方法。涵盖自投排除、刘海双影和投影外泛。
- [turingta-transfer](skills/turingta-transfer/SKILL.md) · 执行三类经验收录与离线依赖检查，评估 TA 和渲染TA 跨项目复用、版本适配及退役条件。
- [turingta-trace](skills/turingta-trace/SKILL.md) · 按事件标识和时钟追踪编辑器、网络、协作、资源读取及性能。纯美术判断不适用。
- [turingta-ui](skills/turingta-ui/SKILL.md) · 核对控件规格、状态绑定、绘制与命中。适用于平面和透视界面，不负责图像生成或风格选择。
- [turingta-vfx](skills/turingta-vfx/SKILL.md) · TA 层的特效TA。独立设计技能、场景粒子、拖尾与命中特效，规划 Niagara 制作，核对挂接、触发、回收、表现和预算。纯角色装配用 turingta-material，已定位的着色与合成问题转渲染TA。

在角色渲染资料中按目标选择 [EYE-003 蒙皮参考帧折射](solutions/rendering/Eye/EYE-003/SOLUTION.md)、[HAIR-001 发片反射与透射](solutions/rendering/Hair/HAIR-001/SOLUTION.md) 或 [SKIN-001 NPR SDF 脸部阴影](solutions/rendering/Skin/SKIN-001/SOLUTION.md)。三套方案均绑定 turingta-payload，未分配该技能时不提供对应正文与附件。

## 内置眼睛渲染方案

给角色的眼睛加高光时，先看光斑需不需要移动。要固定在画师指定的位置，用 [EYE-001 固定光斑](solutions/rendering/Eye/EYE-001/SOLUTION.md)。要让光斑跟随视角和灯光移动，用 [EYE-002 球面高光](solutions/rendering/Eye/EYE-002/SOLUTION.md)。两套实现均独立收录，按 `turing-three-d` 的项目分配检索。

## 按任务选入口

| 任务 | 技能 | 最小可验证结果 |
| --- | --- | --- |
| 制作三维资产 | `turing-three-d` | 目标尺寸、资源预算、检查顺序 |
| 数字样衣 | `turing-garment` | 按刀眼分段的净长差或试穿对照 |
| TuringTA 技术美术（Unreal） | `turing-unreal` | 单件导入结果或固定机位耗时对照 |
| Blender 桥接 | `three-d-blender-bridge` | 连接范围与选中网格求值统计 |
| 网格复核 | `three-d-model-review` | 比例、枢轴、拓扑与轮廓偏差 |
| 材质复核 | `three-d-material-review` | 异常通道与固定条件下的对照结果 |
| 导出验收 | `three-d-export-check` | GLB 结构报告或目标端回导差异 |

模型表面过亮时，可以先查「材质通道」。获得检索权限后，`turing_skill_find` 或 `sync_skill_find` 会返回匹配文件的相对路径。先读材质入口和通道表，遇到接缝问题再读 UV 排查。查询不会启用未分配的技能。

## 有哪些工具

使用这些方法只需 3D 和已授权的 Sync。也可通过 Turing MCP 统一调用，无需安装 Distill 或 Catalog。轻量安装包含技能和离线检查脚本。

预览模型时可选 F3D，核对场景时可选 Blender。交互操作另需可用且已授权的 Blender MCP 连接。哪些工具可以安装或复用，以 Manager 当次预览为准。未连接时可以离线检查文件，真实场景仍需另行验收。

- [Blender 选区检查](skills/three-d-blender-bridge/references/mesh-report.md)使用 Blender 自带 Python，只统计当前选中网格。
- [GLB 结构检查](skills/three-d-export-check/references/glb.md)仅使用 Node.js 22.13 或以上版本和内置模块。按用户指定的二进制流检查网格定义与默认场景，外部资源只计数。可用[回导检查表](skills/three-d-export-check/references/roundtrip.md)继续定位目标端差异。

两份脚本只在选定任务中使用。索引和安装不会执行它们。检查报告默认只留在当前项目，只有用户明确要求时才走知识库预览。

## 只读角色与原有工程

技术美术的分工、角色装配、着色和迁移四项技能分别提供 turingta-lead、turingta-assets、turingta-render、turingta-review。启用插件后，角色在调用时核对项目、所属技能、版本及正文指纹。角色只能读取其所在项目获准的内容。使用前同步更新 Manager、Sync、MCP 和 3D，让三处角色注册程序都保留只读限制。

四个角色在只读沙盒中核验。主会话按照当前工程授权调用写入或恢复入口。任何历史文档里的许可、路径和命令仅作追溯。

## TA-Rex 迁移

- [材质资产写入](skills/turingta-author/SKILL.md) · 核对目标、编译、保存与跨进程读回。
- [引擎着色研发](skills/turingta-engine/SKILL.md) · 对照分支、编译器、着色路径和历史依据。
- [项目历史经验](skills/turingta-history/SKILL.md) · 按来源和版本回查旧案，核对当前结论。
- [技能备份与恢复](skills/turingta-recovery/SKILL.md) · 核对快照、冲突和隔离恢复证据。

原有四个核心入口映射到 3D 包的独立权限。ta-rex 对应分工、项目历史与恢复，ue-material-agent 对应材质资产写入，ue-substrate 和 toon-development 对应引擎着色研发与原有渲染方法卡。Agent、手册、方案、脚本分开核验。升级整包不会默许新技能。引擎、项目自有的 unreal-editor HTTP 服务、NxUEAgent、UI 工具和渲染分支仍由目标项目提供。

通过 turing_skill_find 查询历史时选 turing-three-d 并传 archive=true。按命中的 skillId、path、sha256 和 version 传 reference，沿用查询、包和项目。返回的 page 为资料，按 next 偏移分页，只可读取该技能归属的历史文本。获取资料不会执行代码。

## 0.4.0 的使用场景

- [UV 覆盖率](skills/materials-textures-method-uv-coverage/references/method.md)。遇到镜像重叠或跨格三角形时，逐格算出贴图实际占用的面积。
- [骨骼重定向](skills/animation-rigging-method-retarget-review/references/method.md)。角色静止时正常、动起来却滑步？分别检查蒙皮与骨骼映射，再量目标端实播时的接触漂移。
- [换袖走缝](skills/turing-garment/references/sleeve-check.md)。换袖或调整袖山后，按剪口分段核对袖山和袖窿，再量原寸打印的纸样。
