# Security Policy

## Security Architecture

TypeBubbleX is designed as a **local-first application** running on the user's own machine:

- **Local Storage & Database**: Projects, images, fonts, masks, and SQLite databases live under `TYPEBUBBLEX_DATA_DIR` (default `./data/`) and are never uploaded to external servers.
- **Model Download Safeguards**:
  - Model downloads are only initiated explicitly by the user through the Model Manager.
  - Download URLs are restricted to an allowlist of official HuggingFace hosts (`ALLOWED_MODEL_DOWNLOAD_HOSTS`), enforce HTTPS, block private/loopback IP ranges (SSRF protection), and verify exact **SHA-256** checksums before activating files.
  - All resolved storage and model file paths are validated against their configured root directories to prevent path traversal.
- **No External AI Credentials Required**: Core cleaning, OCR, detection, and typesetting workflows run locally via `onnxruntime-node` without requiring cloud API keys.

## Deployment Note

By default, the server binds to `HOST=0.0.0.0` on `PORT=3000` for convenient local development. Because TypeBubbleX is intended for single-user local workstations and does not include multi-user authentication, **do not expose the server directly to the public internet**. Set `HOST=127.0.0.1` in `.env` if you want to restrict access strictly to your local machine.

## Reporting a Vulnerability

If you discover a security issue (such as path traversal, SSRF bypass in model downloads, arbitrary file overwrite, or unsafe archive extraction):

1. **Do not** open a public issue containing exploit details.
2. Report the issue privately to the repository maintainers via GitHub Security Advisories (if enabled on the repository) or direct maintainer contact.
3. Include a clear description of the issue, affected files, and reproduction steps.
