# Nose Toon Normal Baker · 0.11.138 源码构建

原包中全部 91 个 Python 文件位于 src/nose_toon_normal_baker。保留原作者字段与原始换行，版本管理时须禁用自动换行转换，禁止批量格式化。源码清单和原包摘要见 [source-lock.json](source-lock.json)。本目录可独立构建。build.py、test_blender.py 和本说明为新增维护文件。

## 复验和安装

在此目录执行。使用 Python 3.11 或兼容版本。第一条只在内存编译和打包。第二条在干净的 Blender 后台临时解出源码并执行注册和数值测试，需要本机 Blender 4.5 或更高版本，已测 4.5.2。第三条仅供需要安装时手动使用，要求输出在源码目录外且文件不存在。将示例 blender 换成本机命令或路径。

~~~text
python -B build.py
blender --background --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 --python test_blender.py
python -B build.py --zip ../nose_toon_normal_baker-0.11.138-source.zip
~~~

在 Blender 偏好设置中通过插件的“从磁盘安装”选择按需生成的 ZIP，启用后在 3D 视图的 N 面板中打开 Nose Normal。保留一个干净测试配置。构建产物为传统 Python 插件源码包，没有本机编译库。不要把安装 ZIP、字节码或缓存提交到源码目录。

## 资源与权益

清单内的 excluded 只逐项列出二进制资源和旧测试 JSON。其余历史说明未打包。缺少 gfn_head_template.blend 的适配路径会失败。未提供 15 张笔刷预览图。宿主自带的 bpy、mathutils、GPU 支持和 NumPy 由 Blender 提供，不能在普通 Python 中直接加载交互插件。

用户声明为自有工具。bl_info 记录作者 OpenAI Codex。[笔刷来源摘要](notices/SOURCE.md)及[CC0 声明](notices/LICENSE_CC0.txt)仅说明原包笔刷预览资产的来源。工具作者已确认有权将插件源码收入本库。未单独指定对外再许可条款。原始来源说明的工作站路径已从本库说明中移除，source-lock.json 内 noticeSources 记录原包文本摘要。
