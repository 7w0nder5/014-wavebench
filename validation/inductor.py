"""Repeat the fit using scikit-rf Y parameters and SciPy nonlinear least squares."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import scipy
from scipy.optimize import least_squares
import skrf as rf

root = Path(__file__).resolve().parent.parent


def solve(path, through):
    def cli(op):
        return subprocess.run(["node","cli.mjs",op,str(path),str(through)], cwd=root,
                              check=True, capture_output=True, encoding="utf8").stdout

    data = rf.Network(str(path))
    mask = data.f <= through
    w = 2 * np.pi * data.f[mask]
    target = data.y[mask]
    bridge = -0.5 * (target[:, 0, 1]+target[:, 1, 0])
    terminals = np.stack([target[:, i, i] - bridge for i in [0, 1]], axis=1)

    def residual(x):
        R, nH, fF = x
        estimate = 1/(R+1j*w*nH*1e-9) + 1j*w*fF*1e-15
        delta = (estimate - bridge)*1000
        return np.concatenate([delta.real, delta.imag])

    initial = 1/bridge[0]
    result = least_squares(residual, [initial.real, initial.imag/w[0]*1e9, 1.0],
                           bounds=(0,np.inf), xtol=1e-14, ftol=1e-14, gtol=1e-14)
    if not result.success:
        raise RuntimeError(result.message)
    c1,c2 = np.linalg.lstsq(w[:,None], terminals.imag, rcond=None)[0][0]
    R,nH,fF = result.x
    check = np.array([R,nH,fF,c1*1e15,c2*1e15])
    report = json.loads(cli("extract"))
    p = report["parameters"]
    fitted = np.array([p["R"],p["L"]*1e9,p["Cp"]*1e15,p["C1"]*1e15,p["C2"]*1e15])
    np.testing.assert_allclose(check,fitted,rtol=1e-6,atol=1e-7)
    with tempfile.TemporaryDirectory() as d:
        out = Path(d) / "predicted.s2p"
        out.write_text(cli("predict"),encoding="ascii")
        predicted = rf.Network(str(out))
    rms = np.sqrt(np.mean(abs(predicted.s[~mask]-data.s[~mask])**2))
    np.testing.assert_allclose(rms,report["pi"]["holdout"]["rms"],atol=1e-12)
    return {"source":path.name,"lastFitHz":through, "units":["ohm","nH","fF","fF","fF"],
            "scipy":check.tolist(),"wavebench":fitted.tolist(),
            "testPoints":int(sum(~mask)), "piHoldoutRms":float(rms),
            "rlHoldoutRms":report["rl"]["holdout"]["rms"]}


if __name__ == "__main__":
    stats = {"scipyVersion":scipy.__version__, "scikitRfVersion":rf.__version__,
             "examples":[solve(Path(rf.__file__).parent / "data" / "ind.s2p",6e9),
                         solve(root / "examples" / "coil.s2p",4e9)]}
    text = json.dumps(stats,indent=2,allow_nan=False)+"\n"
    print(text)
    if len(sys.argv)==2:
        Path(sys.argv[1]).write_text(text,encoding="utf8")
