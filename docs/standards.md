# 三个标准都拟合得准，为什么还要第四个？

[打开实验](https://7w0nder5.github.io/014-wavebench/#kit) · [实验手册](lab.md) · [数学推导](methods.md) · [数值记录](../validation/standards.json)

单端口校准在每个频点求三个复数系数。三件标准刚好提供三个复数方程。即使开路件的定义漏掉了偏移延迟，只要方程仍然可解，拟合残差也能接近零。独立核查件可以暴露这类问题。

## 用同一组读数做三次实验

在「非理想标准件」中切换三个按钮。被测件和核查件的读数固定，核查件始终不参与求解。先读右侧的全带 RMS，再点最差频率，查看这个频点的条件数和方程残差。

| 设置 | 参与拟合的定义 | 核查 RMS | 被测件相对已知仿真真值的 RMS |
| --- | --- | ---: | ---: |
| 理想三件 | +1、−1、0 | 0.192187 | 0.261178 |
| 建模三件 | 含寄生参数的开路、短路、负载 | 0.000741 | 0.000778 |
| 建模四件 | 再加一只偏移短路件 | 0.000527 | 0.000561 |

RMS 采用线性反射系数之差，计算为 √mean(|Γ校正 − Γ定义|²)。有多件核查件时右侧 RMS 包含所有核查件的所有采样点。图中每个频点取同组最大绝对误差，切换设置时纵轴自动调整。仿真中可以将校正后的 S1P 与 [antenna.s1p](../examples/antenna.s1p) 叠加。实际器件通常没有这份真值。

展开「标准件核查与逐件留一」。有至少四个拟合件时，依次去掉一件，用其余拟合件重新校准，再预测被去掉的那件。若任一频点的子集无法求解，该行的留一 RMS 整体留空，并记录首个失败频点。三件拟合和没有独立核查件是两种不同情况，分别影响留一结果和核查结果。

![四件拟合与一件独立核查的逐行诊断](standards-table.png)

## 载入自己的数据

1. 在「标准件校准」点「打开被测件」，选未校准的单端口扫频。用示例练习时打开 [dut-measured.s1p](../examples/kit/dut-measured.s1p)。
2. 点「编辑配对」。每行左侧放该标准的仪器读数，右侧放它在目标参考面上的已知复数 S11。使用同一公共实参考阻抗和逐点完全相同的频率。定义可由校准证书、已验证的模型或另一次有依据的测量得到。文件名不参与配对。
3. 选择 3–8 件「拟合」和 0–4 件「仅核查」。[示例文件夹](../examples/kit) 中每件的 `-measured.s1p` 和 `-defined.s1p` 配成一行，`verify` 仅核查。也可以直接导入 [standards.json](../examples/kit/standards.json)。单文件上限为 24 MiB，总行数乘频点数不能超过 120,000。
4. 点「计算校准」。检查「校正误差」「三项误差系数」「条件数」。点击某行最差频点可以定位。条件数大表示小扰动可能被放大，条件数小也无法排除标准件定义偏差。
5. 「校正后 S1P」只下载结果。「应用到被测件」保留原始虚线，可撤销。「校准并分析不确定度」会把原始读数及参与拟合的配对一并交给计算器。单独重新打开已校正的 S1P 会丢失这组输入。
6. 「校准组 JSON」保留所有标准件的文件名、原始读数和定义，不含被测件，导入后重新求解。「报告 JSON」记录诊断和逐频系数。「逐点 CSV」给出误差系数、条件数、方程残差和每行的绝对反射误差。分享前检查文件名和数据内容。

不要重复使用同一条仪器读数充当核查件。程序会拒绝逐点相同的读数，以及拟合组中逐点相同的定义。它无法识别复制后略加扰动的重复测量，也无法判断连接器是否重新插拔。复用前应核对参考面、仪器设置、线缆和温度，并重新测量独立核查件。

## 在 2.45 GHz 找主要误差源

选择「建模四件」，把频标设为 2450 MHz，点击「校准并分析不确定度」。默认被测件读数、每件标准读数和每件标准定义的复数 RMS 分别为 0.00035、0.00035、0.0005。每个实虚分量的标准差为对应 RMS / √2。输入和分量默认相互独立。这些数值仅用于演示，使用自己的数据时应替换为有依据的估计。

![校准后三类误差和非线性样本云](standards-uncertainty.png)

默认 4,096 次抽样、种子 14。每次同时扰动被测件、拟合件读数和定义，重算校准再求被测件响应。线性预测 RMS 约 0.0005992。该值描述当前频点对假设误差的敏感性。表格第一节的 0.000561 是整条仿真曲线相对已知真值的实际偏差，两者的统计对象不同。

展开「逐项误差增益与方差」。误差增益描述单位复数 RMS 扰动对结果的局部影响。默认参数下该点被测件读数的增益约 1.32，短路件读数约 0.505，开路件读数约 0.078。实际贡献还取决于每项输入的方差。

![被测件、四项标准读数和四项定义逐项对照](standards-budget.png)

共用接收机漂移或标准件相关误差需要完整协方差。先导出协方差，保持 `units` 为 `linear-ri` 和 `basis` 的确切顺序。输入依次为 `measured`、所有拟合读数、所有拟合定义，每项先实部后虚部。例如第 1 行读数使用 `standard1.S11.re` 和 `standard1.S11.im`，定义使用 `definition1.S11.re` 和 `definition1.S11.im`。编号从表格第一行的 1 开始，跳过核查行并保留其余原行号。四件拟合对应 18 × 18 的实对称半正定矩阵。逐项方差只用各自的 2 × 2 对角块，所有输入间的协方差贡献合并为带符号交叉项。

普通扫频使用同一输入协方差逐频计算，无法由此得到跨频联合置信带。若先载入同网格的单端口[重复扫频](metrology.md)，再校准其均值，均值的协方差按频点加入被测件块。附加误差默认为零，避免重复计入。校准后的非线性区间依赖模型假设，接近奇异点时要检查拒绝次数和线性预测偏差。

## 命令行复现

在仓库根目录运行，频率单位为 Hz。输出路径使用新文件。可直接使用示例校准组。

```sh
node cli.mjs kit-report examples/kit/standards.json > report.json
node cli.mjs kit-csv examples/kit/standards.json > coefficients.csv
node cli.mjs kit-apply examples/kit/dut-measured.s1p examples/kit/standards.json > calibrated.s1p
node cli.mjs kit-uncertainty examples/kit/dut-measured.s1p 2450000000 examples/kit/standards.json examples/kit-uncertainty.json > point.json
```

也可以先进入示例目录重建校准组。每行参数顺序固定为用途、仪器读数、已知定义。下面的命令在 PowerShell 和 POSIX shell 中均为一行。

```sh
cd examples/kit
node ../../cli.mjs kit-pack fit open-measured.s1p open-defined.s1p fit short-measured.s1p short-defined.s1p fit load-measured.s1p load-defined.s1p fit delay-measured.s1p delay-defined.s1p check verify-measured.s1p verify-defined.s1p > rebuilt.json
```

## 公开数据回放

[scikit-rf 随包数据](https://github.com/scikit-rf/scikit-rf/blob/master/skrf/data/__init__.py)中的 `one_port.cal` 含 500–750 GHz、201 个频点的四组标准。下表每次用三件拟合，剩余一件核查。脚本核对固定版本和资源摘要后读取，仓库没有收录这份原始文件。

| 留出的标准 | RMS | 峰值 | 峰值频率 |
| --- | ---: | ---: | ---: |
| 短路 | 0.25201 | 0.34836 | 500 GHz |
| 132 μm 偏移短路 | 0.20139 | 0.31775 | 738.75 GHz |
| 85 μm 偏移短路 | 0.13413 | 0.21949 | 738.75 GHz |
| 负载 | 0.09089 | 0.16303 | 500 GHz |

在仓库根目录用独立 Python 环境运行下列命令。`public-case` 应为新目录，导出过程会保护已有的同名文件。

```sh
python -m pip install -r validation/requirements.txt
python validation/standards.py --export-public public-case
node cli.mjs kit-report public-case/public-kit.json > public-report.json
```

在页面打开导出的 `public-load.s1p`，再导入 `public-kit.json`。此处被测件位置复用了留出的负载读数，只用于重放最后一行。该负载的定义为零反射，dB 比值与相位误差不适用。核查差异反映给定数据和模型的一致性，不能据此把偏差归因于某一件标准或推断仪器的绝对精度。

![公开数据中三件拟合，留出负载，定位到 500 GHz](standards-public.png)

## 仿真定义

[示例生成器](../src/kit-demo.mjs) 使用 50 Ω、1.55–3.35 GHz、501 点。开路件为 55 fF、单程延迟 11 ps、往返损耗 0.045 dB。短路件为 35 mΩ 串联 28 pH，单程 9 ps，往返 0.032 dB。匹配负载为 50.3 Ω 串联 65 pH。第四件是单程 57 ps、往返 0.12 dB 的偏移短路。核查件为 30 Ω 串联 2.8 nH。

令 ω = 2πf。方向性、源匹配和反射跟踪分别取 0.035 exp(−jω·0.13 ns)、0.095 exp(+jω·0.032 ns)、0.82 exp(−jω·0.31 ns)。每条仪器读数叠加复数 RMS 为 0.00035 的独立高斯噪声，固定种子 14023。所有参数均为教学设定，项目没有自行采集硬件数据。
