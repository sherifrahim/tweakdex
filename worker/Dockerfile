# Run with: --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --memory 2g --cpus 1
# The worker reads packages as data only. It never executes uploaded code.
FROM python:3.13-slim
RUN useradd --system --uid 10001 --home /app worker
WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install --no-cache-dir . && rm -rf /root/.cache
USER worker
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
ENTRYPOINT ["tweakdex-worker"]
CMD ["run"]
