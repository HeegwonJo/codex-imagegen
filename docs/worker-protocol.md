# iMac Worker Protocol

The service owns the queue and object storage. The iMac worker only makes outbound HTTP requests, so no inbound port or tunnel is required.

## Authentication

The worker sends its dedicated token only to `CIG_WORKER_BASE_URL` and same-origin callback URLs:

```http
Authorization: Bearer <CIG_WORKER_TOKEN>
```

Download and upload URLs receive only the headers included in their job fields. The service token is never forwarded to object storage.

## Claim

```http
POST /v1/image-jobs/claim
Content-Type: application/json
```

```json
{
  "workerId": "studio-imac",
  "capabilities": ["image-generation", "image-to-image", "reference-images"]
}
```

Return `204 No Content` when no work is available. Return `200` with a leased job otherwise:

```json
{
  "id": "imgjob_123",
  "prompt": "Edit the product photo into a watercolor illustration",
  "input": {
    "url": "https://storage.example.com/signed-input",
    "headers": {},
    "mimeType": "image/png"
  },
  "referenceImages": [],
  "options": {
    "size": "1024x1024",
    "quality": "medium",
    "format": "png"
  },
  "upload": {
    "url": "https://storage.example.com/signed-output",
    "method": "PUT",
    "headers": {},
    "publicUrl": "https://cdn.example.com/results/imgjob_123.png"
  },
  "heartbeatIntervalMs": 30000
}
```

`input` can be omitted for text-to-image. Each image value may be a URL string or `{ "url", "headers" }`. A claimed job must be leased to the worker so it is not returned twice.

## Heartbeat

While the image is being generated, the worker calls:

```http
POST /v1/image-jobs/{id}/heartbeat
```

```json
{ "workerId": "studio-imac" }
```

The service should extend the lease. A job may override this endpoint with a same-origin `heartbeatUrl`.

## Complete

After uploading the generated image, the worker calls:

```http
POST /v1/image-jobs/{id}/complete
```

```json
{
  "workerId": "studio-imac",
  "result": {
    "url": "https://cdn.example.com/results/imgjob_123.png",
    "responseId": "resp_...",
    "revisedPrompt": null,
    "transport": "codex-oauth"
  }
}
```

The service should make completion idempotent. A job may override this endpoint with a same-origin `completeUrl`.

## Failure

```http
POST /v1/image-jobs/{id}/fail
```

```json
{
  "workerId": "studio-imac",
  "error": {
    "code": "IMAGE_JOB_FAILED",
    "message": "Generation failed",
    "retryable": true
  }
}
```

The service decides whether to retry or dead-letter the job. A job may override this endpoint with a same-origin `failUrl`.

## Operational Defaults

- Process one image at a time per iMac worker.
- Use a lease longer than the expected generation time and extend it with heartbeats.
- Make claim, complete, and fail operations idempotent.
- Use short-lived presigned URLs for image download and upload.
- Never send ChatGPT/Codex credentials to the service.
