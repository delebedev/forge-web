"""Project Scryfall Default Cards JSON Lines into the release's optional artwork rows."""
import gzip
import json
import sys
from pathlib import Path


def printing(card):
    if card["layout"] == "token" or card["layout"].endswith("_token"):
        return None
    faces = card.get("card_faces", [])
    front = card if card.get("image_uris") else (faces or [{}])[0]
    if not front.get("image_uris", {}).get("normal"):
        return None
    artist = front.get("artist", card.get("artist", ""))
    # A missing reverse and a reverse without a credit are distinct.
    fields = [card["id"], artist]
    if len(faces) > 1 and faces[1].get("image_uris", {}).get("normal"):
        fields.append(faces[1].get("artist", ""))
    assert all("|" not in field for field in fields)
    # Bind and Bind // Liberate are different cards in the same game.
    prefix = "split:" if card["layout"] == "split" else ""
    return [prefix + card["name"], "|".join(fields)]


def build(source, output):
    rows = {}
    with gzip.open(source) as stream:
        for line in stream:
            card = json.loads(line)
            row = printing(card)
            if row:
                key = f"p:{card['set'].upper()}:{card['collector_number']}"
                if key in rows:
                    raise ValueError(f"Duplicate printing {key}")
                rows[key] = row
    # GRE IDs in resumable games depend on slot position. Append new keys,
    # retaining a null slot for withdrawn cards, even across a later reissue.
    old = json.loads(gzip.decompress(output.read_bytes())) if output.exists() else {}
    ordered = {key: rows.get(key) for key in old}
    for key in sorted(rows.keys() - old.keys()):
        ordered[key] = rows[key]
    payload = json.dumps(ordered, ensure_ascii=False, separators=(",", ":")).encode()
    output.write_bytes(gzip.compress(payload, mtime=0))
    print(f"{len(rows)} printings")


if __name__ == "__main__":
    build(sys.argv[1], Path(__file__).resolve().parents[1] / "card-printings.json.gz")
