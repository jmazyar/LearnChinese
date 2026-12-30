#!/usr/bin/env python3
"""Write the offline manifests of the web app (PWA) into its built distribution folder.

  precache-manifest.js   loaded by sw.js with importScripts():
                           self.PRECACHE_VERSION = "<hash>";   // changes whenever any shell file changes
                           self.ASSETS_VERSION = "<hash>";     // the version of assets-manifest.json
                           self.PRECACHE = [{url: "index.html", hash: "..."}, ...];
                         The shell is every file of the distribution outside the assets folder (index.html,
                         the .js and .wasm files, styles, manifest, icons, composeResources/), plus the assets
                         matching --shell-asset (by default the course and story JSON and the fonts), which
                         the app needs to start offline. Source maps, sw.js and the manifests are left out.
  assets-manifest.json   {"version": "<hash>", "count": N, "total": BYTES,
                          "files": [{"path": "assets/generated/cedict.tsv", "size": 9216001, "hash": "..."}, ...]}
                         every file of the assets folder, with paths relative to the distribution root (the
                         service worker's scope), so the app knows which recordings exist and the service worker can drop changed files.

Usage:
  python3 tools/web_manifest.py DIST [--assets DIR] [--assets-prefix assets] [--shell-asset GLOB ...]

DIST is the folder that is published (e.g. app/build/dist/wasmJs/productionExecutable). Assets are read from
DIST/<prefix> unless --assets names another folder (then they are listed as if copied to DIST/<prefix>).
Standard library only.
"""

from __future__ import annotations

import argparse
import fnmatch
import hashlib
import json
import sys
from pathlib import Path

HASH_LENGTH = 16
SKIP_NAMES = {"sw.js", "precache-manifest.js", "assets-manifest.json", ".nojekyll", "CNAME"}
SKIP_SUFFIXES = (".map", ".LICENSE.txt")
DEFAULT_SHELL_ASSETS = ["course/*", "stories/*", "generated/fonts/*"]


def file_hash(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()[:HASH_LENGTH]


def files_under(folder: Path) -> list[Path]:
    return sorted((p for p in folder.rglob("*") if p.is_file() and not p.name.startswith(".")),
                  key=lambda p: p.relative_to(folder).as_posix())


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("dist", type=Path, help="the built distribution folder (the published web root)")
    parser.add_argument("--assets", type=Path, help="the assets folder (default: DIST/<assets-prefix>)")
    parser.add_argument("--assets-prefix", default="assets", help="URL path of the assets under DIST (default: assets)")
    parser.add_argument("--shell-asset", action="append", metavar="GLOB",
                        help="asset paths (relative to the assets folder) to precache with the shell; "
                             f"repeatable (default: {' '.join(DEFAULT_SHELL_ASSETS)})")
    args = parser.parse_args()

    dist = args.dist.resolve()
    if not (dist / "index.html").is_file():
        print(f"error: {dist} has no index.html; is it the built distribution?", file=sys.stderr)
        return 1
    prefix = args.assets_prefix.strip("/")
    assets = (args.assets or dist / prefix).resolve()
    shell_globs = args.shell_asset or DEFAULT_SHELL_ASSETS

    # assets-manifest.json
    asset_files = []
    if assets.is_dir():
        for p in files_under(assets):
            rel = p.relative_to(assets).as_posix()
            asset_files.append({"path": f"{prefix}/{rel}", "size": p.stat().st_size, "hash": file_hash(p), "_rel": rel})
    else:
        print(f"warning: no assets folder at {assets}", file=sys.stderr)
    assets_version = hashlib.sha256(
        "".join(f"{f['path']}\0{f['hash']}\n" for f in asset_files).encode()).hexdigest()[:HASH_LENGTH]
    manifest = {
        "version": assets_version,
        "count": len(asset_files),
        "total": sum(f["size"] for f in asset_files),
        "files": [{k: v for k, v in f.items() if k != "_rel"} for f in asset_files],
    }
    (dist / "assets-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
                                               encoding="utf-8")

    # precache-manifest.js
    shell = []
    for p in files_under(dist):
        rel = p.relative_to(dist).as_posix()
        if rel == prefix or rel.startswith(prefix + "/"):
            continue
        if p.name in SKIP_NAMES or p.name.endswith(SKIP_SUFFIXES):
            continue
        shell.append({"url": rel, "hash": file_hash(p)})
    shell_assets = [f for f in asset_files if any(fnmatch.fnmatch(f["_rel"], g) for g in shell_globs)]
    shell += [{"url": f["path"], "hash": f["hash"]} for f in shell_assets]
    version = hashlib.sha256("".join(f"{e['url']}\0{e['hash']}\n" for e in shell).encode()).hexdigest()[:HASH_LENGTH]
    js = (
        "// Generated by tools/web_manifest.py; do not edit.\n"
        f"self.PRECACHE_VERSION = {json.dumps(version)};\n"
        f"self.ASSETS_VERSION = {json.dumps(assets_version)};\n"
        "self.PRECACHE = [\n"
        + "".join(f"  {json.dumps(e, ensure_ascii=False)},\n" for e in shell)
        + "];\n"
    )
    (dist / "precache-manifest.js").write_text(js, encoding="utf-8")

    shell_bytes = sum((dist / e["url"]).stat().st_size for e in shell if (dist / e["url"]).is_file()) \
        + sum(f["size"] for f in shell_assets if not (dist / f["path"]).is_file())
    mb = 1024 * 1024
    print(f"precache-manifest.js: {len(shell)} shell files ({shell_bytes / mb:.1f} MB), version {version}")
    print(f"assets-manifest.json: {manifest['count']} assets ({manifest['total'] / mb:.1f} MB), version {assets_version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
