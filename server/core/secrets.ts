// Connector secrets at rest (tokens, Authorization headers): never stored in plain text in empresa.json.
// Windows: DPAPI for the current user (PowerShell ProtectedData), so another Windows account or a copied
// file can't read them. Elsewhere: AES-256-GCM with a key file in the data folder, readable only by the owner.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DATA_DIR } from './paths.ts';

const DPAPI = 'dpapi:';
const AES = 'aes:';
const cache = new Map<string, string>(); // sealed → plain, so each secret is opened once per run

export const isSealed = (v: unknown) => typeof v === 'string' && (v.startsWith(DPAPI) || v.startsWith(AES));

function powershell(script: string, input: string): string {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { input, encoding: 'utf8', windowsHide: true, timeout: 20000 }).trim();
}
const PROTECT = "Add-Type -AssemblyName System.Security; $b=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
const UNPROTECT = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))";

function aesKey(): Buffer {
  const file = path.join(DATA_DIR, 'secret.key');
  try { return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64'); } catch { /* first time */ }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(file, key.toString('base64'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

/** Seals a secret for storage. Empty stays empty; an already sealed value is kept. */
export function seal(plain: string, platform = process.platform): string {
  if (!plain || isSealed(plain) || /^Bearer\s*$/.test(plain)) return plain; // nothing secret in a bare placeholder
  let sealed: string;
  if (platform === 'win32') {
    try { sealed = DPAPI + powershell(PROTECT, plain); } catch { sealed = ''; }
    if (sealed && sealed !== DPAPI) { cache.set(sealed, plain); return sealed; }
  }
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aesKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  sealed = AES + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  cache.set(sealed, plain);
  return sealed;
}

/** Opens a sealed secret; a plain value (from before sealing existed) comes back as is. Failing → ''. */
export function unseal(value: string): string {
  if (!isSealed(value)) return value ?? '';
  const known = cache.get(value);
  if (known !== undefined) return known;
  let plain = '';
  try {
    if (value.startsWith(DPAPI)) plain = powershell(UNPROTECT, value.slice(DPAPI.length));
    else {
      const raw = Buffer.from(value.slice(AES.length), 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', aesKey(), raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      plain = Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
    }
  } catch { plain = ''; }
  cache.set(value, plain);
  return plain;
}

/** Seals every value of a map (headers, env). */
export const sealAll = (o: Record<string, string> = {}) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, seal(String(v ?? ''))]));
export const unsealAll = (o: Record<string, string> = {}) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, unseal(String(v ?? ''))]));
