# syntax=docker/dockerfile:1
FROM python:3.13-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
      texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 /compiler \
    && touch /compiler/.volume
ADD --checksum=sha256:2068a8b29c28e498eb1c1fe531c53ef8f9be323252cb42fb9b3d1d3190ea91c3 \
    https://files.pythonhosted.org/packages/0c/27/855f823c6d03844599493065fe6128070150f623bd009eb1cb6c5aa9f7b3/pypdf-7.3.1-py3-none-any.whl /tmp/
RUN pip install --no-cache-dir --no-index --no-deps /tmp/pypdf-7.3.1-py3-none-any.whl \
    && rm /tmp/pypdf-7.3.1-py3-none-any.whl
COPY worker/compiler.py worker/document_extract.py /app/
USER 10001:10001
CMD ["python", "-I", "/app/compiler.py"]
