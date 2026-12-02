FROM python:3.12-slim
WORKDIR /reader
# tzdata: Meta accounts may use legacy zone names (US/Mountain…) that python:slim cannot resolve (27/11/2026).
RUN pip install --no-cache-dir cryptography==46.0.3 tzdata==2026.6
COPY meta.py server.py configurator.py cost_group.py ./
USER 65532:65532
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
CMD ["python", "server.py"]
