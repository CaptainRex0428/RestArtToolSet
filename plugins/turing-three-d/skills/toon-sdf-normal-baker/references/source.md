# SDF Normal Baker 0.11.138

[图解使用手册](https://captainrex0428.github.io/hub/pages/sync-sdf-normal-baker-usage/) · [工具与构建](https://captainrex0428.github.io/hub/pages/sync-sdf-normal-baker-catalog/) · [固定版 Python 源码](https://github.com/CaptainRex0428/RestArtToolSet/tree/8ee728678e53a3ed9573505048637ea635ccd26f9d26440997e6996157d889c9/tools/blender/nose-toon-normal-baker/0.11.138)

在 Blender 的 3D 视图按 N，打开 Nose Normal。选中头部，自动识别失败时，依次点两眼中心、鼻尖、嘴中心做四点校准。进入脸部细修，在绘制参数里选「阴影图集生成法线」。核对参考模型、UV 与每张图对应的角度，对齐后生成。

图解使用 Blender 5.2.3 LTS、参考头副本以及 0°、45°、90°、135°、180° 五张合成输入。实测 GPU 生成 77,901 个有效法线像素。固定在 90° 比较 SDF 形状和法线预览。差异图的红色表示两种结果的差异，灰色不参与比较。

示例导入时使用 Face UV。导出遇到零面积面时先检查网格和目标 UV。本例在副本上改用有效的 NoseNormal_PaintUV.001，导出 512 × 512 MikkTSpace 切线法线和配套 JSON。绿色通道为 DirectX，导入端避免再翻一次。目标网格须采用与导出对应的 UV 和切线基，不能任意替换 UV 通道。

另有 Blender 4.5.2 后台数值验证。本次未重新验证 Role001、Role002 的 UE 画面。目标工程仍需核对头部坐标、光向、镜像侧和下游贴图采样。
