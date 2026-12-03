"""Transactional shared storage used by both the editor and MCP process."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import zipfile

from .models import AppPalette, Scene, Settings, SPAN_MONITOR, uid
from .presets import presets, presets_3d
from .gltf import validate_glb

ASSET_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".webm", ".mkv", ".ogv", ".glb"}
MAX_ASSET_BYTES = 256 * 1024 * 1024


def default_data_home() -> Path:
    if "XDG_DATA_HOME" in os.environ:
        return Path(os.environ["XDG_DATA_HOME"])
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support"
    return Path.home() / ".local/share"


class ConflictError(ValueError):
    pass


def scene_assets(scene: Scene) -> set[str]:
    assets = {layer.asset for layer in scene.layers if layer.asset}
    if scene.world:
        assets.update(asset for obj in scene.world.objects for asset in (obj.asset, obj.texture) if asset)
    return assets


class Store:
    def __init__(self, root: str | Path | None = None):
        self.root = Path(root or os.environ.get("LUMA_DATA_DIR") or default_data_home() / "luma-wallpaper").expanduser().resolve()
        self.assets = self.root / "assets"
        self.assets.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("CREATE TABLE IF NOT EXISTS scenes (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, data TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS script_approvals (scene_id TEXT PRIMARY KEY, digest TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY)")
            db.execute("INSERT OR IGNORE INTO settings VALUES (1, ?)", (Settings().model_dump_json(),))
            for scene in presets():
                # Seed only on first initialization, so deleted presets stay deleted.
                if not (self.root / ".initialized").exists():
                    db.execute("INSERT OR IGNORE INTO scenes VALUES (?, ?)", (scene.id, scene.model_dump_json()))
            if not db.execute("SELECT 1 FROM migrations WHERE id='3d-presets-v1'").fetchone():
                for scene in presets_3d():
                    db.execute("INSERT OR IGNORE INTO scenes VALUES (?, ?)", (scene.id, scene.model_dump_json()))
                db.execute("INSERT OR IGNORE INTO migrations VALUES ('3d-presets-v1')")
        (self.root / ".initialized").touch(exist_ok=True)

    def connect(self):
        return sqlite3.connect(self.root / "library.sqlite3", timeout=10)

    def list(self) -> list[dict]:
        with self.connect() as db:
            return [Scene.model_validate_json(row[0]).model_dump() for row in db.execute("SELECT data FROM scenes ORDER BY rowid")]

    def get(self, scene_id: str) -> Scene:
        with self.connect() as db:
            row = db.execute("SELECT data FROM scenes WHERE id=?", (scene_id,)).fetchone()
        if row is None:
            raise ValueError(f"Scene not found: {scene_id}")
        return Scene.model_validate_json(row[0])

    def validate_assets(self, scene: Scene):
        for asset in scene_assets(scene):
            if not (self.assets / asset).is_file():
                raise ValueError(f"Missing imported asset: {asset}")
        for layer in scene.layers:
            if layer.asset and not (self.assets / layer.asset).is_file():
                raise ValueError(f"Missing imported asset: {layer.asset}")
            if layer.asset and layer.type not in {"image", "video"}:
                raise ValueError("Assets may only be assigned to image or video layers")
            if layer.asset and layer.asset.endswith(".glb"):
                raise ValueError("GLB assets belong to 3D model objects, not 2D layers")

    def save(self, scene: Scene, *, create: bool = False) -> Scene:
        self.validate_assets(scene)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT data FROM scenes WHERE id=?", (scene.id,)).fetchone()
            if create and row:
                raise ConflictError("Scene ID already exists")
            if not create:
                if not row:
                    raise ConflictError("Scene was deleted; save a copy to keep your edits")
                current = json.loads(row[0])["revision"]
                if scene.revision != current:
                    raise ConflictError("Scene changed in another editor or by an agent. Reload it or save a copy.")
            saved = scene.model_copy(update={"revision": (json.loads(row[0])["revision"] if row else 0) + 1})
            db.execute("INSERT OR REPLACE INTO scenes VALUES (?, ?)", (saved.id, saved.model_dump_json()))
        return saved

    def script_approved(self, scene: Scene) -> bool:
        if not scene.script or not scene.script.source.strip():
            return False
        digest = hashlib.sha256(scene.script.source.encode()).hexdigest()
        with self.connect() as db:
            return db.execute("SELECT 1 FROM script_approvals WHERE scene_id=? AND digest=?",
                              (scene.id, digest)).fetchone() is not None

    def set_script_approval(self, scene: Scene, allowed: bool):
        with self.connect() as db:
            if allowed and scene.script:
                digest = hashlib.sha256(scene.script.source.encode()).hexdigest()
                db.execute("INSERT OR REPLACE INTO script_approvals VALUES (?, ?)", (scene.id, digest))
            else:
                db.execute("DELETE FROM script_approvals WHERE scene_id=?", (scene.id,))

    def delete(self, scene_id: str):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            settings = Settings.model_validate_json(db.execute("SELECT data FROM settings WHERE id=1").fetchone()[0])
            settings.assignments = {monitor: sid for monitor, sid in settings.assignments.items() if sid != scene_id}
            settings.playlist = [sid for sid in settings.playlist if sid != scene_id]
            settings.wallpaper_palettes.pop(scene_id, None)
            settings.wallpaper_controls.pop(scene_id, None)
            db.execute("UPDATE settings SET data=? WHERE id=1", (settings.model_dump_json(),))
            db.execute("DELETE FROM script_approvals WHERE scene_id=?", (scene_id,))
            db.execute("DELETE FROM scenes WHERE id=?", (scene_id,))

    def save_controls(self, scene_id, values):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT data FROM scenes WHERE id=?", (scene_id,)).fetchone()
            if not row:
                raise ValueError("Scene was removed")
            scene = Scene.model_validate_json(row[0])
            if not scene.script or any(k not in scene.script.controls or not scene.script.controls[k].accepts(v)
                                       for k,v in values.items()):
                raise ValueError("Control value does not match the scene")
            settings = Settings.model_validate_json(db.execute("SELECT data FROM settings WHERE id=1").fetchone()[0])
            settings.wallpaper_controls.setdefault(scene_id, {}).update(values)
            db.execute("UPDATE settings SET data=? WHERE id=1", (settings.model_dump_json(),))
            return settings

    def settings(self) -> Settings:
        with self.connect() as db:
            return Settings.model_validate_json(db.execute("SELECT data FROM settings WHERE id=1").fetchone()[0])

    def update_settings(self, patch: dict, *, wallpaper_palette_changes: dict[str, dict | None] | None = None) -> Settings:
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            current = json.loads(db.execute("SELECT data FROM settings WHERE id=1").fetchone()[0])
            settings = Settings.model_validate(current | patch)
            for scene_id, palette in (wallpaper_palette_changes or {}).items():
                if palette is None:
                    settings.wallpaper_palettes.pop(scene_id, None)
                else:
                    settings.wallpaper_palettes[scene_id] = AppPalette.model_validate(palette)
            existing = {row[0] for row in db.execute("SELECT id FROM scenes")}
            if not set(settings.assignments.values()).union(settings.playlist, settings.wallpaper_palettes) <= existing:
                raise ValueError("Settings refer to a scene that does not exist")
            db.execute("UPDATE settings SET data=? WHERE id=1", (settings.model_dump_json(),))
        return settings

    def assign(self, scene_id: str, monitors: list[str]):
        # Merge assignments inside the transaction to preserve concurrent monitor changes.
        if not monitors or (SPAN_MONITOR in monitors and monitors != [SPAN_MONITOR]):
            raise ValueError("Select individual monitors or a single spanning assignment")
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM scenes WHERE id=?", (scene_id,)).fetchone():
                raise ValueError("Scene does not exist")
            settings = Settings.model_validate_json(db.execute("SELECT data FROM settings WHERE id=1").fetchone()[0])
            if monitors == [SPAN_MONITOR]:
                settings.assignments = {SPAN_MONITOR: scene_id}
            else:
                settings.assignments.pop(SPAN_MONITOR, None)
                settings.assignments.update({monitor: scene_id for monitor in monitors})
            db.execute("UPDATE settings SET data=? WHERE id=1", (settings.model_dump_json(),))
        return settings

    def import_asset(self, filename: str) -> dict:
        source = Path(filename).expanduser().resolve(strict=True)
        suffix = source.suffix.lower()
        if suffix not in ASSET_EXTENSIONS or not source.is_file():
            raise ValueError("Choose an image, video, or self-contained GLB 2.0 model")
        if source.stat().st_size > MAX_ASSET_BYTES:
            raise ValueError("Assets must be smaller than 256 MiB")
        digest = hashlib.sha256()
        temporary = None
        try:
            with source.open("rb") as src, tempfile.NamedTemporaryFile(dir=self.assets, delete=False) as dest:
                temporary = Path(dest.name)
                size = 0
                while chunk := src.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_ASSET_BYTES:
                        raise ValueError("Asset exceeds 256 MiB")
                    digest.update(chunk)
                    dest.write(chunk)
            name = digest.hexdigest() + suffix
            metadata = validate_glb(temporary.read_bytes()) if suffix == ".glb" else {}
            os.replace(temporary, self.assets / name)
            return {"asset": name, "original_name": source.name, "bytes": size, "type": "model" if suffix == ".glb" else "video" if suffix in {".mp4", ".webm", ".mkv", ".ogv"} else "image", **metadata}
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)

    def export_bundle(self, scene_id: str, path: str):
        scene = self.get(scene_id)
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("scene.json", scene.model_dump_json(indent=2, exclude={"script"} if scene.script is None else set()))
            for asset in scene_assets(scene):
                archive.write(self.assets / asset, "assets/" + asset)

    def import_bundle(self, path: str) -> Scene:
        if Path(path).suffix.lower() == ".json":
            if Path(path).stat().st_size > 2 * 1024 * 1024:
                raise ValueError("Scene JSON is too large")
            scene = Scene.model_validate_json(Path(path).read_text())
        else:
            with zipfile.ZipFile(path) as archive:
                if archive.getinfo("scene.json").file_size > 2 * 1024 * 1024:
                    raise ValueError("Scene JSON is too large")
                scene = Scene.model_validate_json(archive.read("scene.json"))
                assets = scene_assets(scene)
                if sum(archive.getinfo("assets/" + name).file_size for name in assets) > 512 * 1024 * 1024:
                    raise ValueError("Bundle assets exceed 512 MiB")
                for name in assets:
                    info = archive.getinfo("assets/" + name)
                    if info.file_size > MAX_ASSET_BYTES:
                        raise ValueError("Bundle asset exceeds 256 MiB")
                    data = archive.read(info)
                    if hashlib.sha256(data).hexdigest() != name.split(".")[0]:
                        raise ValueError("Asset hash mismatch")
                    if Path(name).suffix not in ASSET_EXTENSIONS:
                        raise ValueError("Unsupported asset extension")
                    if name.endswith(".glb"):
                        validate_glb(data)
                    (self.assets / name).write_bytes(data)
        return self.save(scene.model_copy(update={"id": uid(), "revision": 0}), create=True)

    def status(self) -> dict:
        try:
            status = json.loads((self.root / "runtime.json").read_text())
            status["running"] = time.time() - status.get("heartbeat", 0) < 8
            return status
        except (OSError, ValueError):
            return {"running": False, "monitors": []}
