# 从仪器读数到电路模型

[返回](../README.md) · [测量不确定度与重复扫频](metrology.md) · [模型边界](methods.md) · [验证记录](validation.md)

## 1　为什么夹具会改变结论

假设要在 2.35–2.55 GHz 内满足 S11 ≤ −10 dB 且 S21 ≥ −2 dB。先保持仪器参考面不动，再把它移到器件的两个端口。用完全相同的限值检查两次。

```sh
node cli.mjs check examples/fixture-raw.s2p 2.35e9 2.55e9 -10 -2
node cli.mjs deembed examples/fixture-raw.s2p examples/fixture-left.s2p examples/fixture-right.s2p > dut.s2p
node cli.mjs check dut.s2p 2.35e9 2.55e9 -10 -2
```

| 数据 | 2.45 GHz 的 S21 | 最小裕量 | 最差采样点 | 结果 |
| --- | --- | --- | --- | --- |
| 含夹具 | −2.632 dB | −1.236 dB | 2.5472 GHz | 超限 |
| 去嵌后 | −1.071 dB | +0.856 dB | 2.3528 GHz | 通过 |

两次各检查 55 个频点。真实项目要先明确验收参考面。如果夹具属于最终信号链，去嵌后的通过结论不能替代整机结果。单独相减两端的插损也无法处理多次反射。

使用自己的文件时，先打开总网络，再进入「校准与去嵌」。左夹具按仪器到器件的方向，右夹具按器件到仪器的方向。必须共用频率网格和公共实参考阻抗。软件不会自动翻转端口或插值。

本例去嵌后，打开「噪声曲线」，点击「定位该频点」可查看噪声增益最高的位置。点击图中任意频率，频率响应与史密斯圆图会同步移动。选择「增益 CSV」可导出逐频点的 dB 值。

![去嵌后四个通道的噪声增益](noise.png)

假定夹具已知、四个输入 S 参数带有独立且等强的小误差，2.9396 GHz 的 S11 误差均方根约是输入的 2.13 倍。界面标出放大至少 10 倍的采样点数，本例为 0。该提示不包含夹具误差或仪器系统误差。

```sh
node cli.mjs noise examples/fixture-raw.s2p examples/fixture-left.s2p examples/fixture-right.s2p > noise.json
```

`samples` 中的 `gains` 依次对应 S11、S21、S12、S22 的线性增益。单端口只给出 S11。每一级还给出反演分母模、双向传输中较小的模。报告的区间由相邻采样点合并得到。

## 2　从负载到元件

```sh
node cli.mjs match examples/antenna.s1p 2.45e9 5 60 0.05
node cli.mjs match examples/antenna.s1p 2.45e9 5 60 0.05 1 > matched.s1p
```

设计中心 2.45 GHz，半带宽 5%，固定 Q 为 60。每个元件按标称及 ±5% 三档取值。理想解附近的 18 组 E12 方案在 69 个频点逐一比较。第一组从源到负载依次为并联 1.2 pF 电容、串联 0.56 nH 电感。

中心频率的 S11 约 −20.10 dB，但所有容差组合中最差值约 −9.32 dB，未满足全带 −10 dB。此时最低负载功率占比约 84.66%。如果只看中心频率，很容易忽略这个问题。亚纳亨电感对布局敏感，实作时需考虑走线、焊盘和自谐振。

## 3　电缆上的两次反射

```sh
node cli.mjs echo examples/cable.s1p S11 0.66
node cli.mjs trace examples/cable.s1p S11 0.66 hann -24 > cable.csv
node cli.mjs gate examples/cable.s1p keep 7e-9 6e-9 > near.s1p
node cli.mjs gate examples/cable.s1p reject 7e-9 6e-9 > far.s1p
```

模型在 7 ns 和 24 ns 处叠加反射。Hann 窗下主峰在 24.023 ns，速度因子 0.66 对应约 2.377 m。将速度因子改成 0.8 时，峰值时间保持不变，距离按比例改变。图上 0.098 ns 的采样间隔来自补零，扫频带宽的倒数为 0.5 ns。

[打开双回波示例](https://7w0nder5.github.io/014-wavebench/#cable)。选择 P2 将门移到 7.03125 ns，然后手动输入 7 ns 作为中心，门全宽填 6 ns。点击「仅保留门内」，对照门控前的虚线。撤销后可改用「去除门内」。

| 固定采样位置 | 原始包络 | 保留 7 ns 附近后 |
| --- | --- | --- |
| 7.03125 ns | 0.119698 | 0.119745 |
| 24.0234375 ns | 0.479320 | 1.56 × 10⁻⁷ |

这里的门中心与模型真值相同。P2 自动读数来自离散峰值，直接选峰时数值会略有差别。把 Hann 阈值改到 −10 dBc，较弱的回波会从峰值表消失，CSV 仍保留完整包络。门跨过 0 ns 时会绕回周期末端。只有单端口可执行门控，有限扫频范围会引入边缘误差，门控后仍需复查无源性。

## 4　校准单端口测量

```sh
node cli.mjs osl examples/osl-raw.s1p examples/osl-open.s1p examples/osl-short.s1p examples/osl-load.s1p > corrected.s1p
```

将结果与 [antenna.s1p](../examples/antenna.s1p) 叠加。校准样例假定三个理想标准，测量值包含方向性、源匹配和反射跟踪误差。对于带偏移延迟、寄生电容或电感的校准件，使用[标准件校准](standards.md)逐行提供已知定义。

## 5　把设计交给另一个求解器

在「滤波器设计」选择固定 ESR 并生成响应。导出的 SVG 标注元件，CSV 记录节点和损耗。网表包含一个 2 V 交流源、50 Ω 源阻抗和 50 Ω 负载。示例使用空目录运行仿真，ngspice 会写入 `wavebench-ac.dat`。

```sh
node cli.mjs spice bandpass 3 2.45e9 600e6 50 90 250 > model.cir
ngspice -b model.cir
node cli.mjs filter-esr bandpass 3 2.45e9 600e6 50 90 250 > model.s2p
```

将带通中心改为 1000 MHz、带宽改为 2000 MHz，生成响应。无损解析半功率点约为 414.214 和 2414.214 MHz。将两类元件 Q 提高，查看插值结果如何接近这两个数。峰值基准取自采样点，真实元件损耗会移动边界。带宽与加载 Q 仅在两侧均出现交点时给出。

返回原始示例的固定 Q 模型，考察器件偏差。频率扫点保持不变，每次抽样对同一个元件使用相同偏差。

```sh
node cli.mjs simulate bandpass 3 2.45e9 600e6 50 90 250 0.05 2000 14 2.35e9 2.55e9 2
```

种子 14，独立均匀 ±5% 偏差。2,000 次固定 Q 仿真中 1,932 次满足最大插损 2 dB。带内最大插损的中位数为 1.355 dB，95 分位数为 1.942 dB。实际生产中的批次相关性和寄生参数并未建模，不能据此推断量产良率。

## 6　1 nH 电感为什么随频率变化

打开[电感建模示例](https://7w0nder5.github.io/014-wavebench/#coil)。图中的实线是模型生成的扫频数据，串联电阻随频率缓慢增加。用前 181 点拟合固定电阻模型，后 120 点只用于检验。即使大部分曲线肉眼看起来重合，复数 RMS 仍有约 2.83 × 10⁻⁴。

```sh
node cli.mjs extract examples/coil.s2p 4e9
node cli.mjs predict examples/coil.s2p 4e9 > predicted.s2p
python validation/inductor.py
```

最后一个命令另读 scikit-rf 2.3.0 中的 [ind.s2p](https://github.com/scikit-rf/scikit-rf/blob/master/skrf/data/ind.s2p)。对这一对称双端口，若只计算 −1/Y21 的虚部再除以角频率，表观电感从 1 GHz 的 1.0002 nH 变化到 10 GHz 的 1.0409 nH。

把前 6 点用于参数提取，后 4 点保留。π 模型的桥接支路由 4 Ω 和 1 nH 串联，再与约 10 fF 并联。输入、输出各有约 25 fF 对地电容。7–10 GHz 上，纯串联 RL 的四项复数 S 参数均方根误差为 0.0728，π 模型为 4.47 × 10⁻¹⁰。

[独立 SciPy 对照](../validation/inductor.json)用另一种优化算法复算。外部样本只有十个点，且数据与此拓扑高度一致。该实验验证了参数提取和留出检查，不能推出任意实物电感都满足同一拓扑或精度。

## 7　从标称值走到误差范围

延续第一个实验。2.45 GHz 的标称插损已经求出，再给测量和左右夹具分别设置 0.001、0.0007 和 0.0007 的复误差 RMS。观察相关性改变时误差椭圆怎样转动。对照一阶预测和逐次反演的结果。查看 [量测专题](metrology.md) 中的操作步骤、完整协方差配置和命令行示例。

## 8　单次通过能说明什么

[打开重复扫频实验](https://7w0nder5.github.io/014-wavebench/#repeat)。这一组示例使用更严格的 S21 下限 −1.15 dB，且包含扫频间增益、延迟和复偏移变化。检查最差点是否总在同一侧带边，逐条留一检查中有几次改变了判定。将 S21 限值改为 −1.20 dB，保持种子 14 和 4,096 次重抽不变。分别记录两次的最小裕量中位数、通过占比与发生判定改变的次数。

只导入 [repeat](../examples/repeat) 里的前三份文件，设定 2350–2550 MHz、S11 ≤ −10 dB 和 S21 ≥ −1.15 dB，选择「精确枚举」。三条扫频有 27 种有序抽法，但只需实际求解 10 种不同的计数组合。此时通过的有 23 种有序抽法。小样本的枚举消除了随机重抽造成的波动，原始样本数量依然只有三份。

## 9　用没有参与拟合的标准件核查校准

[打开非理想标准件](https://7w0nder5.github.io/014-wavebench/#kit)。在「理想三件」和「建模三件」之间切换。分别记录方程残差与核查件的全带 RMS。两次使用同一组读数，思考三件标准为什么都能得到接近零的方程残差。

切换到「建模四件」，展开「标准件核查与逐件留一」。检查哪一件被移除后预测最差。点「校准并分析不确定度」，在 2450 MHz 比较标准件定义和读数对结果的方差贡献。尝试将定义 RMS 设为 0，观察椭圆如何变化。[标准定义、输入格式及公开数据复现](standards.md)
