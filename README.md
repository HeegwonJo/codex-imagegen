# codex-imagegen

Local npm CLI for image generation and image-to-image. It can use either:

- `OPENAI_API_KEY` with the public OpenAI Responses API
- local Codex OAuth state from `~/.codex/auth.json`

The CLI is intentionally small and dependency-free. It combines the useful parts of the reference projects into a clean repo you can publish yourself.

> **Unsupported backend warning**
>
> `codex-oauth` calls an undocumented private ChatGPT/Codex backend using your local login state. It is not an official OpenAI API contract, can change without notice, and heavy or public-service usage may put the ChatGPT account at risk. Keep it local and personal. Use `OPENAI_API_KEY` for production workloads.

## Install From GitHub

After this repository is pushed to GitHub:

```bash
npm install -g github:HeegwonJo/codex-imagegen
```

Then run:

```bash
cig --help
cig "A clean product illustration of a silver laptop" --output ./laptop.png
```

You can also run it without global install:

```bash
npx github:HeegwonJo/codex-imagegen "A minimal app icon" --output ./icon.png
```

## Auth

By default, `cig` uses `OPENAI_API_KEY` when it exists:

```bash
OPENAI_API_KEY=... cig "Minimal packaging mockup" --output ./packaging.png
```

If no API key is available, or if you pass `--transport codex-oauth`, it uses local Codex OAuth state from `~/.codex/auth.json`:

```bash
cig "Replace the background with a neon city at night" \
  --edit-image ./portrait.png \
  --transport codex-oauth \
  --output ./portrait-neon.png
```

For stable automation, prefer `OPENAI_API_KEY`. Codex OAuth uses local login state and a private Codex backend path.

## Local Development

```bash
npm install -g .
```

During development:

```bash
npm link
```

## Optional npm Publish

If you want to publish it as an npm package later, rename `package.json` to a package name you control, then:

```bash
npm login
npm publish --access public
```

## MCP Server

This package can also run as a small MCP server. This is the useful MCP direction: ChatGPT or another MCP host calls this package as a tool. The tool then generates the image through the OpenAI API, so it does not need Codex OAuth.

Requirements:

```bash
export OPENAI_API_KEY=...
```

Start the stdio MCP server:

```bash
cig-mcp
```

Tool exposed to the MCP host:

- `generate_image`: generate or edit an image.
- Required input: `prompt`, `output`.
- Optional input: `editImage`, `referenceImages`, `size`, `quality`, `background`, `format`, `moderation`, `metadata`.

Example MCP host config shape:

```json
{
  "mcpServers": {
    "codex-imagegen": {
      "command": "cig-mcp",
      "env": {
        "OPENAI_API_KEY": "..."
      }
    }
  }
}
```

Note: MCP does not provide a public “call ChatGPT image generation from a CLI” API. It is a protocol for hosts such as ChatGPT to call external tools. For direct CLI generation, use `cig` with `OPENAI_API_KEY`.

## iMac Pull Worker

Use `cig-worker` when a separate service queues image jobs and a logged-in iMac performs the generation. The worker opens no inbound port. It claims a job, downloads the input image, runs image-to-image locally, uploads the result to the supplied presigned URL, and reports completion or failure.

```bash
export CIG_WORKER_BASE_URL=https://your-service.example.com
export CIG_WORKER_TOKEN=dedicated-worker-token
export CIG_WORKER_ID=studio-imac
cig-worker
```

Process one job and exit, useful for verification:

```bash
cig-worker --once
```

The default transport is `codex-oauth`, which reads the local `~/.codex/auth.json`. The ChatGPT/Codex credential never leaves the iMac. Set `CIG_WORKER_TRANSPORT=openai-api` only when `OPENAI_API_KEY` is configured.

The service-side claim, heartbeat, upload, completion, and failure contract is documented in [`docs/worker-protocol.md`](docs/worker-protocol.md).

## Local Service Sidecar

`cig-server` exposes image generation and image-to-image to another service on the same machine. It binds to `127.0.0.1:8789` by default and uses the local Codex/ChatGPT login state unless the request selects another transport.

Start it with an access token:

```bash
CIG_SERVER_TOKEN=change-me cig-server
```

Health check:

```bash
curl http://127.0.0.1:8789/health
```

Image-to-image request body:

```json
{
  "prompt": "Edit the first image into a watercolor illustration while keeping the composition",
  "image": {
    "mimeType": "image/png",
    "base64": "<BASE64_IMAGE_DATA>"
  },
  "size": "1024x1024"
}
```

Send it to `POST /v1/images` with `Authorization: Bearer change-me`. The JSON response contains `image.mimeType`, `image.base64`, the local `savedPath`, and response metadata.

Configuration:

- `CIG_PORT`: listen port, default `8789`.
- `CIG_OUTPUT_DIR`: generated image directory, default `~/.codex-imagegen/output`.
- `CIG_SERVER_TOKEN`: optional on loopback, required for non-loopback binding.
- `CIG_BODY_LIMIT`: maximum JSON request bytes, default 25 MiB.
- `CIG_HOST`: listen host, default `127.0.0.1`.
- `CIG_ALLOW_REMOTE=1`: explicitly permit non-loopback binding. Remote binding also requires `CIG_SERVER_TOKEN` and is not recommended for `codex-oauth`.

## Usage

Generate a new image:

```bash
cig "A clean product illustration of a silver laptop on white background" \
  --output ./laptop.png
```

Image-to-image edit:

```bash
cig "Turn this into a watercolor illustration while keeping the layout" \
  --edit-image ./input.png \
  --output ./output.png
```

Use multiple references:

```bash
cig "Create a premium poster using the first reference for palette and second for typography mood" \
  --reference-image ./palette.png \
  --reference-image ./type.png \
  --output ./poster.png
```

Force OpenAI API key transport:

```bash
cig "Minimal packaging mockup" \
  --transport openai-api \
  --output ./packaging.png
```

Inspect request without calling the backend:

```bash
cig "Poster with exact text 'SEOUL DESIGN WEEK'" \
  --edit-image ./input.png \
  --transport codex-oauth \
  --dry-run
```

## Options

- `--edit-image <path>`: primary image-to-image target.
- `--reference-image <path>`: reference image, repeatable up to 5.
- `--image <path>`: alias for `--reference-image`.
- `--action auto|generate|edit`: defaults to `edit` when `--edit-image` is present, otherwise `generate`.
- `--transport auto|openai-api|codex-oauth`: `auto` prefers `OPENAI_API_KEY`, then Codex OAuth.
- `--size`: `auto`, `1024x1024`, `1536x1024`, `1024x1536`, `2048x2048`, `2048x1152`, `3840x2160`, `2160x3840`.
- `--quality auto|low|medium|high`
- `--background auto|opaque|transparent`
- `--format png|jpeg|webp`
- `--moderation auto|low`
- `--metadata <path>`: metadata JSON path, defaults to `output + .json`.
- `--events <path>`: parsed response summary path.
- `--debug --debug-dir <path>`: sanitized request/response artifacts.

## Notes

Codex OAuth uses a private Codex backend URL and local ChatGPT/Codex login state. It is useful for local experiments, but it is not a public API contract. For stable automation, prefer `OPENAI_API_KEY`.

## Test

```bash
npm test
```
