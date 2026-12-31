# SeaSun-SDC-Game · 从角色卡到对局和预览

目标是查清同一张角色卡在两处会选到哪个对象，再决定该查衣服、装备，还是灯光。下文以含 NextGame.uproject 的目录为项目根。表格与文件名来自本轮本机静态检查，灰棚证据来自 2026-12-22。没有启动引擎，未读取当前运行实例。只做 TA 装配时可以直接使用前两节和末尾样表。

## 1　先选对角色

| 卡片 | GrowupID | AppearID | 预览表 PreviewPath | 磁盘可见的角色数据候选 |
| --- | --- | --- | --- | --- |
| 安卡希雅 | 1001 | 1001 | `/Game/Blueprints/BP_PlayerCharacter_Role001.BP_PlayerCharacter_Role001` | `CharacterData_Role001.uasset` |
| 米娅 | 1002 | 1101 | `/Game/Blueprints/BP_PlayerCharacter_Role002.BP_PlayerCharacter_Role002` | `CharacterData_Role002.uasset` |

对照 `Content/Settings/items/1Character/item_card.txt` 与 `Content/Settings/items/itemappear.txt` 第 3、4 行。用第二行字段名查列。第一张卡恰好两个数字相等，换到第二张就能看出按成长 ID 查外观会查错。两份蓝图文件均在 `Content/Blueprints/`，数据候选在 `Content/Blueprints/GameData/Characters/`。要确认对局选到哪个类，还得读到对应数据对象的 ID 和 PawnClass。

## 2　按网格建槽表

下表来自灰棚 LOD0 的历史读值。每格省略对应的 `MI_Role001_` 或 `MI_Role002_` 前缀。两列当时的 Section 与槽号相同。

| Section / 槽 | Role001 | Role002 |
| --- | --- | --- |
| 0 | hair01 | body03 |
| 1 | prop01 | body01 |
| 2 | prop02 | skin01 |
| 3 | face01 | body02 |
| 4 | eye01 | face01 |
| 5 | body01 | eye01 |
| 6 | body03 | hair01 |
| 7 | skin01 | prop01 |

两者当时都开启 Toon Character 和 Cast Shadow，角色投影规则取 Asset。各段普通投影都开，只有 hair01 标为 Caster，hair01 和 face01 排除自阴影。把第一列的 0 槽规则直接抄给第二列，会把衣服当作头发。切换 LOD 要重新取映射。

历史网格为 `/Game/Players/Role001/Role001.Role001` 与 `/Game/Players/Role002/Role002.Role002`。两份同名网格文件目前都在。Role001 目录还有 `Role001_Skeleton.uasset`、`Role001_PhysicsAsset.uasset` 与 `Animation/Weapons/SR/`。这些文件可列入候选清单，主组件绑定的骨架、物理资产和动画类仍待回读。

## 3　为什么预览正常，对局仍要单查

- **预览**　`Content/Scripts/preview/preview_character.lua` 第 191–206 行从道具实例查模板 AppearId，再用 FindItemAppear 取 PreviewPath 并加 `_C`。缺模板、有效外观键或路径时返回 nil。第 68–103、126–152 行区分了已有对象复用与异步加载生成。排查换角先比请求、类路径和实际复用对象。
- **对局**　`Source/NextGame/AccountSystem/Item.h` 第 84 行的 GetAppearId 取模板字段。`Source/NextGame/NxGameMode.cpp` 第 237–244 行从比赛玩家的角色卡取该值，构造 FNxCharacterID，查 UNxCharacterData。第 82–126 行优先取玩家数据的 PawnClass，缺玩家数据时编辑器可走 PIE 配置，再回退父类逻辑。生成后只为尚无角色 ID 的目标角色补设 ID。按类反查有多个匹配时返回空。
- **配置核对**　`Source/NextGame/AccountSystem/ItemTemplateLoader.cpp` 第 316、514–525 行分别读取 AppearId 和外观表。卡表写作 AppearID。要证明导入后的实际值，还需加载结果。不能用预览类路径填补对局数据的空白。

## 4　把衣料分段与可换装备分开

`Source/NextGame/Item/Equip/NxEquipmentComponent.cpp` 第 2211–2344 行按装备片段取 EquipmentMesh，骨骼网格可另取 EquipmentAnimClass。专服不会在这里创建可见组件。资源未就绪时检查 Visual 请求与 PendingMeshAttachItemIDs。持有、收纳、隐藏分别核对。非持有状态找不到挂接规则会解除挂接，不能仅凭物品存在判定它应可见。

`Source/NextGame/Item/Equip/NxEquipmentTypes.cpp` 第 173–245 行把组件挂到指定父网格，使用 SnapToTargetNotIncludingScale，再写相对位置与旋转。骨骼装备的插槽为空或 `root` 时以父网格为 Leader Pose，其他插槽清除该关系。静态件不走这一步。解除时核对注销和解绑。碰撞配置见 `Config/DefaultEngine.ini` 第 276、288 行的 CharacterMesh，挂接时相机通道响应另取父网格值。

灰棚的 body01 是主体网格上的材质槽。衣服发黑先查 Texture Set 中 BaseColor、Metallic、Roughness、TangentNormal 的源图和打包读回。袖口或长袜穿插再查混合模式与裁切。历史记录见 `Saved/Codex/MaterialJobs/role001-clothes-20261222/sets.json` 和同目录 `final/report.json` 的条目 5。两份记录里的模式不同。sets.json 中 body01 的 blend_mode 是 BLEND_TRANSLUCENT。final/report.json 对应条目为 BLEND_MASKED，override 与 sides 均为 true，PACKED_0 至 PACKED_2 为 2048 × 2048，PACKED_3 为 32 × 32。

要确认袖口怎样裁切，还得看实例和父级。trial/mask.py 第 6–7 行与 trial/report.json 的 meta5、clip 显示，当时实例的 bOverride_OpacityMaskClipValue=True，字段值为 0.5，父级约为 0.3333。final/first.py 第 60–64 行先断言实例字段接近 0.5，随后只写混合模式及其覆盖开关。最终报告未独立回读有效裁切值。当前实际阈值待核。请在同一构建下对照实例覆盖、编译分支与遮罩边缘。

## 5　已填示范 · 交给渲染TA前还缺什么

```yaml
source_revision: "2026-12-22 灰棚历史记录，工程当前构建待核"
actor: "Role001 灰棚展示对象，对局和预览实例均待核"
slot: "LOD0 / Section 5 / 槽 5 / MI_Role001_body01"
mesh: "/Game/Players/Role001/Role001.Role001"
material_instance: "/Game/Players/Role001/Materials/MI_Role001_body01.MI_Role001_body01"
parent: "/GameMaterials/Material/Equipment/Core/M_Equipment_Common.M_Equipment_Common"
parameters: ["原记录 Translucent，最终记录 Masked", "历史实例字段 opacity_mask_clip_value = 0.5，父级约 0.3333，有效阈值待核", "最终报告 sides = true"]
camera: "灰棚胸像扫光，视场角 18.5°，EV100 10.3"
lights: ["主光 2500 lx", "RectLight2 强度 2200，100 × 100 cm，不投影", "保留背光"]
cvars: ["当前开关待核"]
capture: "L_GT7_LookDev_Gray_ArtisticV2 历史记录，袖口为观察区，相邻实心布料为对照"
expected: "袖口边缘按遮罩裁切，实心区域不应消失"
observed: "历史报告有槽 5 的材质设置，未取得当前对局同帧画面"
unknowns: ["当前有效裁切阈值","当前 PawnClass、组件与动画", "动态覆盖与实际 LOD", "同帧参数、开关和捕获"]
```

灰棚依据为 `Saved/CharacterRenderingHandbook/overall.md` 和 `Saved/CharacterRenderingHandbook/media/lookdev/configuration.json` 的 roles。若重拍，先用同一角色和镜头比较槽 5 的绑定。衣料实例一致后再查遮罩读取，眼、脸、发另走部位管线（按部位查 EYE-003、HAIR-001、SKIN-001）。需要迁到别的项目时只取[表格](assembly-sheet.md)和[搭建步骤](assembly.md)，重填目标键、插槽与验收条件。
