"""Recompute both complex responses with ngspice in isolated temporary directories."""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent


def run(*args, cwd=ROOT):
    return subprocess.run(args, check=True, capture_output=True, cwd=cwd,
                          encoding="utf8", errors="replace", timeout=60).stdout


def evaluate(binary, kind, order, center="2.45e9", width="600e6"):
    args = [kind, str(order), center, width, "50", "90", "250"]
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)
        netlist = run("node", "cli.mjs", "spice", *args)
        (path / "filter.cir").write_text(netlist, encoding="ascii")
        run(binary, "-b", "filter.cir", cwd=path)
        raw = np.loadtxt(path / "wavebench-ac.dat")
    reference = run("node", "cli.mjs", "filter-esr", *args)
    ref = np.loadtxt(reference.splitlines()[2:])
    if raw.shape != (501, 5) or ref.shape != (501, 9):
        raise AssertionError((kind, order, raw.shape, ref.shape))
    if not np.allclose(raw[:, 0], ref[:, 0], rtol=1e-12, atol=1e-6):
        raise AssertionError("Frequency grid mismatch")
    s11 = (raw[:, 1] - 1) + 1j * raw[:, 2]
    s21 = raw[:, 3] + 1j * raw[:, 4]
    a = float(max(abs(s11 - (ref[:, 1] + 1j * ref[:, 2]))))
    b = float(max(abs(s21 - (ref[:, 3] + 1j * ref[:, 4]))))
    if not (a < 1e-7 and b < 1e-7):
        raise AssertionError((kind, order, a, b))
    return {"kind":kind, "order":order, "centerHz":float(center), "widthHz":float(width) if kind == "bandpass" else None, "S11":a, "S21":b}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("binary", type=Path, help="Path to ngspice console executable")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    binary = args.binary.resolve(strict=True)
    rows = [evaluate(binary, kind, n) for kind in ("lowpass", "highpass", "bandpass") for n in range(1,10)]
    rows.extend(evaluate(binary, "bandpass", n, "1e9", "2e9") for n in range(1, 10))
    result = {
        "version": next(s.strip("* ") for s in run(binary, "--version").splitlines() if "ngspice-" in s),
        "circuits": len(rows), "points": len(rows) * 501,
        "maxS11": max(r["S11"] for r in rows), "maxS21":max(r["S21"] for r in rows)
    }
    print(json.dumps(result, indent=2))
    if args.output:
        args.output.write_text(json.dumps({**result, "rows":rows}, indent=2, allow_nan=False) + "\n", encoding="utf8")
