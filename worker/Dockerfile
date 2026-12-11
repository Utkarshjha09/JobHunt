# Python worker: Playwright (headless Chromium) for application forms + tectonic for LaTeX → PDF.
FROM mcr.microsoft.com/playwright/python:v1.49.0-noble
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates fontconfig tini \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL https://drop-sh.fullyjustified.net | sh && mv tectonic /usr/local/bin/
COPY requirements.txt ./requirements.txt
COPY worker/requirements.txt ./worker/requirements.txt
RUN pip install --no-cache-dir -r worker/requirements.txt && python -m playwright install --with-deps chromium
COPY shadow ./shadow
COPY worker ./worker
# Run as the image's unprivileged user (browsers live in /ms-playwright, readable by everyone).
ENV PYTHONUNBUFFERED=1 HOME=/home/pwuser
USER pwuser
# Healthy while the main loop keeps touching its heartbeat (a long task may hold it up to ~10 minutes).
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --retries=3 \
  CMD python -c "import os,time,sys; sys.exit(0 if time.time()-os.path.getmtime('/tmp/worker-heartbeat')<900 else 1)"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["python", "-u", "-m", "worker"]
