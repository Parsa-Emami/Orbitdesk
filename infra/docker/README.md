# infra/docker

Local Compose services (`postgres:16-alpine` and `redis:7-alpine`) and image build context.

```bash
docker compose -f infra/docker/docker-compose.yml up -d --wait
docker compose -f infra/docker/docker-compose.yml down
```

This directory is reserved for the corresponding milestone in the [Orbitdesk roadmap](../../docs/ROADMAP.md).
