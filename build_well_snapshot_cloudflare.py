#!/usr/bin/env python3
"""Build (and optionally publish) an encrypted, read-only well-data snapshot.

The snapshot is a small static website containing:
  * index.html / viewer.css / viewer.js  (the offline viewer shell)
  * snapshot.enc                          (AES-256-GCM encrypted, gzip'd JSON payload)

The viewer asks for a shared passphrase, decrypts the data in the browser with
WebCrypto (PBKDF2-SHA256 + AES-GCM), and shows a searchable read-only well
profile for every well. Nothing is sent anywhere; the hosting server only ever
holds ciphertext.

Usage on your PC (from the project root):
    .venv\\Scripts\\python.exe github_snapshot\\build_well_snapshot.py
    .venv\\Scripts\\python.exe github_snapshot\\build_well_snapshot.py --publish
    .venv\\Scripts\\python.exe github_snapshot\\build_well_snapshot.py --publish --password-file github_snapshot\\.snapshot_passphrase

Publishing force-pushes a single-commit ``main`` branch to the GitHub repo,
so repeated 1-2 week snapshots do not bloat the repository history and the
repository stays limited to the published static snapshot site.
"""
import argparse
import base64
import getpass
import gzip
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from collections import defaultdict
from datetime import datetime

FROZEN = getattr(sys, "frozen", False)
if FROZEN:
    # Portable PyInstaller folder: the .exe and _internal live beside data/.
    SNAPSHOT_DIR = os.path.dirname(os.path.abspath(sys.executable))
    BUNDLE_DIR = getattr(sys, "_MEIPASS", SNAPSHOT_DIR)
    ROOT = SNAPSHOT_DIR
    VIEWER_SRC = os.path.join(BUNDLE_DIR, "snapshot_viewer")
else:
    SNAPSHOT_DIR = os.path.dirname(os.path.abspath(__file__))
    BUNDLE_DIR = SNAPSHOT_DIR
    ROOT = os.path.abspath(os.path.join(SNAPSHOT_DIR, ".."))
    VIEWER_SRC = os.path.join(SNAPSHOT_DIR, "snapshot_viewer")
DEFAULT_DB = os.path.join(ROOT, "data", "sr_database.db")
DEFAULT_OUT = os.path.join(SNAPSHOT_DIR, "build", "well_snapshot_site")
DEFAULT_PASSWORD_FILE = os.path.join(SNAPSHOT_DIR, ".snapshot_passphrase")
DEFAULT_REPO_URL = "https://github.com/GamalSalam/sr-database.git"
DEFAULT_CF_PROJECT = "sr-database"
DEFAULT_BRANCH = "main"
SNAPSHOT_FORMAT = "sr-well-snapshot-v1"
PBKDF2_ITERATIONS = 310000

# Columns that are internal bookkeeping and never useful in a read-only viewer.
COMMON_EXCLUDE = {
    "id", "run_id", "report_id", "pump_run_id", "sort_order", "created_by",
    "created_at", "synced_to_workover", "synced_at", "pm_synced_at",
    "motor_synced_at", "vbelt_synced_at", "sd_synced_at", "updated_by",
}

_WELL_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 /_.\-()',]*$")


def norm_well(name: str) -> str:
    """Normalize a well name for cross-table matching (A/G-102 == AG-102)."""
    return re.sub(r"[^A-Z0-9]", "", (name or "").upper())


def plausible_well_name(name: str) -> bool:
    """Filter out sentences / yard notes that were typed into the well_name field."""
    n = (name or "").strip()
    if not n or len(n) > 40:
        return False
    if not any(ch.isdigit() for ch in n):
        return False
    if not _WELL_NAME_RE.match(n):
        return False
    if len(n.split()) > 4:
        return False
    return True


def clean_row(row, exclude=()) -> dict:
    out = {}
    for key in row.keys():
        if key in COMMON_EXCLUDE or key in exclude:
            continue
        val = row[key]
        if val is None:
            continue
        if isinstance(val, str):
            val = val.strip()
            if not val:
                continue
        out[key] = val
    return out


def _connect(db_path: str) -> sqlite3.Connection:
    con = sqlite3.connect(db_path)
    con.row_factory = sqlite3.Row
    return con


def build_snapshot_data(db_path: str) -> dict:
    """Read the SQLite database and return the structured read-only snapshot dict."""
    con = _connect(db_path)
    try:
        # ------------------------------------------------------------ wells
        wells = []
        by_norm = defaultdict(list)

        for r in con.execute(
            'SELECT "well_name", "notes", "created_at" FROM "wells" ORDER BY "well_name" COLLATE NOCASE'
        ):
            name = (r["well_name"] or "").strip()
            if not name:
                continue
            w = {"name": name, "kind": "well"}
            if r["notes"] and str(r["notes"]).strip():
                w["notes"] = str(r["notes"]).strip()
            if r["created_at"]:
                w["created"] = str(r["created_at"]).strip()
            wells.append(w)
            k = norm_well(name)
            if k:
                by_norm[k].append(w)

        # ------------------------------------------ extra (activity-only) wells
        name_sources = [
            ("daily_su_activities", "well_name"),
            ("daily_troubleshooting_activities", "well_name"),
            ("daily_rig_activities", "well_name"),
            ("daily_workshop_activities", "well_name"),
            ("daily_waiting_run_items", "well_name"),
            ("tblsurface_well_units", "WellName"),
            ("tblsurface_riw_rods", "WellName"),
            ("tblsurface_waiting_ops", "WellName"),
        ]
        extras = {}
        for table, col in name_sources:
            try:
                rows = con.execute(f'SELECT DISTINCT "{col}" FROM "{table}"').fetchall()
            except sqlite3.OperationalError:
                continue
            for (raw,) in rows:
                k = norm_well(raw)
                if not k or k in by_norm or k in extras:
                    continue
                if plausible_well_name(raw):
                    extras[k] = (raw or "").strip()
        for k in sorted(extras, key=lambda x: extras[x].upper()):
            w = {"name": extras[k], "kind": "extra"}
            wells.append(w)
            by_norm[k].append(w)

        def targets_for(raw_name):
            k = norm_well(raw_name)
            return by_norm.get(k, []) if k else []

        # ------------------------------------------------------------ runs
        runs_by_well = defaultdict(list)
        run_by_id = {}
        run_rows = con.execute(
            'SELECT wr."id", wr."run_date", wr."notes", wr."created_at", w."well_name" '
            'FROM "well_runs" wr JOIN "wells" w ON w."id" = wr."well_id" '
            'ORDER BY wr."run_date" DESC, wr."id" DESC'
        ).fetchall()
        for r in run_rows:
            targets = targets_for(r["well_name"])
            if not targets:
                continue
            run = {"date": (r["run_date"] or "").strip()}
            if r["notes"] and str(r["notes"]).strip():
                run["notes"] = str(r["notes"]).strip()
            for w in targets:
                runs_by_well[id(w)].append(run)
            run_by_id[r["id"]] = run

        # ------------------------------------------- run-linked tables
        def attach_one(table, key, exclude=(), transform=None):
            for r in con.execute(f'SELECT * FROM "{table}"'):
                run = run_by_id.get(r["run_id"])
                if run is None:
                    continue
                d = clean_row(r, exclude=exclude)
                if not d:
                    continue
                run[key] = transform(d) if transform else d

        def attach_many(table, key, order_by="interval_no, id", exclude=()):
            grouped = defaultdict(list)
            for r in con.execute(f'SELECT * FROM "{table}" ORDER BY {order_by}'):
                run = run_by_id.get(r["run_id"])
                if run is None:
                    continue
                d = clean_row(r, exclude=exclude)
                if d:
                    grouped[id(run)].append(d)
            for run in run_by_id.values():
                items = grouped.get(id(run))
                if items:
                    run[key] = items

        attach_one("workovers", "workover")
        attach_one("rod_string_runs", "rod")
        attach_many("rod_string_items", "rod_items")
        attach_one("wear_runs", "wear")
        attach_many("wear_intervals", "wear_intervals")
        attach_one("tubing_runs", "tubing")
        attach_many("tubing_items", "tubing_items")
        attach_one("pump_runs", "pump")
        attach_one("pump_inspections", "pump_inspection")
        attach_many("pump_intake_items", "pump_intake")
        try:
            attach_many("pump_teardown_photos", "teardown_photos", order_by="id", exclude=("relative_path",))
        except sqlite3.OperationalError:
            pass

        for w in wells:
            runs = runs_by_well.get(id(w))
            if runs:
                runs.sort(key=lambda x: x.get("date") or "", reverse=True)
                w["runs"] = runs

        # ------------------------------------------------------------ surface
        unit_by_id = {}
        for r in con.execute('SELECT * FROM "tblsurface_units" ORDER BY "id"'):
            d = clean_row(r)
            if not d:
                continue
            uid = str(r["UnitID"] or "").strip().upper()
            if uid:
                unit_by_id.setdefault(uid, d)

        moves_by_unit = defaultdict(list)
        try:
            for r in con.execute('SELECT * FROM "tblsurface_unit_movements" ORDER BY "move_date", "id"'):
                d = clean_row(r, exclude=("unit_pk",))
                if not d:
                    continue
                for k in {str(r["unit_pk"] or "").strip(), str(r["unit_id"] or "").strip().upper()}:
                    if k:
                        moves_by_unit[k].append(d)
        except sqlite3.OperationalError:
            pass

        def ensure_surface(w):
            s = w.get("surface")
            if s is None:
                s = {}
                w["surface"] = s
            return s

        # Map unit_id -> unit_pk so movements can be found by UnitID string too.
        unit_pk_by_uid = {}
        for r in con.execute('SELECT "id", "UnitID" FROM "tblsurface_units"'):
            uid = str(r["UnitID"] or "").strip().upper()
            if uid:
                unit_pk_by_uid.setdefault(uid, str(r["id"]))

        for r in con.execute('SELECT * FROM "tblsurface_well_units" ORDER BY "row_no", "id"'):
            d = clean_row(r, exclude=("row_no",))
            if not d:
                continue
            for w in targets_for(r["WellName"]):
                s = ensure_surface(w)
                s.setdefault("well_unit", d)
                uid = str(r["UnitSN"] or "").strip().upper()
                if uid:
                    unit = unit_by_id.get(uid)
                    if unit:
                        s.setdefault("unit", unit)
                    moves = moves_by_unit.get(uid) or moves_by_unit.get(unit_pk_by_uid.get(uid, ""))
                    if moves:
                        s.setdefault("movements", moves)

        try:
            for r in con.execute('SELECT * FROM "tblsurface_riw_rods" ORDER BY "RowNo", "id"'):
                d = clean_row(r, exclude=("RowNo",))
                if not d:
                    continue
                for w in targets_for(r["WellName"]):
                    s = ensure_surface(w)
                    s.setdefault("riw", []).append(d)
        except sqlite3.OperationalError:
            pass

        try:
            for r in con.execute('SELECT * FROM "tblsurface_waiting_ops" ORDER BY "CreatedAt" DESC, "id" DESC'):
                d = clean_row(r)
                if not d:
                    continue
                for w in targets_for(r["WellName"]):
                    s = ensure_surface(w)
                    s.setdefault("waiting_ops", []).append(d)
        except sqlite3.OperationalError:
            pass

        # ------------------------------------------------------------ daily activities
        daily_tables = [
            ("daily_su_activities", "su"),
            ("daily_troubleshooting_activities", "ts"),
            ("daily_rig_activities", "rig"),
            ("daily_workshop_activities", "ws"),
            ("daily_waiting_run_items", "waiting"),
        ]
        skipped_daily = 0
        daily_counts = defaultdict(int)
        for table, dtype in daily_tables:
            try:
                rows = con.execute(
                    f'SELECT * FROM "{table}" ORDER BY "report_date" DESC, "sort_order", "id"'
                ).fetchall()
            except sqlite3.OperationalError:
                continue
            for r in rows:
                targets = targets_for(r["well_name"])
                if not targets:
                    skipped_daily += 1
                    continue
                d = clean_row(r, exclude=("well_name",))
                if not d:
                    continue
                for w in targets:
                    daily = w.get("daily")
                    if daily is None:
                        daily = {}
                        w["daily"] = daily
                    daily.setdefault(dtype, []).append(d)
                daily_counts[dtype] += 1

        # Trim values that can't be JSON-serialized safely (bytes -> str).
        for w in wells:
            for run in w.get("runs", []):
                _sanitize(run)
            if "surface" in w:
                _sanitize(w["surface"])
            if "daily" in w:
                _sanitize(w["daily"])

        meta = {
            "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
            "generated_at_iso": datetime.now().astimezone().isoformat(timespec="seconds"),
            "counts": {
                "wells": sum(1 for w in wells if w["kind"] == "well"),
                "extra_wells": sum(1 for w in wells if w["kind"] == "extra"),
                "runs": len(run_by_id),
                "daily_su": daily_counts.get("su", 0),
                "daily_ts": daily_counts.get("ts", 0),
                "daily_rig": daily_counts.get("rig", 0),
                "daily_ws": daily_counts.get("ws", 0),
                "daily_waiting": daily_counts.get("waiting", 0),
                "daily_skipped_non_well": skipped_daily,
            },
        }
        return {"meta": meta, "wells": wells}
    finally:
        con.close()


def _sanitize(obj):
    if isinstance(obj, dict):
        for k, v in list(obj.items()):
            if isinstance(v, (bytes, bytearray)):
                obj[k] = bytes(v).decode("utf-8", errors="replace")
            elif isinstance(v, (dict, list)):
                _sanitize(v)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            if isinstance(v, (bytes, bytearray)):
                obj[i] = bytes(v).decode("utf-8", errors="replace")
            elif isinstance(v, (dict, list)):
                _sanitize(v)


# ------------------------------------------------------------------ crypto
def encrypt_payload(snapshot: dict, password: str, iterations: int = PBKDF2_ITERATIONS):
    """Return (envelope_dict, plain_json_bytes, gzip_bytes)."""
    try:
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "The 'cryptography' package is required to encrypt the snapshot. "
            "Run: .venv\\Scripts\\python.exe -m pip install -r github_snapshot\\requirements-snapshot.txt"
        ) from exc

    plain = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz = gzip.compress(plain, compresslevel=9, mtime=0)

    salt = os.urandom(16)
    iv = os.urandom(12)
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=iterations)
    key = kdf.derive(password.encode("utf-8"))
    ciphertext = AESGCM(key).encrypt(iv, gz, None)

    envelope = {
        "format": SNAPSHOT_FORMAT,
        "generated_at": snapshot["meta"]["generated_at"],
        "kdf": {
            "name": "PBKDF2-SHA256",
            "iterations": iterations,
            "salt": base64.b64encode(salt).decode("ascii"),
        },
        "cipher": {
            "name": "AES-256-GCM",
            "iv": base64.b64encode(iv).decode("ascii"),
        },
        "payload": base64.b64encode(ciphertext).decode("ascii"),
    }
    return envelope, plain, gz


# ------------------------------------------------------------------ build site
def build_site(db_path: str, out_dir: str, password: str, iterations: int = PBKDF2_ITERATIONS) -> dict:
    snapshot = build_snapshot_data(db_path)
    envelope, plain, gz = encrypt_payload(snapshot, password, iterations)

    out_dir = os.path.abspath(out_dir)
    if os.path.isdir(out_dir):
        shutil.rmtree(out_dir)
    os.makedirs(out_dir, exist_ok=True)

    for name in ("index.html", "viewer.css", "viewer.js"):
        src = os.path.join(VIEWER_SRC, name)
        if not os.path.exists(src):
            raise FileNotFoundError(f"Viewer source file missing: {src}")
        shutil.copy2(src, os.path.join(out_dir, name))

    for opt_name in ("manifest.webmanifest", "sw.js", "_headers"):
        opt_src = os.path.join(VIEWER_SRC, opt_name)
        if os.path.exists(opt_src):
            shutil.copy2(opt_src, os.path.join(out_dir, opt_name))

    icons_src = os.path.join(VIEWER_SRC, "icons")
    if os.path.isdir(icons_src):
        shutil.copytree(icons_src, os.path.join(out_dir, "icons"), dirs_exist_ok=True)

    logo_src = os.path.join(ROOT, "app", "static", "kpc_logo.png")
    if not os.path.exists(logo_src):
        logo_src = os.path.join(BUNDLE_DIR, "kpc_logo.png")
    if os.path.exists(logo_src):
        shutil.copy2(logo_src, os.path.join(out_dir, "kpc_logo.png"))

    with open(os.path.join(out_dir, "snapshot.enc"), "w", encoding="ascii") as fh:
        json.dump(envelope, fh, separators=(",", ":"))
    with open(os.path.join(out_dir, "meta.json"), "w", encoding="ascii") as fh:
        json.dump(
            {
                "format": SNAPSHOT_FORMAT,
                "generated_at": snapshot["meta"]["generated_at"],
                "wells": snapshot["meta"]["counts"]["wells"],
            },
            fh,
            separators=(",", ":"),
        )
    with open(os.path.join(out_dir, ".nojekyll"), "w", encoding="ascii") as fh:
        fh.write("")
    with open(os.path.join(out_dir, "robots.txt"), "w", encoding="ascii") as fh:
        fh.write("User-agent: *\nDisallow: /\n")

    return {
        "snapshot": snapshot,
        "out_dir": out_dir,
        "json_mb": round(len(plain) / (1024 * 1024), 2),
        "gzip_mb": round(len(gz) / (1024 * 1024), 2),
        "enc_mb": round(os.path.getsize(os.path.join(out_dir, "snapshot.enc")) / (1024 * 1024), 2),
    }


# ------------------------------------------------------------------ publish
def publish_cloudflare(site_dir: str, project_name: str, branch: str = "main", message: str = "") -> None:
    """Deploy the built static site directly to Cloudflare Pages via Wrangler (no Git needed)."""
    site_dir = os.path.abspath(site_dir)
    wrangler = shutil.which("wrangler") or shutil.which("wrangler.cmd")
    if wrangler:
        cmd = [wrangler]
    else:
        npx = shutil.which("npx") or shutil.which("npx.cmd")
        if not npx:
            raise RuntimeError(
                "Neither wrangler nor npx was found in PATH. Install Node.js LTS, then run: "
                "npm install -g wrangler && wrangler login"
            )
        cmd = [npx, "--yes", "wrangler"]

    cmd += [
        "pages", "deploy", site_dir,
        "--project-name", project_name,
        "--branch", branch,
    ]
    if message:
        cmd += ["--commit-message", message]

    print(f"==> Deploying to Cloudflare Pages project '{project_name}' (branch: {branch})...")
    res = subprocess.run(cmd, check=False)
    if res.returncode != 0:
        raise RuntimeError(
            f"Cloudflare Pages deploy failed (exit {res.returncode}). "
            "Make sure you ran 'wrangler login' and created the project first."
        )
    print(f"Published to Cloudflare Pages: https://{project_name}.pages.dev")


def publish_site(site_dir: str, repo_url: str, branch: str, message: str) -> None:
    """Force-push the built site as a single-commit branch (no history bloat)."""
    git = shutil.which("git")
    if not git:
        raise RuntimeError("git is not installed or not in PATH.")
    site_dir = os.path.abspath(site_dir)

    with tempfile.TemporaryDirectory(prefix="sr_snapshot_publish_") as tmp:
        for entry in os.listdir(site_dir):
            src = os.path.join(site_dir, entry)
            dst = os.path.join(tmp, entry)
            if os.path.isdir(src):
                shutil.copytree(src, dst)
            else:
                shutil.copy2(src, dst)

        def run(args, check=True):
            res = subprocess.run([git] + args, cwd=tmp, capture_output=True, text=True)
            if check and res.returncode != 0:
                raise RuntimeError(
                    f"git {' '.join(args)} failed (exit {res.returncode}):\n"
                    f"{res.stdout}\n{res.stderr}"
                )
            return res

        # Use the machine's git identity when available, otherwise a neutral one
        # (the temporary repo only ever contains the published static files).
        identity = []
        if not run(["config", "user.name"], check=False).stdout.strip():
            identity += ["-c", "user.name=SR Snapshot"]
        if not run(["config", "user.email"], check=False).stdout.strip():
            identity += ["-c", "user.email=snapshot@users.noreply.github.com"]

        run(["init", "-b", branch])
        run(["add", "-A"])
        run(identity + ["-c", "core.autocrlf=false", "commit", "-m", message])
        run(["remote", "add", "origin", repo_url])
        run(["push", "--force", "origin", f"{branch}:{branch}"])
        print(f"Published to {repo_url} branch '{branch}' (single snapshot commit).")


# ------------------------------------------------------------------ password
def validate_password(password: str):
    """Return an error message if the passphrase/PIN is too weak, else None.

    Accepts either a 6+ digit numeric PIN or a standard 8+ character passphrase.
    """
    if not password:
        return "Passphrase cannot be empty."
    if password.isdigit():
        if len(password) < 6:
            return "Numeric PIN must be at least 6 digits."
    elif len(password) < 8:
        return "Passphrase must be at least 8 characters (or use a 6+ digit PIN)."
    return None


def resolve_password(args) -> str:
    if getattr(args, "password", ""):
        return args.password
    env_pw = os.environ.get("SR_SNAPSHOT_PASSWORD", "")
    if env_pw:
        return env_pw
    pw_file = os.path.abspath(args.password_file or DEFAULT_PASSWORD_FILE)
    if os.path.exists(pw_file):
        with open(pw_file, "r", encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    return line.strip()
        raise RuntimeError(f"Password file is empty: {pw_file}")
    if not sys.stdin.isatty():
        raise RuntimeError(
            "No snapshot passphrase provided. Set SR_SNAPSHOT_PASSWORD, use --password-file, "
            f"or create {pw_file} containing the passphrase."
        )
    print("First-time setup: choose the shared passphrase that will protect the online snapshot.")
    print("Use a 6+ digit numeric PIN or a long passphrase, and share it with the team separately.")
    pw1 = getpass.getpass("New snapshot passphrase/PIN: ").strip()
    pw_err = validate_password(pw1)
    if pw_err:
        raise RuntimeError(pw_err)
    pw2 = getpass.getpass("Confirm passphrase/PIN: ").strip()
    if pw1 != pw2:
        raise RuntimeError("Passphrases did not match.")
    try:
        os.makedirs(os.path.dirname(pw_file), exist_ok=True)
        with open(pw_file, "w", encoding="utf-8") as fh:
            fh.write(pw1 + "\n")
        print(f"Saved passphrase locally to {pw_file} (gitignored) for future/scheduled runs.")
    except OSError as exc:
        print(f"[WARN] Could not save passphrase file ({exc}); you'll need to provide it each time.")
    return pw1


def main():
    ap = argparse.ArgumentParser(description="Build an encrypted read-only well-data snapshot site")
    ap.add_argument("--db", default=DEFAULT_DB, help="SQLite database path (default: data/sr_database.db)")
    ap.add_argument("--out", default=DEFAULT_OUT, help="Output folder for the static site (default: github_snapshot/build/well_snapshot_site)")
    ap.add_argument("--password", default="", help="Snapshot passphrase (prefer --password-file or SR_SNAPSHOT_PASSWORD)")
    ap.add_argument("--password-file", default=DEFAULT_PASSWORD_FILE, help="File containing the snapshot passphrase")
    ap.add_argument("--iterations", type=int, default=PBKDF2_ITERATIONS, help="PBKDF2 iterations (default 310000)")
    ap.add_argument("--publish", action="store_true", help="Publish the built site (Cloudflare Pages by default)")
    ap.add_argument("--provider", choices=("cloudflare", "github"), default="cloudflare", help="Hosting provider for --publish (default: cloudflare)")
    ap.add_argument("--cf-project", default=DEFAULT_CF_PROJECT, help="Cloudflare Pages project name (default: sr-database)")
    ap.add_argument("--repo-url", default=DEFAULT_REPO_URL, help="Git repository URL when using --provider github")
    ap.add_argument("--branch", default=DEFAULT_BRANCH, help="Publish branch (default: main)")
    ap.add_argument("--message", default="", help="Commit message for --publish")
    args = ap.parse_args()

    db_path = os.path.abspath(args.db)
    if not os.path.exists(db_path):
        print(f"[ERROR] Database not found: {db_path}", file=sys.stderr)
        return 1

    try:
        password = resolve_password(args)
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1
    pw_err = validate_password(password)
    if pw_err:
        print(f"[ERROR] {pw_err}", file=sys.stderr)
        return 1
    if not password.isdigit() and len(password) < 12:
        print("[WARN] Short passphrase; use 12+ characters or 4+ random words for real protection.", file=sys.stderr)

    t0 = datetime.now()
    print(f"==> Reading database: {db_path}")
    try:
        res = build_site(db_path, args.out, password, args.iterations)
    except Exception as exc:
        print(f"[ERROR] Build failed: {exc}", file=sys.stderr)
        return 1

    meta = res["snapshot"]["meta"]
    c = meta["counts"]
    print(f"==> Snapshot generated at {meta['generated_at']}")
    print(f"    Wells: {c['wells']} (+{c['extra_wells']} activity-only names) | Runs: {c['runs']}")
    print(f"    Daily records: SU {c['daily_su']}, TS {c['daily_ts']}, Rig {c['daily_rig']}, Workshop {c['daily_ws']}, "
          f"Waiting {c.get('daily_waiting', 0)} (skipped non-well rows: {c['daily_skipped_non_well']})")
    print(f"    Payload sizes: JSON {res['json_mb']} MB -> gzip {res['gzip_mb']} MB -> encrypted {res['enc_mb']} MB")
    print(f"    Site folder: {res['out_dir']}")
    print(f"    Build time: {round((datetime.now() - t0).total_seconds(), 1)}s")

    if args.publish:
        msg = args.message or f"Well data snapshot {meta['generated_at']}"
        try:
            if args.provider == "cloudflare":
                publish_cloudflare(res["out_dir"], args.cf_project, args.branch, msg)
            else:
                publish_site(res["out_dir"], args.repo_url, args.branch, msg)
        except Exception as exc:
            print(f"[ERROR] Publish failed: {exc}", file=sys.stderr)
            return 2
    else:
        if FROZEN:
            print("\nLocal preview: serve the site folder above with any local web server.")
            print("Publish to Cloudflare Pages: run this .exe with --publish (requires Wrangler or Node.js),")
            print("or upload the site folder to Cloudflare Pages manually.")
        else:
            print("\nLocal preview:")
            print(f'  .venv\\Scripts\\python.exe -m http.server 8765 --directory "{res["out_dir"]}"')
            print("  then open http://127.0.0.1:8765/")
            print("Publish to Cloudflare Pages:")
            print("  .venv\\Scripts\\python.exe github_snapshot\\build_well_snapshot.py --publish")
    return 0


if __name__ == "__main__":
    rc = main()
    if FROZEN and len(sys.argv) == 1:
        try:
            input("\nPress Enter to close...")
        except EOFError:
            pass
    raise SystemExit(rc)
