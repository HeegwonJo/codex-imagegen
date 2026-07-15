#!/usr/bin/env node
import os from 'node:os';
import { pathToFileURL } from 'node:url';

import { runWorker } from '../worker/worker.js';

function parseArgs(argv) {
  const args = { once: false, help: false };
  for (const token of argv) {
    if (token === '--once') args.once = true;
    else if (token === '-h' || token === '--help') args.help = true;
    else throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

function printHelp() {
  process.stdout.write(`Usage: cig-worker [--once]

Required environment:
  CIG_WORKER_BASE_URL       Image job service base URL
  CIG_WORKER_TOKEN          Dedicated worker bearer token

Optional environment:
  CIG_WORKER_ID             Stable worker id, defaults to the hostname
  CIG_WORKER_TRANSPORT      codex-oauth (default) or openai-api
  CIG_WORKER_POLL_MS        Idle/error polling delay, default 5000
  CIG_WORKER_HEARTBEAT_MS   Lease heartbeat interval, default 30000
  CIG_WORKER_MAX_IMAGE_MB   Maximum bytes per downloaded image, default 25

Options:
  --once                    Claim at most one job, then exit
  -h, --help                Show help
`);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  if (args.help) {
    printHelp();
    return;
  }

  const controller = new AbortController();
  const stop = () => controller.abort(new Error('Worker stopped.'));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await runWorker({
      baseUrl: env.CIG_WORKER_BASE_URL,
      token: env.CIG_WORKER_TOKEN,
      workerId: env.CIG_WORKER_ID || os.hostname(),
      transport: env.CIG_WORKER_TRANSPORT || 'codex-oauth',
      pollIntervalMs: Number(env.CIG_WORKER_POLL_MS || 5_000),
      heartbeatIntervalMs: Number(env.CIG_WORKER_HEARTBEAT_MS || 30_000),
      maxDownloadBytes: Number(env.CIG_WORKER_MAX_IMAGE_MB || 25) * 1024 * 1024,
      once: args.once,
      signal: controller.signal
    });
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${error?.stack || error?.message || String(error)}\n`);
    process.exitCode = 1;
  });
}
