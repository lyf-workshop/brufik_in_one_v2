"""Verify the update feed serves opt-in releases with intact application images."""

import hashlib
import json

from fastapi import FastAPI
from fastapi.testclient import TestClient

from deskbot_server.web import rom_releases
from deskbot_server.web.blueprints import site
from deskbot_server.web.mount import PageAssets
from deskbot_server.web.pages import browser_router


def test_ota_discovery_and_download(tmp_path, monkeypatch):
    monkeypatch.setattr(rom_releases, "ROM_RELEASES_DIR", tmp_path)

    def publish(version, *, ota=None, damaged=False):
        folder = tmp_path / "deskbot-v2" / version
        folder.mkdir(parents=True)
        app = f"deskbot-v2-{version}.bin"
        names = ("bootloader.bin", "partitions.bin", "boot_app0.bin", app)
        offsets = (0, 0x8000, 0xE000, 0x10000)
        parts = [dict(path=name, offset=offset) for name, offset in zip(names, offsets, strict=True)]
        data = version.encode()
        for name in names:
            (folder / name).write_bytes(data if name != app or not damaged else b"invalid")
        manifest = dict(version=version, new_install_prompt_erase=True,
                        sha256=hashlib.sha256(data).hexdigest(), builds=[dict(chipFamily="ESP32-S3", parts=parts)])
        if ota is not None:
            manifest["ota"] = ota
        (folder / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

    publish("0.0.9", ota=True)
    publish("0.0.10", ota=True)
    publish("0.0.11", ota=True, damaged=True)
    publish("0.0.12", ota="true")
    publish("0.0.13")

    app = FastAPI()
    app.mount("/static", PageAssets(directory=tmp_path))
    app.include_router(browser_router(site.router))
    with TestClient(app) as client:
        update = client.get("/api/roms/ota", params={"version": "0.0.8"})
        assert update.status_code == 200
        assert update.headers["Cache-Control"] == "no-store"
        entry = update.json()
        assert entry["version"] == "0.0.10"
        download = client.get(entry["path"])
        assert download.status_code == 200
        assert download.content == b"0.0.10"
        assert len(download.content) == entry["size"]
        assert hashlib.sha256(download.content).hexdigest() == entry["sha256"]

        for version in ("0.0.10", "0.1.0"):
            current = client.get("/api/roms/ota", params={"version": version})
            assert current.status_code == 204
            assert current.content == b""
        assert client.get("/api/roms/ota", params={"version": "dev"}).status_code == 422
