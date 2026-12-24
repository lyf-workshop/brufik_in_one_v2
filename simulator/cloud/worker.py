"""Single CPU detector for the simulator. stdin and stdout carry JSON lines."""

import base64
import io
import json
import math
import os
import sys
import time
from pathlib import Path

from PIL import Image

from deskbot_server.service.application.camera_frame import analyze_face_detections
from deskbot_server.service.application.face_detector import CameraFaceDetector

MAX_BASE64 = 128 * 1024
ACTIONS = {
    "greeting": ("nod_head", "greeting", "嗨，我是小歪！今天的桌面归咱俩啦。"),
    "dj": ("dj", "happy", "动次打次！小歪电台，开蹦！"),
    "curious": ("tilt_curious", "curious", "咦？你那边有什么好玩的？"),
    "shy": ("look_lower_left", "shy", "再看我，我的像素就要变粉啦。"),
}


class RequestError(Exception):
    """Only these messages are safe to return to the preview."""


def decode_jpeg(value):
    if not isinstance(value, str) or not value or len(value) > MAX_BASE64:
        raise RequestError("请发送不超过 128 KiB 的 Base64 图片")
    try:
        data = base64.b64decode(value, validate=True)
        # Check the header before the detector decodes the pixels.
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as image:
            if image.width > 640 or image.height > 480:
                raise RequestError("图片尺寸不能超过 640×480")
        if not data.endswith(b"\xff\xd9"):
            raise RequestError("JPEG 图片不完整")
    except (ValueError, OSError, Image.DecompressionBombError) as exc:
        raise RequestError("请发送有效的 JPEG 图片") from exc
    return data


def face_box(points, width, height):
    # The device detector returns nine eye/nose/mouth points, not a face mesh.
    # Pad the feature bounds in pixel space to leave room for forehead and chin.
    xs = [p["x"] for p in points]
    ys = [p["y"] for p in points]
    span = max(max(xs) - min(xs), max(ys) - min(ys))
    left = max(0, min(xs) - 0.25 * span)
    right = min(width, max(xs) + 0.25 * span)
    top = max(0, min(ys) - 0.42 * span)
    bottom = min(height, max(ys) + 0.4 * span)
    return {"x": left / width, "y": top / height,
            "width": (right - left) / width, "height": (bottom - top) / height}


def follow_pose(x, y, servo):
    # Match src/motion.js followTarget(1 - x, y) for the mirrored preview.
    horizontal = 90 - math.degrees(math.atan((1 - 2 * x) * math.sqrt(3)))
    vertical = 90 + max(-20, min(20, (y - 0.5) * 65))
    return {
        "x": max(servo["xMin"], min(servo["xMax"], horizontal)),
        "y": max(servo["yMin"], min(servo["yMax"], vertical)),
    }


def handle(request, detector, servo):
    kind = request.get("type")
    if kind == "ping":
        return {"ready": True}
    if kind == "action":
        name = request.get("name")
        if not isinstance(name, str) or name not in ACTIONS:
            raise RequestError("没有这个互动动作")
        move, expression, text = ACTIONS[name]
        return {"move": move, "expression": expression, "text": text}
    if kind != "frame":
        raise RequestError("未知请求类型")

    # CameraFaceDetector uses IMAGE mode. Every frame, including reset frames,
    # starts without previous tracking state or identity data.
    detections = detector.detect_faces(decode_jpeg(request.get("jpeg")))
    face = analyze_face_detections(detections)
    points = face["landmarks"]
    nose = next((p for p in points if p["name"] == "nose"), None)
    if not nose:
        return {"found": False}
    width, height = face["image_w"], face["image_h"]
    x, y = nose["x"] / width, nose["y"] / height
    return {
        "found": True, "x": x, "y": y, "box": face_box(points, width, height),
        "looking": bool(face["is_looking_at_camera"]),
        "yaw": face["yaw_deg"], "pitch": face["pitch_deg"],
        "pose": follow_pose(x, y, servo),
    }


def serve(detector, servo, output):
    for line in sys.stdin.buffer:
        started = time.perf_counter()
        request_id = None
        try:
            request = json.loads(line)
            if not isinstance(request, dict) or type(request.get("id")) is not int:
                raise RequestError("请求编号必须为整数")
            request_id = request["id"]
            result = handle(request, detector, servo)
            result["ms"] = round((time.perf_counter() - started) * 1000, 2)
            reply = json.dumps({"id": request_id, **result}, ensure_ascii=False, allow_nan=False)
        except (json.JSONDecodeError, UnicodeDecodeError, RequestError) as exc:
            message = str(exc) if isinstance(exc, RequestError) else "请求格式错误"
            reply = json.dumps({"id": request_id, "error": message}, ensure_ascii=False)
        except Exception as exc:
            print(f"Simulator request {request_id} failed: {type(exc).__name__}", file=sys.stderr)
            reply = json.dumps({"id": request_id, "error": "画面处理失败，请重试"}, ensure_ascii=False)
        print(reply, file=output, flush=True)


def main():
    # Keep native inference diagnostics off the JSON pipe as well as Python logs.
    with os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8") as output:
        os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
        servo = json.loads(Path("servo.json").read_text(encoding="utf-8"))
        detector = CameraFaceDetector(
            model_path="./face_landmarker.task", num_faces=1,
            min_face_detection_confidence=0.15, min_face_presence_confidence=0.15,
            frame_width=320, frame_height=240,
        )
        try:
            serve(detector, servo, output)
        finally:
            detector.close()


if __name__ == "__main__":
    main()
