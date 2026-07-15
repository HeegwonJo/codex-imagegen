import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function defaultCodexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

export async function loadCodexSession({ codexHome = defaultCodexHome(), authFile, installationIdFile } = {}) {
  const resolvedAuthFile = path.resolve(authFile || path.join(codexHome, 'auth.json'));
  const resolvedInstallationIdFile = path.resolve(installationIdFile || path.join(codexHome, 'installation_id'));

  let auth;
  try {
    auth = JSON.parse(await fs.readFile(resolvedAuthFile, 'utf8'));
  } catch (error) {
    throw new Error(`Unable to read Codex auth file at ${resolvedAuthFile}: ${error.message}`);
  }

  const tokens = auth?.tokens || {};
  const accessToken = tokens.access_token;
  const accountId = tokens.account_id;
  if (!accessToken || typeof accessToken !== 'string') {
    throw new Error(`No tokens.access_token found in ${resolvedAuthFile}`);
  }

  let installationId = null;
  try {
    installationId = (await fs.readFile(resolvedInstallationIdFile, 'utf8')).trim() || null;
  } catch {
    installationId = null;
  }

  return {
    accessToken,
    accountId: typeof accountId === 'string' && accountId.trim() ? accountId.trim() : null,
    installationId,
    authFile: resolvedAuthFile,
    installationIdFile: resolvedInstallationIdFile
  };
}
