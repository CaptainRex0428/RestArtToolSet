# SeaSun-SDC-Game · 为什么枪口闪光可能少一次或多一次

这是可选的本机源码示范。下文路径相对项目根。本次只读源码，未启动引擎，未确认任何武器的实际资源绑定。制作通用方案可直接回到特效TA（本技能）。

## 先按事件画时间线

以 `Source/NextGame/Character/NxCharacterBase.cpp` 中的 `GameplayCue_RangeWeapon_Fire_Implementation` 为入口。第 1019–1039 行跳过专服，取当前武器网格、远程武器片段和当下的 Cue 标签。这里的“常驻”指保留句柄供多次开火使用，不能据此推断使用了组件池。

| 事件与位置 | 源码规定的动作 | 对照时记录什么 |
| --- | --- | --- |
| OnActive / WhileActive，1040–1073 | 要有武器网格和片段。常驻句柄无效且 MuzzleFX 有效时尝试挂接。OnActive 会将计数归零，WhileActive 复用已有有效句柄时保留计数。进入新建分支也会触发归零。写 User.IsFiring 为 true 后请求激活 | 首发 Executed 是否早于 WhileActive，句柄是否已存在，归零来自哪个条件 |
| Executed，1075–1100 | 需要标签仍有效且网格、片段齐全。若此前资产未就绪，此时句柄无效而 MuzzleFX 已有效，可补建并激活。随后递增计数，把 User.ShotCounter 写给句柄 | 分别记录计数增长、句柄有效、参数送达、粒子产生。计数增长本身不能证明播出 |
| 同次 Executed，1102–1120 | MuzzleFX2 有效时还可单独生成一次，源码注释标为测试。ShellEjectionFX 有效时另走抛壳预设 | 两路闪光是否同时配置，抛壳使用独立挂点和库调用 |
| Removed，1148–1155 | 只有标签已不活跃才把 User.IsFiring 写为 false。没有在这里直接销毁常驻句柄 | 延迟到达的旧 Removed 是否恰好落在新一轮开火期间 |
| 换武器与退出，994–1001、535–549 | OnCurrentWeaponChanged 销毁旧句柄所指效果，重置句柄和计数。EndPlay 也调用销毁 | 比对新旧网格、实例代次、尾迹归属和最终清理 |

武器片段里两个引用均为软引用，见 `Source/NextGame/Item/Fragments/NxWeaponFragment_RangeWeapon.h` 第 55、59 行。挂点常量见 `Source/NextGame/Animation/NxAnimationNames.h` 第 10 行，Socket_Muzzle 对应 `socket_Muzzle`。常驻路径使用 WeaponMesh、零位移与零旋转、SnapToTarget，未证明目标网格确有这个插槽。

## 句柄背后可能有两套实现

以下路径相对 `Plugins/NiagaraComposite/Source/NiagaraComposite/`。

1. `Public/NiagaraCompositeBPLibrary.h` 第 26 行与 `Private/NiagaraCompositeBPLibrary.cpp` 第 98–129 行说明参数次序。常驻调用关闭自动销毁、自动激活和预裁剪检查，池化参数为 `ENCPoolMethod::None`。逐发调用传入自动销毁为 true，其余沿用该重载默认值。不能把自动销毁写成自动归池。
2. 同一 cpp 第 81–96 行按 `bCompositeMode` 分流。普通系统交给 UNiagaraFunctionLibrary，复合系统进入 CreateComposite。第 155–202 行显示，句柄有效与管理器中已有活跃播放是两次判断。复合路径可跳过仍存活的播放，创建新播放时递增 PlaybackSerial，成功绑定后再送出缓存参数。
3. 第 310–350 行把变量直接写给普通组件，复合状态则按变量类型与名称缓存字节，并在管理器可用时尝试转发。第 241–251 行分别销毁普通组件，或停止并销毁复合状态。没有运行记录时，不选定其中一条为实际分支。
4. 需要对照池化时，另查项目根 `Source/NextGame/Projectile/Niagara/NxNiagaraProjectileSubsystem.cpp` 第 246 行。该位置按 bAutoDestroy 传 AutoRelease 或 None，属于另一条生成路径，不能用它推断枪口常驻调用已归池。

## 从美术资源回到画面

在 `Content/Test/Effect/Weapon/AR_a_001/WeaponBarrelSmoke/` 找到以下候选文件。文件名仅用于定位，无法证明它们已被当前武器引用或模块已启用。

| 候选 | 下一项应查的证据 |
| --- | --- |
| `Effects/PureNiagara/Portable/NS_Gun_Muzzle_Effects_01.uasset` | 武器片段实际引用、系统开关、User 参数定义与消费模块 |
| `Effects/PureNiagara/Portable/NM_Gun_State_Update_01_Portable.uasset` | 计数重置、增量消费与同帧多次事件的处理 |
| `Effects/PureNiagara/Portable/NM_Gun_MuzzleSmoke_Update_01_Portable.uasset` | 模拟空间、停发后的余烟寿命和换装清理 |
| `Materials/M_MuzzleFlashAtlas.uasset` 与 `Textures/T_MuzzleFlashAtlas.uasset` | 发射器实际渲染器、材质绑定、图集帧号和透明混合 |

**建议怎样拍验收镜头**　固定侧面机位，以一次开火为零点。主形是短促枪口亮片，余烟让出准星。再比较连续两次开火、开火中换武器、延迟到达的 Removed。逐帧列出事件、标签、武器网格、句柄、计数、常驻与逐发两路的可见批次。若两路都产生亮片，先核对设计是否要求叠加。若粒子存在、挂点与材质绑定都正确，只有画面缺失，填[交接表](sheet.md)交渲染TA 查排序、深度和曝光。

当前结论只覆盖静态控制流和候选文件存在性。双播、漏播、实际模拟空间、资产加载时刻、最终画面与性能均待运行证据确认。
