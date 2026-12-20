# 从仪器读数到电路模型

[返回](../README.md) · [模型边界](methods.md) · [验证记录](validation.md)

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
```

模型在 7 ns 和 24 ns 处叠加反射。Hann 窗下主峰在 24.023 ns，速度因子 0.66 对应约 2.377 m。将速度因子改成 0.8 时，峰值时间保持不变，距离按比例改变。图上 0.098 ns 的采样间隔来自补零，扫频带宽的倒数为 0.5 ns。

## 4　校准单端口测量

```sh
node cli.mjs osl examples/osl-raw.s1p examples/osl-open.s1p examples/osl-short.s1p examples/osl-load.s1p > corrected.s1p
```

将结果与 [antenna.s1p](../examples/antenna.s1p) 叠加。校准样例假定三个理想标准，测量值包含方向性、源匹配和反射跟踪误差。对于带偏移延迟、寄生电容或电感的校准件，需要采用相应标准定义。

## 5　把设计交给另一个求解器

在「滤波器设计」选择固定 ESR 并生成响应。导出的 SVG 标注元件，CSV 记录节点和损耗。网表包含一个 2 V 交流源、50 Ω 源阻抗和 50 Ω 负载。示例使用空目录运行仿真，ngspice 会写入 `wavebench-ac.dat`。

```sh
node cli.mjs spice bandpass 3 2.45e9 600e6 50 90 250 > model.cir
ngspice -b model.cir
node cli.mjs filter-esr bandpass 3 2.45e9 600e6 50 90 250 > model.s2p
```

返回固定 Q 模型，考察器件偏差。频率扫点保持不变，每次抽样对同一个元件使用相同偏差。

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
