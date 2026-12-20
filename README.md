# WaveBench · 014

**滤波器的插损有多少来自夹具？** 在 2.45 GHz 的仿真示例中，仪器端看到 2.63 dB。移除两端夹具后，滤波器本身的插损为 1.07 dB。打开实验台，试着找出这两条曲线的差别。

**[打开在线实验台 ↗](https://7w0nder5.github.io/014-wavebench/#fixture)** · [English](README.en.md) · [实验手册](docs/lab.md) · [计算方法与边界](docs/methods.md) · [独立验证](docs/validation.md)

![WaveBench 的频率响应与史密斯圆图共用一个频标](docs/dashboard.png)

## 第一次使用

从 [Releases](https://github.com/7w0nder5/014-wavebench/releases/latest) 下载离线包，解压并打开 `WaveBench.html`。也可以下载源码，双击 [docs/index.html](docs/index.html)。单文件应用包含全部界面代码和六个仿真示例，离线使用无需安装依赖。界面支持中文和英文。

1. 选择 **载入示例 → 带夹具的滤波器**，观察 2450 MHz 的 S21。
2. 点击 **移除夹具**。实线是去嵌结果，虚线是原始数据。点击曲线或移动滑块，在同一频点读取阻抗与驻波比。
3. 拖入自己的 `.s1p`、`.s2p` 或受支持的 `.ts` 文件。导出 Touchstone、逐点 CSV 或记录处理步骤的 JSON。数据只在本地处理，分享 JSON 前请检查文件名。

## 六个实验

| 场景 | 可以验证什么 |
| --- | --- |
| 频带检查 | 对实际采样点同时检查 S11 和 S21，找出最小裕量与连续超限区间，检查最大奇异值。 |
| 阻抗匹配 | 利用单端口数据求理想 L 型网络，再用 E12 元件、有限 Q 和容差组合比较带内最差反射、负载功率。 |
| 时域回波 | 对等间隔扫频做复带通逆变换，区分反射往返和传输单程，按速度因子估算位置。 |
| 校准与去嵌 | 执行理想开路、短路、匹配负载校准，移除已知夹具，移动参考面，修改公共实参考阻抗。 |
| 滤波器设计 | 综合 1–9 阶 Butterworth 低通、高通、带通原型。生成原理图、元件表和固定 ESR 的 ngspice 网表，抽样检查容差。 |
| [电感建模](https://7w0nder5.github.io/014-wavebench/#coil) | 从双端口数据提取串联电阻、电感和三项寄生电容。用未参与拟合的高频段比较 π 模型和串联 RL 模型。 |

## 批量分析

命令行需要 Node.js 22 或更高版本，无运行时依赖。以下命令都在仓库根目录执行。

```sh
node cli.mjs inspect examples/filter.s2p
node cli.mjs check examples/filter.s2p 2.35e9 2.55e9 -10 -2
node cli.mjs deembed examples/fixture-raw.s2p examples/fixture-left.s2p examples/fixture-right.s2p > dut.s2p
node cli.mjs match examples/antenna.s1p 2.45e9 5 60 0.05
node cli.mjs --help
```

频率用 Hz，时间用秒。命令行退出码 0 表示执行成功且检查通过，1 表示有采样点超限，2 表示输入或计算错误。重定向到新路径时请使用 UTF-8 或 ASCII。

## 结果可信到什么程度

- 与 scikit-rf 对照 18 份外部文件，共 2,735 个频点、5,813 个复数。S 参数导入最大绝对差为 4.10 × 10⁻¹⁶。
- 使用 ngspice 41 独立求解 27 个滤波器电路，共 13,527 个频点。固定 ESR 模型下，复数 S11、S21 的最大绝对差分别为 7.11 × 10⁻¹³ 和 6.02 × 10⁻¹³。
- [两小时数值长测](validation/soak.json)覆盖 338,340 组扫频，去嵌、参考面和阻抗往返变换的最大绝对差为 5.44 × 10⁻¹⁵。
- 仓库自带示例全部由模型生成。外部数据来自 scikit-rf 的公开样例。无本项目自行采集的 VNA 实测数据，未验证 PCB、连接器或仪器的实际误差。

[复现数值对照](docs/validation.md) · [源码](src) · [测试](tests)

## 开发

```sh
node --test
node tools/examples.mjs
node tools/build.mjs
```

核心计算在 `src/`，界面在 `web/`。修改源码后重新构建单文件页面。测试会检查版本库中的页面与源码是否一致。
