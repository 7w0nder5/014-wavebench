# WaveBench · RF network measurements · 014

**Can three standards fit perfectly and still give a poor calibration?** On identical synthetic readings, replace ideal open, short and load definitions with frequency-dependent models. Both three-standard fits have near-zero residuals. The independent check RMS falls from **0.19219** to **0.000741**.

**[Try the calibration ↗](https://7w0nder5.github.io/014-wavebench/?lang=en#kit) · [Fixture removal](https://7w0nder5.github.io/014-wavebench/?lang=en#fixture)** · [Uncertainty](https://7w0nder5.github.io/014-wavebench/?lang=en#uncertainty) · [Repeated sweeps](https://7w0nder5.github.io/014-wavebench/?lang=en#repeat) · [Separate two echoes](https://7w0nder5.github.io/014-wavebench/?lang=en#cable) · [中文](README.md) · [Methods](docs/methods.md) · [Verification](docs/validation.md)

Download the [offline ZIP](https://github.com/7w0nder5/014-wavebench/releases/latest) and open `WaveBench.html`, or open [docs/index.html](docs/index.html) from a downloaded checkout. Press **EN**. Everything runs locally, including the eight models across nine labs.

Choose **Nonideal standards** and switch between **Ideal three**, **Defined three** and **Defined four**. Click the frequency of the peak check error. Choose **Apply and propagate** to see the effect of each input. The default Gaussian model assumes independent sources and independent I/Q. Import a covariance matrix for correlated inputs.

[![Calibrated S11, nonlinear draws and variance budget](docs/standards-uncertainty.png)](https://7w0nder5.github.io/014-wavebench/?lang=en#kit)

**[Reproduce the simulation](tests/check-standard.test.mjs)** · `node --test tests/check-standard.test.mjs`

Compare three fits against the same held-out standard. A fourth fitting standard raises the fitting residual while reducing the independent error.

- Pair each reading with a complex S11 definition. Fit 3–8 standards and reserve up to 4 for checks. Inspect leave-one-out errors, export the kit and reuse it on aligned one-port sweeps. The [validation script](validation/standards.py) replays a 500–750 GHz public four-standard example and checks the solver against scikit-rf.
- Choose **Filter with fixtures → De-embed**. Insertion loss at 2.45 GHz falls from 2.63 to 1.07 dB. The dashed trace preserves the original sweep.

- Propagate a full real/imaginary covariance through both fixture inverses. Inspect each 95% error ellipse, signed cross terms and the output correlation matrix. Check the linearization against seeded nonlinear draws.
- Load 3–64 repeated sweeps, estimate the covariance of the complex mean at each frequency, and resample entire sweeps to retain frequency dependence. In the synthetic demo, 1,930 out of 4,096 resampled means meet both limits at all 55 points. Locate the limiting channel and frequency, then see which omissions change the decision. With 3–8 sweeps the exact option enumerates every resampling count vector and accounts for all permutations. This measures sensitivity to those observations. It cannot predict manufacturing yield.
- Check sampled band limits, read group delay, compare traces and inspect passivity.
- Design L networks with E12 values and finite Q. Compare worst reflection and minimum delivered power over a discrete tolerance grid.
- Locate up to eight returns on a uniform grid. Select P2 on the two-echo cable and press **Keep gate** to isolate the weaker reflection. Export a time trace or the gated one-port sweep.
- Correct one-port sweeps using measurements of three ideal standards. Remove measured fixtures on an identical grid. Inspect noise gain, shift reference planes and change a common real reference.
- Generate lowpass, highpass and bandpass Butterworth ladders. Estimate half-power bandwidth and loaded Q. Export a diagram, BOM and a fixed-ESR ngspice deck. Run reproducible tolerance trials.
- [Fit an inductor π network](https://7w0nder5.github.io/014-wavebench/?lang=en#coil) to a low-frequency interval. Compare its unseen-band error with a two-element RL model.

![Ladder circuit and tolerance experiment](docs/circuit.png)

In the [web app](https://7w0nder5.github.io/014-wavebench/?lang=en), press `/` or select the search icon. Search in English or Chinese, then use the arrow keys and `Enter`. Switching views keeps your data. Built-in examples open in a separate tab.

## Keep one standard out of the fit

Keep the check device out of the fit and compare its error with the residual on the three standards. Add the offset short, then compare the worst frequency with 2.45 GHz. Hold the readings fixed across definitions.

[Standards](examples/kit/standards.json) · [Complex QR](src/oneport.mjs) · [Calibration tests](tests/oneport.test.mjs) · [Validation](docs/validation.md)

## What changes if the fixtures are uncertain?

At 2.45 GHz, use complex RMS errors of 0.001 for the raw measurement and 0.0007 for each fixture. With uncorrelated errors the predicted S21 RMS is 0.001659. Change I/Q correlation to 0.60 and cross-network correlation to 0.45 and it drops to 0.001306. These are illustrative assumptions. The [method notes](docs/methods.md) describe the full covariance format, degeneracy checks and near-null limits.

[![Complex S21 deviation and a linear Gaussian prediction](docs/uncertainty.png)](https://7w0nder5.github.io/014-wavebench/?lang=en#uncertainty)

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
node cli.mjs kit-report examples/kit/standards.json > checks.json
node cli.mjs kit-apply examples/kit/dut-measured.s1p examples/kit/standards.json > calibrated.s1p
node cli.mjs kit-uncertainty examples/kit/dut-measured.s1p 2.45e9 examples/kit/standards.json examples/kit-uncertainty.json
node cli.mjs gate examples/cable.s1p keep 7e-9 6e-9 > near.s1p
node cli.mjs noise examples/fixture-raw.s2p examples/fixture-left.s2p examples/fixture-right.s2p > noise.json
node cli.mjs match examples/antenna.s1p 2.45e9 5 60 0.05 1 > matched.s1p
node cli.mjs --help
node --test
```

In a shell that expands file globs, reproduce the whole-sweep bootstrap with `node cli.mjs bootstrap 2.35e9 2.55e9 -10 -1.15 4096 14 examples/repeat/*.s2p`. PowerShell instructions are in the [lab notes](docs/metrology.md).

When nearby acquisitions may share a disturbance, compare the baseline with `node cli.mjs bootstrap-block 2.35e9 2.55e9 -10 -1.15 4096 14 3 examples/repeat/*.s2p`. The last number gives the length of each circular block. Preserve acquisition order. For the synthetic example, length three gives 1,820 passing resamples with the same nominal margin. This is an order-sensitivity check. The mean covariance and error ellipses still assume independent repeats.

Exit 1 means sampled limits failed. Exit 2 means invalid input or a computation error. JSON reports can include input filenames. Review before sharing.

The project ships synthetic sweeps and separate reproduction scripts for public scikit-rf data. The 36-circuit ngspice comparison checks the fixed-ESR model. Hardware and calibration-kit accuracy remain untested.


---

[Project index](https://github.com/7w0nder5)　·　[CI runs](https://github.com/7w0nder5/014-wavebench/actions)
