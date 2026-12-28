# Docker deployment

Use a current Docker Engine with BuildKit and the Compose v2 plugin, or Docker Desktop with Linux containers. Run commands from the repository root. The multi-stage image uses Debian and Node 24, including built-in SQLite. The host needs enough space for build layers, its local data volume and backups. On a NAS or Raspberry Pi keep the SQLite files on a local disk with filesystem locking. Avoid placing the active database on a network share. A Proxmox Linux VM with Docker can host the same Compose project.

```sh
docker compose up -d --build
docker compose ps
docker compose logs --tail=50 homey-lab
curl -fsS http://127.0.0.1:3000/healthz
```

Open `http://127.0.0.1:3000` on the host. A fresh setup with no credentials starts in demo mode. For remote administration from a trusted computer use an SSH tunnel to the server's loopback address, or a separately configured authenticated HTTPS reverse proxy. Keep the port local. Health checks verify the HTTP process. Use System Health and Integrations inside Homey Lab to check the selected dataset and Homey permissions.

The image runs as the non-root Node user with a read-only root filesystem in Compose. Only `/app/data` needs persistent write access. Compose creates a named volume. If using a custom bind mount, ensure the container's user can read and write it. Stop the service before making a file copy of that entire directory. See [storage](storage.md) for consistency and retention. Keep the Compose project name stable to reuse the same volume. Running `docker compose down` retains it. Adding `--volumes` deletes its contents.

Use the documented server environment variables in a private `.env` file. Compose interpolates them into the container configuration and Docker administrators can inspect them. Do not share resolved Compose output. Recreate the service after any environment changes with `docker compose up -d --force-recreate`. The Homey host must be reachable **from the container**. Some Docker bridge networks do not support LAN multicast DNS. Use an IP address or resolvable local DNS name matching the endpoint's certificate. Loopback-only services on the host, including an optional local Ollama instance, are outside the container's loopback network.

## Build trust and portability

The standard build uses Node's trusted CAs. For a build behind a trusted corporate TLS inspection proxy, the Dockerfile accepts a temporary public CA bundle as a BuildKit secret. Use the CA file supplied by the administrator. The secret is scoped to the build. No CA bundle is installed in the runtime image.

```sh
docker build --secret id=proxy_ca,src=/path/to/trusted-ca-bundle.pem -t homey-lab:local .
```

For Compose, pass the same file via a Compose override defining a top-level file secret `proxy_ca` and adding `proxy_ca` to `services.homey-lab.build.secrets`. TLS verification should stay enabled. The outer Docker daemon also needs to trust its registry. If a builder uses the VFS storage driver, allow extra working disk space for complete copies of each filesystem layer.

The Node base image supports AMD64 and ARM64. Build natively on each target, or use a correctly configured Buildx builder with the required platform emulation. Only Linux AMD64 was available for local verification.

## Local verification

Docker 29.9.2 on Linux AMD64 validated the Compose file and built the image with the optional CA bundle above. A temporary Compose project ran with its own local volume, explicit demo-only credentials and the sole published endpoint on `127.0.0.1:3181`. Its health check became healthy. HTTP smoke tests checked the root HTML, JavaScript bundle, SQLite integrity, 80 demo devices, 52 Flows, 36 variables, 84,743 events and an empty unconfigured live inventory. A demo note persisted across a container restart. The test service and volume were removed. Physical Homey connectivity, ARM64 and individual NAS distributions require target verification.
