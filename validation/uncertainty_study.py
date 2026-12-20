"""Independent fixed-duration, seeded uncertainty study with scikit-rf transfers.

Use --batches to replay a time-limited run. Each batch is an independent
realization for every case. No WaveBench derivatives or solvers are used.
"""
import argparse
import json
import math
from pathlib import Path
import time

import numpy as np
import skrf as rf

ROOT = Path(__file__).resolve().parent.parent
FILES = ["fixture-raw.s2p", "fixture-left.s2p", "fixture-right.s2p"]
BATCH = 4096
SEED = 14012
CASES = [
    ("receiver", 2450000000, [1e-4, 0, 0], 0, 0),
    ("fixtures", 2450000000, [.001, .0007, .0007], 0, 0),
    ("correlated", 2450000000, [.001, .0007, .0007], .6, .45),
    ("high_gain", 2939600000, [.001, .0007, .0007], .6, .45),
    ("large_errors", 2939600000, [.06, .042, .042], .6, .45),
]


def solve(x):
    # RI pairs, Touchstone order, measured then left and right fixtures.
    z = (x[:, 0::2] + 1j*x[:, 1::2]).reshape(-1, 3, 2, 2).transpose(0, 1, 3, 2)
    m, l, r = [rf.network.s2t(z[:, i]) for i in range(3)]
    dut = rf.network.t2s(np.linalg.inv(l) @ m @ np.linalg.inv(r))
    return np.ascontiguousarray(dut.transpose(0, 2, 1)).reshape(-1, 4).view(np.float64)


def setup(networks, name, hz, levels, iq, common):
    x = np.concatenate([n.s[np.flatnonzero(n.f == hz).item()].T.ravel() for n in networks]).view(np.float64)
    source = np.full((3, 3), common, dtype=float)
    np.fill_diagonal(source, 1)
    scale = np.repeat(levels, 8)/np.sqrt(2)
    corr = np.kron(source, np.kron(np.eye(4), [[1, iq], [iq, 1]]))
    cov = np.outer(scale, scale)*corr
    factor = scale[:, None]*np.linalg.cholesky(corr)
    dx = 1e-5*np.eye(24)
    jac = ((solve(x+dx)-solve(x-dx))/(2e-5)).T
    y = solve(x[None, :])[0]
    linear = jac @ cov @ jac.T
    blocks = np.array([linear[i:i+2, i:i+2] for i in range(0, 8, 2)])
    prediction = np.sqrt(np.trace(blocks, axis1=1, axis2=2))
    return dict(name=name, hz=hz, levels=levels, iq=iq, common=common, x=x, y=y, factor=factor,
                predicted=prediction, inverse=np.linalg.inv(blocks), power=np.zeros(4),
                covered=np.zeros(4, dtype=np.int64), sum_delta=np.zeros(8),
                rms_delta=np.zeros(4), rms_delta2=np.zeros(4))


def trial(case, rng):
    draws = case["x"] + rng.normal(size=(BATCH, 24)) @ case["factor"].T
    delta = solve(draws)-case["y"]
    if not np.isfinite(delta).all():
        raise ValueError("Nonfinite output")
    case["sum_delta"] += np.sum(delta, axis=0)
    pairs = delta.reshape(-1, 4, 2)
    radius2 = np.einsum("nji,jik,njk->nj", pairs, case["inverse"], pairs)
    case["covered"] += np.sum(radius2 <= -2*math.log(.05), axis=0)
    power = np.sum(pairs**2, axis=(0, 2))
    case["power"] += power
    fractional = np.sqrt(power/BATCH)/case["predicted"]-1
    case["rms_delta"] += fractional
    case["rms_delta2"] += fractional**2


def summarize(case, batches):
    n = batches*BATCH
    observed = np.sqrt(case["power"]/n)
    coverage = case["covered"]/n
    batch_var = (case["rms_delta2"]-case["rms_delta"]**2/batches)/max(1, batches-1)
    return {"name":case["name"], "frequencyHz":case["hz"], "rms":case["levels"],
            "iqCorrelation":case["iq"], "networkCorrelation":case["common"],
            "nominalRI":case["y"].tolist(), "predictedRms":case["predicted"].tolist(),
            "observedRms":observed.tolist(), "relativeRmsDifference":(observed/case["predicted"]-1).tolist(),
            "batchFractionalRmsSE":np.sqrt(np.maximum(0, batch_var)/batches).tolist() if batches > 1 else None,
            "meanShiftRI":(case["sum_delta"]/n).tolist(), "ellipseCoverage":coverage.tolist(),
            "coverageSE":np.sqrt(coverage*(1-coverage)/n).tolist()}


def run(args):
    networks = [rf.Network(str(ROOT / "examples" / name)) for name in FILES]
    cases = [setup(networks, *c) for c in CASES]
    generator = np.random.default_rng(SEED)
    begin = time.perf_counter()
    batches, elapsed, checkpoint = 0, 0, 300
    progress = []
    while batches < args.batches if args.batches else elapsed < args.seconds:
        for case in cases:
            trial(case, generator)
        batches += 1
        elapsed = time.perf_counter()-begin
        if elapsed >= checkpoint:
            step = {"seconds":round(elapsed, 3), "batches":batches, "drawsPerCase":batches*BATCH}
            progress.append(step)
            print(json.dumps(step), flush=True)
            checkpoint += 300
    results = {"numpy":np.__version__, "scikitRF":rf.__version__, "seed":SEED, "batchSize":BATCH,
               "batches":batches, "seconds":elapsed, "drawsPerCase":batches*BATCH,
               "totalDraws":batches*BATCH*len(cases), "channels":["S11", "S21", "S12", "S22"],
               "progress":progress, "cases":[summarize(c, batches) for c in cases]}
    if args.output:
        args.output.write_text(json.dumps(results, indent=2, allow_nan=False)+"\n", encoding="utf8")
    print("batches", batches, "seconds", round(elapsed, 3), "draws", results["totalDraws"])
    for row in results["cases"]:
        print(row["name"], "max |relative RMS difference|", max(map(abs, row["relativeRmsDifference"])),
              "coverage", min(row["ellipseCoverage"]), max(row["ellipseCoverage"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    duration = parser.add_mutually_exclusive_group(required=True)
    duration.add_argument("--seconds", type=int)
    duration.add_argument("--batches", type=int)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if (args.batches or args.seconds or 0) <= 0:
        parser.error("Supply a positive integer duration or batch count")
    run(args)
