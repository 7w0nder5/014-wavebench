# 验证记录

[实验手册](lab.md) · [计算方法](methods.md) · [源码](../src)

下列数字来自软件对照与合成实验。外部样例包含公开测量文件，项目未采集新的仪器数据。

## 独立数值计算

| 检查 | 规模 | 最大绝对差 |
| --- | --- | --- |
| Touchstone → 复数 S | 18 个文件，5,813 个矩阵元素 | 4.10 × 10⁻¹⁶ |
| 换算至 75 Ω | 可稳定转为阻抗矩阵的外部示例 | 6.03 × 10⁻¹³ |
| 左右夹具去嵌与 scikit-rf 逆网络对照 | 501 个频点 | 9.55 × 10⁻¹⁶ |
| 理想 OSL 与 scikit-rf 三项误差模型对照 | 501 个频点 | 1.34 × 10⁻¹⁵ |
| 匹配网络与独立阻抗递推对照 | 501 个频点 | 7.79 × 10⁻¹⁶ |
| S11 与 ngspice 41 对照 | 27 个电路，13,527 个频点 | 7.11 × 10⁻¹³ |
| S21 与 ngspice 41 对照 | 同上 | 6.02 × 10⁻¹³ |

[scikit-rf 与 NumPy 结果](../validation/reference.json) · [ngspice 分电路结果](../validation/spice.json)

外部数据来自 [scikit-rf](https://github.com/scikit-rf/scikit-rf/tree/master/skrf/data) 2.3.0 的随包文件。脚本读取本地安装包，无须将外部数据复制到仓库。18 个文件中含理想网络和测量示例。环槽天线 `ring slot measured.s1p` 的 101 个点中，S11 最低点为约 85.85 GHz、−23.12 dB。电感 `ind.s2p` 的 10 个点中，最低点为 1 GHz、−23.70 dB。这些值描述离散采样点。

ngspice 对照使用 50 Ω、2.45 GHz、600 MHz 带宽、Q_L = 90、Q_C = 250。低通和高通忽略带宽。逐阶检查 1 至 9 阶，采用固定 ESR。读取交流复电压后按 S11 = V(in) − 1、S21 = V(out) 计算。本检查核对网表和网络求解器的一致性，二者共用元件值。另有无损网络测试直接对照 Butterworth 解析幅频公式，独立检查元件变换。

## 在本地复现

常规测试只需要 Node.js 22+。数值对照额外使用 Python 3.12、[固定版本依赖](../validation/requirements.txt) 和独立安装的 [ngspice](https://ngspice.sourceforge.io/)。复现时使用单独的 Python 虚拟环境。

```sh
node --test
node tools/soak.mjs --batches 12
python -m pip install -r validation/requirements.txt
python validation/reference.py
python validation/inductor.py
python validation/spice.py /path/to/ngspice
```

Windows 下给最后一个命令传入 ngspice 控制台程序的完整路径。下列界面测试要求明确指定 Microsoft Edge。它们创建临时浏览器上下文，不使用个人配置。

```powershell
python validation/browser.py "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
python validation/large.py "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
```

Edge 159.0.4402.72 回归覆盖 320、390、768、1,024、1,366 像素宽度及 1,440 像素初始视图。测试检查中英文切换、六种模型、文件导入、校准和去嵌、撤销、频标、七种下载以及运行期间没有发出网络请求。

[大文件测试记录](../validation/large.json) 使用每份 100,001 个频点的合成数据。计时包含本机无头浏览器和自动化操作。频标更新只统计 30 次同步事件处理，不含屏幕合成或刷新，不代表帧率或其他机器的性能。

## 长时间验证

Node.js 24.22.0 于 2026-12-20 完成 7,200.14 秒的数值内核长测。累计运行 28,195 批、338,340 组扫频、54,592,680 个频点，进行了 531,644,031 次复系数比较。按批采样的进程驻留内存峰值为 184.34 MiB。

| 往返路径 | 最大复数绝对差 |
| --- | --- |
| 夹具级联后去嵌 | 5.44 × 10⁻¹⁵ |
| 参考面移出再移回 | 4.00 × 10⁻¹⁶ |
| 参考阻抗变换后还原 | 3.35 × 10⁻¹⁵ |

[原始结果](../validation/soak.json) · [每 1,200 批的进度记录](../validation/progress.jsonl) · [验证脚本](../tools/soak.mjs)

```sh
node tools/soak.mjs --seconds 7200
node tools/soak.mjs --batches 28195
```

固定种子 14071，每批生成 12 组独立网络参数，包含单端口、非互易网络和传输零点。每组检查去嵌、参考阻抗往返变换与参考面往返移动三条路径，逐项比较复系数，绝对差达到 10⁻⁸ 即停止。每批起点间隔至少约 250 ms，单线程运行，便于同机继续操作。可按结果中的批次数使用 `--batches` 重放同一序列。

两条命令任选一条。按批次重放不限制速度。长测只覆盖上述三个数值路径，浏览器交互与其余算法的验证分别列在前文。

## 离线发行包

运行 `python tools/package.py out`，脚本会在 out 目录创建一个新 ZIP 并逐项核对内容。解压到独立目录后，可以在浏览器测试命令后追加 `--offline` 和该目录路径来验证发行包。
