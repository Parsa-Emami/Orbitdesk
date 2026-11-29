# infra/docker

Local Compose services (`postgres:16-alpine` and `redis:7-alpine`) and optional verification profiles (`otel`, `storage`, `mail`).

```bash
# Default (PostgreSQL 16 + Redis 7 only)
docker compose -f infra/docker/docker-compose.yml up -d --wait
docker compose -f infra/docker/docker-compose.yml down
```

## Optional Verification Profiles

Start all optional profiles alongside the default stack:

```bash
docker compose -f infra/docker/docker-compose.yml --profile otel --profile storage --profile mail up -d
```

- **`otel` (`grafana/otel-lgtm`):** OTLP/HTTP on `127.0.0.1:4318`, Grafana UI on `127.0.0.1:3001`.
- **`storage` (MinIO + `minio-init`):** S3 API on `127.0.0.1:9000`, Console on `127.0.0.1:9001`, auto-creates bucket `orbitdesk-local-attachments`.
  - `.env` overrides for local S3 testing:
    ```env
    STORAGE_DRIVER=s3
    S3_ENDPOINT=http://127.0.0.1:9000
    S3_BUCKET=orbitdesk-local-attachments
    S3_ACCESS_KEY_ID=minioadmin
    S3_SECRET_ACCESS_KEY=minioadmin
    ```
- **`mail` (`axllent/mailpit`):** SMTP on `127.0.0.1:1025`, Web UI on `127.0.0.1:8025`.
  - `.env` overrides for local SMTP testing:
    ```env
    EMAIL_TRANSPORT=smtp
    SMTP_HOST=127.0.0.1
    SMTP_PORT=1025
    ```
