# codex-imagegen

Local npm CLI for image generation and image-to-image. It can use either:

- `OPENAI_API_KEY` with the public OpenAI Responses API
- local Codex OAuth state from `~/.codex/auth.json`

The CLI is intentionally small and dependency-free. It combines the useful parts of the reference projects into a clean repo you can publish yourself.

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
