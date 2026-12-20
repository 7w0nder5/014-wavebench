"""Independent numerical checks. Run from the repository root."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import skrf as rf
from skrf.calibration.calibration import OnePort

ROOT = Path(__file__).resolve().parent.parent
EX = ROOT / "examples"
DATA = Path(rf.__file__).parent / "data"
errors = {}
results = {"scikit_rf": rf.__version__, "numpy": np.__version__, "max_error": errors}


def cli(*args):
    return subprocess.run(["node", "cli.mjs", *map(str, args)], cwd=ROOT, check=True,
                          capture_output=True, encoding="utf8").stdout


def network(*args):
    suffix = ".s2p" if "S21" in (response := cli(*args)).splitlines()[0] else ".s1p"
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder) / ("roundtrip" + suffix)
        out.write_text(response, encoding="ascii")
        return rf.Network(str(out))


def verify(key, actual, expected, tol=2e-10):
    actual, expected = np.asarray(actual), np.asarray(expected)
    if actual.shape != expected.shape:
        raise AssertionError((key, actual.shape, expected.shape))
    delta = float(np.max(np.abs(actual - expected)))
    errors[key] = max(delta, errors.get(key, 0.0))
    if not np.isfinite(delta) or delta > tol:
        raise AssertionError((key, delta, tol))


def external_sweeps():
    inputs = sorted(DATA.glob("*.s1p")) + sorted(DATA.glob("*.s2p"))
    if not inputs:
        raise FileNotFoundError(DATA)
    samples = 0
    points = 0
    for path in inputs:
        ref = rf.Network(str(path))
        copy = network("reference", path, float(ref.z0[0, 0].real))
        verify("import_Hz", copy.f, ref.f, 5e-4)
        verify("import_S", copy.s, ref.s)
        verify("import_Z0", copy.z0, ref.z0)
        points += len(ref.f)
        samples += ref.s.size
        if path.name in ("ring slot measured.s1p", "ind.s2p"):
            stats = json.loads(cli("inspect", path))
            peak = int(np.argmin(ref.s_db[:, 0, 0]))
            verify("measured_min_S11_dB", stats["bestS11dB"]["value"], ref.s_db[peak, 0, 0])
            verify("measured_min_S11_Hz", stats["bestS11dB"]["f"], ref.f[peak], 5e-4)
            results[path.name] = {"points": len(ref.f), "minS11": stats["bestS11dB"]}
        # scikit-rf applies a regularization to singular Z conversions such
        # as an ideal open. Check the scalar direct transform on regular sweeps.
        if np.min(np.linalg.svd(np.eye(ref.nports) - ref.s, compute_uv=False)) > 1e-6:
            ref.renormalize(75)
            verify("reference75_S", network("reference", path, 75).s, ref.s, 1e-8)
    results.update(files=[p.name for p in inputs], points=points, coefficients=samples)


def fixture_checks():
    raw, left, right, dut = [rf.Network(str(EX / name)) for name in
                             ("fixture-raw.s2p", "fixture-left.s2p", "fixture-right.s2p", "filter.s2p")]
    embedded = left ** dut ** right
    recovered = left.inv ** raw ** right.inv
    stripped = network("deembed", EX / "fixture-raw.s2p", EX / "fixture-left.s2p", EX / "fixture-right.s2p")
    verify("embedded_S", raw.s, embedded.s)
    verify("deembed_vs_skrf_S", stripped.s, recovered.s)
    verify("deembed_vs_dut_S", stripped.s, dut.s)
    # Differentiate scikit-rf's cascaded inverse numerically, perturbing each
    # measured complex input independently. Touchstone order is column major.
    noise = json.loads(cli("noise", EX / "fixture-raw.s2p", EX / "fixture-left.s2p", EX / "fixture-right.s2p"))
    accumulated = np.zeros_like(raw.s.real)
    eps = 1e-5
    for a, b in [(0, 0), (1, 0), (0, 1), (1, 1)]:
        plus, minus = raw.copy(), raw.copy()
        plus.s[:, a, b] += eps
        minus.s[:, a, b] -= eps
        jac = ((left.inv ** plus ** right.inv).s - (left.inv ** minus ** right.inv).s) / (2*eps)
        accumulated += np.abs(jac)**2
    expected = np.sqrt(accumulated).transpose(0, 2, 1).reshape(len(raw.f), 4)
    verify("noise_gain_vs_skrf_difference", [p["gains"] for p in noise["samples"]], expected, 1e-8)
    results["worst_noise_gain"] = noise["worst"]
    # Verify the predicted small-error RMS against random physical perturbations
    # of all four complex coefficients using independent scattering transfers.
    rng = np.random.default_rng(1401)
    trials, rms = 65536, 1e-4
    mc = {"seed":1401, "draws_per_point":trials, "rms_input":rms, "points":[]}
    for hz in [2.45e9, noise["worst"]["f"]]:
        i = np.flatnonzero(raw.f == hz).item()
        l_inv = np.linalg.inv(rf.network.s2t(left.s[i:i+1]))
        r_inv = np.linalg.inv(rf.network.s2t(right.s[i:i+1]))
        perturb = (rng.normal(size=(trials,2,2))+1j*rng.normal(size=(trials,2,2))) * rms / np.sqrt(2)
        s = rf.network.t2s(l_inv @ rf.network.s2t(raw.s[i]+perturb) @ r_inv)
        simulated = np.sqrt(np.mean(abs(s-recovered.s[i])**2, axis=0)).T.ravel()/rms
        predicted = np.array(noise["samples"][i]["gains"])
        relative = float(np.max(abs(simulated/predicted-1)))
        if not np.isfinite(relative) or relative > 0.015:
            raise AssertionError((hz, relative))
        mc["points"].append({"frequency":hz, "predicted":predicted.tolist(),
                             "simulated":simulated.tolist(), "max_relative_error":relative})
    results["noise_monte_carlo"] = mc
    export = cli("csv", EX / "filter.s2p").splitlines()
    for port, i, j in [("S11", 0, 0), ("S21", 1, 0), ("S12", 0, 1), ("S22", 1, 1)]:
        column = export[0].split(",").index(port + "_delay_s")
        delays = [float(row.split(",")[column]) for row in export[1:]]
        verify("delay_s", delays, dut.group_delay[:, i, j].real, 1e-18)
    singular = np.linalg.svd(dut.s, compute_uv=False)[:, 0]
    verify("sigma", [float(row.split(",")[-1]) for row in export[1:]], singular)


def calibration_checks():
    raw, op, short, load, dut = [rf.Network(str(EX / name)) for name in
                               ("osl-raw.s1p", "osl-open.s1p", "osl-short.s1p", "osl-load.s1p", "antenna.s1p")]
    ideals = []
    for value in [1, -1, 0]:
        ideal = dut.copy()
        ideal.s = np.full_like(dut.s, value)
        ideals.append(ideal)
    ref = OnePort(measured=[op, short, load], ideals=ideals).apply_cal(raw)
    corrected = network("osl", EX / "osl-raw.s1p", EX / "osl-open.s1p", EX / "osl-short.s1p", EX / "osl-load.s1p")
    verify("OSL_vs_skrf_S", corrected.s, ref.s)
    verify("OSL_vs_dut_S", corrected.s, dut.s)


def independent_matching():
    # Reconstruct the actual lossy circuit directly in Z and Y, independent of
    # the JavaScript star product. Compare both reflection and useful power.
    args = ("match", EX / "antenna.s1p", 2.45e9, 5, 60, 0.05)
    report = json.loads(cli(*args))
    dut = rf.Network(str(EX / "antenna.s1p"))
    z0 = dut.z0[:, 0].real
    z_load = dut.z[:, 0, 0]
    z = z_load.copy()
    best = report["rows"][0]
    current_ratio = np.ones_like(z)
    for part in reversed(best["parts"]):
        v = 2 * np.pi * dut.f * part["value"]
        x = v if part["type"] == "L" else -1/v
        component = np.abs(x)/report["q"] + 1j*x
        if part["branch"] == "series":
            z += component
        else:
            current_ratio *= component/(component + z)
            z = 1/(1/z + 1/component)
    gamma = (z-z0)/(z+z0)
    verify("matched_S", network(*args, 1).s[:, 0, 0], gamma)
    center = np.where(dut.f == report["centerHz"])[0].item()
    transfer = abs(2 * current_ratio/(z0+z))**2 * z0 * z_load.real
    verify("load_power", best["centerTransfer"], transfer[center])


def time_domain():
    src = EX / "cable.s1p"
    ref = rf.Network(str(src))
    time = json.loads(cli("echo", src, "S11", 0.66))
    window = np.hanning(len(ref.f))
    amplitude = np.abs(np.fft.ifft(window*ref.s[:, 0, 0], 4096))*4096/sum(window)
    peak = int(np.argmax(amplitude))
    verify("echo_amplitude", time["peakAmplitude"], amplitude[peak])
    verify("echo_delay_s", time["peakSeconds"], peak/(4096*(ref.f[1]-ref.f[0])), 1e-18)
    results["echo"] = time
    trace = np.loadtxt(cli("trace", src, "S11", 0.66).splitlines(), delimiter=",", skiprows=1)
    verify("echo_full_trace", trace[:, 2], amplitude)
    indices = [p["bin"] for p in time["peaks"]]
    if len(indices) != 2:
        raise AssertionError("Expected two separated peaks")
    verify("echo_known_delays_s", trace[indices, 0], [24e-9, 7e-9], time["dt"]/2)
    verify("echo_meters", trace[:, 1], trace[:, 0]*299792458*0.66/2)


def gate_checks():
    rng = np.random.default_rng(14)
    results["gating"] = []
    with tempfile.TemporaryDirectory() as temp:
        for size in [17, 256, 801, 2049]:
            src = Path(temp) / "complex.s1p"
            f = 1.2e9 + 2.5e6*np.arange(size)
            z = 0.15*(rng.normal(size=size) + 1j*rng.normal(size=size))
            if size == 801:
                src = EX / "cable.s1p"
                z = rf.Network(str(src)).s[:, 0, 0]
            else:
                np.savetxt(src, np.column_stack((f, z.real, z.imag)), header="Hz S RI R 75", comments="# ")
            count = 1 << (4*size - 1).bit_length()
            period = 1/np.diff(f)[0]
            t = np.arange(count)*period/count
            width = 12/(f[-1]-f[0])
            for center in [0.0, 7e-9, period-1e-9]:
                delta = np.abs((t-center+period/2) % period - period/2)
                mask = np.cos(np.pi/2*np.clip((delta-width/4)/(width/4), 0, 1))**2
                expected = np.fft.fft(np.fft.ifft(z, count)*mask)[:size]
                keep = network("gate", src, "keep", center, width).s[:, 0, 0]
                reject = network("gate", src, "reject", center, width).s[:, 0, 0]
                verify("windowed_complex_S11", keep, expected, 1e-12)
                verify("rejected_complex_S11", reject, z-expected, 1e-12)
                verify("gate_recombination", keep+reject, z, 1e-12)
                results["gating"].append({"n":size, "center_s":float(center), "width_s":float(width),
                    "peak_error":float(np.max(abs(keep-expected)))})
                if size == 801 and center == 7e-9:
                    def envelope(s):
                        return np.abs(np.fft.ifft(np.hanning(size)*s, count))*count/np.hanning(size).sum()
                    original, after = envelope(z), envelope(keep)
                    results["cable_7ns_gate"] = [{"bin":i, "before":float(original[i]), "after":float(after[i])}
                                                  for i in [72, 246]]


if __name__ == "__main__":
    external_sweeps()
    fixture_checks()
    calibration_checks()
    independent_matching()
    time_domain()
    gate_checks()
    text = json.dumps(results, indent=2, allow_nan=False) + "\n"
    if len(sys.argv) == 2:
        Path(sys.argv[1]).write_text(text, encoding="utf8")
    print(text)
