# WaveBench · 014

**滤波器只差 0.0023 dB 就能达标，这个结论稳吗？** 在 12 组模拟扫频上，把每一整条曲线当作一次独立观察，重抽 4,096 次。只有 1,930 次的复数均值在全部 55 个检查点同时达标。打开实验，改变插损限值，观察最差频点和裕量分布如何变化。

**[打开重复扫频实验 ↗](https://7w0nder5.github.io/014-wavebench/#repeat)** · [测量不确定度](https://7w0nder5.github.io/014-wavebench/#uncertainty) · [回波分离](https://7w0nder5.github.io/014-wavebench/#cable) · [English](README.en.md) · [实验手册](docs/lab.md) · [独立验证](docs/validation.md)

[![十二条扫频的复数均值、最小裕量与重抽样分布](docs/repeat.png)](https://7w0nder5.github.io/014-wavebench/#repeat)

把 S21 下限从 −1.15 dB 调到 −1.20 dB，其他参数保持不变，通过次数升至 3,996。展开「逐条留一检查」，改变判定的次数从 6 次降为 0 次。这个实验反映这组模拟观测下判定的敏感性，不能用来估计量产良率。

## 第一次使用

从 [Releases](https://github.com/7w0nder5/014-wavebench/releases/latest) 下载离线包，解压并打开 `WaveBench.html`。也可以下载源码，双击 [docs/index.html](docs/index.html)。单文件应用包含全部界面代码和七个仿真示例，离线使用无需安装依赖。界面支持中文和英文。

1. 选择 **载入示例 → 带夹具的滤波器**，观察 2450 MHz 的 S21。此时总插损为 2.63 dB。
2. 点击 **移除夹具**。插损降至 1.07 dB。实线是去嵌结果，虚线是原始数据。点击曲线或移动滑块，在同一频点读取阻抗与驻波比。
3. 拖入自己的 `.s1p`、`.s2p` 或受支持的 `.ts` 文件。导出 Touchstone、逐点 CSV 或记录处理步骤的 JSON。数据只在本地处理，分享 JSON 前请检查文件名。

![频率响应与史密斯圆图共用一个频标](docs/dashboard.png)

## 八个实验

| 场景 | 可以验证什么 |
| --- | --- |
| [测量不确定度](docs/metrology.md) | 从测量端和夹具的相关误差计算 DUT 的误差椭圆、方差分解及输出相关矩阵。对照非线性抽样，导出完整协方差与雅可比矩阵。 |
| [重复扫频](https://7w0nder5.github.io/014-wavebench/#repeat) | 批量载入 3–64 条扫频，估计复数均值误差，对整条曲线重抽样，追踪最差位置和单次观测的影响。3–8 条可精确枚举。 |
| 频带检查 | 对实际采样点同时检查 S11 和 S21，找出最小裕量与连续超限区间，检查最大奇异值。 |
| 阻抗匹配 | 利用单端口数据求理想 L 型网络，再用 E12 元件、有限 Q 和容差组合比较带内最差反射、负载功率。 |
| 时域回波 | 定位最多 8 个回波，换算单程或往返距离。对单端口数据保留或去除指定时间段，导出复数 S11 与时域 CSV。 |
| 校准与去嵌 | 执行理想开路、短路、匹配负载校准，移除已知夹具，查看测量噪声增益，移动参考面，修改公共实参考阻抗。 |
| 滤波器设计 | 综合 1–9 阶 Butterworth 低通、高通、带通原型。估计半功率带宽和加载 Q，生成原理图、元件表和固定 ESR 的 ngspice 网表，抽样检查容差。 |
| [电感建模](https://7w0nder5.github.io/014-wavebench/#coil) | 从双端口数据提取串联电阻、电感和三项寄生电容。用未参与拟合的高频段比较 π 模型和串联 RL 模型。 |

### 夹具也有误差时

同一只滤波器在 2.45 GHz 的 S21 约为 −1.07 dB。固定输入 RMS，把实虚部相关系数和网络间相关系数从 0 分别改为 0.60 和 0.45，预测的 S21 复误差 RMS 从 0.001659 变为 0.001306。将 12 份带夹具的扫频一起导入，还能把均值协方差和附加夹具误差一起传到器件端。点开「查看输出相关矩阵」，可以读出两个通道的误差如何共同变化。[模型假设和完整操作](docs/metrology.md) · [推导和数值边界](docs/methods.md)

[![2.45 GHz 去嵌后的复数误差与非线性仿真](docs/uncertainty.png)](https://7w0nder5.github.io/014-wavebench/#uncertainty)

## 批量分析

命令行需要 Node.js 22 或更高版本，无运行时依赖。以下命令都在仓库根目录执行。

```sh
node cli.mjs uncertainty examples/fixture-raw.s2p 2.45e9 examples/uncertainty.json examples/fixture-left.s2p examples/fixture-right.s2p
node cli.mjs echo examples/cable.s1p S11 0.66
node cli.mjs gate examples/cable.s1p keep 7e-9 6e-9 > near.s1p
node cli.mjs noise examples/fixture-raw.s2p examples/fixture-left.s2p examples/fixture-right.s2p > noise.json
node cli.mjs inspect examples/filter.s2p
node cli.mjs check examples/filter.s2p 2.35e9 2.55e9 -10 -2
node cli.mjs deembed examples/fixture-raw.s2p examples/fixture-left.s2p examples/fixture-right.s2p > dut.s2p
node cli.mjs match examples/antenna.s1p 2.45e9 5 60 0.05
node cli.mjs --help
```

频率用 Hz，时间用秒。命令行退出码 0 表示执行成功且检查通过，1 表示有采样点超限，2 表示输入或计算错误。重定向到新路径时请使用 UTF-8 或 ASCII。

## 结果可信到什么程度

- [一小时独立仿真](docs/validation.md)覆盖五组工况，共 94,679,040 次联合抽样。前四组四个通道的 95% 误差椭圆覆盖率为 94.992%–95.011%。
- 对照 scikit-rf 独立求解与中心差分，8 × 24 雅可比矩阵的最大元素误差为 2.48 × 10⁻¹⁰。NumPy 复算的 4,096 次重抽样通过数与页面一致，三个裕量分位数的最大差为 2.08 × 10⁻¹⁵ dB。[原始数值](validation/metrology.json)
- 与 scikit-rf 对照 18 份外部文件，共 2,735 个频点、5,813 个复数。S 参数导入最大绝对差为 4.10 × 10⁻¹⁶。
- 使用 ngspice 41 独立求解 36 个滤波器电路，共 18,036 个频点。固定 ESR 模型下，复数 S11、S21 的最大绝对差分别为 7.11 × 10⁻¹³ 和 6.02 × 10⁻¹³。
- 12 组时间门结果对照 NumPy。复数 S11 最大绝对差为 4.24 × 10⁻¹⁶。在本机 100,001 点基准中，四倍补零时域变换中位耗时由 3,505 ms 降至 71.4 ms。[测试条件与原始数据](docs/validation.md)
- [1.0 两小时数值长测](validation/soak.json)覆盖 338,340 组扫频，去嵌、参考面和阻抗往返变换的最大绝对差为 5.44 × 10⁻¹⁵。
- 仓库自带示例全部由模型生成。外部数据来自 scikit-rf 的公开样例。无本项目自行采集的 VNA 实测数据，未验证 PCB、连接器或仪器的实际误差。

[复现数值对照](docs/validation.md) · [源码](src) · [测试](tests)

## 开发

```sh
node --test
node tools/examples.mjs
node tools/build.mjs
```

核心计算在 `src/`，界面在 `web/`。修改源码后重新构建单文件页面。测试会检查版本库中的页面与源码是否一致。
