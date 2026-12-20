"""Compare the WaveBench CLI with independent NumPy and scikit-rf calculations."""
from __future__ import annotations
from itertools import product
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import skrf as rf

from uncertainty_study import ROOT, FILES, CASES, setup, solve

EX = ROOT / "examples"
errors = {}


def cli(*args):
    return subprocess.run(["node", "cli.mjs", *map(str, args)], cwd=ROOT,
                          capture_output=True, encoding="utf8", check=True).stdout


def verify(name, got, expected, tolerance):
    x, y = np.asarray(got), np.asarray(expected)
    if x.shape != y.shape:
        raise AssertionError((name, x.shape, y.shape))
    delta = float(np.max(np.abs(x-y)))
    if not np.isfinite(delta) or delta > tolerance:
        raise AssertionError((name, delta, tolerance))
    errors[name] = max(errors.get(name, 0.0), delta)


def point_report(hz, spec):
    with tempfile.TemporaryDirectory() as directory:
        config = Path(directory) / "input.json"
        config.write_text(json.dumps(spec, allow_nan=False), encoding="ascii")
        return json.loads(cli("uncertainty", EX/FILES[0], hz, config, EX/FILES[1], EX/FILES[2]))


def uncertainty_checks():
    networks = [rf.Network(str(EX/name)) for name in FILES]
    checks = []
    for name, hz, levels, iq, common in CASES:
        case = setup(networks, name, hz, levels, iq, common)
        spec = dict(receiverRms=levels[0], leftRms=levels[1], rightRms=levels[2], iqCorrelation=iq,
                    networkCorrelation=common, seed=14012, trials=32768)
        report = point_report(hz, spec)
        x = case["x"]
        eps = 1e-5*np.eye(24)
        jac = ((solve(x+eps)-solve(x-eps))/(2e-5)).T
        cov = case["factor"] @ case["factor"].T
        output = jac @ cov @ jac.T
        verify("nominal_ri", np.ravel([p["nominal"] for p in report["terms"]]), case["y"], 1e-12)
        verify("jacobian_ri", report["jacobian"], jac, 2e-8)
        verify("input_covariance", report["covariance"], cov, 1e-16)
        verify("output_covariance", report["outputCovariance"], output, 2e-11)
        verify("predicted_rms", [t["rms"] for t in report["terms"]], case["predicted"], 2e-10)
        for j, term in enumerate(report["terms"]):
            block = output[2*j:2*j+2, 2*j:2*j+2]
            axes = np.sqrt(-2*np.log(.05)*np.linalg.eigvalsh(block))[::-1]
            verify("ellipse_axes", [term["ellipse95"]["major"],term["ellipse95"]["minor"]], axes, 5e-10)
            x0, y0 = case["y"][2*j:2*j+2]
            if term["sigmaDb"] is None:
                if np.hypot(x0, y0) > 4*np.sqrt(np.trace(block)):
                    raise AssertionError("Unexpected censored interval")
                continue
            transform = np.array([[x0, y0], [-y0, x0]])/(x0*x0+y0*y0)
            transform[0] *= 20/np.log(10)
            transform[1] *= 180/np.pi
            sigmas = np.sqrt(np.diag(transform @ block @ transform.T))
            verify("db_phase_sigma", [term["sigmaDb"], term["sigmaDeg"]], sigmas, 1e-7)
        sim = report["simulation"]
        checks.append({"name":name, "frequencyHz":hz, "accepted":sim["accepted"],
                       "predictedRms":[p["rms"] for p in report["terms"]],
                       "sampleRms":[p["rms"] for p in sim["terms"]],
                       "ellipseCoverage":[p["coverage"] for p in sim["terms"]]})
    # A genuinely dense, rank-deficient covariance simultaneously couples
    # distinct terms, I/Q, and multiple networks. The built-in preset cannot.
    rng = np.random.default_rng(14)
    factor = rng.normal(size=(24, 13))*1e-4
    dense = factor @ factor.T
    dense = (dense+dense.T)*.5
    custom = point_report(hz, {"basis":report["basis"], "units":"linear-ri",
                               "covariance":dense.tolist(), "seed":14, "trials":16384})
    verify("dense_rank", custom["rank"], 13, 0)
    verify("dense_covariance", custom["outputCovariance"], jac @ dense @ jac.T, 1e-14)
    return checks


def bootstrap_sample(sweeps, indices, locate=False):
    # Reuse each row of indices for all 55 frequencies and both channels.
    means = sweeps[indices].mean(axis=1)
    levels = 20*np.log10(np.maximum(1e-15, abs(means)))
    cells = np.stack((-10-levels[:, :, 0], levels[:, :, 1]+1.15), axis=-1).reshape(len(indices), -1)
    if locate:
        return cells.min(axis=1), cells.argmin(axis=1)
    return cells.min(axis=1)


def repeat_checks():
    paths = sorted((EX / "repeat").glob("*.s2p"))
    inputs = [rf.Network(str(path)) for path in paths]
    f = inputs[0].f
    data = np.array([n.s.transpose(0, 2, 1).reshape(-1, 4) for n in inputs])
    mean = data.mean(axis=0)
    deviations = np.sqrt((abs(data-mean)**2).sum(axis=0)/(len(inputs)-1))
    csv = np.loadtxt(cli("repeat-csv", *paths).splitlines(), delimiter=",", skiprows=1)
    verify("repeat_grid", csv[:, 0], f, 0)
    verify("repeat_mean", csv[:, 1::4]+1j*csv[:, 2::4], mean, 1e-13)
    verify("repeat_deviation", csv[:, 3::4], deviations, 1e-13)
    verify("repeat_mean_rms", csv[:, 4::4], deviations/np.sqrt(len(inputs)), 1e-13)
    idx = np.flatnonzero(f == 2.45e9).item()
    point = json.loads(cli("repeat", 2.45e9, *paths))
    sample = np.ascontiguousarray(data[:, idx]).view(np.float64)
    verify("type_a_covariance", point["covariance"], np.cov(sample, rowvar=False)/len(inputs), 1e-14)

    mask = (f >= 2.35e9) & (f <= 2.55e9)
    band = data[:, mask, :2]
    frequencies = f[mask]
    seed, count = 14, 4096
    report = json.loads(cli("bootstrap", 2.35e9, 2.55e9, -10, -1.15, count, seed, *paths))
    # Reconstruct the specified integer stream, then use NumPy indexing,
    # averaging and quantiles independently of the CLI's frequency loop.
    z = np.arange(1, count*len(inputs)+1, dtype=np.uint32)*np.uint32(0x6D2B79F5)+np.uint32(seed)
    z = (z ^ (z >> 15)) * (z | 1)
    z ^= z + (z ^ (z >> 7)) * (z | 61)
    u = ((z ^ (z >> 14)).astype(float)+.5)/2**32
    indices = (u*len(inputs)).astype(int).reshape(count, -1)
    pairs = [bootstrap_sample(band, block, True) for block in np.split(indices, 8)]
    margins, limiting = (np.concatenate(items) for items in zip(*pairs))
    choices, counts = np.unique(limiting, return_counts=True)
    locations = [{"frequencyHz":int(frequencies[i//2]), "channel":("S11","S21")[i%2],
                  "count":int(n), "failures":int(((limiting == i) & (margins < 0)).sum())}
                 for i, n in zip(choices, counts)]
    locations.sort(key=lambda r: -r["count"])
    if report["worstLocations"] != locations:
        raise AssertionError("Incorrect joint channel and frequency counts")
    failures = sorted((r for r in locations if r["failures"]), key=lambda r: -r["failures"])
    if report["failureLocations"] != failures or sum(r["failures"] for r in failures) != count-report["passes"]:
        raise AssertionError("Incorrect failure ranking")
    all_rows = np.arange(len(inputs))
    retained = np.array([np.delete(all_rows, j) for j in all_rows])
    baseline = bootstrap_sample(band, all_rows[None,:])[0]
    loo, positions = bootstrap_sample(band, retained, True)
    rows = report["leaveOneOut"]
    verify("leave_one_out_margin_db", [r["marginDb"] for r in rows], loo, 1e-10)
    verify("leave_one_out_change_db", [r["changeDb"] for r in rows], loo-baseline, 1e-10)
    verify("leave_one_out_frequency", [r["frequencyHz"] for r in rows], frequencies[positions//2], 0)
    for i, row in enumerate(rows):
        if (row["omitted"] != i+1 or row["channel"] != ("S11","S21")[positions[i]%2]
                or row["pass"] != bool(loo[i] >= 0) or row["flipped"] != bool((loo[i] >= 0) != (baseline >= 0))):
            raise AssertionError("Incorrect leave-one-out diagnosis")
    quantiles = [.025, .5, .975]
    verify("bootstrap_counts", report["passes"], (margins >= 0).sum(), 0)
    verify("bootstrap_quantile_db", report["marginQuantilesDb"], np.quantile(margins, quantiles), 1e-10)
    # Repeat with 32× as many draws from a different generator.
    rng = np.random.default_rng(14013)
    margins2 = np.concatenate([bootstrap_sample(band, rng.integers(len(inputs),size=(512,len(inputs))))
                               for _ in range(256)])
    independent = float((margins2 >= 0).mean())
    if abs(independent-report["passFraction"]) > .04:
        raise AssertionError("Disagreement across independent resampling runs")
    return {"sweeps":len(paths), "frequencyPoints":len(f), "checkedPoints":band.shape[1],
            "seed":seed, "trials":count, "passes":report["passes"], "marginQuantilesDb":report["marginQuantilesDb"],
            "worstLocations":locations, "leaveOneOutChangesDb":(loo-baseline).tolist(),
            "changedDecisions":[i+1 for i, value in enumerate(loo) if (value >= 0) != (baseline >= 0)],
            "independentSeed":14013, "independentTrials":len(margins2),"independentPassFraction":independent,
            "independentQuantilesDb":np.quantile(margins2, quantiles).tolist()}


def repeated_fixture_check():
    paths = sorted((EX / "repeat-raw").glob("*.s2p"))
    left, right = [EX / f"repeat-{side}.s2p" for side in ("left", "right")]
    a, b = rf.Network(str(left)), rf.Network(str(right))
    raw = [rf.Network(str(path)) for path in paths]
    for path, network in zip(paths, raw):
        dut = rf.Network(str(EX / "repeat" / path.name))
        verify("repeat_fixture_cascade", network.s, (a ** dut ** b).s, 1e-12)
    i = np.flatnonzero(a.f == 2.45e9).item()
    ri = np.array([net.s[i].T.ravel() for net in raw]).view(np.float64)
    x = np.concatenate([ri.mean(axis=0), a.s[i].T.ravel().view(np.float64), b.s[i].T.ravel().view(np.float64)])
    jac = ((solve(x+1e-5*np.eye(24))-solve(x-1e-5*np.eye(24)))/2e-5).T
    cov = np.zeros((24, 24))
    cov[:8, :8] = np.cov(ri, rowvar=False)/len(raw)
    original = jac @ cov @ jac.T
    cov[8:, 8:] = np.eye(16)*.0007**2/2
    expected = jac @ cov @ jac.T
    report = json.loads(cli("repeat-uncertainty", 2.45e9, EX/"uncertainty-fixtures.json",left,right,*paths))
    verify("repeat_combined_input", report["covariance"], cov, 1e-14)
    verify("repeat_combined_output", report["outputCovariance"], expected, 1e-12)
    verify("repeat_combined_nominal", np.ravel([t["nominal"] for t in report["terms"]]), solve(x[None, :])[0], 1e-12)
    return {"frequencyHz":int(a.f[i]), "files":len(raw), "frequencyPoints":len(a.f),
            "s21RmsFixed":float(np.sqrt(np.trace(original[2:4, 2:4]))),
            "s21RmsWithFixtures":float(np.sqrt(np.trace(expected[2:4, 2:4]))),
            "s21Db":report["terms"][1]["levelDb"]}


def external_sweeps():
    # These aligned files are used as numerical inputs only. Their names
    # establish neither statistical independence nor a shared calibration.
    paths = [Path(rf.__file__).parent / "data" / f"ro,{j}.s1p" for j in (1, 2, 3)]
    nets = [rf.Network(str(path)) for path in paths]
    f = nets[0].f
    data = np.stack([net.s[:, 0, 0] for net in nets])
    csv = np.loadtxt(cli("repeat-csv", *paths).splitlines(), delimiter=",", skiprows=1)
    verify("external_repeat_hz", csv[:, 0], f, 0)
    verify("external_repeat_mean", csv[:, 1]+1j*csv[:, 2], data.mean(axis=0), 1e-14)
    verify("external_repeat_std", csv[:, 3], np.std(data, axis=0, ddof=1), 1e-14)
    # Intentionally use a test threshold close to the worst observed level.
    threshold = -13.35
    result = json.loads(cli("bootstrap-exact", f[0], f[-1], threshold, "-", *paths))
    ordered = np.array(list(product(range(3), repeat=3)))
    points = data[ordered].mean(axis=1)
    margins = threshold-20*np.log10(np.abs(points))
    worst = margins.min(axis=1)
    positions = margins.argmin(axis=1)
    verify("external_exact_passes", result["passes"], int((worst >= 0).sum()), 0)
    verify("external_exact_quantile_db", result["marginQuantilesDb"], np.quantile(worst, [.025,.5,.975]), 1e-10)
    if result["trials"] != len(ordered) or result["evaluations"] != 10:
        raise AssertionError("Wrong multinomial count")
    locations = [{"frequencyHz":int(f[i]), "channel":"S11", "count":int((positions == i).sum()),
                  "failures":int(((positions == i) & (worst < 0)).sum())} for i in np.unique(positions)]
    locations.sort(key=lambda row: -row["count"])
    if locations != result["worstLocations"]:
        raise AssertionError("Worst locations differ from exhaustive enumeration")
    return {"sources":[path.name for path in paths], "frequencyPoints":len(f), "startHz":float(f[0]),
            "stopHz":float(f[-1]), "testLimitDb":threshold, "orderedDraws":len(ordered),
            "evaluations":result["evaluations"], "passes":result["passes"],
            "worstLocations":locations, "marginQuantilesDb":result["marginQuantilesDb"]}


if __name__ == "__main__":
    results = {"numpy":np.__version__, "scikitRF":rf.__version__,
               "propagation":uncertainty_checks(), "repeatability":repeat_checks(),
               "externalExact":external_sweeps(), "repeatedFixtures":repeated_fixture_check(), "maxError":errors}
    document = json.dumps(results, indent=2, allow_nan=False)+"\n"
    if len(sys.argv) == 2:
        Path(sys.argv[1]).write_text(document, encoding="utf8")
    print(document)
