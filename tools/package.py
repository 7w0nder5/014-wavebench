"""Build the small, deterministic offline handout from a clean checkout."""
from pathlib import Path
import hashlib
import json
import sys
import zipfile


def build(destination: Path):
    repo = Path(__file__).resolve().parent.parent
    version = json.loads((repo / "package.json").read_text("utf8"))["version"]
    bundle = destination / f"WaveBench-{version}-offline.zip"
    destination.mkdir(parents=True, exist_ok=True)
    files = {
        "WaveBench.html": repo / "docs" / "index.html",
        "START.txt": repo / "docs" / "offline.txt",
    }
    for name in ("antenna.s1p","cable.s1p","coil.s2p","filter.s2p",
                 "fixture-left.s2p","fixture-raw.s2p","fixture-right.s2p",
                 "osl-open.s1p","osl-short.s1p","osl-load.s1p","osl-raw.s1p"):
        files["examples/"+name] = repo / "examples" / name
    data = {key:path.read_bytes().replace(b"\r\n",b"\n") for key,path in files.items()}
    with zipfile.ZipFile(bundle,"x") as z:
        for key,content in data.items():
            info = zipfile.ZipInfo(key, date_time=(2026,12,20,0,0,0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(bundle) as z:
        if z.namelist() != list(data) or any(z.read(key) != content for key,content in data.items()):
            raise ValueError("Archive does not match source")
    print(bundle.name, len(data), "files", bundle.stat().st_size, "bytes")
    print("SHA-256",hashlib.sha256(bundle.read_bytes()).hexdigest())


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python tools/package.py OUTPUT_DIRECTORY")
    build(Path(sys.argv[1]))
