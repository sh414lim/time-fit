# Timefit AX receipt service

This service implements the authenticated Timefit receipt contract used by the web app:

- `GET /health` (`/healthz` remains available locally, but Cloud Run reserves some paths ending in `z`)
- `POST /api/timefit/v1/receipt-sessions`
- `GET /api/timefit/v1/receipt-sessions/{requestId}` for a read-only result lookup
- Sealed, authenticated requests for rotating registry URLs and `X-Timefit-Ax-Key` for legacy static origins
- public HTTPS image download with DNS/private-network, redirect, content-type, size and timeout checks
- original image analysis by an image-capable LLM with a strict JSON schema (no OCR/rule fallback)
- Persistent SQLite request IDs on the Mac mini volume. Legacy Cloud Run instances use Firestore, which does not automatically populate SQLite. Local unit tests default to memory.

Keep keys out of this repository. See [registry operation and recovery](../../docs/timefit-ax-operations.md) for the server-side settings and the read-only receipt check. The new worker must be deployed before turning on registry mode in the web app.

## Running next to the AX chat container

Deploy this service on the existing AX host as its own Compose project. Use a reviewed image built from this directory, preferably referenced by digest. Set `TIMEFIT_AX_RECEIPT_IMAGE` to that image and `TIMEFIT_AX_RECEIPT_ENV_FILE` to a private settings file outside the checkout. The settings file needs the receipt-only `TIMEFIT_AX_TRANSPORT_KEY`, the exact HTTPS `TIMEFIT_AX_IMAGE_ORIGIN` for the TimeFit Storage project, `LLM_API_KEY`, and an approved image-capable `LLM_MODEL`. Its origin contains only the scheme and host. The transport key matches the TimeFit backend configuration.

1. Start the receipt service with `docker compose -f services/timefit-ax/compose.same-host.yml up -d receipt`. Compose applies one CPU of quota, a 512 MiB memory limit, and a persistent `receipt-state` volume. The service accepts one analysis at a time and up to 32 MiB of input across the receipt pages.
2. Connect the existing Traefik proxy to the `timefit-ax-receipt-ingress` network and declare that network for the proxy in its deployment configuration so membership survives recreation. Keep the existing chat network. Install `traefik.receipt.yml` as a separate file in the proxy's watched directory. Its route uses the existing HTTPS ingress for receipt submission and request ID lookup. Update the `web` entry point or add a `Host` rule there when the host's proxy configuration requires it.
3. Verify the receipt container's internal `/health`, the receipt route's rejection of unauthenticated requests, and one authorized upload with an expected extraction. Hold an authenticated chat socket open, stop and start only `receipt`, and verify that chat continues. Read the saved result via GET, then resend the same request ID with a fresh signed URL and check the returned result and the single `timefit_ax_dispatched` event.
4. Reconcile processing runs at the previous address before switching to the same-host route. Enable `TIMEFIT_AX_DURABLE_RECEIPTS=1` after checking persistent storage. The dedicated `TIMEFIT_AX_RECEIPT_CONNECTION` takes precedence. With no dedicated connection, the default is the legacy fixed `TIMEFIT_AX_URL` and `TIMEFIT_AX_ALLOWED_HOSTS`. To test registry routing in an isolated environment, set `TIMEFIT_AX_ROUTE_MODE=registry`, the matching `TIMEFIT_AX_REGISTRY_ENVIRONMENT`, and the worker's `TIMEFIT_AX_TRANSPORT_KEY`. Verify the normal TimeFit upload and review flow. Preserve the volume and unfinished requests when restoring a verified prior deployment and route.

The Compose service uses SQLite on a local Docker volume. Receipt identity includes organization, document, and ordered image bytes. A completed request replays its saved result after a restart, including when Storage reissues a signed URL. A request interrupted after dispatch eventually enters `receipt_outcome_unknown` and requires review. Backpressure and transport recovery reuse the existing TimeFit run ID. Keep the volume with its WAL files when snapshotting it, or back it up with SQLite's online backup API. The Compose health check confirms liveness. An authorized receipt is needed to verify Storage and model access.

The lookup requires the same server-to-server key used for submission. It returns the saved response with HTTP 200, a missing request with 404, an active request with 409, and an uncertain dispatch with 503. The lookup reads the request store without downloading an image, calling a model, or changing request state.

## LLM configuration and rollout

The default `TIMEFIT_AX_LLM_BACKEND=openai` requires `LLM_API_KEY` and an explicit image-capable `LLM_MODEL`. Inject secrets through the deployment secret store. Images are sent to the Responses API with `store: false` and the schema in `receipt-schema.json`; malformed, refused, incomplete, or failed responses fail the request rather than returning rule-parsed values.

Alternatively, `TIMEFIT_AX_LLM_BACKEND=codex` uses an authenticated Codex CLI installation (`CODEX_CLI_BIN`, optional `TIMEFIT_AX_CODEX_MODEL`). The provided Node Docker image does **not** bundle the CLI or its authentication: provision those separately if choosing this backend. Each invocation uses an isolated temporary directory, image attachments, a read-only sandbox, and the same output schema. Temporary files are removed afterward.

Deploy the updated AX service first, test an authenticated request with a fresh request ID, and verify `provider` is `openai_image` or `codex_image` and `model` is present. `/health` checks HTTP liveness only, not model credentials. Then deploy the web changes with the same `TIMEFIT_AX_TRANSPORT_KEY` and the reviewed routing mode. Older services without the explicit LLM contract are deliberately rejected. Do not reuse an old cached request ID when verifying the rollout.

The web application keeps unknown numeric values null, requires incomplete or arithmetically inconsistent invoice lines to be reviewed, and displays only the latest extraction's line items. Historical extractions are retained. Previously incorrect records are not automatically rewritten; reprocess them after deployment and verify their new extraction before approving expenses.

Regression case: the supplied six-item transaction statement must total 60,150 KRW, not its previous balance of 7,401,385 KRW. Quantities are 2, 4, 2, 0.5, 0.5, 2; line amounts are 3,600, 42,000, 4,400, 4,900, 2,250, 3,000. The original stored image was successfully analyzed through the new Codex image backend locally. This is not proof of production deployment or production database write verification.
