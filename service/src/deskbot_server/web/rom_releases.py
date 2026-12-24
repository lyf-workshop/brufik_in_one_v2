"""Read complete, published Deskbot v2 USB installation bundles."""
import hashlib
import json
import re

from deskbot_server.utils.paths import ROM_RELEASES_DIR

_MAINTENANCE_PARTITION_HASHES = {
    "fa70da6fa131b6712338008a85ebc5a8815c3d3ad79d190a9939618182ffb1e8",
    "88432d96b4496e7aadfb7f12bd623c278348076c6d8bd7c4b565d722973042b9",
}


def published_releases(*, ota_only=False):
    releases = []
    for path in (ROM_RELEASES_DIR / "deskbot-v2").glob("*/manifest.json"):
        version = path.parent.name
        if not re.fullmatch(r"[0-9a-z][0-9a-z.-]*", version) or path.parent.is_symlink() or path.is_symlink():
            continue
        try:
            manifest = json.loads(path.read_bytes())
            build, = manifest["builds"]
            parts = build["parts"]
            if (manifest["version"] != version or build["chipFamily"] != "ESP32-S3"
                    or manifest.get("new_install_prompt_erase") is not True
                    or [p["offset"] for p in parts] != [0, 0x8000, 0xe000, 0x10000]):
                continue
            if ota_only and manifest.get("ota") is not True:
                continue
            for part, limit in zip(parts, (0x8000, 0x9000, 0x10000, 0x700000), strict=True):
                name = part["path"]
                image = path.parent / name
                if (not re.fullmatch(r"[\w.-]+\.bin", name) or image.is_symlink()
                        or not image.is_file() or not 0 < image.stat().st_size <= limit - part["offset"]):
                    break
            else:
                if re.fullmatch(r"[0-9a-f]{64}", manifest["sha256"]):
                    releases.append(dict(version=version, directory=version, filename=parts[-1]["path"],
                                         sha256=manifest["sha256"], released_at=int(manifest.get("released_at", 0))))
        except (KeyError, TypeError, ValueError, OSError):
            continue

    def sort_key(release):
        version = release["version"]
        numeric = tuple(map(int, version.split("."))) if re.fullmatch(r"\d+\.\d+\.\d+", version) else ()
        return numeric, release["released_at"], release["version"]

    return sorted(releases, key=sort_key, reverse=True)


def release_directory(release):
    return ROM_RELEASES_DIR / "deskbot-v2" / release["version"]


def ota_release(current_version):
    current = tuple(map(int, current_version.split(".")))
    for release in published_releases(ota_only=True):
        version = release["version"]
        if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
            continue
        if tuple(map(int, version.split("."))) <= current:
            return None
        image = release_directory(release) / release["filename"]
        try:
            data = image.read_bytes()
        except OSError:
            continue
        if len(data) <= 0x400000 and hashlib.sha256(data).hexdigest() == release["sha256"]:
            return dict(version=version, sha256=release["sha256"], size=len(data), filename=image.name)
    return None


def maintenance_manifest(version):
    """Allow only published v2 images with the known NVS and FFat boundaries."""
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version) or tuple(map(int, version.split("."))) < (0, 0, 7):
        raise ValueError("USB 维护仅支持 ROM 0.0.7 及以上版本")
    release = next((r for r in published_releases() if r["version"] == version), None)
    if not release:
        raise ValueError("unknown release")
    folder = release_directory(release)
    parts = json.loads((folder / "manifest.json").read_bytes())["builds"][0]["parts"]
    images = []
    for part in parts:
        data = (folder / part["path"]).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if part["offset"] == 0x8000 and digest not in _MAINTENANCE_PARTITION_HASHES:
            raise ValueError("unknown partition table")
        if part["offset"] == 0x10000 and digest != release["sha256"]:
            raise ValueError("invalid firmware")
        images.append(dict(path=part["path"], offset=part["offset"], sha256=digest, size=len(data),
                           md5=hashlib.md5(data, usedforsecurity=False).hexdigest()))
    return dict(version=version, images=images)
