/**
 * The `collection` Edge Function answers a refusal as a non-2xx with a JSON
 * body (`{ error }`), which `functions.invoke` wraps in `error.context`. The
 * body's message is the one worth showing - the generic one is not.
 */
type FnHttpError = { context?: Response };

export async function invokeErrorMessage(
  err: unknown,
  fallback: string,
): Promise<string> {
  const ctx = (err as FnHttpError).context;
  if (ctx && typeof ctx.json === 'function') {
    try {
      const body = (await ctx.json()) as { error?: string; message?: string };
      return body.error ?? body.message ?? fallback;
    } catch {
      // Non-JSON error body; fall through to the fallback message.
    }
  }
  return err instanceof Error ? err.message : fallback;
}
