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
parser.add_argument("--public-case", type=Path, help="Local replay from standards.py --export-public")
args = parser.parse_args()
binary = args.edge.resolve(strict=True)
if binary.name not in ("msedge.exe", "msedge", "Microsoft Edge", "microsoft-edge"):
    raise ValueError("Specify Microsoft Edge explicitly")


def smoke(browser):
    page = browser.new_page(viewport={"width":1440, "height":1060}, accept_downloads=True)
    errors = []
    requests = []
    downloads = []
    page.on("pageerror", lambda ex: errors.append((page.viewport_size,ex.stack)))
    page.on("request", lambda r: requests.append(r.url))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.set_default_timeout(5000)
    folder = args.offline.resolve(strict=True) if args.offline else root
    source = folder / "WaveBench.html" if args.offline else root / "docs" / "index.html"
    page.goto(source.as_uri())
    # Exercise the finder without loading a different dataset.
    browser_page = page
    browser_page.locator('#lab-find').click()
    search = browser_page.locator('#lab-finder input')
    rows = browser_page.locator('#lab-finder .lf-row')
    assert rows.count() >= 2 and 'undefined' not in browser_page.locator('#lab-finder').inner_text()
    search.press('ArrowUp')
    assert rows.last.evaluate("e => e.classList.contains('lf-current')")
    assert rows.last.get_attribute('target') == '_blank'
    search.fill('zzzz-no-matches')
    search.press('Enter')
    assert rows.count() == 0 and search.is_visible()
    search.fill('Time domain')
    assert rows.count() > 0
    search.press('Escape')
    assert not search.is_visible()
    # Invalid links must not replace the active experiment or survive a reload.
    current = browser_page.evaluate("location.hash")
    assert current
    for fragment in ['invalid-view', current + '/invalid-view/extra']:
        browser_page.evaluate("value => { location.hash = value }", fragment)
        browser_page.wait_for_function("previous => location.hash === previous", arg=current)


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
        downloads.append(capture.value.suggested_filename)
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
    def wait_sim():
        page.wait_for_function("""() => {
          const b=document.getElementById('ucRun')
          return b && !b.disabled && document.getElementById('ucStatus').textContent.includes('/')
        }""")

    def standards():
        choose("kit")
        at("#kitWorst").wait_for()
        assert "4 件拟合" in text("kitStatus") and "1 件独立核查" in text("kitStatus")
        assert "0.00052658" in text("kitSummary")
        page.evaluate("""() => {
            document.getElementById('kitRun').click()
            document.getElementById('kitCancel').click()
        }""")
        page.wait_for_timeout(150)
        assert "已取消" in text("kitStatus") and at("#kitResults").is_hidden()
        assert at("#kitApply").is_disabled() and at("#kitReport").is_disabled()
        click("kitRun")
        at("#kitWorst").wait_for()
        assert at("#kitPlot").evaluate("c=>c.width>200 && c.height>100 && c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v)")
        if args.screens:
            at(".lab").screenshot(path=args.screens / "standards.png")
        click("kitWorst")
        assert float(value("freq")) == 2306
        at("#kitDetails summary").click()
        assert "verify-measured.s1p" in text("kitTable")
        if args.screens:
            at("#kitDetails").screenshot(path=args.screens / "standards-table.png")
        at("#kitDetails summary").click()
        at("#kitPlot").click(position={"x":135,"y":90})
        assert float(value("freq")) < 2306
        for mode, key in [("terms","方向性"),("condition","κF"),("error","核查件")]:
            at("#kitView").select_option(mode)
            assert key in text("kitLegend")
        report = json.loads(download("kitReport"))
        assert report["standards"][0]["leaveOneOut"]["rms"] > 0
        assert report["standards"][4]["role"] == "check"
        assert len(download("kitCsv").splitlines())==502
        assert len(download("kitDut").splitlines())==503
        kit = json.loads(download("kitSave"))
        assert kit["format"]=="wavebench.one-port.v1"
        click("kit_ideal")
        at("#kitWorst").wait_for()
        assert "0.19219" in text("kitSummary")
        click("kit_defined")
        at("#kitWorst").wait_for()
        assert "0.00074075" in text("kitSummary")
        click("kit_multi")
        at("#kitWorst").wait_for()
        click("kitApply")
        assert "校准结果" in text("name")
        assert "┄" in text("traces")
        click("undo")
        at("#kitWorst").wait_for()
        click("kitEdit")
        at("#kitRole4").select_option("fit")
        assert at("#kitResults").is_hidden() and at("#kitApply").is_disabled()
        click("kitRun")
        at("#kitWorst").wait_for()
        assert "未提供独立核查件" in text("kitSummary")
        at("#kitRole4").select_option("check")
        click("kitRemove3")
        click("kitAdd")
        click("kitRun")
        assert "补齐" in text("kitError")
        send("kitUpload4_0","kit/delay-measured.s1p")
        send("kitUpload4_1","kit/delay-defined.s1p")
        click("kitRun")
        at("#kitWorst").wait_for()
        assert "0.00052658" in text("kitSummary")
        at("#kitFile").set_input_files({"name":"bad.json","mimeType":"application/json","buffer":b'{"Format":1}'})
        at("#kitError").filter(has_text="Invalid calibration").wait_for()
        assert at("#kitApply").is_disabled() and at("#kitReport").is_disabled()
        kit["standards"][0]["measuredName"] = "<svg onload=alert(1)>"
        at("#kitFile").set_input_files({"name":"local.json","mimeType":"application/json","buffer":json.dumps(kit).encode()})
        at("#kitWorst").wait_for()
        assert at("#kitTable svg").count()==0 and "onload" in at("#kitTable").text_content()
        with page.expect_file_chooser() as dialog:
            click("kitOpen")
        dialog.value.set_files(folder / "examples" / "kit" / "dut-measured.s1p")
        at("#name").filter(has_text="dut-measured.s1p").wait_for()
        send("kitFile","kit/standards.json")
        at("#kitWorst").wait_for()
        click("kitPropagate")
        wait_sim()
        assert "18 / 18" in text("ucRank")
        assert "校准后" in text("ucNominal") and "标准定义" in text("ucBudget")
        at("#ucSources summary").click()
        assert at("#ucSourceList tbody tr").count() == 9
        assert "delay-defined.s1p" in text("ucSourceList") and "verify" not in text("ucSourceList")
        if args.screens:
            at("#ucSources").screenshot(path=args.screens / "standards-budget.png")
        at("#ucSources summary").click()
        if args.screens:
            at(".lab").screenshot(path=args.screens / "standards-uncertainty.png")
        combined = json.loads(download("ucJson"))
        assert abs(combined["terms"][0]["rms"]-.0005991646617)<1e-11
        assert combined["simulation"]["accepted"]==4096
        assert len(combined["calibration"]["sources"]) == 9
        matrix = download("ucMatrix")
        at("#ucFile").set_input_files({"name":"matrix.json","mimeType":"application/json","buffer":matrix.encode()})
        at("#ucCustom").wait_for()
        wait_sim()
        assert json.loads(download("ucJson"))["simulation"] == combined["simulation"]
        assert len(download("ucCsv").splitlines()) == 502
        click("ucPreset")
        wait_sim()
        fill("definitionRms",-1)
        click("ucRun")
        assert "RMS" in text("ucError") and at("#ucJson").is_disabled()
        # Propagate the mean of three distinct one-port sweeps through the kit.
        # Only the raw DUT reading has uncertainty until extra errors are set.
        tab("repeat")
        raw = (folder/"examples"/"kit"/"dut-measured.s1p").read_text(encoding="ascii")
        repeats = []
        for i,(dx,dy) in enumerate([(0,0),(.001,0),(0,.001)]):
            rows = ["# Hz S RI R 50"]
            for line in raw.splitlines()[2:]:
                hz,re,im = line.split()
                rows.append(f"{hz} {float(re)+dx} {float(im)+dy}")
            repeats.append({"name":f"dut-{i}.s1p","mimeType":"text/plain","buffer":"\n".join(rows).encode()})
        at("#repeatFiles").set_input_files(repeats)
        at("#name").filter(has_text="Mean").wait_for()
        tab("kit")
        send("kitFile","kit/standards.json")
        at("#kitWorst").wait_for()
        click("kitPropagate")
        wait_sim()
        assert "3 份扫频" in text("ucCustom") and "2 / 18" in text("ucRank")
        group = json.loads(download("ucJson"))
        assert group["repeats"]["n"] == 3
        assert group["terms"][0]["variance"]["standard"] == group["terms"][0]["variance"]["definition"] == 0
        assert abs(group["covariance"][0][0]-1e-6/9)<1e-18
        at("#ucAdditional summary").click()
        fill("standardRms",.00035)
        click("ucRun")
        wait_sim()
        assert "10 / 18" in text("ucRank")
        if args.public_case:
            choose("kit")
            at("#kitWorst").wait_for()
            with page.expect_file_chooser() as dialog:
                click("kitOpen")
            dialog.value.set_files(args.public_case / "public-load.s1p")
            at("#name").filter(has_text="public-load.s1p").wait_for()
            at("#kitFile").set_input_files(args.public_case / "public-kit.json")
            at("#kitWorst").wait_for()
            public = json.loads(download("kitReport"))
            assert public["fitCount"] == 3 and public["points"] == 201
            check = public["standards"][3]
            assert check["role"] == "check" and check["correctedError"]["worstHz"] == 500000000000
            assert abs(check["correctedError"]["rms"]-.0908866815374111) < 1e-12
            click("kitWorst")
            assert float(value("freq")) == 500000
            at("#kitDetails summary").click()
            layout()
            if args.screens:
                at(".lab").screenshot(path=args.screens / "standards-public.png")
            print("Replayed scikit-rf load in Edge", check["correctedError"])
        assert not errors, errors
        choose("filter")

    standards()
    def uncertainty():
        choose("fixture")
        tab("uncertainty")
        wait_sim()
        assert "24 / 24" in text("ucRank")
        assert "S21" in text("ucPlotTitle")
        assert "8192 / 8192" in text("ucStatus")
        assert "交叉项" in text("ucBudget")
        assert "去嵌后标称值" in text("ucNominal")
        assert at("#ucPlot").evaluate("c=>c.width>150 && c.height>150 && c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v)")
        if args.screens:
            at(".lab").screenshot(path=args.screens / "uncertainty.png")
        report = json.loads(download("ucJson"))
        assert len(report["jacobian"]) == 8
        assert report["outputBasis"][0] == "output.S11.re"
        at("#ucCorrelation summary").click()
        at("#ucMap button").first.wait_for()
        assert at("#ucMap button").count() == 64
        at('#ucMap button[data-i="0"][data-j="5"]').click()
        assert "S11 Re × S12 Im" in text("ucReadout")
        if args.screens:
            at("#ucCorrelation").screenshot(path=args.screens / "correlation.png")
        at("#ucCorrelation summary").click()
        assert abs(report["terms"][1]["rms"]-.00130647570174)<1e-12
        assert report["terms"][0]["db95"] is None
        assert report["simulation"]["trials"] == 8192
        assert 0.92 < report["simulation"]["terms"][1]["coverage"] < 0.98
        at("#ucChannel").select_option("0")
        assert "接近零" in text("ucWarnings")
        template = download("ucMatrix")
        at("#ucFile").set_input_files({"name":"matrix.json","mimeType":"application/json","buffer":template.encode()})
        at("#ucCustom").wait_for(state="visible")
        wait_sim()
        assert json.loads(download("ucJson"))["simulation"] == report["simulation"]
        sweep = download("ucCsv").splitlines()
        assert len(sweep) == 502 and sweep[0].endswith("S22_angleDeg")
        at("#ucFile").set_input_files({"name":"bad.json","mimeType":"application/json","buffer":b'{"seed":3}'})
        at("#ucError").filter(has_text="Missing field").wait_for()
        assert at("#ucResults").is_hidden()
        assert all(at("#"+key).is_disabled() for key in ["ucMatrix","ucCsv","ucJson"])
        click("ucPreset")
        wait_sim()
        fill("ucFrequency",2939.6)
        at("#ucFrequency").press("Enter")
        assert value("freq") == "2939.6"
        assert "线性结果" in text("ucStatus")
        assert not text("ucError").strip()
        fill("ucTrials",131072)
        click("ucRun")
        click("ucCancel")
        assert "取消" in text("ucStatus")
        fill("ucTrials",4096)
        fill("iqCorrelation",2)
        click("ucRun")
        assert "correlation" in text("ucError")
        assert all(at("#"+key).is_disabled() for key in ["ucMatrix","ucCsv","ucJson"])
        assert at("#ucResults").is_hidden()
        fill("iqCorrelation",0.5)
        click("ucRun")
        wait_sim()
        click("language")
        wait_sim()
        assert "4096 / 4096" in text("ucStatus")
        assert "correlation" in text("ucInputs")
        click("language")
        choose("cable")
        tab("uncertainty")
        wait_sim()
        assert at("#leftRms").count() == 0
        assert "2 / 2" in text("ucRank")
        fill("receiverRms",0)
        click("ucRun")
        wait_sim()
        assert "退化" in text("ucWarnings")
        at("#ucFile").set_input_files(folder / "examples" / "uncertainty-ri.json")
        at("#ucCustom").wait_for(state="visible")
        wait_sim()
        assert "4096 / 4096" in text("ucStatus")
        choose("filter")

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
    uncertainty()
    choose("repeat")
    at("#repeatWorst").wait_for()
    assert "1930 / 4096" in text("repeatOutput")
    if args.screens:
        at(".lab").screenshot(path=args.screens / "repeat.png")
    assert "4004 / 4096" in text("repeatLocations")
    assert "6 / 12" in text("repeatInfluence")
    at("#repeatLocations summary").click()
    assert at("#repeatLocations table").count() == 2
    assert at("#repeatLocations tbody tr").count() == 6
    assert "2117" in text("repeatLocations")
    at("#repeatLocations button").nth(1).click()
    assert float(value("freq")) == 2547.2
    at("#repeatInfluence summary").click()
    assert at("#repeatInfluence tbody tr").count() == 12
    assert "sweep-01.s2p" in text("omitted1")
    assert "0.01452" in text("repeatInfluence")
    if args.screens:
        at("#repeatDiagnostics").screenshot(path=args.screens / "repeat-detail.png")
    at("#repeatLocations summary").click()
    at("#repeatInfluence summary").click()
    click("repeatWorst")
    assert float(value("freq")) == 2352.8
    assert "2.3528" in text("repeatMarker")
    assert len(download("repeatCsv").splitlines()) == 62
    click("repeatEllipse")
    wait_sim()
    assert "12 份扫频" in text("ucCustom")
    assert at("#ucImport").is_hidden()
    same = json.loads(download("ucJson"))
    assert same["repeats"]["n"] == 12
    assert same["repeats"]["frequencyHz"] == 2352800000
    assert abs(same["terms"][1]["rms"]-same["repeats"]["terms"][1]["meanRms"]) < 1e-13
    rows = download("ucCsv").splitlines()
    assert len(rows) == 62
    assert rows[1].split(",")[1] != rows[2].split(",")[1]
    tab("repeat")
    at("#repeatWorst").wait_for()
    files = sorted((folder / "examples" / "repeat").glob("*.s2p"))
    assert len(files) == 12
    at("#repeatFiles").set_input_files(files[:2])
    at("#repeatError").filter(has_text="3–64").wait_for()
    assert "12 次" in text("name")
    at("#repeatFiles").set_input_files(files)
    at("#name").filter(has_text="Mean").wait_for()
    fill("repeatStart",2350)
    fill("repeatStop",2550)
    fill("repeatIl",-1.15)
    click("repeatRun")
    at("#repeatWorst").wait_for()
    assert "1930 / 4096" in text("repeatOutput")
    click("export")
    repeated = json.loads(download("json"))
    assert len(repeated["steps"][0]["files"]) == 12
    assert repeated["experiment"]["bootstrap"]["nominal"]["samples"] == 55
    assert len(repeated["experiment"]["bootstrap"]["leaveOneOut"]) == 12
    assert repeated["experiment"]["bootstrap"]["worstLocations"][0]["count"] == 4004
    assert at("#repeatOrder li").all_text_contents() == [p.name for p in files]
    fill("repeatBlock",3)
    click("repeatRun")
    at("#repeatWorst").wait_for()
    assert "1820 / 4096" in text("repeatOutput")
    assert "块长 3" in text("repeatStatus")
    fill("repeatSeed",15)
    assert at("#repeatWorst").count() == 0
    assert at("#repeatDiagnostics").count() == 0
    at("#repeatFiles").set_input_files(files[:3])
    at("#repeatMode").wait_for()
    fill("repeatSeed",384)
    fill("repeatTrials",512)
    click("repeatRun")
    at("#repeatWorst").wait_for()
    at("#repeatMode").select_option("exact")
    assert at("#repeatSeed").is_hidden() and at("#repeatTrials").is_hidden()
    assert at("#repeatBlock").is_hidden()
    fill("repeatStart",2350)
    fill("repeatStop",2550)
    fill("repeatIl",-1.15)
    click("repeatRun")
    at("#repeatWorst").wait_for()
    assert "23 / 27" in text("repeatOutput")
    assert "精确枚举 10" in text("repeatStatus")
    click("language")
    at("#repeatWorst").wait_for()
    assert "Exact enumeration 10" in text("repeatStatus")
    assert "23 / 27" in text("repeatOutput")
    at("#repeatMode").select_option("sampled")
    assert at("#repeatTrials").is_visible() and not text("repeatOutput").strip()
    assert value("repeatSeed") == "384" and value("repeatTrials") == "512"
    click("language")
    raw_files = sorted((folder / "examples" / "repeat-raw").glob("*.s2p"))
    assert len(raw_files) == 12
    at("#repeatFiles").set_input_files(raw_files)
    at("#repeatMarker").filter(has_text="12 次扫频").wait_for()
    tab("cal")
    send("leftFile","repeat-left.s2p")
    send("rightFile","repeat-right.s2p")
    click("strip")
    at("#name").filter(has_text="去嵌").wait_for()
    tab("uncertainty")
    wait_sim()
    assert "12 份扫频" in text("ucCustom")
    assert "8 / 24" in text("ucRank")
    at("#ucAdditional summary").click()
    assert value("receiverRms") == "0"
    fill("leftRms",.0007)
    fill("rightRms",.0007)
    click("ucRun")
    wait_sim()
    result = json.loads(download("ucJson"))
    assert abs(result["terms"][1]["rms"]-.007978141121751497)<1e-12
    assert result["rank"] == 24 and result["repeats"]["n"] == 12
    assert result["additionalConfig"]["receiverRms"] == 0
    assert "已叠加" in text("ucAdditional")
    rows = download("ucCsv").splitlines()
    assert len(rows) == 62
    assert abs(float(rows[31].split(",")[10])-result["terms"][1]["rms"]) < 1e-12
    click("language")
    wait_sim()
    assert "Additional errors active" in text("ucAdditional")
    click("ucPreset")
    wait_sim()
    assert "8 / 24" in text("ucRank")
    click("language")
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
    click("openUncertainty")
    wait_sim()
    assert "24 / 24" in text("ucRank")
    assert "去嵌后的 DUT" in text("work")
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
        for key in ("band","filter","cal","kit","echo","match","extract","uncertainty","repeat"):
            tab(key)
            layout()
        choose("kit")
        at("#kitWorst").wait_for()
        layout()
        if width == 390 and args.screens:
            at(".lab").screenshot(path=args.screens / "standards-mobile.png")
        click("kitEdit")
        at("#kitDetails summary").click()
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
        click("openUncertainty")
        wait_sim()
        layout()
        assert at("#ucPlot").is_visible()
        if width == 390 and args.screens:
            at(".lab").screenshot(path=args.screens / "uncertainty-mobile.png")
        at("#ucCorrelation summary").click()
        at("#ucMap button").first.wait_for()
        layout()
        choose("repeat")
        at("#repeatWorst").wait_for()
        at("#repeatInfluence summary").click()
        at("#repeatLocations summary").click()
        layout()
        at("#repeatInfluence summary").click()
        at("#repeatLocations summary").click()
        if width == 390 and args.screens:
            at(".lab").screenshot(path=args.screens / "repeat-mobile.png")
        choose("load")
        layout()
        choose("filter")
        if width == 390:
            save("mobile")
    assert not errors, errors
    assert len(requests) == 1 and requests[0].startswith("file:"), requests
    page.close()
    print("Edge UI passed: 5 widths, 9 tabs, 8 models, file import, OSL, nonideal standards, fixtures, gating, noise gain, "
          f"uncertainty, repeatability, {len(downloads)} downloads, no network")


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(binary), headless=True)
    print("Microsoft Edge", browser.version)
    try:
        smoke(browser)
    finally:
        browser.close()
