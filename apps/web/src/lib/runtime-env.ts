/**
 * Reads an env var from `process.env` with fallback to Cloudflare Workers runtime `env`
 * via `@opennextjs/cloudflare` so OpenNext Worker secrets resolve reliably.
 */
export async function readRuntimeEnvVar(name: string): Promise<string | undefined> {
  const fromProcess = process.env[name]?.trim();
  if (fromProcess) return fromProcess;
  try {
    const cf = await import('@opennextjs/cloudflare');
    const { env } = cf.getCloudflareContext();
    const val = (env as Record<string, unknown> | undefined)?.[name];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  } catch {
    // Non-Cloudflare runtime (Next.js dev/start/build)
  }
  return undefined;
}
