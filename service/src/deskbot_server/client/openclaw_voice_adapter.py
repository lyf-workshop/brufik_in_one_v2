"""Loopback Realtime adapter for the existing Xiaowai OpenClaw voice hub."""

import asyncio
import base64
import io
import json
import logging
import os
import secrets
import wave
from collections import deque
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import numpy as np
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from deskbot_server.utils.audio_resample import resample_pcm16_mono, upsample_pcm16_mono

logger = logging.getLogger(__name__)
PCM_RATE = 16000
FRAME_BYTES = 640
MAX_FRAMES = 1000


class VoiceSession:
    def __init__(self, ws, call_hub):
        self.ws = ws
        self.call_hub = call_hub
        self.pre_roll = deque(maxlen=15)
        self.frames = []
        self.voiced = 0
        self.quiet = 0
        self.item_id = None
        self.recognition = None
        self.response = None
        self.response_id = None
        self.history = deque(maxlen=4)
        self.auto_respond = False

    async def emit(self, kind, **fields):
        await self.ws.send(json.dumps({"type": kind, **fields}, ensure_ascii=False))

    async def stop_response(self):
        if self.response and not self.response.done():
            self.response.cancel()
            await asyncio.gather(self.response, return_exceptions=True)

    async def transcribe(self, item_id, pcm):
        try:
            result = await self.call_hub({"type": "recognize", "audio": base64.b64encode(pcm).decode()})
            text = result["text"].strip()[:400]
            await self.emit("conversation.item.input_audio_transcription.completed", item_id=item_id, transcript=text)
            return text
        except (VoiceHubError, KeyError, TypeError, AttributeError):
            logger.warning("Voice hub recognition failed")
            await self.emit("conversation.item.input_audio_transcription.failed", item_id=item_id)
            return ""

    async def append(self, encoded):
        frame = base64.b64decode(encoded, validate=True)
        if len(frame) != FRAME_BYTES:
            raise ValueError("Expected 20 ms of PCM")
        samples = np.frombuffer(frame, dtype="<i2").astype(np.float32)
        energy = float(np.sqrt(np.mean((samples - samples.mean()) ** 2)))
        audible = energy >= (230 if self.item_id else 360)
        self.voiced = self.voiced + 1 if audible else 0
        if self.item_id is None:
            self.pre_roll.append(frame)
            if self.voiced < 5:
                return
            if self.recognition and not self.recognition.done():
                self.recognition.cancel()
            self.recognition = None
            self.item_id = "item_" + uuid4().hex
            self.frames = list(self.pre_roll)
            self.pre_roll.clear()
            self.quiet = 0
            await self.emit("input_audio_buffer.speech_started", item_id=self.item_id)
            await self.stop_response()
            return
        self.frames.append(frame)
        self.quiet = 0 if audible else self.quiet + 1
        if self.quiet < 30 and len(self.frames) < MAX_FRAMES:
            return
        item_id, self.item_id = self.item_id, None
        pcm = b"".join(self.frames)
        self.frames.clear()
        self.voiced = 0
        await self.emit("input_audio_buffer.speech_stopped", item_id=item_id)
        await self.emit("input_audio_buffer.committed", item_id=item_id)
        self.recognition = asyncio.create_task(self.transcribe(item_id, pcm))
        if self.auto_respond:
            await self.start_response({})

    async def start_response(self, metadata):
        await self.stop_response()
        self.response_id = "resp_" + uuid4().hex
        response = {"id": self.response_id, "metadata": metadata}
        await self.emit("response.created", response={**response, "status": "in_progress"})
        self.response = asyncio.create_task(self.speak(response, self.recognition))

    async def speak(self, response, recognition):
        status = "completed"
        try:
            text = await asyncio.shield(recognition) if recognition and "deskbot_announcement" not in response["metadata"] else ""
            if not text:
                return
            result = await self.call_hub({"type": "chat", "text": text, "history": list(self.history)})
            reply = result["text"].strip()[:400]
            if not reply:
                raise VoiceHubError
            result = await self.call_hub({"type": "speak", "text": reply})
            pcm = decode_wave(result["audio"])
            fields = {"response_id": response["id"], "item_id": "item_" + uuid4().hex}
            await self.emit("response.output_audio_transcript.done", transcript=reply, **fields)
            for offset in range(0, len(pcm), 9600):
                chunk = pcm[offset:offset + 9600]
                await self.emit("response.output_audio.delta", delta=base64.b64encode(chunk).decode(), **fields)
                await asyncio.sleep(0)
            await self.emit("response.output_audio.done", **fields)
            self.history.append([text, reply])
            logger.info("OpenClaw voice turn completed (pcm_bytes=%d)", len(pcm))
        except asyncio.CancelledError:
            status = "cancelled"
            raise
        except ConnectionClosed:
            return
        except (VoiceHubError, wave.Error, EOFError, ValueError, KeyError, TypeError, AttributeError):
            status = "failed"
            logger.warning("OpenClaw reply or speech synthesis failed")
        finally:
            if not self.ws.close_code:
                await self.emit("response.done", response={**response, "status": status, "output": []})

    async def run(self):
        try:
            await self.emit("session.created", session={})
            async for raw in self.ws:
                event = json.loads(raw)
                kind = event.get("type")
                if kind == "session.update":
                    detection = event.get("session", {}).get("audio", {}).get("input", {}).get("turn_detection")
                    if detection is not None:
                        self.auto_respond = detection.get("create_response", False) is True
                    await self.emit("session.updated")
                elif kind == "input_audio_buffer.append":
                    await self.append(event["audio"])
                elif kind == "response.create":
                    await self.start_response(event.get("response", {}).get("metadata", {}))
                elif kind == "response.cancel" and event.get("response_id", self.response_id) == self.response_id:
                    await self.stop_response()
        except (ValueError, KeyError, AttributeError, TypeError):
            await self.ws.close(1007, "Invalid realtime event")
        except ConnectionClosed:
            pass
        finally:
            tasks = [task for task in (self.response, self.recognition) if task]
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)


class VoiceHubError(Exception):
    pass


def decode_wave(encoded):
    if not isinstance(encoded, str) or len(encoded) > 7_000_000:
        raise ValueError("Invalid speech payload")
    with wave.open(io.BytesIO(base64.b64decode(encoded, validate=True))) as wav:
        rate = wav.getframerate()
        if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or not 8000 <= rate <= 96000:
            raise ValueError("Unsupported speech format")
        # Bound one turn to the Deskbot realtime playback queue.
        pcm = wav.readframes(rate * 18)
    if not pcm or len(pcm) % 2:
        raise ValueError("Empty or invalid speech audio")
    if rate <= 48000:
        return upsample_pcm16_mono(pcm, rate, 48000)
    return resample_pcm16_mono(pcm, rate, 48000)


async def main():
    key_path = Path(os.environ["CREDENTIALS_DIRECTORY"]) / "bridge-key"
    token = "Bearer " + key_path.read_text(encoding="ascii").strip()
    device_id = os.environ["XIAOWAI_DEVICE_ID"]
    hub_url = os.environ.get("XIAOWAI_HUB_URL")
    async with httpx.AsyncClient(timeout=75, trust_env=False) as client:
        async def call_hub(payload):
            if hub_url:
                try:
                    ans = await client.post(hub_url, json=payload, headers={
                        "Host": "127.0.0.1:5180", "Origin": "http://127.0.0.1:5180",
                    })
                    ans.raise_for_status()
                    return ans.json()
                except (httpx.HTTPError, ValueError) as exc:
                    raise VoiceHubError from exc
            command = os.environ["XIAOWAI_HUB_COMMAND"]
            try:
                proc = await asyncio.create_subprocess_exec(
                    command, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL,
                )
                try:
                    async with asyncio.timeout(75):
                        output, _ = await proc.communicate(json.dumps(payload).encode())
                finally:
                    if proc.returncode is None:
                        proc.kill()
                        await proc.wait()
                if proc.returncode:
                    raise VoiceHubError
                return json.loads(output)
            except (OSError, ValueError, TimeoutError) as exc:
                raise VoiceHubError from exc

        async def handle(ws):
            url = urlsplit(ws.request.path)
            ids = parse_qs(url.query).get("deviceId")
            auth = ws.request.headers.get_all("Authorization")
            if url.path != "/v1/realtime" or ids != [device_id] or len(auth) != 1 or not secrets.compare_digest(auth[0], token):
                await ws.close(1008, "Unauthorized")
                return
            await VoiceSession(ws, call_hub).run()

        async with serve(handle, "127.0.0.1", int(os.environ.get("XIAOWAI_PORT", "9110")), max_size=1024 * 1024):
            logger.info("OpenClaw voice adapter ready")
            await asyncio.get_running_loop().create_future()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    asyncio.run(main())
