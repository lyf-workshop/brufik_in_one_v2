FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 \
    HOME=/tmp MPLCONFIGDIR=/tmp/mpl PYTHONPATH=/app
WORKDIR /app
# Use the headless OpenCV wheel on this CPU-only server. No GUI, audio device or database.
RUN pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: \
      numpy==1.26.4 opencv-contrib-python-headless==4.11.0.86 Pillow==12.2.0 \
      absl-py flatbuffers sounddevice matplotlib && \
    pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: --no-deps mediapipe==0.10.33 && \
    python -c 'import cv2, mediapipe'
COPY service/src/deskbot_server/constants.py deskbot_server/
COPY service/src/deskbot_server/utils/paths.py deskbot_server/utils/
COPY service/src/deskbot_server/vision/geometry.py service/src/deskbot_server/vision/camera_face_tune.py service/externals/insightface-engine/deskbot_server/vision/undistort.py deskbot_server/vision/
COPY service/src/deskbot_server/service/application/camera_frame.py service/externals/insightface-engine/deskbot_server/service/application/face_detector.py deskbot_server/service/application/
COPY simulator/public/vision/face_landmarker.task service/data/servo.json simulator/cloud/worker.py ./
RUN echo '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff  face_landmarker.task' | sha256sum -c -
# MediaPipe's native library links EGL and GLES even with the CPU delegate.
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && \
    apt-get update -qq && apt-get install -y --no-install-recommends libegl1 libgles2 && \
    apt-get clean && rm -rf /var/lib/apt/lists/*
USER 65534:65534
RUN echo '{"id":1,"type":"ping"}' | python worker.py | grep -q '"ready": true'
ENTRYPOINT ["python", "worker.py"]
