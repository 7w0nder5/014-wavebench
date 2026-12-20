# WaveBench methods and limits

[中文实验手册](lab.md) · [Validation](validation.md)

## File contract

The reader implements a subset of the [IBIS Touchstone 2.0 specification](https://ibis.org/touchstone_ver2.0/touchstone_ver2_0.pdf). S-parameters use a **common, positive real reference impedance**. Use `.s1p` or `.s2p` for v1. In v2 the port count is explicit and `.ts` is accepted as well. File size is capped at 24 MiB and a network contains 1–100,001 increasing, nonnegative frequencies up to 10 PHz. The highest accepted S magnitude is 10⁹.

- Data order in memory is S11, S21, S12, S22. A v2 two-port file must specify `21_12` or `12_21`. Explicitly reversed columns are reordered on input.
- Use a single option line, frequency units Hz through GHz, and RI, MA or DB. Angles are degrees. The format defaults after `#` are GHz, S, MA and 50 Ω. Option tokens follow the specification's case rules.
- One frequency record can span lines at complex-pair boundaries. Multiple records on a single line are unsupported. The v2 subset requires full matrices, port and frequency counts, network data and an end marker. Optional reference values must be on the keyword line.
- No noise data, mixed-mode data, triangular matrices or unequal/complex references. Ordinary comments are ignored. A `! Port Impedance` annotation is checked against the selected reference. Confirm reference planes and any vendor extensions before import.
- Every numeric export uses Hz and real/imaginary pairs or labeled columns. A CSV blank denotes an undefined quantity. Missing values become null in JSON. No smoothing or automatic frequency resampling is applied.

## What the plots mean

A marker snaps to one sample, with ties going to the lower frequency. The frequency plot connects the recorded points. The Smith chart draws the complex reflection coefficient Γ with normalized resistance and reactance circles. The other port is terminated at its reference impedance. An imported comparison is for visual inspection on the original frequency axis. It does not affect calculations.

- Impedance is `Z₀(1 + Γ)/(1 − Γ)`. A near-open with `|1 − Γ| < 10⁻¹²` has no finite displayed impedance. VSWR uses `(1 + |Γ|)/(1 − |Γ|)` for passive loads with |Γ| < 1.
- Levels use `20 log₁₀|S|`, floored at −300 dB. The default graph clips very deep nulls. The phase plot uses principal angles. Phase differences wrap to [−180°, 180°). The marker and same-frequency overlay differences follow the active magnitude, phase or delay mode. Group delay is the negative derivative of phase with respect to angular frequency. For neighboring samples use the principal angle of the product of the new value with the complex conjugate of the previous one. The interior estimate weights each interval slope by the opposite interval length. Edges use one side. Nulls below 10⁻¹⁰ and half-turn ties invalidate the adjacent intervals. Larger phase steps alias. A finer sweep may be necessary.
- The largest singular value is the square root of the larger eigenvalue of SᴴS. Values above 1 + 10⁻⁶ are flagged. The reciprocity diagnostic is |S21 − S12|. A warning alone does not identify the physical cause.
- Joint margin in dB is the smaller of the S11 upper-limit margin and the S21 lower-limit margin. One-port checks omit S21. The exact requested band must be inside the sweep and contain at least one point. Only measured or modeled samples in the band are evaluated. No guarantee applies between points.

## Calibration, plane changes and fixture removal

Open, short and load are ideal Γ = +1, −1 and 0. Per frequency, solve `m = (d + aΓ)/(1 − bΓ)` from measured values O, S and L. Then `d = L`, `b = (O + S − 2L)/(O − S)`, `a = O(1 − b) − d` and `Γ = (m − d)/(a + bm)`. Standards closer than 10⁻⁶ in the measurement plane are rejected. See the [scikit-rf one-port model](https://scikit-rf.readthedocs.io/en/latest/api/calibration/generated/skrf.calibration.calibration.OnePort.html).

Positive port extensions move the reference toward the DUT. Multiply each Sij by exp(j2πf(tᵢ + tⱼ)) using one-way delays. This corrects pure phase delay. A scalar reference change uses `(S + kI)(I + kS)⁻¹` with `k = (Zold − Znew)/(Zold + Znew)`. The browser applies extension first, then changes the reference.

Cascading connects the left network's port 2 to the right network's port 1. A one-port can terminate the chain. To recover the DUT behind a left fixture F from measured M, set `u = M11 − F11` and `D = F12 F21 + F22 u`. Then

```text
DUT11 = u / D
DUT21 = M21 F12 / D
DUT12 = M12 F21 / D
DUT22 = M22 − M21 M12 F22 / D
```

Remove a right fixture by reversing both networks and flipping the result back. These equations tolerate a zero in DUT transmission. Fixture transmission below −100 dB in either direction or |D| ≤ 10⁻¹² stops the operation. Inversion can amplify noise above those limits. The guards do not estimate measurement uncertainty. All frequencies and references must agree exactly.

### Noise propagation

The `noise` command holds both fixtures fixed and linearizes the inverse. For a left fixture, the first-order error is `δDUT = A δM Bᵀ` with rows

```text
A = [[F21/D, 0], [−M21 F22/D, 1]]
B = [[F12/D, 0], [−M12 F22/D, 1]]
```

For a second fixture, compute its factors using the reversed intermediate network and reversed fixture. Premultiply each first-stage factor by its second-stage counterpart with both axes reversed. With zero-mean independent additive errors of equal RMS in each measured complex S parameter, the RMS amplification for output ij is the product of the Euclidean norms of row i of the combined A and row j of the combined B. For a one-port it reduces to `|F12 F21 / D²|`. The web plot and its CSV report dB. The CLI JSON uses linear gains in Touchstone order and includes each stage’s minimum bidirectional transmission magnitude and |D|. The 20 dB flag marks 10× amplification in any term. It is a display threshold. Correlated errors, fixture uncertainty and nonlinear effects fall outside this model.

## Time view

The Fourier transform takes the **complex bandpass envelope**. No DC term is invented. Apply a Hann or rectangular window, pad to a power of two, take the inverse FFT and scale magnitudes by transform length divided by window sum. The common start-frequency phase does not affect the envelope magnitude. At least four samples are required. A point deviating from the endpoint-defined grid by more than 10⁻⁵ frequency steps stops the transform.

The full trace spans one period 1/Δf. Both the UI and CLI choose the next power of two at or above four times the input length. The time bin is 1/(NFFT Δf). Separability depends on bandwidth and window. For a return at time t, distance is c·VF·t/2 for reflection and c·VF·t for transmission. This is an envelope peak estimate. Cable dispersion, overlapping echoes, wraparound and an incorrect velocity factor can bias it.

The default view fits the reported peaks. The CSV always stores the full period. Peak detection ranks circular local maxima by amplitude. It retains up to eight, with defaults of −24 dBc for Hann and −12 dBc for rectangular. The minimum circular spacing is 2/BW and 1/BW, respectively. Flat traces within 10⁻¹² relative variation give no location. These rules can admit sidelobes and merge close returns.

For one-port gating, transform the original complex S11 with a rectangular window. Let d be the shorter circular distance to the center, and W the full width in [2/BW, 1/Δf]. The mask is unity through W/4, then follows `(1 + cos(π(4d/W − 1)))/2` to zero at W/2. Reject uses the complementary mask. Take the forward transform and retain the original bins, frequencies and reference impedance. Neither the display window nor the absolute value enters reconstruction. Summing the two complex outputs restores the input to numerical precision. A finite sweep can distort band edges or introduce apparent passivity violations. Treat gating as a diagnostic. See [Keysight, Time Domain Analysis Using a Network Analyzer](https://www.keysight.com/us/en/assets/7018-01732/application-notes/5989-7808.pdf).

## Circuit design

The `inspect` report uses `halfPower` to describe the contiguous S21 lobe around its largest sample. It linearly interpolates power |S21|² to half of that sample’s power on each side. Missing crossings yield nulls. The geometric center divided by the bandwidth gives loaded Q. Zero transmission has no peak. The separate `relative3dB` intervals and pass/fail checks use acquired samples. For Butterworth bandpass sweeps the ideal upper edge is `hypot(f₀, BW/2) + BW/2`. Wide sweeps extend at least 0.15 BW beyond it while preserving a uniform grid. The asymmetric extension requires at least four samples to retain the exact design center.

For a normalized impedance r+jx, if r ≤ 1 then move in series to reactance t = ±√(r−r²), then cancel the parallel susceptance. The dual construction starts with normalized admittance g+jb if g ≤ 1. Both branches generate **source-to-load** element sequences. See [Steer, The L Matching Network](https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/Fundamentals_of_Microwave_and_RF_Design_%28Steer%29/10%3A_Impedance_Matching/10.04%3A_The_L_Matching_Network).

For each ideal component, take the three E12 values closest in log space. Evaluate their Cartesian products at the acquired frequencies in the selected half-band, clipped to available samples. A maximum of 2,001 points is used for this search. Tolerance factors are 1−δ, 1 and 1+δ, combined independently. Rank by lowest worst S11, breaking ties by largest minimum delivered power. This local search cannot bound all intermediate tolerance values. The real power fraction reaching the load under matched drive is

```text
(1 − |Γload|²) |S21 / (1 − S22 Γload)|²
```

For an order n [Butterworth prototype](https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/Microwave_and_RF_Design_IV%3A_Modules_%28Steer%29/02%3A_Filters/2.07%3A_Butterworth_and_Chebyshev_Filters) use gₖ = 2 sin((2k−1)π/(2n)). The first element is in series. The bandpass transformation places a series resonator in each series arm and a parallel resonator in each shunt arm. Inputs use geometric center frequency and total bandwidth. Bandpass order denotes the lowpass prototype order. Each resonator adds two reactive components.

The series loss of each component is |X|/Q, evaluated at each frequency for constant Q or at the design frequency for fixed ESR. Only the latter exports a constant-resistance ngspice deck. Tolerance trials independently draw each component from a uniform interval and keep each draw fixed across the sweep. The fixed-ESR mode recomputes each trial's ESR at its design frequency. Percentiles use nearest ranks. Each run is capped at 5,000 trials and 10 million component-frequency evaluations. All examples omit self-resonance, layout and mutual coupling.

## Extracting a reciprocal inductor model

The model uses a [conventional π section](https://www.ee.nsysu.edu.tw/uploadPDF/PDF/P4164004231500.pdf) with a series RL branch in parallel with Cp, plus terminal capacitances C1 and C2. Supply a de-embedded two-port sweep with positive frequencies. Fit only points through the chosen cutoff. At least three training points and two higher-frequency holdout points are required.

1. Transform S to Y with the common real reference. Set the bridge admittance to −(Y12+Y21)/2, retaining the actual S12 and S21 for later scoring. Subtract this bridge admittance from Y11 and Y22 to expose the terminal shunts. Regress each shunt susceptance against angular frequency through the origin.
2. Write u = ω/ω₀, q = ω₀L/R and G = 1/R, where ω₀ is the highest training angular frequency. Fit the complex function G/(1+jqu) + juB with B = ω₀Cp. For a fixed q, solve a real two-parameter linear least-squares system with nonnegative B. Compare to the same procedure with B and the terminal capacitances fixed at zero.
3. Search log₁₀ q from −4 to 5 in increments of 0.1, then refine the best interior interval by 72 ternary iterations. An optimum at a search boundary, nonpositive conductance, noninductive mean bridge response, near-singular conversion or materially negative terminal capacitance stops the fit. This constrained model omits substrate conduction and frequency-dependent losses. Check residuals before using the estimates.
4. Predict all four S terms without consulting the held-out measurements. Report separate root mean squared complex residuals and worst absolute deviations on both ranges. The holdout is a frequency extrapolation check within one sweep. A result on this split does not establish accuracy on a new component.

The [independent check](../validation/inductor.py) uses scikit-rf admittances and SciPy's nonlinear least-squares routine. A regression test replaces the entire withheld part of the sweep and requires identical fitted parameters.
