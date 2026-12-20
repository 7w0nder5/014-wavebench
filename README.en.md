# WaveBench · 014

**How much insertion loss comes from the test fixtures?** The synthetic bandpass example reads 2.63 dB at 2.45 GHz. Remove both fixtures and the filter contributes 1.07 dB. Drag the shared marker across the frequency plot and Smith chart to see where the difference changes.

**[Open WaveBench ↗](https://7w0nder5.github.io/014-wavebench/#fixture)** · [Uncertainty](https://7w0nder5.github.io/014-wavebench/#uncertainty) · [Repeated sweeps](https://7w0nder5.github.io/014-wavebench/#repeat) · [Separate two echoes](https://7w0nder5.github.io/014-wavebench/#cable) · [中文](README.md) · [Methods](docs/methods.md) · [Verification](docs/validation.md)

Download the [offline ZIP](https://github.com/7w0nder5/014-wavebench/releases/latest) and open `WaveBench.html`, or open [docs/index.html](docs/index.html) from a downloaded checkout. Press **EN**. Everything runs locally, including the seven models. Choose **Filter with fixtures → De-embed**. The dashed trace preserves the original sweep.

- Propagate a full real/imaginary covariance through both fixture inverses. Inspect each 95% error ellipse, signed cross terms and the output correlation matrix. Check the linearization against seeded nonlinear draws.
- Load 3–64 repeated sweeps, estimate the covariance of the complex mean at each frequency, and resample entire sweeps to retain frequency dependence. In the synthetic demo, 1,930 out of 4,096 resampled means meet both limits at all 55 points. Locate the limiting channel and frequency, then see which omissions change the decision. With 3–8 sweeps the exact option enumerates every resampling count vector and accounts for all permutations. This measures sensitivity to those observations. It cannot predict manufacturing yield.
- Check sampled band limits, read group delay, compare traces and inspect passivity.
- Design L networks with E12 values and finite Q. Compare worst reflection and minimum delivered power over a discrete tolerance grid.
- Locate up to eight returns on a uniform grid. Select P2 on the two-echo cable and press **Keep gate** to isolate the weaker reflection. Export a time trace or the gated one-port sweep.
- Correct one-port sweeps using measurements of three ideal standards. Remove measured fixtures on an identical grid. Inspect noise gain, shift reference planes and change a common real reference.
- Generate lowpass, highpass and bandpass Butterworth ladders. Estimate half-power bandwidth and loaded Q. Export a diagram, BOM and a fixed-ESR ngspice deck. Run reproducible tolerance trials.
- [Fit an inductor π network](https://7w0nder5.github.io/014-wavebench/#coil) to a low-frequency interval. Compare its unseen-band error with a two-element RL model.

![Ladder circuit and tolerance experiment](docs/circuit.png)

## What changes if the fixtures are uncertain?

At 2.45 GHz, use complex RMS errors of 0.001 for the raw measurement and 0.0007 for each fixture. With uncorrelated errors the predicted S21 RMS is 0.001659. Change I/Q correlation to 0.60 and cross-network correlation to 0.45 and it drops to 0.001306. These are illustrative assumptions. The [method notes](docs/methods.md) describe the full covariance format, degeneracy checks and near-null limits.

[![Complex S21 deviation and a linear Gaussian prediction](docs/uncertainty.png)](https://7w0nder5.github.io/014-wavebench/#uncertainty)

An independent one-hour NumPy and scikit-rf study made 94,679,040 joint draws across five scenarios. With the first four input models the observed coverage ranged from 94.992% to 95.011%. Multiplying the input RMS by 60 at the higher-gain frequency lowered coverage to 94.671–94.748%. [Reproduction script](validation/uncertainty_study.py) · [Numerical record](validation/uncertainty-study.json)

![Simulated coverage of 95% error ellipses](docs/coverage.svg)

## Command line

Node.js 22 or later. No npm packages to install. Frequencies in Hz, times in seconds, tolerances as fractions.

```sh
node cli.mjs uncertainty examples/fixture-raw.s2p 2.45e9 examples/uncertainty.json examples/fixture-left.s2p examples/fixture-right.s2p > point.json
node cli.mjs uncertainty-csv examples/filter.s2p examples/uncertainty-direct.json > uncertainty.csv
node cli.mjs check examples/filter.s2p 2.35e9 2.55e9 -10 -2
node cli.mjs echo examples/cable.s1p S11 0.66
node cli.mjs trace examples/cable.s1p S11 0.66 > trace.csv
node cli.mjs gate examples/cable.s1p keep 7e-9 6e-9 > near.s1p
node cli.mjs noise examples/fixture-raw.s2p examples/fixture-left.s2p examples/fixture-right.s2p > noise.json
node cli.mjs match examples/antenna.s1p 2.45e9 5 60 0.05 1 > matched.s1p
node cli.mjs --help
node --test
```

In a shell that expands file globs, reproduce the whole-sweep bootstrap with `node cli.mjs bootstrap 2.35e9 2.55e9 -10 -1.15 4096 14 examples/repeat/*.s2p`. PowerShell instructions are in the [lab notes](docs/metrology.md).

Exit 1 means sampled limits failed. Exit 2 means invalid input or a computation error. JSON reports can include input filenames. Review before sharing.

The project ships synthetic sweeps and separate reproduction scripts for public scikit-rf data. The 36-circuit ngspice comparison checks the fixed-ESR model. Hardware and calibration-kit accuracy remain untested.
