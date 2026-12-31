#!/usr/bin/env python3
"""Write the offline manifests of the web app (PWA) into the folder that is published.

  precache-manifest.js   loaded by sw.js with importScripts():
                           self.PRECACHE_VERSION = "<hash>";   // changes whenever any shell file changes
                           self.ASSETS_VERSION = "<hash>";     // the version of assets-manifest.json
                           self.PRECACHE = [{url: "index.html", hash: "..."}, ...];
                         The shell is every file outside generated/ (index.html, app.css, js/, icons/, the web
                         manifest, content/ with the course and stories), plus generated/fonts/* (the fallback
                         Chinese font): what the app needs to start offline. Source maps, sw.js and the
                         manifests themselves are left out.
  assets-manifest.json   {"version": "<hash>", "count": N, "total": BYTES,
                          "files": [{"path": "generated/cedict.tsv", "size": 9216001, "hash": "..."}, ...],
                          "packed": {"generated/audio/words/你好.mp3": ["generated/packs/audio-words-1.pack", OFFSET, SIZE], ...}}
                         what the service worker downloads for offline use (paths relative to DIST, its scope):
                         every file under generated/ (fonts included), except that the thousands of small
                         recordings and pictures (PACK_DIRS) are listed once, inside packs.
  generated/packs/*.pack the small files of each PACK_DIRS folder joined together, in parts of about
                         PACK_TARGET bytes. Downloading a few packs instead of ~8,000 files makes the offline
                         download several times faster; the service worker answers a request for one of the
                         files with its slice of the cached pack. The single files stay published for browsers
                         without a service worker and for requests made before the packs are saved.

Hashes are the first 16 hex digits of the SHA-256 of each file.

Usage:
  python3 tools/web_manifest.py DIST

DIST is the folder that is published: a copy of web/ after tools/build_content.py has filled web/generated.
Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

HASH_LENGTH = 16
ASSETS_DIR = "generated"
SHELL_ASSET_DIRS = ("generated/fonts/",)  # assets that are also part of the shell
SKIP_NAMES = {"sw.js", "precache-manifest.js", "assets-manifest.json", ".nojekyll", "CNAME"}
SKIP_SUFFIXES = (".map",)
PACK_DIRS = ("generated/audio/syllables", "generated/audio/words", "generated/images")
PACKS_DIR = "generated/packs"
PACK_TARGET = 16 * 1024 * 1024  # bytes per pack: a few parallel downloads, and progress that moves


def file_hash(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()[:HASH_LENGTH]


def files_under(folder: Path) -> list[Path]:
    """Every file under [folder], sorted by path; hidden files and folders are left out."""
    return sorted((p for p in folder.rglob("*")
                   if p.is_file() and not any(part.startswith(".") for part in p.relative_to(folder).parts)),
                  key=lambda p: p.relative_to(folder).as_posix())


def version_of(entries: list[tuple[str, str]]) -> str:
    return hashlib.sha256("".join(f"{path}\0{h}\n" for path, h in entries).encode()).hexdigest()[:HASH_LENGTH]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("dist", type=Path, help="the folder that is published (the web root, a copy of web/)")
    args = parser.parse_args()

    dist = args.dist.resolve()
    if not (dist / "index.html").is_file():
        print(f"error: {dist} has no index.html; is it the folder to publish?", file=sys.stderr)
        return 1
    if not (dist / ASSETS_DIR).is_dir():
        print(f"warning: no {ASSETS_DIR}/ folder in {dist}; did tools/build_content.py run?", file=sys.stderr)

    packs_dir = dist / PACKS_DIR
    if packs_dir.exists():
        shutil.rmtree(packs_dir)  # packs of an earlier run: rebuilt below
    assets: list[dict] = []
    shell: list[dict] = []
    to_pack: dict[str, list[Path]] = {d: [] for d in PACK_DIRS}
    for p in files_under(dist):
        rel = p.relative_to(dist).as_posix()
        if p.name in SKIP_NAMES or p.name.endswith(SKIP_SUFFIXES):
            continue
        folder = next((d for d in PACK_DIRS if rel.startswith(d + "/")), None)
        if folder is not None:
            to_pack[folder].append(p)
            continue
        h = file_hash(p)
        if rel.startswith(ASSETS_DIR + "/"):
            assets.append({"path": rel, "size": p.stat().st_size, "hash": h})
            if rel.startswith(SHELL_ASSET_DIRS):
                shell.append({"url": rel, "hash": h, "_size": p.stat().st_size})
        else:
            shell.append({"url": rel, "hash": h, "_size": p.stat().st_size})

    packed: dict[str, list] = {}
    packed_files = 0
    for folder, files in to_pack.items():
        if files:
            packs_dir.mkdir(parents=True, exist_ok=True)
        name = folder.removeprefix(ASSETS_DIR + "/").replace("/", "-")
        part, out, offset = 0, None, 0
        for p in files:
            size = p.stat().st_size
            if out is None or (offset > 0 and offset + size > PACK_TARGET):
                if out is not None:
                    out.close()
                part += 1
                out, offset = open(packs_dir / f"{name}-{part}.pack", "wb"), 0
            out.write(p.read_bytes())
            packed[p.relative_to(dist).as_posix()] = [f"{PACKS_DIR}/{name}-{part}.pack", offset, size]
            offset += size
            packed_files += 1
        if out is not None:
            out.close()
    for p in files_under(packs_dir) if packs_dir.is_dir() else []:
        assets.append({"path": p.relative_to(dist).as_posix(), "size": p.stat().st_size, "hash": file_hash(p)})

    assets_version = version_of([(f["path"], f["hash"]) for f in assets])
    manifest = {
        "version": assets_version,
        "count": len(assets),
        "total": sum(f["size"] for f in assets),
        "files": assets,
        "packed": packed,
    }
    (dist / "assets-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
                                               encoding="utf-8")

    version = version_of([(e["url"], e["hash"]) for e in shell])
    js = (
        "// Generated by tools/web_manifest.py; do not edit.\n"
        f"self.PRECACHE_VERSION = {json.dumps(version)};\n"
        f"self.ASSETS_VERSION = {json.dumps(assets_version)};\n"
        "self.PRECACHE = [\n"
        + "".join(f"  {json.dumps({'url': e['url'], 'hash': e['hash']}, ensure_ascii=False)},\n" for e in shell)
        + "];\n"
    )
    (dist / "precache-manifest.js").write_text(js, encoding="utf-8")

    mb = 1024 * 1024
    print(f"precache-manifest.js: {len(shell)} shell files ({sum(e['_size'] for e in shell) / mb:.1f} MB), "
          f"version {version}")
    print(f"assets-manifest.json: {manifest['count']} downloads ({manifest['total'] / mb:.1f} MB), {packed_files} files "
          f"of them in {sum(1 for f in assets if f['path'].startswith(PACKS_DIR + '/'))} packs, version {assets_version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
