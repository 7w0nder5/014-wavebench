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

In the OSL shortcut, open, short and load are ideal Γ = +1, −1 and 0. Per frequency, solve `m = (d + aΓ)/(1 − bΓ)` from measured values O, S and L. Then `d = L`, `b = (O + S − 2L)/(O − S)`, `a = O(1 − b) − d` and `Γ = (m − d)/(a + bm)`. Standards closer than 10⁻⁶ in the measurement plane are rejected. See the [scikit-rf one-port model](https://scikit-rf.readthedocs.io/en/latest/api/calibration/generated/skrf.calibration.calibration.OnePort.html).

Positive port extensions move the reference toward the DUT. Multiply each Sij by exp(j2πf(tᵢ + tⱼ)) using one-way delays. This corrects pure phase delay. A scalar reference change uses `(S + kI)(I + kS)⁻¹` with `k = (Zold − Znew)/(Zold + Znew)`. The browser applies extension first, then changes the reference.

Cascading connects the left network's port 2 to the right network's port 1. A one-port can terminate the chain. To recover the DUT behind a left fixture F from measured M, set `u = M11 − F11` and `D = F12 F21 + F22 u`. Then

```text
DUT11 = u / D
DUT21 = M21 F12 / D
DUT12 = M12 F21 / D
DUT22 = M22 − M21 M12 F22 / D
```

Remove a right fixture by reversing both networks and flipping the result back. These equations tolerate a zero in DUT transmission. Fixture transmission below −100 dB in either direction or |D| ≤ 10⁻¹² stops the operation. Inversion can amplify noise above those limits. The guards do not estimate measurement uncertainty. All frequencies and references must agree exactly.

### Frequency-dependent one-port calibration

The [standards lab](standards.md) accepts a separate definition and reading for every standard. The one-port model follows the [scikit-rf OnePort equations](https://scikit-rf.readthedocs.io/en/latest/_modules/skrf/calibration/calibration.html). At each frequency let `m` contain the instrument readings, `g` the known reflection coefficients and `u` the raw DUT reading. Products in the third column are elementwise.

```text
A = [1, g, m g]             c = [d, a, b]ᵀ
minimize ‖m − A c‖₂         t = a + d b
mᵢ ≈ d + t gᵢ/(1 − b gᵢ)   ΓDUT = (u − d)/(a + b u)
```

Use 3–8 fitted rows. A thin complex QR factorization uses modified Gram–Schmidt with reorthogonalization. The fit minimizes an unweighted algebraic residual. Noise in both readings and definitions can bias the estimate. Covariance propagation quantifies its local sensitivity and does not reweight this fit. Directional leakage is `d`, source match is `b`, and reflection tracking is `t`.

Reject a triangular pivot at or below 10⁻¹² ‖A‖F, or `κF = ‖A‖F ‖R⁻¹‖F` above 10⁸. This is a Frobenius condition number. Reject tracking magnitude at or below 10⁻¹⁰ max(1, |a|, |d| |b|) and an inverse denominator at or below 10⁻¹² max(1, |a|, |b| |u|). A failed full fit or DUT correction stops the sweep. A singular leave-one-out subset only invalidates that omission's full-band statistic.

Reserve 0–4 additional readings for independent checks. Correct the standards and compare each with its definition in the complex reflection plane. The error plot shows the largest magnitude of this difference within each group. The RMS combines all frequencies with equal weights, even on a nonuniform grid. Relative dB and phase discrepancies are omitted where either magnitude is at or below 10⁻¹². When at least four standards are fitted, refit after omitting each one. The held-out results diagnose consistency under the chosen model. Correlated bias across standards can escape these checks.

For each real and imaginary input direction, differentiate the stationarity condition `Aᴴ(m − Ac) = 0`. With `A = QR`, residual `r = m − Ac` and perturbation `δA = [0, δg, g δm + m δg]`, solve

```text
δc = R⁻¹ [ Qᴴ(δm − δA c) + R⁻ᴴ δAᴴ r ]
δΓ = [δu − δd − Γ(δa + u δb + b δu)]/(a + b u)
```

The conjugated residual term matters for an overdetermined fit. Each inverse above denotes a triangular solve. For N fitted standards the real Jacobian is 2 × (2 + 4N). Input order is DUT reading, fitted readings in table order, then the corresponding definitions. Within each complex quantity, real precedes imaginary. A check row contributes no columns. The row number in a basis name is the original 1-based table position.

Each per-source gain equals ‖Jᵢ‖F / √2 for the two columns of that source. Its contribution is tr(Jᵢ Cᵢᵢ Jᵢᵀ). With independent isotropic inputs this equals gain squared times complex RMS squared. Cross-source terms appear once as a separate signed sum. The compact configuration assumes independent sources and independent I/Q, with separate RMS levels for DUT readings, standard readings and definitions. A full input matrix can represent shared errors. Each nonlinear draw fits the perturbed readings and definitions anew. Failed draws are counted separately. All intervals describe one frequency at a time.

### Noise propagation

The `noise` command holds both fixtures fixed and linearizes the inverse. For a left fixture, the first-order error is `δDUT = A δM Bᵀ` with rows

```text
A = [[F21/D, 0], [−M21 F22/D, 1]]
B = [[F12/D, 0], [−M12 F22/D, 1]]
```

For a second fixture, compute its factors using the reversed intermediate network and reversed fixture. Premultiply each first-stage factor by its second-stage counterpart with both axes reversed. With zero-mean independent additive errors of equal RMS in each measured complex S parameter, the RMS amplification for output ij is the product of the Euclidean norms of row i of the combined A and row j of the combined B. For a one-port it reduces to `|F12 F21 / D²|`. The web plot and its CSV report dB. The CLI JSON uses linear gains in Touchstone order and includes each stage’s minimum bidirectional transmission magnitude and |D|. The 20 dB flag marks 10× amplification in any term. It is a display threshold. Correlated errors, fixture uncertainty and nonlinear effects fall outside this model.

### Joint receiver and fixture covariance

The `uncertainty` path differentiates the complete inverse with respect to every measured and fixture parameter. This implements the [NIST law of propagation of uncertainty](https://www.nist.gov/pml/nist-technical-note-1297/nist-tn-1297-appendix-law-propagation-uncertainty) in real coordinates. See also [NIST on covariance-based VNA uncertainty analysis](https://www.nist.gov/publications/covariance-based-vector-network-analyzer-uncertainty-analysis-time-and-frequency-domain). These references establish the method. The implementation and its thresholds are specific to WaveBench.

The input vector stacks `measured`, `left` and `right`, omitting absent fixtures. Within each network use Touchstone order, real first and imaginary second. Thus a one-port and a left fixture have 10 real variables. A two-port between two fixtures has 24. All entries are dimensionless. The output has two or eight real entries. For a ratio y = N / D, propagate dy = (dN − y dD) / D. Carry this through the port exchanges at the second stage. A complex derivative a + jb contributes the real block [[a, −b], [b, a]] to the Jacobian J.

- The scalar preset gives each real and imaginary component standard deviation RMS/√2. The correlation between different S terms is zero. For matching terms use a product of network and I/Q correlations, with 1 on each factor's diagonal. Three networks require an equicorrelation in [−0.5, 1]. Use [a full covariance](../examples/uncertainty-ri.json) for unequal variances or coupling between different terms. Labels and order must match the exported template exactly.
- Normalize nonzero variances to a correlation matrix. A zero-variance variable needs an all-zero row and column. Factor with diagonal pivoting, allowing rank deficiency. Stop below a pivot of 10⁻¹² and reject any remaining absolute correlation residual above 10⁻¹². Restore scales to obtain L. The output covariance is (JL)(JL)ᵀ. Correlations with a zero-variance component are undefined.
- For each complex output the RMS is the square root of the trace of its 2 × 2 block. Splitting that trace by source gives within-source contributions and a signed cross term. A negative cross term reduces combined variance. The covariance spans all output terms at one frequency. A sweep of pointwise intervals does not describe joint frequency coverage.
- For a rank-two block, scale its principal standard deviations by √(−2 ln 0.05) to obtain the semiaxes of a 95% Gaussian region. If the smaller eigenvalue is at most 10⁻¹² times the larger, display a segment with half-length 1.959964 times the leading standard deviation. Zero rank gives a point. The Jacobian rows for dB and degrees are (20 / ln 10)[x,y]/r² and (180/π)[−y,x]/r² for z = x + jy and r = |z|. Show marginal linear intervals only when r > max(10⁻¹², 4 RMS). This guard is a display heuristic.

The nonlinear comparison uses seeded uniform variates and both outputs of Box–Muller. Apply the same L to independent normals and invert again for every draw. Record rejected trials and their reasons. Statistics condition on valid trials, with RMS relative to the nominal output. Quantiles interpolate linearly between sorted observations at rank p(n−1) counted from zero. Phase offsets wrap around the nominal angle. Exact zero magnitudes prevent the corresponding dB quantiles. The scatter preview contains at most 800 valid draws. Coverage counts all valid draws in the linear region. Its 95% Wilson interval describes finite simulation error only. See [JCGM 101:2008 on propagation by Monte Carlo](https://www.bipm.org/en/doi/10.59161/jcgm101-2008).

### Repeated sweeps and full-band decisions

For 3–64 independent repeats on exactly the same grid, calculate the complex arithmetic mean at each point. The sample covariance of the real vectors is the centered sum of outer products divided by n−1. Divide once more by n for the covariance of the mean. This [Type A evaluation](https://pml.nist.gov/cuu/Uncertainty/typea.html) assumes the device and calibration remain stable between repeats. Correlation between successive sweeps, common offsets and calibration uncertainty require separate analysis.

When removing fixtures from the mean, add its covariance to the receiver block of an **independent** additional covariance model before applying the Jacobian. The browser initializes all additional uncertainties to zero. The `repeat-uncertainty` CLI accepts an explicit additional model. Do not reuse an exported combined covariance as an additional contribution. The inversion of a mean and the mean of individual inversions can differ. The reported DUT is the inversion of the complex mean. Bootstrap checks on the repeat screen refer to the chosen input files at their original reference plane.

The [bootstrap](https://online.stat.psu.edu/stat500/Lesson11) draws n complete traces with replacement. Use the same weights across all frequencies and S terms. For each draw, form the complex mean before calculating its worst sampled joint margin. Ties go to the lower frequency, then S11. Count every draw once. Rank limiting locations by count and failed locations by failure count, breaking ties by overall count, frequency and channel order. Leave-one-out diagnostics recompute the mean of n−1 retained traces and the entire band minimum, recording changes relative to the full-sample minimum. A change of decision alone does not justify dropping a trace.

The optional circular block bootstrap draws a starting trace uniformly with replacement, takes L consecutive traces in acquisition order modulo n, and repeats until the draw contains n traces. Truncate the last block to length n modulo L when needed. L must be an integer in [1, n−1]. L = 1 preserves the original random stream. This is a sensitivity check for local dependence under approximate stationarity. A run with drift or a calibration change needs separate analysis. Only the resampling distribution changes. The observed complex mean, leave-one-out checks and independent-repeat covariance model stay fixed.

Random mode uses 128–65,536 draws. Exact mode for 3–8 sweeps visits each nonnegative count vector with sum n exactly once. There are C(2n−1,n−1) such vectors. Its weight n! / ∏ kᵢ! accounts for the ordered draws it represents. The weights sum to nⁿ. The quantiles, histogram and pass counts use these weights. Both modes cap the product of n, checked points and evaluations at 30 million. Exact enumeration removes simulation noise only. Neither method estimates production yield from repeated observations of one sample.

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
