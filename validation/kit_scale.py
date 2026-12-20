"""Exercise both ends of the 120,000 standard-point limit with exact networks."""
import argparse
import cmath
import csv
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from playwright.sync_api import sync_playwright


def generate(folder, count, fits, checks):
    f = [1_000_000_000 + i*50_000 for i in range(count)]

    def measurement(hz, z):
        delay = cmath.exp(-2j*math.pi*hz*1e-10)
        return .049*delay + .84*delay**2*z/(1-.11*delay*z)

    def ri(z):
        return [z.real, z.imag]

    standards = []
    for j in range(fits+checks):
        # Distinct radii keep the four check files separate from the fitted set.
        radius = .84 if j < fits else .55
        g = [radius*cmath.exp(2j*math.pi*(j/fits-hz*(j+1)*2e-12)) for hz in f]
        standards.append({"role":"fit" if j < fits else "check",
                          "measuredName":f"reading-{j}", "definitionName":f"known-{j}",
                          "measured":[ri(measurement(hz,z)) for hz,z in zip(f,g)],
                          "definition":[ri(z) for z in g]})
    kit = folder/"scale.json"
    kit.write_text(json.dumps({"format":"wavebench.one-port.v1","z0":50,
                               "frequenciesHz":f,"standards":standards},
                              separators=(",",":"),allow_nan=False),encoding="utf8")
    raw = folder/"input.s1p"
    dut = [.43*cmath.exp(-2j*math.pi*hz*1.2e-9) for hz in f]
    with raw.open("w",encoding="ascii") as out:
        print("# Hz S RI R 50",file=out)
        for hz,z in zip(f,dut):
            print(hz,*ri(measurement(hz,z)),file=out)
    return kit,raw,dut,f


def check_case(browser, html, folder, fits, checks):
    count = 120000//(fits+checks)
    kit,raw,dut,grid = generate(folder,count,fits,checks)
    page = browser.new_page(viewport={"width":1366,"height":980},accept_downloads=True)
    page.set_default_timeout(120_000)
    failures = []
    page.on("pageerror",lambda err: failures.append(str(err)))
    page.on("request",lambda r: failures.append(r.url) if not r.url.startswith("file:") else None)
    page.goto(html.as_uri()+"#kit")
    at = page.locator
    at("#kitWorst").wait_for()
    with page.expect_file_chooser() as chooser:
        at("#kitOpen").click()
    chooser.value.set_files(raw)
    at("#name").filter(has_text=raw.name).wait_for()
    at("#kitFile").set_input_files(kit)
    at("#kitCancel").click()
    assert "已取消" in at("#kitStatus").inner_text() and at("#kitReport").is_disabled()
    start = perf_counter()
    at("#kitRun").click()
    at("#kitWorst").wait_for()
    seconds = perf_counter()-start
    assert f"{fits} 件拟合" in at("#kitStatus").inner_text()
    assert f"{checks} 件独立核查" in at("#kitStatus").inner_text()
    with page.expect_download() as capture:
        at("#kitDut").click()
    rows = Path(capture.value.path()).read_text(encoding="ascii").splitlines()[2:]
    assert len(rows)==count
    peak = 0
    for line,hz,z in zip(rows,grid,dut):
        f,re,im = map(float,line.split())
        assert f==hz
        err = abs(complex(re,im)-z)
        assert err<1e-12
        peak = max(peak,err)
    with page.expect_download() as capture:
        at("#kitCsv").click()
    with Path(capture.value.path()).open(encoding="utf8") as handle:
        reader = csv.reader(handle)
        assert len(next(reader))==9+fits+checks
        for hz in grid:
            values = list(map(float,next(reader)))
            assert values[0]==hz and len(values)==9+fits+checks
            assert all(math.isfinite(v) for v in values) and max(map(abs,values[8:]))<1e-12
        assert next(reader,None) is None
    at("#kitPropagate").click()
    at("#ucStatus").filter(has_text="4096 / 4096").wait_for()
    dim = 2+4*fits
    assert f"{dim} / {dim}" in at("#ucRank").inner_text()
    start = perf_counter()
    with page.expect_download(timeout=120_000) as capture:
        at("#ucCsv").click()
    data = Path(capture.value.path())
    exported = perf_counter()-start
    with data.open(encoding="utf8") as handle:
        reader = csv.reader(handle)
        assert len(next(reader))==10
        for hz in grid:
            values = list(map(float,next(reader)))
            assert len(values)==10 and values[0]==hz and values[1]>0
            assert all(math.isfinite(v) for v in values)
        assert next(reader,None) is None
    assert not failures,failures
    page.close()
    return {"points":count,"fits":fits,"checks":checks,"kitBytes":kit.stat().st_size,"maxDutError":peak,
            "solveSeconds":round(seconds,3),"uncertaintyCsvSeconds":round(exported,3),"inputDimension":dim}


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("edge",type=Path)
    parser.add_argument("--output",type=Path)
    args = parser.parse_args()
    edge = args.edge.resolve(strict=True)
    if edge.name not in ("msedge.exe","msedge","Microsoft Edge","microsoft-edge"):
        raise ValueError("Specify Microsoft Edge explicitly")
    html = Path(__file__).resolve().parent.parent/"docs"/"index.html"
    with sync_playwright() as p, TemporaryDirectory() as directory:
        browser = p.chromium.launch(executable_path=str(edge),headless=True)
        try:
            result = {"edge":browser.version,"runs":[check_case(browser,html,Path(directory),fits,checks)
                                                     for fits,checks in [(3,0),(8,4)]]}
        finally:
            browser.close()
    report = json.dumps(result,indent=2,allow_nan=False)+"\n"
    if args.output:
        args.output.write_text(report,encoding="utf8")
    print(report)
