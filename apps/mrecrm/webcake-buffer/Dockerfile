# ADR-0103: tiny stdlib-only buffer. BASE is any image that already has Python 3.12 (on the VPS: the running
# CRM image, pinned by tag so later CRM deploys never restart the buffer).
ARG BASE=python:3.12-alpine
FROM ${BASE}
COPY --chmod=0755 buffer.py /opt/webcake-buffer/buffer.py
WORKDIR /opt/webcake-buffer
ENTRYPOINT ["python", "-u", "/opt/webcake-buffer/buffer.py"]
