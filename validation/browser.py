"""Run offline UI tests with an explicitly selected Microsoft Edge binary."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument("edge", type=Path, help="Absolute path to Microsoft Edge executable")
parser.add_argument("--screens", type=Path)
parser.add_argument("--offline", type=Path, help="Extracted offline release folder")
args = parser.parse_args()
binary = args.edge.resolve(strict=True)
if binary.name not in ("msedge.exe", "msedge", "Microsoft Edge", "microsoft-edge"):
    raise ValueError("Specify Microsoft Edge explicitly")


def smoke(browser):
    page = browser.new_page(viewport={"width":1440, "height":1060}, accept_downloads=True)
    errors = []
    requests = []
    page.on("pageerror", lambda ex: errors.append((page.viewport_size,ex.stack)))
    page.on("request", lambda r: requests.append(r.url))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.set_default_timeout(5000)
    folder = args.offline.resolve(strict=True) if args.offline else root
    source = folder / "WaveBench.html" if args.offline else root / "docs" / "index.html"
    page.goto(source.as_uri())
    at = lambda selector: page.locator(selector)
    text = lambda key: at("#" + key).inner_text()
    click = lambda key: at("#" + key).click()
    tab = lambda key: at('[data-tab="' + key + '"]').click()
    choose = lambda key: at("#example").select_option(key)
    fill = lambda key, v: at("#" + key).fill(str(v))
    value = lambda key: at("#" + key).input_value()

    def save(name):
        if args.screens:
            args.screens.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=args.screens / (name+".png"),full_page=True)

    def download(key):
        with page.expect_download() as capture:
            click(key)
        return Path(capture.value.path()).read_text(encoding="utf8")

    def send(key, name):
        at("#" + key).set_input_files(folder / "examples" / name)
        page.wait_for_timeout(120)

    def layout():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (text("name"),page.viewport_size)
        assert at("#tabs button").evaluate_all("items=>items.every(x=>x.scrollWidth <= x.clientWidth+1)")
        for key in ["response","smith"]:
            assert at("#"+key).evaluate("c=>c.width>100 && c.height>100 && c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v>0)")

    assert "通过" in text("result")
    assert "2.45 GHz" in text("name")
    assert "-1.07" in text("values")
    layout()
    save("dashboard")
    click("help")
    at(".close").click()
    before = at("#response").screenshot()
    at("#response").click(position={"x":120,"y":120})
    assert float(value("freq")) < 2200
    assert at("#response").screenshot() != before
    at("#smith").click(position={"x":120,"y":120})
    at("#slider").press("Home")
    assert value("freq") == "1550"
    fill("freq",2450)
    at("#freq").press("Enter")
    for key in ["phase","delay","mag"]:
        at('[data-mode="'+key+'"]').click()
        assert {"phase":"°", "delay":"ns", "mag":"dB"}[key] in text("values")
        if key != "mag":
            assert "dB" not in text("values")
    at('[data-port="3"]').click()
    assert "S22" in text("values")
    at('[data-trace="3"]').click()
    fill("il",-0.5)
    assert not text("result").strip()
    click("run")
    assert "超限" in text("result")
    click("jump")
    assert float(value("freq")) == 2352.8
    fill("stop",5000)
    click("run")
    assert "Band" in text("errors")
    choose("load")
    assert "E12" in text("result")
    save("matching")
    click("apply0")
    assert "┄" in text("traces")
    click("undo")
    assert "天线" in text("name")
    choose("cable")
    assert "2.3767" in text("result")
    assert "0.69561" in text("peak1")
    assert at(".peak").count() == 2
    save("echo")
    if args.screens:
        at(".lab").screenshot(path=args.screens / "echo-panel.png")
    click("zoom")
    at("#echoPlot").click(position={"x":160, "y":120})
    assert float(value("gateCenter")) > 30
    click("zoom")
    click("peak1")
    assert float(value("gateCenter")) == 7.03125
    assert "0.69561" in text("gatePosition")
    fill("gateWidth",0)
    assert at("#keep").is_disabled()
    assert at("#peak1").get_attribute("aria-pressed") == "false"
    assert "检查" in text("gatePosition")
    fill("gateWidth",6)
    assert at("#keep").is_enabled()
    assert len(download("traceCsv").splitlines()) == 4097
    click("keep")
    assert "门控前" in text("result") and "┄" in text("traces")
    assert at(".peak").count() == 1 and "7.03125" in text("peak0")
    click("export")
    gated = json.loads(download("json"))
    assert gated["steps"][-1]["mode"] == "keep"
    assert gated["steps"][-1]["center"] == 7.03125e-9
    assert len(gated["experiment"]["peaks"]) == 1
    save("gated")
    click("undo")
    assert at(".peak").count() == 2
    assert float(value("gateCenter")) == 7.03125
    click("peak0")
    fill("vf",0.8)
    click("run")
    click("reject")
    assert float(value("vf")) == 0.8
    assert at(".peak").count() == 1 and "7.03125" in text("peak0")
    click("undo")
    fill("threshold",-10)
    click("run")
    assert at(".peak").count() == 1
    at("#window").select_option("rect")
    assert float(value("threshold")) == -12
    fill("vf",2)
    click("run")
    assert "VF" in text("errors")
    choose("coil")
    assert "3.3 nH" in text("result") and "120 RMS" in text("result")
    assert len(download("saveFit").splitlines()) == 303
    fill("split",6400)
    click("fit")
    assert "holdout" in text("errors") and "┄" not in text("traces")
    choose("fixture")
    click("quick")
    assert "-1.07" in text("values")
    assert "+1.56 dB" in text("difference")
    click("export")
    report = json.loads(download("json"))
    assert report["steps"][0]["input"] == "fixture"
    assert report["steps"][1]["op"] == "deembed"
    assert report["experiment"]["samples"] == 55
    assert report["steps"][1]["noise"]["worst"]["channel"] == "S11"
    assert "2.13" in text("lesson")
    click("gainToggle")
    assert "S22" in text("gainValues")
    at("#gainPlot").click(position={"x":160,"y":140})
    assert float(value("freq")) < 2000
    click("worstNoise")
    assert float(value("freq")) == 2939.6
    assert "6.57 dB" in text("gainValues")
    # Exercise the same zero-size observer callback seen while navigating away.
    page.evaluate("document.querySelector('main').hidden=true")
    page.wait_for_timeout(120)
    page.evaluate("document.querySelector('main').hidden=false")
    page.wait_for_timeout(120)
    assert not errors, errors
    gain_rows = download("gainCsv").splitlines()
    assert len(gain_rows) == 502
    assert gain_rows[0] == "Hz,S11_gain_dB,S21_gain_dB,S12_gain_dB,S22_gain_dB"
    assert "2939600000" in [row.split(",")[0] for row in gain_rows]
    if args.screens:
        at("#gainPanel").screenshot(path=args.screens / "noise.png")
    for mode, unit in [("phase","°"), ("delay","ns")]:
        at('[data-mode="'+mode+'"]').click()
        assert unit in text("difference") and "dB" not in text("difference")
    choose("osl")
    assert at("#gainPanel").is_hidden()
    click("osl")
    assert "OSL" in text("name")
    send("upload","fixture-raw.s2p")
    tab("cal")
    send("leftFile","fixture-left.s2p")
    send("rightFile","fixture-right.s2p")
    click("strip")
    at("#name").filter(has_text="去嵌").wait_for()
    assert "-1.07" in text("values")
    send("upload","osl-raw.s1p")
    tab("cal")
    for key in ["open","short","load"]:
        send(key+"File","osl-"+key+".s1p")
    click("osl")
    at("#name").filter(has_text="OSL").wait_for()
    tab("cal")
    fill("ref",75)
    click("plane")
    assert "75 Ω" in text("meta")
    send("overlayFile","antenna.s1p")
    assert "参考阻抗" in text("notice")
    send("upload","filter.s2p")
    send("overlayFile","fixture-raw.s2p")
    assert "fixture-raw.s2p" in text("traces")
    at(".overlay").click()
    assert "fixture-raw" not in text("traces")
    click("export")
    assert len(download("csv").splitlines()) == 502
    click("export")
    assert json.loads(download("json"))["analysis"]["samples"] == 501
    click("export")
    assert "# Hz S RI R 50" in download("snp")
    at("#upload").set_input_files({"name":"bad.s2p","mimeType":"text/plain","buffer":b"#\n1 0 0"})
    at("#notice").wait_for(state="visible")
    assert "filter.s2p" == text("name")
    at("#upload").set_input_files({"name":"<svg onload=alert(1)>.s1p","mimeType":"text/plain","buffer":b"#\n1 1 0"})
    page.wait_for_timeout(180)
    assert at("#name svg").count() == 0 and "onload" in text("name")
    assert "∞" in text("values")
    choose("filter")
    tab("filter")
    at("#loss").select_option("esr")
    click("generate")
    click("testFilter")
    assert "/ 200" in text("experiment")
    assert "RL1" in download("downloadSpice")
    assert len(download("downloadBom").splitlines()) == 7
    assert download("downloadSvg").startswith("<svg")
    save("circuit")
    fill("center",1000)
    fill("width",2000)
    fill("order",1)
    click("generate")
    assert float(value("freq")) == 1000
    assert "半功率" in text("result") and "加载 Q" in text("result")
    click("language")
    assert "Filter design" in text("tabs")
    choose("filter")
    assert "PASS" in text("result")
    save("english")
    for width in (320,390,768,1024,1366):
        page.set_viewport_size({"width":width,"height":850})
        page.wait_for_timeout(120)
        for key in ("band","filter","cal","echo","match","extract"):
            tab(key)
            layout()
        choose("cable")
        layout()
        assert at("#peak1").is_visible()
        if width == 390:
            save("echo-mobile")
            click("language")
            layout()
            save("echo-phone-zh")
            click("language")
        choose("fixture")
        click("quick")
        click("gainToggle")
        layout()
        assert at("#gainPanel").is_visible()
        choose("load")
        layout()
        choose("filter")
        if width == 390:
            save("mobile")
    assert not errors, errors
    assert len(requests) == 1 and requests[0].startswith("file:"), requests
    page.close()
    print("Edge UI passed: 5 widths, 6 tabs, 6 models, file import, OSL, fixtures, gating, noise gain, 10 downloads, no network")


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(binary), headless=True)
    print("Microsoft Edge", browser.version)
    try:
        smoke(browser)
    finally:
        browser.close()
