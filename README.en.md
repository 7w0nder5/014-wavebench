# WaveBench · 014

**How much insertion loss comes from the test fixtures?** The synthetic bandpass example reads 2.63 dB at 2.45 GHz. Remove both fixtures and the filter contributes 1.07 dB. Drag the shared marker across the frequency plot and Smith chart to see where the difference changes.

**[Open WaveBench ↗](https://7w0nder5.github.io/014-wavebench/#fixture)** · [Separate two echoes](https://7w0nder5.github.io/014-wavebench/#cable) · [中文](README.md) · [Methods](docs/methods.md) · [Verification](docs/validation.md)

Download the [offline ZIP](https://github.com/7w0nder5/014-wavebench/releases/latest) and open `WaveBench.html`, or open [docs/index.html](docs/index.html) from a downloaded checkout. Press **EN**. Everything runs locally, including the six models. Choose **Filter with fixtures → De-embed**. The dashed trace preserves the original sweep.

- Check sampled band limits, read group delay, compare traces and inspect passivity.
- Design L networks with E12 values and finite Q. Compare worst reflection and minimum delivered power over a discrete tolerance grid.
- Locate up to eight returns on a uniform grid. Select P2 on the two-echo cable and press **Keep gate** to isolate the weaker reflection. Export a time trace or the gated one-port sweep.
- Correct one-port sweeps using measurements of three ideal standards. Remove measured fixtures on an identical grid. Inspect noise gain, shift reference planes and change a common real reference.
- Generate lowpass, highpass and bandpass Butterworth ladders. Estimate half-power bandwidth and loaded Q. Export a diagram, BOM and a fixed-ESR ngspice deck. Run reproducible tolerance trials.
- [Fit an inductor π network](https://7w0nder5.github.io/014-wavebench/#coil) to a low-frequency interval. Compare its unseen-band error with a two-element RL model.

![Ladder circuit and tolerance experiment](docs/circuit.png)

## Command line

Node.js 22 or later. No npm packages to install. Frequencies in Hz, times in seconds, tolerances as fractions.

```sh
node cli.mjs check examples/filter.s2p 2.35e9 2.55e9 -10 -2
node cli.mjs echo examples/cable.s1p S11 0.66
node cli.mjs trace examples/cable.s1p S11 0.66 > trace.csv
node cli.mjs gate examples/cable.s1p keep 7e-9 6e-9 > near.s1p
node cli.mjs noise examples/fixture-raw.s2p examples/fixture-left.s2p examples/fixture-right.s2p > noise.json
node cli.mjs match examples/antenna.s1p 2.45e9 5 60 0.05 1 > matched.s1p
node cli.mjs --help
node --test
```

Exit 1 means sampled limits failed. Exit 2 means invalid input or a computation error. JSON reports can include input filenames. Review before sharing.

The project ships synthetic sweeps and separate reproduction scripts for public scikit-rf data. The 36-circuit ngspice comparison checks the fixed-ESR model. Hardware and calibration-kit accuracy remain untested.
