# SKIN-001 · NPR SDF 脸部阴影方案

脸部保留干净的手绘明暗分界与高光笔触，身体保留连续的 GGX 高光。多灯下保持脸部造型并保留真实遮挡。

- BC5 方向场与共享 SDF 分界
- UV1 手绘高光与身体 GGX 分流
- 逐灯可见性与暗侧能量合成

用 turing_search 在已授权项目传 sources=["solutions"]、pluginId=turing-three-d、solutionId=SKIN-001 和 query=SKIN-001。先阅读正文与资源清单。按需单独传 resource 读取原件，核对返回摘要和文件长度。

- `reference.py`
- `technical.txt`
- `parameters.txt`
- `assets.txt`
- `source.txt`
- `replay.txt`
- `node-01.hlsl`
- `node-02.hlsl`
- `node-03.hlsl`
- `node-04.hlsl`
- `ToonSkinShadow.ush`
- `SubstrateToonSkinBSDF.ush`
- `SubstrateToonSkinFaceShadow.ush`
- `SubstrateToonSkinSpecular.ush`
- `SubstrateToonSkinViewOffset.ush`
- `ToonSkinFaceIrradiance.usf`
