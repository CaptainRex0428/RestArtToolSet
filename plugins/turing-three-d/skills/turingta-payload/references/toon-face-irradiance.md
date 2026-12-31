# 多灯脸部分界与补光

**SDC-LIGHT**　原有多灯方法保留，补充反向双灯的暗侧合成反例和逐灯检查。

**入口**　turingta-payload（本技能）　·　多盏灯出现多道分界、逆光正面补光消失或暗侧重复累加时使用。仅设计检查和解释已有数据。涉及改动的步骤在单独获准的验证环境执行。

## 需要的数据

输入统一空间内脸前向 F、共享向量 E、每灯方向 L、非负能量和可见性、已有累加目标。输出逐灯贡献、合成顺序和成本。

## 核对顺序

1. 区分法线分界与真实投影，分别测无灯、正光、相反两灯、矩形灯。
2. 固定像素检查方向有效性与可见性是否重复。
3. 亮侧正常累加，暗侧拆出，全灯结束后只合成一次。
4. 交换灯顺序，核对排列、分配和回退。

## 判据

P=dot(E,L)，a=smoothstep(0,1,−dot(F,E))。wrap=saturate((lerp(P,dot(F,L),a)+0.5)/2.25)。含可见性的 e 每灯只记一次。T=Σe，Q=Σe(1−clamp(P,−1,1))，逐通道取 min(T,Q)。

## 可核对的样例

能量各 1、投影 +1 与 −1，合成得 2。逐灯先裁剪再加错误得 1。方向无效必须回退。

两角色历史灰棚 48 光位，共同覆盖像素中直接光最大差为零，覆盖差另计。

## 停止条件与回退

未确认延迟路径或只能看到最终显示时停止归因。 需要标准延迟覆盖全灯。两个全尺寸 RGBA16F 目标约每像素 16 字节，未计带宽。 漂移先看中心及像素方向混用，补光损失看投影是否提前截断。恢复旧路径及灯设置。

## 关联资料

分离面部明暗分界与逆光补光（另查授权技能 turingta-lookdev · turingta-face-backlight） · 检验侧光限制对亮暗次序的影响（另查授权技能 turingta-lookdev · turingta-face-side-light）

protected-gray.json（配套资料 portable/samples/skin/data/protected-gray.json） · flow.svg（配套资料 references/pipelines/skin/flow.svg） · skin.py（配套资料 portable/checks/skin.py） · render.md（配套资料 references/pipelines/skin/render.md）

UE 5.8.4 定制延迟渲染通用化方法，配套编号 SDC-LIGHT。仅需列明的输入。目标版本须核实约定、单位及支持路径。 现有历史测量仅适用于记录中的版本。未在本次整合中运行 UE。

配套资料指 SeaSun-SDC-Game 的独立证据包。未取得对应版本时按本文重新取证，保留待验项。
