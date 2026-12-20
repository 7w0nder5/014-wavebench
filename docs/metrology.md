# 量测专题 · 误差椭圆和重复扫频

[打开不确定度实验](https://7w0nder5.github.io/014-wavebench/#uncertainty) · [打开重复扫频](https://7w0nder5.github.io/014-wavebench/#repeat) · [数值验证](validation.md) · [返回项目](../README.md)

## 1　如何读去嵌后的结果

带夹具示例在 2.45 GHz 去嵌后，S21 约为 −1.07 dB。若接收机和两侧夹具的表征都含误差，S21 会落在哪个范围？切到「不确定度」，观察 S21 的复数偏差图。横轴是相对标称值的实部变化，纵轴是虚部变化，两个方向等比例。十字表示标称值。蓝色点为经过完整去嵌的非线性抽样。绿色椭圆来自一阶传播。

![S21 在测量和夹具共同误差下的偏差分布](uncertainty.png)

用下表的参数可以重现示例。这些输入是教学假设，真实实验应根据仪器和重复测量确定。

| 输入 | 示例值 | 定义 |
| --- | ---: | --- |
| 测量 RMS | 0.001 | 仪器端每个复数 S 参数误差的均方根 |
| 左、右夹具 RMS | 各 0.0007 | 每侧夹具各复数项的误差均方根 |
| 实虚相关 | 0.60 | 同一复数项的实部与虚部误差相关系数 |
| 网络间相关 | 0.45 | 不同网络之间相同通道、相同分量的相关系数 |
| 抽样次数 | 8,192 | 每次同时生成全部输入分量 |
| 种子 | 14 | 同一模型重复运行可重现同一组抽样 |

1. 观察 S21。预测复误差 RMS 约为 0.001306。色条展示各来源对复误差方差的贡献，相关性产生的交叉项可以是负值。所列一阶区间依赖高斯假设。
2. 把网络间相关改为 0，重新仿真。比较交叉项和总 RMS。相关性既可能抵消也可能放大误差。
3. 切换 S11。该频点的标称反射很小，幅值与相位的一阶导数对小误差很敏感。页面保留实虚部结果和可定义的抽样幅值分位数，省略不可靠的线性 dB 区间和相位区间。
4. 将频标设为 2939.6 MHz。移动频标立即计算线性结果，重新点击「运行仿真」得到此频点的随机样本。点击相关矩阵的单元格，查看具体两项的相关系数与协方差。
5. 从「单点报告 JSON」取出雅可比矩阵、输入与输出协方差及抽样统计。「全扫频线性结果 CSV」只做线性传播。每个频点独立解释，无法由此推断全带同时满足限值的概率。

![输出矩阵按 S11、S21、S12、S22 的实部与虚部排列](correlation.png)

在「带夹具的滤波器」原始示例上进入此页时，上方主图是仪器端响应，本页使用内置的左右夹具计算 DUT。先点击「移除夹具」再进入，也能让主图和本页都显示 DUT。导入自己的数据时，请先在「校准与去嵌」应用夹具，再进入「不确定度」。直接导入一份已处理的 Touchstone 时，软件只能传播当前文件各项的误差。再次处理网络或只导出并重新载入 DUT 文件，会失去原夹具误差信息。

### 命令行

在仓库根目录运行。频率单位为 Hz，单点命令要求精确命中已有频点。夹具顺序与去嵌命令一致。

```sh
node cli.mjs uncertainty examples/fixture-raw.s2p 2.45e9 examples/uncertainty.json examples/fixture-left.s2p examples/fixture-right.s2p > point.json
node cli.mjs uncertainty-csv examples/fixture-raw.s2p examples/uncertainty.json examples/fixture-left.s2p examples/fixture-right.s2p > sweep.csv
node cli.mjs uncertainty examples/cable.s1p 1e7 examples/uncertainty-ri.json
node cli.mjs uncertainty examples/filter.s2p 2.45e9 examples/uncertainty-direct.json
```

配置分为两种，使用其中一种即可。

- **参数配置**见 [双夹具](../examples/uncertainty.json) 与 [直接测量](../examples/uncertainty-direct.json)。五个必填量为 `receiverRms`、`leftRms`、`rightRms`、`iqCorrelation`、`networkCorrelation`。缺失的夹具对应 RMS 必须为 0。仅有一个网络时网络间相关填 0。两个网络的相关系数区间为 [−1, 1]，三个网络的等相关系数区间为 [−0.5, 1]。RMS 是线性无量纲量，范围为 0 到 1。
- **完整协方差**见 [单端口示例](../examples/uncertainty-ri.json)。单位字段必须是 `"units": "linear-ri"`。点击网页「导出协方差」可获得当前拓扑的 `basis` 和 `covariance` 模板。每行和每列必须严格沿用模板顺序。输入按测量、左夹具、右夹具排列，每个双端口按 S11、S21、S12、S22 排列，每项先实后虚。单端口只占两维。单端口配左夹具是 10 维，双端口配双夹具是 24 维。矩阵必须对称、半正定，零方差变量的整行整列必须为零。

两种配置均可指定无符号 32 位 `seed` 和整数 `trials`，命令行省略时分别使用 14 和 4,096。次数为 0 时只计算线性结果，仿真支持 128 到 131,072 次。配置文件上限 64 KiB。不要把 dB 方差、相位角度或厂商极限值直接填入线性协方差。

## 2　从重复测量估计均值误差

[重复扫频示例](https://7w0nder5.github.io/014-wavebench/#repeat) 包含 12 份仿真数据，每份 61 个频点。每条扫频各自施加共同的增益变化、延迟变化和复数偏移，随后对每个 S 项叠加小扰动。不同扫频用固定种子 14013 生成。生成器在 [repeat.mjs](../src/repeat.mjs)。

![按整条扫频重抽样，比较频带内的最小裕量](repeat.png)

真实使用时，在「重复扫频」一次选择 3–64 份单端口或双端口文件。所有文件的端口数、公共实参考阻抗和每个采样频率必须一致，总频点数上限为 400,004。请保持被测件与校准状态稳定，并确认扫频之间可以视作独立重复。相同文件的多个副本不能提供额外信息。

1. 主图显示复数均值。点击「均值误差椭圆」可将各频点由重复测量估计的均值协方差送入不确定度实验。此时协方差随频率变化。顶部导出按钮可保存均值网络。
2. 在示例中设定 2350–2550 MHz、S11 ≤ −10 dB、S21 ≥ −1.15 dB。55 个采样点中的最小裕量约为 −0.00231 dB。点击定位会跳转到 2352.8 MHz。
3. 选择种子 14 和 4,096 次重抽样。分布的 2.5%、50%、97.5% 分位数分别约为 −0.04990、−0.00181、+0.04427 dB。1,930 次重抽样通过，约占 47.12%。这说明均值的达标判定对这组重复观测较敏感。量产良率、器件总体合格率和仪器准确度均不能从该数值推出。

4. 展开「最小裕量集中在哪」。2.3528 GHz 的 S21 共 4,004 次成为最差位置，其中 2,117 次超限。每次只计一个位置，先按频率从低到高，再按 S11、S21 顺序打破并列。点表格中的频率可以跳转。第二张表只用 2,166 次超限抽样作为分母。完整计数分别在 JSON 的 `worstLocations` 和 `failureLocations` 中。
5. 展开「逐条留一检查」。每次暂时忽略一条扫频，重新计算其余 11 条的均值，再从整个频带找最差裕量。暂时忽略第 1、6、7、9、10、12 份时判定改变。其中第 12 份对应的裕量变化是 +0.01452 dB。可据此决定优先复查的实验记录，不能仅凭此结果剔除不利数据。报告的 `leaveOneOut` 使用从 1 开始的输入顺序。

![重抽样最差位置和逐条留一检查](repeat-detail.png)

### 精确枚举与随机重抽

选择 3–8 份文件时，多出「方法」选项。精确枚举逐一计算每条扫频出现次数的所有组合，再按各自对应的有序抽法数加权。例如三份扫频 A、B、C，抽出 A、A、B 有 3 种排列，抽出 A、B、C 有 6 种排列。按权重累计次数、直方图、分位数和最差位置。选择前 3 份示例文件和上述频带与限值时，通过 23 / 27。8 份文件用 6,435 种组合覆盖 16,777,216 种有序抽法。精确枚举省去了随机抽样波动，仍受原始数据量与独立性限制。

在 PowerShell 中可重放同一组文件。

```powershell
$files = Get-ChildItem -LiteralPath .\examples\repeat -File | Sort-Object Name | Select-Object -ExpandProperty FullName
node cli.mjs mean @files > mean.s2p
node cli.mjs repeat 2.45e9 @files > point-repeat.json
node cli.mjs repeat-csv @files > repeat.csv
node cli.mjs bootstrap 2.35e9 2.55e9 -10 -1.15 4096 14 @files
$firstThree = $files[0..2]
node cli.mjs bootstrap-exact 2.35e9 2.55e9 -10 -1.15 @firstThree
```

在支持通配符展开的 POSIX shell 中，文件列表可写为 `examples/repeat/*.s2p`。单端口的 S21 限值位置用 `-`。随机重抽次数为 128–65,536，扫频份数、检查点数、实际求解次数的乘积最多 3,000 万。精确模式用计数组合数作为实际求解次数。大文件可缩小目标频带。批处理的 JSON 中，`config` 是所选单个频点的均值协方差配置，不能把这一份配置视作所有频率的实测协方差。

## 3　把均值的不确定度传到器件端

[repeat-raw](../examples/repeat-raw) 是将两侧夹具级联到上述 12 份仿真扫频产生的仪器端数据。用这一组文件可以走完整条链路。

1. 在「重复扫频」中一次选择 `examples/repeat-raw` 内 12 个文件。此时页面给出的频带裕量针对**仪器端**。
2. 进入「校准与去嵌」，依次选择 [repeat-left.s2p](../examples/repeat-left.s2p) 和 [repeat-right.s2p](../examples/repeat-right.s2p)，点击「移除夹具」。这里的夹具只有 61 个采样点，必须与本组文件配套。
3. 在「不确定度」选择 2450 MHz，S21 约 −1.07492 dB。默认把夹具视作已知，传播这 12 条扫频均值的逐点协方差，DUT 的 S21 复误差 RMS 约 0.007913。
4. 展开「附加误差」，将左右夹具 RMS 各设为 0.0007，其他项保留 0，重新仿真。总 RMS 约为 0.007978。附加模型与重复性独立，软件在输入端把两个协方差相加，再进行去嵌。附加模型内的相关性只作用于额外误差。共同的校准偏差无法由重复性本身识别。
5. 保存「单点报告 JSON」。其中 `repeats` 是均值与重复性，`additionalConfig` 是附加配置，`config` 是两者合并后的单点模型。重复测量模式下导出的协方差也已经合并，不能再拿它作为附加项输入。

```powershell
$raw = Get-ChildItem -LiteralPath .\examples\repeat-raw -File | Sort-Object Name | Select-Object -ExpandProperty FullName
node cli.mjs repeat-uncertainty 2.45e9 examples/uncertainty-fixtures.json examples/repeat-left.s2p examples/repeat-right.s2p @raw > dut-uncertainty.json
```

命令中的夹具位置用 `-` 表示缺失，附加配置中的对应 RMS 要设为 0。可以用完整协方差指定附加项。这里先取仪器端复数均值，再去嵌。由于反演有非线性，结果与逐条先去嵌再取均值有差别。若要在器件端进行整带重抽样，请先对每条输入分别去嵌，再把这些器件端文件作为一组载入。校准、移动参考面及导出后重新打开文件均不会自动携带原始重复性。

## 4　适用范围

- 误差模型可用于比较不同输入假设。有限样本估计得到的协方差也有不确定性。95% 椭圆表示线性高斯模型下的目标覆盖区域。强非线性或反演失败会改变实际覆盖率。
- 重复性属于 A 类评定的一部分。测量值共同承受的系统偏差、夹具建模错误、温度漂移和标准件溯源仍需另行研究。若相邻扫频存在正时间相关性，直接按独立扫频重抽会有低估不确定度的风险。
- 完整一阶传播、数值退化处理与抽样约定见[计算方法](methods.md)。脚本对照和计时见[独立验证](validation.md)。
