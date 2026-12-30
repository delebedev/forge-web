#!/usr/bin/env python3
"""Build the deterministic Forge resource archive used by the browser engine."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import re
import sqlite3
import zipfile
from pathlib import Path
from typing import Iterable


# Arena prefixes a rebalanced card's name with this marker; Scryfall publishes no
# printing under the prefixed name.
REBALANCED_NAME_PREFIX = "A-"

# Forge's catalog start-up looks formats up by name (Standard, Pioneer, Modern,
# Commander, Oathbreaker, Brawl, Duel Commander), all from these two directories.
# Shipping the directories whole keeps a Forge update that reads one more format working.
FORMAT_DIRECTORIES = ("formats/Sanctioned", "formats/Casual")

# Files besides those that `core_catalog_files` finds.
RESOURCE_FILES = (
    "lists/gamechangers.txt",
    "lists/mass-land-denial.txt",
    "lists/extra-turns.txt",
    "lists/chained-extra-turns.txt",
    "languages/en-US.properties",
)

# Files `CoreCatalog` reads that the archive leaves out, so the engine plays with an empty list. Update
# `SemanticsCanary.AI_LISTS` with this set.
# ai-card-roles.txt: with it the AI can hold the turn for minutes in long games (forge-web#664).
LEFT_OUT_FILES = frozenset({"lists/ai-card-roles.txt"})

# The engine's catalog start-up, and the Forge constants that name the files it reads.
CORE_CATALOG = "leyline/engine/src/main/kotlin/leyline/bridge/bootstrap/CoreCatalog.kt"
FORGE_CONSTANTS = "leyline/forge/forge-gui/src/main/java/forge/localinstance/properties/ForgeConstants.java"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def zip_bytes(entries: list[tuple[str, bytes]]) -> bytes:
    """A deterministic zip with stored entries: the release brotli-encodes the whole archive, which
    compresses across entries far better than per-entry deflate (see browser-release-objects.mjs)."""
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_STORED) as archive:
        for name, data in sorted(entries):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_STORED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    return output.getvalue()


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.tmp")
    temporary.write_bytes(data)
    temporary.replace(path)


def catalog_manifest(archive: bytes, entry_count: int) -> dict:
    """Only what the archive holds: this file counts toward the engine's id, so a commit here would change the id
    of an unchanged engine. release.json names the commits."""
    return {
        "schemaVersion": 1,
        "archive": {
            "file": "catalog.zip",
            "sha256": sha256(archive),
            "bytes": len(archive),
            "entryCount": entry_count,
        },
    }


def rebalanced_card_names(card_source: bytes) -> set[str]:
    name_prefix = b"Name:"
    rebalanced_prefix = name_prefix + REBALANCED_NAME_PREFIX.encode()
    return {
        line[len(name_prefix) :].decode("utf-8", errors="ignore").strip()
        for line in card_source.splitlines()
        if line.startswith(rebalanced_prefix)
    }


def core_catalog_files(core_catalog: str, forge_constants: str) -> list[str]:
    """The resource files `CoreCatalog` reads, as paths under `res/`. Forge reads a missing list as an empty one and
    plays on without it, so the archive takes the names from the reader instead of keeping its own copy."""
    constants = dict(re.findall(r"String\s+(\w+)\s*=\s*([^;]+);", forge_constants))

    def resolve(expression: str) -> str:
        parts = [part.strip() for part in expression.split("+")]
        return "".join(
            part[1:-1] if part.startswith('"') else "/" if part == "PATH_SEPARATOR" else resolve(constants[part])
            for part in parts
        )

    constants["RES_DIR"] = '""'
    names = sorted(set(re.findall(r"\bForgeConstants\.(\w+_FILE)\b", core_catalog)))
    if not names:
        raise ValueError("CoreCatalog names no resource file")
    unknown = [name for name in names if name not in constants]
    if unknown:
        raise ValueError(f"ForgeConstants does not define {', '.join(unknown)}")
    return [resolve(name) for name in names]


def without_left_out(read_by_catalog: list[str], left_out: frozenset[str]) -> list[str]:
    unread = left_out.difference(read_by_catalog)
    if unread:
        raise ValueError(f"CoreCatalog does not read {', '.join(sorted(unread))}: remove it from LEFT_OUT_FILES")
    return [name for name in read_by_catalog if name not in left_out]


def card_entries(cards_root: Path) -> tuple[list[tuple[str, bytes]], set[str]]:
    entries: list[tuple[str, bytes]] = []
    rebalanced: set[str] = set()
    for path in sorted(cards_root.rglob("*.txt")):
        data = path.read_bytes()
        entries.append((path.relative_to(cards_root).as_posix(), data))
        rebalanced.update(rebalanced_card_names(data))
    return entries, rebalanced


def write_image_index(
    source: Path, output: Path, rebalanced_names: Iterable[str] = (), token_scripts: Iterable[str] = (),
    printings: Path | None = None,
) -> None:
    with sqlite3.connect(source) as database:
        schema = database.execute("SELECT value FROM metadata WHERE key = 'schema_version'").fetchone()
        if schema != ("2",):
            raise ValueError("Unsupported card image index schema")
        images = {
            f"{token}:{name}": [normal, back, artist, back_artist]
            for name, token, normal, back, artist, back_artist in database.execute(
                "SELECT lookup_name, is_token, normal_url, back_url, artist, back_artist FROM card_images"
            )
        }
        tokens = {script: (url, artist) for script, url, artist in database.execute(
            "SELECT script, normal_url, artist FROM token_images"
        )}
    # The index also lists the scripts it found no picture for, so an absent script is one Forge added since.
    unlisted = sorted(set(token_scripts) - tokens.keys())
    if unlisted:
        raise ValueError(
            f"The card image index has not looked for a picture of {', '.join(unlisted)}: "
            "run `bun run cards:index` and commit it (docs/card-images.md)"
        )
    images.update({f"token:{script}": [url, None, artist, None] for script, (url, artist) in tokens.items() if url is not None})
    # A rebalanced name has no printing of its own. The browser engine composes the
    # face from engine metadata, so the original illustration is safe to borrow;
    # an existing entry under the prefixed name always wins.
    for rebalanced in rebalanced_names:
        original_name = (
            rebalanced[len(REBALANCED_NAME_PREFIX) :]
            if rebalanced.startswith(REBALANCED_NAME_PREFIX)
            else rebalanced
        )
        source_name = original_name.strip().lower()
        alias = rebalanced.strip().lower()
        for token in ("0", "1"):
            original = images.get(f"{token}:{source_name}")
            if original is not None:
                images.setdefault(f"{token}:{alias}", original)
    # Older tabs validate every entry as a pair, even keys they never look up.
    rows = {}
    for key, (normal, back, artist, back_artist) in images.items():
        rows[key] = [normal, back]
        if artist or back_artist:
            rows[f"artist:{key}"] = [artist, back_artist]
    # Keep the pair shape accepted by older tabs. Slots are local to this release.
    if printings is not None:
        with gzip.open(printings) as stream:
            for slot, (key, row) in enumerate(json.load(stream).items()):
                if row is not None:
                    name, image = row
                    rows[key] = [name, f"{slot}|{image}"]
    payload = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    write_atomic(output, gzip.compress(payload, mtime=0))


def main() -> None:
    repo = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--forge-res", type=Path, default=repo / "leyline/forge/forge-gui/res")
    parser.add_argument("--output", type=Path, default=repo / "client/public/browser-engine/catalog")
    args = parser.parse_args()

    forge_res = args.forge_res.resolve()
    cards_root = forge_res / "cardsfolder"
    card_files, rebalanced = card_entries(cards_root)
    card_archive = zip_bytes(card_files)

    entries: list[tuple[str, bytes]] = [("res/cardsfolder/cardsfolder.zip", card_archive)]
    read_by_catalog = without_left_out(
        core_catalog_files(
            (repo / CORE_CATALOG).read_text(encoding="utf-8"),
            (repo / FORGE_CONSTANTS).read_text(encoding="utf-8"),
        ),
        LEFT_OUT_FILES,
    )
    entries.extend((f"res/{name}", (forge_res / name).read_bytes()) for name in (*RESOURCE_FILES, *read_by_catalog))
    directories = [("draft/rankings", "*.rnk"), ("ai", "*.ai"), ("editions", "*.txt"), ("blockdata", "*.txt"), ("tokenscripts", "*.txt")]
    directories += [(directory, "*.txt") for directory in FORMAT_DIRECTORIES]
    for directory, pattern in directories:
        root = forge_res / directory
        entries.extend(
            (f"res/{directory}/{path.relative_to(root).as_posix()}", path.read_bytes())
            for path in sorted(root.glob(pattern))
        )

    archive = zip_bytes(entries)
    manifest = catalog_manifest(archive, len(entries))
    write_atomic(args.output / "catalog.zip", archive)
    write_atomic(args.output / "manifest.json", (json.dumps(manifest, indent=2) + "\n").encode())
    write_image_index(
        repo / "content/card-images.sqlite",
        args.output / "card-images.json.gz",
        rebalanced,
        (path.stem for path in (forge_res / "tokenscripts").glob("*.txt")),
        repo / "content/card-printings.json.gz",
    )
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
