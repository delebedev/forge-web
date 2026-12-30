import gzip
import io
import json
import runpy
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path


catalog = runpy.run_path(str(Path(__file__).with_name("build-browser-catalog.py")))
write_image_index = catalog["write_image_index"]
rebalanced_card_names = catalog["rebalanced_card_names"]
zip_bytes = catalog["zip_bytes"]
catalog_manifest = catalog["catalog_manifest"]
core_catalog_files = catalog["core_catalog_files"]
without_left_out = catalog["without_left_out"]

FORGE_CONSTANTS = '''
    public static final String RES_DIR = ASSETS_DIR + "res" + PATH_SEPARATOR;
    public static final String LISTS_DIR                    = RES_DIR + "lists" + PATH_SEPARATOR;
    public static final String TYPE_LIST_FILE                        = LISTS_DIR + "TypeLists.txt";
    public static final String AI_COMBOS_FILE                        = LISTS_DIR + "ai-combos.txt";
    public static final String UNREAD_FILE                           = LISTS_DIR + "unread.txt";
'''


def write_images(directory, statements):
    source = Path(directory, "images.sqlite")
    output = Path(directory, "card-images.json.gz")
    with sqlite3.connect(source) as database:
        database.executescript(
            "CREATE TABLE metadata (key TEXT, value TEXT);"
            "INSERT INTO metadata VALUES ('schema_version', '2');"
            "CREATE TABLE card_images (lookup_name TEXT, is_token INTEGER, normal_url TEXT, back_url TEXT, artist TEXT, back_artist TEXT);"
            "CREATE TABLE token_images (script TEXT, normal_url TEXT, artist TEXT);"
            + statements
        )
    return source, output


class BrowserArchiveTest(unittest.TestCase):
    def test_stores_entries_sorted_and_deterministically(self):
        entries = [("b.txt", b"second"), ("a.txt", b"first")]
        archive = zip_bytes(entries)
        self.assertEqual(archive, zip_bytes(list(reversed(entries))))
        with zipfile.ZipFile(io.BytesIO(archive)) as opened:
            infos = opened.infolist()
            self.assertEqual([info.filename for info in infos], ["a.txt", "b.txt"])
            self.assertEqual({info.compress_type for info in infos}, {zipfile.ZIP_STORED})
            self.assertEqual(opened.read("b.txt"), b"second")

    def test_describes_only_the_archive_and_not_the_commit_it_came_from(self):
        manifest = catalog_manifest(b"archive", 2)
        self.assertEqual({"schemaVersion", "archive"}, manifest.keys())
        self.assertEqual({"file", "sha256", "bytes", "entryCount"}, manifest["archive"].keys())


class CoreCatalogFilesTest(unittest.TestCase):
    def test_ships_each_file_the_engine_reads_at_start_up(self):
        reader = "FileUtil.readFile(ForgeConstants.TYPE_LIST_FILE)\nCardStorageReader(ForgeConstants.CARD_DATA_DIR)"
        self.assertEqual(["lists/TypeLists.txt"], core_catalog_files(reader, FORGE_CONSTANTS))
        reader += "\nComboCatalog.configure { FileUtil.readFile(ForgeConstants.AI_COMBOS_FILE) }"
        self.assertEqual(
            ["lists/ai-combos.txt", "lists/TypeLists.txt"], core_catalog_files(reader, FORGE_CONSTANTS)
        )

    def test_fails_when_a_file_cannot_be_named(self):
        with self.assertRaisesRegex(ValueError, "RENAMED_FILE"):
            core_catalog_files("readFile(ForgeConstants.RENAMED_FILE)", FORGE_CONSTANTS)
        with self.assertRaisesRegex(ValueError, "names no resource file"):
            core_catalog_files("", FORGE_CONSTANTS)

    def test_leaves_out_only_the_named_files(self):
        read = ["lists/ai-card-roles.txt", "lists/ai-combos.txt"]
        self.assertEqual(["lists/ai-combos.txt"], without_left_out(read, frozenset({"lists/ai-card-roles.txt"})))
        with self.assertRaisesRegex(ValueError, "lists/renamed.txt"):
            without_left_out(read, frozenset({"lists/renamed.txt"}))


class BrowserImageIndexTest(unittest.TestCase):
    def test_refresh_does_not_renumber_saved_game_printings(self):
        build = runpy.run_path(str(Path(__file__).resolve().parents[2] / "content/tools/build-printings.py"))["build"]
        with tempfile.TemporaryDirectory() as directory:
            source, output = write_images(directory, "")
            bulk = Path(directory, "source.gz")
            printings = Path(directory, "card-printings.json.gz")

            def refresh(sets):
                with gzip.open(bulk, "wt") as stream:
                    for code in sets:
                        card = {"id": code, "layout": "normal", "set": code, "collector_number": "07a",
                                "name": "Forest", "artist": "Painter", "image_uris": {"normal": "image"}}
                        stream.write(json.dumps(card) + "\n")
                build(bulk, printings)
                write_image_index(source, output, printings=printings)
                return json.loads(gzip.decompress(output.read_bytes()))

            first = refresh(["LEA", "NEO"])
            next_release = refresh(["ABC", "NEO"])
            self.assertEqual(next_release["p:NEO:07a"], first["p:NEO:07a"])
            self.assertNotIn("p:LEA:07a", next_release)
            self.assertEqual(next_release["p:ABC:07a"][1], "2|ABC|Painter")
            self.assertEqual(refresh(["LEA"])["p:LEA:07a"], first["p:LEA:07a"])

    def test_printing_slots_leave_name_and_artist_rows_readable_by_older_pages(self):
        with tempfile.TemporaryDirectory() as directory:
            source, output = write_images(directory, "INSERT INTO card_images VALUES ('forest', 0, 'default', NULL, 'Artist', NULL);")
            printings = Path(directory, "card-printings.json.gz")
            printings.write_bytes(gzip.compress(b'{"p:ABC:01a":["Forest","uuid|Painter"],"p:DEF:3":["Day // Night","other|A|B"]}'))
            write_image_index(source, output, ["A-Forest"], printings=printings)
            rows = json.loads(gzip.decompress(output.read_bytes()))
            self.assertEqual(rows["0:forest"], ["default", None])
            self.assertEqual(rows["artist:0:forest"], ["Artist", None])
            self.assertEqual(rows["p:ABC:01a"], ["Forest", "0|uuid|Painter"])
            self.assertEqual(rows["p:DEF:3"], ["Day // Night", "1|other|A|B"])

    def test_exports_token_pictures_by_script_and_fails_on_a_script_the_index_never_saw(self):
        with tempfile.TemporaryDirectory() as directory:
            source, output = write_images(
                directory,
                "INSERT INTO token_images VALUES ('cadet', 'https://cards.scryfall.io/cadet.jpg', 'Painter');"
                "INSERT INTO token_images VALUES ('wirefly', NULL, NULL);",
            )
            write_image_index(source, output, token_scripts=["cadet", "wirefly"])
            self.assertEqual(
                {"token:cadet": ["https://cards.scryfall.io/cadet.jpg", None], "artist:token:cadet": ["Painter", None]},
                json.loads(gzip.decompress(output.read_bytes())),
            )
            with self.assertRaisesRegex(ValueError, "picture of new_token: run `bun run cards:index`"):
                write_image_index(source, output, token_scripts=["cadet", "wirefly", "new_token"])

    def test_exports_normal_and_token_images_deterministically(self):
        with tempfile.TemporaryDirectory() as directory:
            source, output = write_images(
                directory,
                "INSERT INTO card_images VALUES ('treasure', 0, 'https://cards.scryfall.io/card.jpg', NULL, NULL, NULL);"
                "INSERT INTO card_images VALUES ('treasure', 1, 'https://cards.scryfall.io/token.jpg', NULL, NULL, NULL);",
            )
            write_image_index(source, output)
            first = output.read_bytes()
            write_image_index(source, output)
            self.assertEqual(first, output.read_bytes())
            self.assertEqual(
                {
                    "0:treasure": ["https://cards.scryfall.io/card.jpg", None],
                    "1:treasure": ["https://cards.scryfall.io/token.jpg", None],
                },
                json.loads(gzip.decompress(first)),
            )

    def test_finds_rebalanced_names_in_card_sources(self):
        self.assertEqual(
            {"A-Baleful Beholder"},
            rebalanced_card_names(
                b"Name:A-Baleful Beholder\nManaCost:3\nTypes:Creature Beholder\n\nName:Baleful Beholder\n"
            ),
        )

    def test_borrows_original_artwork_for_rebalanced_names(self):
        with tempfile.TemporaryDirectory() as directory:
            source, output = write_images(
                directory,
                "INSERT INTO card_images VALUES ('baleful beholder', 0, 'https://cards.scryfall.io/original.jpg', 'https://cards.scryfall.io/original-back.jpg', 'One', 'Two');"
                "INSERT INTO card_images VALUES ('a-town', 0, 'https://cards.scryfall.io/town.jpg', NULL, NULL, NULL);",
            )
            write_image_index(source, output, ["A-Baleful Beholder", "A-Town", "A-Missing Card"])
            self.assertEqual(
                {
                    "0:baleful beholder": [
                        "https://cards.scryfall.io/original.jpg",
                        "https://cards.scryfall.io/original-back.jpg",
                    ],
                    "0:a-baleful beholder": [
                        "https://cards.scryfall.io/original.jpg",
                        "https://cards.scryfall.io/original-back.jpg",
                    ],
                    "artist:0:baleful beholder": ["One", "Two"],
                    "artist:0:a-baleful beholder": ["One", "Two"],
                    "0:a-town": ["https://cards.scryfall.io/town.jpg", None],
                },
                json.loads(gzip.decompress(output.read_bytes())),
            )


if __name__ == "__main__":
    unittest.main()
