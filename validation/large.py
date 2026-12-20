"""Measure full-size synthetic sweeps in Edge. Timing includes UI work."""
import argparse
import csv
import json
from math import sin, cos, tau, isfinite
from pathlib import Path
import tempfile
from time import perf_counter
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("edge", type=Path)
parser.add_argument("--output", type=Path)
args = parser.parse_args()
binary = args.edge.resolve(strict=True)
if binary.name not in ("msedge.exe", "msedge", "Microsoft Edge", "microsoft-edge"):
    raise ValueError("Specify Microsoft Edge explicitly")
html = Path(__file__).resolve().parent.parent / "docs" / "index.html"


def write_sweep(folder, ports):
    path = Path(folder) / f"large.s{ports}p"
    with path.open("w", encoding="ascii", newline="\n") as f:
        f.write("# Hz S RI R 50\n")
        for i in range(100001):
            hz = 1_000_000_000 + i * 10000
            phase = -tau * hz * 7e-9
            g = f"{0.2*cos(phase):.12g} {0.2*sin(phase):.12g}"
            t = f"{0.72*cos(phase/2):.12g} {0.72*sin(phase/2):.12g}"
            f.write(f"{hz} {g}" + (f" {t} {t} {g}" if ports == 2 else "") + "\n")
    return path


def run(browser, path):
    page = browser.new_page(viewport={"width":1280, "height":900})
    page.set_default_timeout(60000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: errors.append(r.url) if not r.url.startswith("file:") else None)
    page.goto(html.as_uri())
    start = perf_counter()
    page.locator("#upload").set_input_files(path)
    page.locator("#meta").filter(has_text="100001").wait_for()
    opened = perf_counter() - start
    drag = page.evaluate("""() => {
        const s = document.getElementById('slider')
        const times = []
        for (let i=0; i<30; ++i) {
            const begin = performance.now()
            s.value = String(1000+i*3000)
            s.dispatchEvent(new Event('input'))
            times.push(performance.now()-begin)
        }
        return times.sort((a,b)=>a-b)
    }""")
    assert page.locator("#freq").input_value() == "1880"
    for mode in ("phase","delay","mag"):
        page.locator(f'[data-mode="{mode}"]').click()
    if path.suffix == ".s2p":
        page.locator('[data-trace="2"]').click()
        page.locator('[data-port="3"]').click()
    start = perf_counter()
    page.locator('[data-tab="echo"]').click()
    page.locator("#echoPlot").wait_for()
    elapsed = perf_counter() - start
    assert "0.190735 ns" in page.locator("#result").inner_text()
    page.locator("#zoom").click()
    page.locator("#zoom").click()
    start = perf_counter()
    if path.suffix == ".s1p":
        page.locator("#keep").click()
        page.locator("#name").filter(has_text="保留门内").wait_for()
        assert "门控前" in page.locator("#result").inner_text()
        operation = {"keep_gate_s":round(perf_counter()-start,3)}
    else:
        page.locator('[data-tab="cal"]').click()
        # De-embedding the raw network from itself should give a through.
        page.locator("#leftFile").set_input_files(path)
        page.locator("#strip").click()
        page.locator("#gainToggle").click()
        page.locator("#gainPlot").wait_for()
        assert "S22" in page.locator("#gainValues").inner_text()
        assert "0.00 dB" in page.locator("#values").inner_text()
        page.locator("#worstNoise").click()
        operation = {"fixture_and_noise_s":round(perf_counter()-start,3)}
    start = perf_counter()
    page.locator('[data-tab="uncertainty"]').click()
    page.locator("#ucStatus").filter(has_text="8192 / 8192").wait_for()
    page.locator("#ucJson:enabled").wait_for()
    operation["uncertainty_point_s"] = round(perf_counter()-start, 3)
    assert ("2 / 2" if path.suffix == ".s1p" else "16 / 16") in page.locator("#ucRank").inner_text()
    page.locator("#ucCsv").click()
    page.locator("#ucCancel").click()
    assert "取消" in page.locator("#ucStatus").inner_text()
    start = perf_counter()
    with page.expect_download() as capture:
        page.locator("#ucCsv").click()
    saved = capture.value.path()
    operation["uncertainty_csv_s"] = round(perf_counter()-start, 3)
    operation["uncertainty_csv_bytes"] = saved.stat().st_size
    with saved.open(encoding="utf8", newline="") as handle:
        rows = csv.reader(handle)
        header = next(rows)
        assert len(header) == (10 if path.suffix == ".s1p" else 37)
        assert header[:2] == ["Hz", "S11_rms"]
        count = 0
        for row in rows:
            assert len(row) == len(header) and int(row[0]) == 1_000_000_000 + count * 10000
            assert all(isfinite(float(cell)) for cell in row[1:] if cell)
            assert float(row[1]) > 0
            count += 1
        assert count == 100001
        operation["uncertainty_rows"] = count
    page.locator("#undo").click()
    assert path.name == page.locator("#name").inner_text()
    assert page.locator("#freq").input_value() == "1880"
    assert page.locator("#errors").is_hidden()
    assert not errors, errors
    page.close()
    return {"file":path.name,"bytes":path.stat().st_size,"import_s":round(opened,3),
            "marker_median_ms":round((drag[14]+drag[15])/2,2),"marker_p95_ms":round(drag[28],2),
            "echo_s":round(elapsed,3),**operation}


with sync_playwright() as p, tempfile.TemporaryDirectory() as temp:
    browser = p.chromium.launch(executable_path=str(binary),headless=True)
    try:
        result = {"edge":browser.version, "points":100001, "marker_changes":30,
                  "sweeps":[run(browser,write_sweep(temp,j)) for j in [1,2]]}
        print(json.dumps(result,indent=2))
        if args.output:
            args.output.write_text(json.dumps(result,indent=2)+"\n", encoding="utf8")
    finally:
        browser.close()
