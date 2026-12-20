"""Independent one-port comparisons. The only serialized calibration we read
is the content-pinned scikit-rf 2.3.0 package resource, never a user file."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

import numpy as np
import skrf as rf
from skrf.calibration.calibration import OnePort

ROOT = Path(__file__).resolve().parent.parent
EX = ROOT / "examples"
KIT = EX / "kit"
errors = {}


def cli(*args):
    return subprocess.run(["node", "cli.mjs", *map(str, args)], cwd=ROOT, check=True,
                          encoding="utf8", capture_output=True).stdout


def verify(key, x, y, tolerance=1e-10):
    x, y = np.asarray(x), np.asarray(y)
    if x.shape != y.shape:
        raise AssertionError((key, x.shape, y.shape))
    diff = float(np.max(abs(x-y)))
    if not np.isfinite(diff) or diff > tolerance:
        raise AssertionError((key, diff))
    errors[key] = max(errors.get(key, 0), diff)


def ri(array):
    return np.stack((array.real, array.imag), axis=-1).tolist()


def network(f, s):
    return rf.Network(f=f, s=s, z0=50)


def scikit(f, measured, definitions):
    return OnePort(measured=[network(f, m) for m in measured], ideals=[network(f, g) for g in definitions])


def compare(folder, f, m, g, labels, held=None):
    fit = [i for i in range(len(labels)) if i != held]
    path = folder / "test.json"
    kit = {"format":"wavebench.one-port.v1", "z0":50, "frequenciesHz":f.tolist(),
           "standards":[{"measuredName":name+" measured", "definitionName":name+" definition",
                         "role":"check" if i == held else "fit", "measured":ri(m[i]), "definition":ri(g[i])}
                        for i, name in enumerate(labels)]}
    path.write_text(json.dumps(kit, allow_nan=False), encoding="utf8")
    report = json.loads(cli("kit-report", path))
    rows = report["samples"]
    cal = scikit(f, m[fit], g[fit])
    for key, ref in [("directivity","directivity"),("sourceMatch","source match"),
                     ("reflectionTracking","reflection tracking")]:
        pairs = np.array([s[key] for s in rows])
        verify(key, pairs[:,0]+1j*pairs[:,1], cal.coefs[ref])
    a = np.stack((np.ones_like(g[fit].T),g[fit].T,(g[fit]*m[fit]).T),axis=-1)
    s = np.linalg.svd(a,compute_uv=False)
    condition = np.linalg.norm(s, axis=1)*np.linalg.norm(1/s,axis=1)
    verify("conditionF", [row["conditionF"] for row in rows],condition,1e-8)
    solution = np.linalg.pinv(a) @ m[fit].T[:,:,None]
    residual = m[fit].T - (a @ solution)[:,:,0]
    verify("algebraic_residual", [row["fitResidualRms"] for row in rows],
           np.sqrt(np.mean(abs(residual)**2,axis=1)))
    for j, item in enumerate(report["standards"]):
        corrected = cal.apply_cal(network(f,m[j])).s[:,0,0]
        difference = abs(corrected-g[j])
        verify("standard_error", [s["errors"][j] for s in rows],difference)
        verify("rms",item["correctedError"]["rms"],np.sqrt(np.mean(difference**2)))
        if len(fit)>3 and j in fit:
            keep = [i for i in fit if i != j]
            other = scikit(f,m[keep],g[keep])
            omitted = abs(other.apply_cal(network(f,m[j])).s[:,0,0]-g[j])
            verify("leave_one_out",item["leaveOneOut"]["rms"],np.sqrt(np.mean(omitted**2)))
            verify("leave_one_out_peak",item["leaveOneOut"]["peak"],np.max(omitted))
    return report, kit


def public_check(folder, export):
    package = Path(rf.__file__).parent / "data" / "one_port.cal"
    digest = base64.urlsafe_b64encode(hashlib.sha256(package.read_bytes()).digest()).decode().rstrip("=")
    if rf.__version__ != "2.3.0" or digest != "u3VRh4UxWJLHIvfy4usduVHQbPCgKlt8RJQ1o275VkI":
        raise ValueError("Use the pinned scikit-rf calibration resource")
    c = rf.data.one_port_cal
    f = c.measured[0].f
    names = [n.name for n in c.ideals]
    if len(names) != 4 or names != [n.name for n in c.measured]:
        raise ValueError("Unexpected standard order")
    for n in c.ideals+c.measured:
        if not np.array_equal(n.f, f) or not np.all(n.z0 == 50):
            raise ValueError("Expected aligned 50 ohm standards")
    m, g = [np.array([x.s[:,0,0] for x in group]) for group in [c.measured,c.ideals]]
    all_four, _ = compare(folder, f, m, g, names)
    data = []
    for i,name in enumerate(names):
        report, kit = compare(folder, f, m, g, names, i)
        held = report["standards"][i]["correctedError"]
        verify("held_vs_omitted",held["rms"],all_four["standards"][i]["leaveOneOut"]["rms"])
        data.append({"held":name,"rms":held["rms"],"peak":held["peak"],"worstHz":held["worstHz"],
                     "maxConditionF":report["worstCondition"]["value"]})
        if export and i == 3:
            export.mkdir(parents=True,exist_ok=True)
            with (export/"public-kit.json").open("x",encoding="utf8") as handle:
                json.dump(kit,handle,allow_nan=False)
            with (export/"public-load.s1p").open("x",encoding="ascii") as handle:
                handle.write("# Hz S RI R 50\n")
                for hz,z in zip(f,m[i]):
                    handle.write(f"{hz} {z.real} {z.imag}\n")
    return {"resource":"skrf/data/one_port.cal","startHz":float(f[0]),"stopHz":float(f[-1]),
            "points":len(f),"fourStandardMaxConditionF":all_four["worstCondition"]["value"],"heldOut":data}


def synthetic(folder):
    kit_path = KIT / "standards.json"
    kit = json.loads(kit_path.read_text(encoding="utf8"))
    rows = kit["standards"]
    names = [s["definitionName"] for s in rows]
    measured, defined = [[rf.Network(str(KIT/s[key])) for s in rows]
                         for key in ("measuredName","definitionName")]
    f = measured[0].f
    m,g = [np.array([n.s[:,0,0] for n in nets]) for nets in (measured,defined)]
    report,_ = compare(folder, f, m, g, names, 4)
    raw = rf.Network(str(KIT / "dut-measured.s1p"))
    dut = rf.Network(str(EX / "antenna.s1p"))
    calibrated = folder / "corrected.s1p"
    calibrated.write_text(cli("kit-apply", KIT/"dut-measured.s1p",kit_path), encoding="ascii")
    result = rf.Network(str(calibrated))
    verify("dut_correction",result.s,scikit(f,m[:4],g[:4]).apply_cal(raw).s)
    comparisons = []
    for label, indices in [("ideal",3),("defined",3),("multi",4)]:
        defs = g[:indices].copy()
        if label == "ideal":
            defs[:] = np.array([1,-1,0])[:,None]
        cal = scikit(f,m[:indices],defs)
        check = cal.apply_cal(measured[4]).s-defined[4].s
        diff = cal.apply_cal(raw).s-dut.s
        comparisons.append({"model":label,"checkRms":float(np.sqrt(np.mean(abs(check)**2))),
                            "dutRms":float(np.sqrt(np.mean(abs(diff)**2)))})
    verify("demo_check",report["standards"][4]["correctedError"]["rms"],comparisons[-1]["checkRms"])
    return comparisons


def randomized(folder):
    rng = np.random.default_rng(13047)
    f = np.linspace(1e9,3e9,101)
    # Generate known definitions with varying phase and amplitude at each point.
    g = rng.uniform(.25,.98,(8,len(f)))*np.exp(1j*(np.arange(8)[:,None]*2*np.pi/8 +
        rng.normal(0,.12,(8,len(f)))))
    d,b,t = [scale*np.exp(1j*rng.uniform(-np.pi,np.pi,len(f))) for scale in (.04,.11,.82)]
    noise = (rng.normal(size=g.shape)+1j*rng.normal(size=g.shape))/np.sqrt(2)
    cases = []
    for count in range(3,9):
        for rms in (0,.0001,.001,.01):
            m = d + t*g/(1-b*g) + rms*noise
            report,_ = compare(folder,f,m[:count],g[:count],[str(i) for i in range(count)])
            cases.append({"standards":count,"rms":rms,"maxConditionF":report["worstCondition"]["value"]})
    return cases


def solve(x):
    # Independent batched SVD for each perturbed DUT and standard set.
    z = x[:,0::2]+1j*x[:,1::2]
    u, m, g = z[:,0],z[:,1:5],z[:,5:]
    a = np.stack((np.ones_like(m),g,g*m),axis=-1)
    d,alpha,b = (np.linalg.pinv(a) @ m[:,:,None])[:,:,0].T
    result = (u-d)/(alpha+b*u)
    return np.stack((result.real,result.imag),axis=-1)


def uncertainty(folder):
    settings = EX / "kit-uncertainty.json"
    def run(config, freq):
        return json.loads(cli("kit-uncertainty", KIT/"dut-measured.s1p",freq,KIT/"standards.json",config))
    rng = np.random.default_rng(13221)
    dense = folder / "dense.json"
    results = []
    for hz in (1550000000,2450000000,3350000000):
        report = run(settings,hz)
        x = np.array(report["nominalInput"])
        eps = 1e-5*np.eye(len(x))
        jac = ((solve(x+eps)-solve(x-eps))/(2e-5)).T
        verify("jacobian",report["jacobian"],jac,2e-8)
        nominal = solve(x[None,:])[0]
        verify("nominal",report["terms"][0]["nominal"],nominal)
        factor = rng.normal(size=(len(x),13))*1e-4
        cov = factor @ factor.T
        cov = (cov+cov.T)/2
        dense.write_text(json.dumps({"units":"linear-ri","basis":report["basis"],"covariance":cov.tolist(),
                                     "seed":14,"trials":0}), encoding="utf8")
        coupled = run(dense,hz)
        verify("dense_covariance",coupled["outputCovariance"],jac @ cov @ jac.T,1e-13)
        verify("dense_rank",coupled["rank"],13,0)
        for i,source in enumerate(coupled["terms"][0]["sourceBudget"]):
            block = slice(2*i,2*i+2)
            local = jac[:,block]
            verify("source_gain",source["gain"],np.linalg.norm(local)/np.sqrt(2),2e-8)
            verify("source_variance",source["variance"],np.trace(local @ cov[block,block] @ local.T),1e-13)
        scale = np.repeat([.00035,.00035,.0005], [2,8,8])/np.sqrt(2)
        linear = jac @ np.diag(scale**2) @ jac.T
        verify("output_covariance",report["outputCovariance"],linear,1e-13)
        delta = np.concatenate([solve(x+scale*rng.normal(size=(4096,len(x))))-nominal for _ in range(32)])
        sim_rms = np.sqrt(np.mean((delta**2).sum(axis=1)))
        fraction = np.mean(np.sum((delta @ np.linalg.inv(linear))*delta,axis=1) <= -2*np.log(.05))
        predicted = np.sqrt(np.trace(linear))
        if abs(sim_rms/predicted-1)>.015 or abs(fraction-.95)>.005:
            raise AssertionError("Simulation and linear prediction disagree")
        results.append({"frequencyHz":hz,"trials":len(delta),"predictedRms":float(predicted),
                        "observedRms":float(sim_rms),"coverage":float(fraction)})
    return results


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output",type=Path)
    parser.add_argument("--export-public",type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        data = {"scikitRF":rf.__version__,"numpy":np.__version__,"public":public_check(folder,args.export_public),
                "demo":synthetic(folder),"random":randomized(folder),"simulation":uncertainty(folder),"maxError":errors}
    if args.output:
        args.output.write_text(json.dumps(data,indent=2,allow_nan=False)+"\n", encoding="utf8")
    print(json.dumps({k:v for k,v in data.items() if k!="random"},indent=2,allow_nan=False))
