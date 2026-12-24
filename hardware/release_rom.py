#!/usr/bin/env python3
"""Build a numbered Deskbot ROM and publish it to the local service catalog."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time


HARDWARE = Path(__file__).resolve().parent
RELEASES = HARDWARE / "releases/deskbot-v2"
TARGET = "seeed_xiao_esp32s3"
FACTORY_APP_OFFSET = 0x10000
OTA_APP_OFFSET = 0x800000
OTA_DATA_OFFSET = 0xe000
OTA_DATA_SIZE = FACTORY_APP_OFFSET - OTA_DATA_OFFSET


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        temp = Path(out.name)
    try:
        temp.write_bytes(data)
        temp.chmod(0o644)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def package(version, build, directory, ota=False):
    app = (build / "firmware.bin").read_bytes()
    factory = (build / "firmware.factory.bin").read_bytes()
    if version.encode() + b"\0" not in app:
        raise ValueError("应用镜像中的版本与发布版本不一致")
    digest = hashlib.sha256(app).hexdigest()
    name = f"deskbot-v2-{version}.bin"
    factory_offset = FACTORY_APP_OFFSET
    dual_slot = factory[OTA_APP_OFFSET:OTA_APP_OFFSET + len(app)] == app
    if dual_slot:
        factory_offset = OTA_APP_OFFSET
    if ota and (not dual_slot or len(app) > 0x400000):
        raise ValueError("OTA 发布要求双槽分区表，且应用镜像不得超过 4 MiB")
    ota_data = factory[OTA_DATA_OFFSET:FACTORY_APP_OFFSET]
    if len(ota_data) != OTA_DATA_SIZE:
        raise ValueError("OTA 启动数据长度错误")
    if dual_slot:
        # An erased OTA selector boots the factory app even if an old slot still contains an image.
        ota_data = b"\xff" * OTA_DATA_SIZE
    # Match the v2 partition layout; keep the NVS sectors 0x9000..0xdfff intact.
    segments = [
        (0, 0x8000, "bootloader.bin", (build / "bootloader.bin").read_bytes()),
        (0x8000, 0x9000, "partitions.bin", (build / "partitions.bin").read_bytes()),
        (OTA_DATA_OFFSET, FACTORY_APP_OFFSET, "boot_app0.bin", ota_data),
        (FACTORY_APP_OFFSET, 0x700000, name, app),
    ]
    parts = []
    for offset, end, filename, image in segments:
        source_offset = factory_offset if offset == FACTORY_APP_OFFSET else offset
        matches_build = factory[source_offset:source_offset + len(image)] == image
        if not image or offset + len(image) > end or (not matches_build and offset != OTA_DATA_OFFSET):
            raise ValueError(f"分区镜像校验失败 {filename}")
        atomic_write(directory / filename, image)
        parts.append({"path": filename, "offset": offset})
    manifest = {"name": "小歪 Deskbot v2", "version": version, "new_install_improv_wait_time": 0,
                "sha256": digest, "released_at": int(time.time()),
                "new_install_prompt_erase": True, "builds": [{"chipFamily": "ESP32-S3", "parts": parts}]}
    if ota:
        manifest["ota"] = True
    atomic_write(directory / "manifest.json", json_bytes(manifest))
    return name, digest


def release(pio=None, ota=False):
    RELEASES.mkdir(parents=True, exist_ok=True)
    versions = [tuple(map(int, p.name.split("."))) for p in RELEASES.iterdir()
                if p.is_dir() and re.fullmatch(r"\d+\.\d+\.\d+", p.name)]
    major, minor, patch = max(versions, default=(0, 0, 0))
    version = f"{major}.{minor}.{patch + 1}"
    header = HARDWARE / "firmware/utils/rom_version.h"
    original = header.read_bytes()
    env = dict(os.environ, OPEN_DESK_ROM_FW_DIR=str(HARDWARE), OPEN_DESK_ROM_PIO_ENV=TARGET)
    try:
        atomic_write(header, f'#pragma once\n#define VERSION "{version}"\n'.encode())
        command = [pio, "run", "-d", str(HARDWARE), "-e", TARGET] if pio else [
            str(HARDWARE / "flash_rom.sh"), "build"
        ]
        subprocess.run(command, env=env, check=True)
        with tempfile.TemporaryDirectory(dir=RELEASES, prefix=".publishing-") as tmp:
            staged = Path(tmp) / version
            staged.mkdir()
            build_dir = HARDWARE / os.environ.get("PLATFORMIO_BUILD_DIR", ".pio/build")
            name, digest = package(version, build_dir / TARGET, staged, ota=ota)
            staged.rename(RELEASES / version)
    except BaseException:
        atomic_write(header, original)
        raise
    print(f"Published {version}  {name}\nSHA-256  {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pio", default="platformio" if os.name == "nt" else None,
                        help="PlatformIO executable for a native build")
    parser.add_argument("--ota", action="store_true", help="Make this release eligible for automatic OTA")
    args = parser.parse_args()
    lock = HARDWARE / ".pio/release.lock"
    lock.parent.mkdir(exist_ok=True)
    with lock.open("a") as handle:
        if os.name == "nt":
            import msvcrt

            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX)
        release(pio=args.pio, ota=args.ota)
