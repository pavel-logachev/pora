"""Rebuilds assets/catalog/pora-catalog.db from an official Minzdrav RF ЕСКЛП 21.5 fullActive XML zip.

Usage:
    python tools/update-esklp-catalog.py [--zip path/to/esklp_YYYYMMDD_active_21.5.xml.zip]

Without --zip, fetches the latest public fullActive XML archive from esklp.egisz.rosminzdrav.ru.
Also updates MEDICATION_CATALOG_VERSION, MEDICATION_CATALOG_RECORD_COUNT, and
MEDICATION_CATALOG_DATABASE_NAME in src/catalog/medicationCatalog.ts.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sqlite3
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG_DB = ROOT / "assets" / "catalog" / "pora-catalog.db"
CATALOG_TS = ROOT / "src" / "catalog" / "medicationCatalog.ts"
ESKLP_API = "https://esklp.egisz.rosminzdrav.ru/fs/public/api/esklp"
ESKLP_URL = "https://esklp.egisz.rosminzdrav.ru/esklp"


def normalize_query(value: str) -> str:
    lowered = value.lower().replace("ё", "е")
    cleaned = re.sub(r"[^0-9a-zа-я]+", " ", lowered)
    return cleaned.strip()


def child_text(elem: ET.Element, name: str) -> str:
    for child in elem:
        if child.tag.split("}")[-1] == name:
            return (child.text or "").strip()
    return ""


def nested_text(elem: ET.Element, parent_name: str, child_name: str) -> str:
    for child in elem:
        if child.tag.split("}")[-1] == parent_name:
            return child_text(child, child_name)
    return ""


def download_latest_zip(dest_dir: Path) -> Path:
    list_out = subprocess.check_output(
        ["curl.exe", "-skL", "--max-time", "30", f"{ESKLP_API}?limit=20&offset=0"],
        text=True,
        encoding="utf-8",
    )
    payload = json.loads(list_out)
    target = None
    for item in payload.get("results", []):
        attrs = item.get("fileKeyValueAttributes", {})
        if attrs.get("exportType") == "fullActive" and attrs.get("exportFormat") == "XML":
            target = item
            break
    if not target:
        raise RuntimeError("Could not find public fullActive XML archive in ЕСКЛП feed")

    file_id = target["fileId"]
    file_name = target["fileName"] + "." + target.get("fileExt", "zip")
    out_path = dest_dir / file_name
    print(f"Downloading {file_name} ({target.get('fileSize', 0)} bytes)...")
    subprocess.check_call(
        ["curl.exe", "-skL", "--max-time", "300", "-o", str(out_path), f"{ESKLP_API}/download/{file_id}"]
    )
    return out_path


def build_sqlite(zip_path: Path, out_db: Path) -> tuple[str, str, int]:
    tmp_db = out_db.with_suffix(".db.tmp")
    if tmp_db.exists():
        tmp_db.unlink()

    conn = sqlite3.connect(str(tmp_db))
    conn.execute("PRAGMA journal_mode = OFF")
    conn.execute("PRAGMA synchronous = OFF")
    conn.execute("PRAGMA temp_store = MEMORY")
    conn.executescript(
        """
        CREATE TABLE catalog_metadata (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        ) WITHOUT ROWID;

        CREATE TABLE medication_catalog (
          id INTEGER PRIMARY KEY,
          source_uuid TEXT NOT NULL,
          source_code TEXT NOT NULL,
          trade_name TEXT NOT NULL,
          inn TEXT NOT NULL,
          dosage TEXT NOT NULL,
          form TEXT NOT NULL,
          registration_number TEXT NOT NULL,
          manufacturer TEXT NOT NULL,
          is_znvlp INTEGER NOT NULL CHECK (is_znvlp IN (0, 1)),
          search_trade_name TEXT NOT NULL,
          search_inn TEXT NOT NULL,
          dedupe_key BLOB NOT NULL UNIQUE
        );

        CREATE VIRTUAL TABLE medication_catalog_fts USING fts5(
          search_trade_name,
          search_inn,
          content='medication_catalog',
          content_rowid='id',
          tokenize='unicode61 remove_diacritics 2'
        );
        """
    )

    xml_uuid = ""
    source_date = ""
    schema_version = "21.5"
    content_type = "fullActive"

    seen_keys: set[bytes] = set()
    rows: list[tuple] = []
    cur_smnn_mnn = ""
    cur_smnn_form = ""
    cur_smnn_dosage = ""
    cur_smnn_znvlp = 0

    with zipfile.ZipFile(zip_path, "r") as zf:
        xml_names = [n for n in zf.namelist() if n.lower().endswith(".xml")]
        if not xml_names:
            raise RuntimeError(f"No XML file inside {zip_path}")
        with zf.open(xml_names[0], "r") as stream:
            for event, elem in ET.iterparse(stream, events=("start", "end")):
                tag = elem.tag.split("}")[-1]
                if event == "start":
                    if tag == "ESKLP":
                        xml_uuid = elem.attrib.get("UUID", "")
                        date_create = elem.attrib.get("date_create", "")
                        source_date = date_create[:10]
                        schema_version = elem.attrib.get("schemaVersion", "21.5")
                        content_type = elem.attrib.get("contentType", "fullActive")
                    elif tag == "smnn":
                        cur_smnn_mnn = ""
                        cur_smnn_form = ""
                        cur_smnn_dosage = ""
                        cur_smnn_znvlp = 0
                    continue

                # event == "end"
                if tag == "mnn":
                    cur_smnn_mnn = (elem.text or "").strip()
                elif tag == "form":
                    cur_smnn_form = (elem.text or "").strip()
                elif tag == "grls_value":
                    cur_smnn_dosage = (elem.text or "").strip()
                elif tag == "is_znvlp" and cur_smnn_mnn and not cur_smnn_znvlp:
                    if (elem.text or "").strip().lower() == "true":
                        cur_smnn_znvlp = 1
                elif tag == "klp":
                    trade_name = child_text(elem, "trade_name")
                    inn = child_text(elem, "mnn_norm_name") or cur_smnn_mnn
                    dosage = child_text(elem, "dosage_norm_name") or cur_smnn_dosage
                    form = child_text(elem, "lf_norm_name") or cur_smnn_form
                    reg_num = child_text(elem, "num_reg")
                    manufacturer = (
                        nested_text(elem, "manufacturer", "name")
                        or nested_text(elem, "owner", "name")
                    )
                    znvlp_raw = child_text(elem, "is_znvlp").lower()
                    is_znvlp = 1 if znvlp_raw == "true" else (0 if znvlp_raw == "false" else cur_smnn_znvlp)
                    source_uuid = elem.attrib.get("UUID", "")
                    source_code = child_text(elem, "code")

                    if trade_name and source_uuid:
                        search_trade = normalize_query(trade_name)
                        search_inn = normalize_query(inn)
                        dedupe_src = "\x1f".join(
                            [
                                search_trade,
                                search_inn,
                                dosage,
                                form,
                            ]
                        )
                        dedupe_key = hashlib.md5(dedupe_src.encode("utf-8")).digest()
                        if dedupe_key not in seen_keys:
                            seen_keys.add(dedupe_key)
                            rows.append(
                                (
                                    source_uuid,
                                    source_code,
                                    trade_name,
                                    inn,
                                    dosage,
                                    form,
                                    reg_num,
                                    manufacturer,
                                    is_znvlp,
                                    search_trade,
                                    search_inn,
                                    dedupe_key,
                                )
                            )
                    elem.clear()
                elif tag == "smnn":
                    elem.clear()

    if not source_date:
        raise RuntimeError("Could not read date_create from ESKLP XML")

    catalog_version = f"esklp-{source_date}-schema-{schema_version}"
    conn.executemany(
        """
        INSERT INTO medication_catalog (
          source_uuid, source_code, trade_name, inn, dosage, form,
          registration_number, manufacturer, is_znvlp,
          search_trade_name, search_inn, dedupe_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )
    conn.execute("INSERT INTO medication_catalog_fts(medication_catalog_fts) VALUES ('rebuild')")
    conn.execute("INSERT INTO medication_catalog_fts(medication_catalog_fts) VALUES ('optimize')")
    meta = [
        ("catalog_version", catalog_version),
        ("source_content_type", content_type),
        ("source_date", source_date),
        ("source_name", "ЕСКЛП Минздрава России"),
        ("source_schema_version", schema_version),
        ("source_url", ESKLP_URL),
        ("source_xml_uuid", xml_uuid),
    ]
    conn.executemany("INSERT INTO catalog_metadata (key, value) VALUES (?, ?)", meta)
    conn.execute("ANALYZE")
    conn.commit()
    conn.execute("VACUUM")
    conn.close()

    if out_db.exists():
        out_db.unlink()
    tmp_db.replace(out_db)
    return catalog_version, source_date, len(rows)


def update_ts_constants(version: str, source_date: str, count: int, db_path: Path) -> str:
    sha_prefix = hashlib.sha256(db_path.read_bytes()).hexdigest()[:8]
    db_name = f"pora-catalog-{source_date}-{sha_prefix}.db"
    formatted_count = f"{count:_}"
    text = CATALOG_TS.read_text(encoding="utf-8")
    text = re.sub(
        r"export const MEDICATION_CATALOG_VERSION = '[^']+';",
        f"export const MEDICATION_CATALOG_VERSION = '{version}';",
        text,
    )
    text = re.sub(
        r"export const MEDICATION_CATALOG_RECORD_COUNT = [0-9_]+;",
        f"export const MEDICATION_CATALOG_RECORD_COUNT = {formatted_count};",
        text,
    )
    text = re.sub(
        r"export const MEDICATION_CATALOG_DATABASE_NAME = '[^']+';",
        f"export const MEDICATION_CATALOG_DATABASE_NAME = '{db_name}';",
        text,
    )
    CATALOG_TS.write_text(text, encoding="utf-8", newline="\n")
    return db_name


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--zip", type=Path, help="Local ЕСКЛП fullActive XML zip path")
    args = parser.parse_args()

    if args.zip:
        zip_path = args.zip
        version, source_date, count = build_sqlite(zip_path, CATALOG_DB)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            zip_path = download_latest_zip(Path(tmp))
            version, source_date, count = build_sqlite(zip_path, CATALOG_DB)

    db_name = update_ts_constants(version, source_date, count, CATALOG_DB)
    print(f"Built {CATALOG_DB.relative_to(ROOT)}: {count} records, version={version}, db_name={db_name}, size={CATALOG_DB.stat().st_size} bytes")


if __name__ == "__main__":
    main()
