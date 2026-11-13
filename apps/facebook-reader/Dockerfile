FROM python:3.12-slim
WORKDIR /reader
RUN pip install --no-cache-dir cryptography==46.0.3
COPY meta.py server.py configurator.py cost_group.py ./
USER 65532:65532
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
CMD ["python", "server.py"]
