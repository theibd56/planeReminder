export const CALENDAR_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/**
 * Read an HTTPS response with a decoded body limit and cancellation for stalled streams.
 * @param {Response} response Successful calendar response.
 * @param {AbortSignal} signal Request lifetime signal.
 * @returns {Promise<string>} Bounded UTF-8 response body.
 * @throws {RangeError} The body is missing or exceeds the calendar response limit.
 */
export async function readCalendarBody(response, signal) {
  if (!response.body || Number(response.headers.get('content-length')) > CALENDAR_MAX_RESPONSE_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new RangeError();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  /** @returns {void} Cancels any outstanding stream reads. */
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > CALENDAR_MAX_RESPONSE_BYTES) throw new RangeError();
      text += decoder.decode(value, { stream: true });
    }
    signal.throwIfAborted();
    return text + decoder.decode();
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}
