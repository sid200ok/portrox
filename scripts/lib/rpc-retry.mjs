/**
 * A thrown fetch is TRANSPORT, not a verdict. Retry it; never retry a refusal.
 *
 * verify-intake reported "the ceiling escaped" on a non-JSON body. verify-checkout
 * reported "the loop is unsafe" on `fetch failed`. Same class, two files - because
 * the fix was applied to one copy instead of shared. This is the shared thing.
 *
 * SEMANTICS: an HTTP status is an answer, even 4xx/5xx, so it is returned as-is.
 * Only a THROWN fetch (DNS, TLS, socket, timeout) is retried. A refused RPC returns
 * 200 with {error} and is never retried - retrying a refusal would mask it.
 */
export async function rfetch(url, opts = {}, tries = 3) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      return await fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout(20000) });
    } catch (e) {
      last = e;
      if (i < tries) await new Promise(r => setTimeout(r, 1200 * i));
    }
  }
  const err = new Error('TRANSPORT: no answer after ' + tries + ' tries - ' + String(last && last.message || last));
  err.transport = true;
  throw err;
}
