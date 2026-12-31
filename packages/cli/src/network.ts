import { z } from "zod";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_JSON_BYTES = 1_048_576;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const MAX_READ_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 2_000;

export const serviceUrlSchema = z
  .url()
  .refine((raw) => {
    const url = new URL(raw);
    if (url.username || url.password || url.search || url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  }, "Use HTTPS, or HTTP on loopback, without credentials, query, or hash.")
  .transform((raw) => raw.replace(/\/+$/, ""));

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseRetryDelayMs(response: Response, attempt: number): number | null {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter && /^\d+$/.test(retryAfter.trim())) {
    const ms = Number(retryAfter.trim()) * 1000;
    return ms <= MAX_RETRY_DELAY_MS ? ms : null;
  }
  return Math.min(250 * 2 ** attempt, MAX_RETRY_DELAY_MS);
}

type ResponseDeadline = {
  signal: AbortSignal;
  cleanup: () => void;
};

const responseDeadlines = new WeakMap<Response, ResponseDeadline>();

export function releaseGatewayResponse(response: Response): void {
  const entry = responseDeadlines.get(response);
  if (!entry) return;
  responseDeadlines.delete(response);
  entry.cleanup();
}

export async function gatewayFetch(
  url: string,
  init: RequestInit,
  options: { retryRead?: boolean; timeoutMs?: number } = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = options.retryRead ? MAX_READ_RETRIES + 1 : 1;
  const deadline = Date.now() + timeoutMs;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error("Gateway request timed out.");
    }
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error("Gateway request timed out.")),
      remaining,
    );
    const signal = init.signal
      ? AbortSignal.any([init.signal, controller.signal])
      : controller.signal;
    let keepTimerForBody = false;
    try {
      const response = await fetch(url, {
        ...init,
        redirect: "error",
        signal,
      });
      if (
        attempt + 1 < maxAttempts &&
        RETRYABLE_STATUSES.has(response.status)
      ) {
        const delayMs = parseRetryDelayMs(response, attempt);
        if (delayMs !== null && Date.now() + delayMs < deadline) {
          await response.body?.cancel().catch(() => undefined);
          await sleep(delayMs, signal);
          continue;
        }
      }
      keepTimerForBody = true;
      responseDeadlines.set(response, {
        signal,
        cleanup: () => clearTimeout(timer),
      });
      return response;
    } catch (error) {
      lastError = error;
      if (attempt + 1 >= maxAttempts || init.signal?.aborted) {
        throw error;
      }
      const delayMs = Math.min(250 * 2 ** attempt, MAX_RETRY_DELAY_MS);
      if (Date.now() + delayMs >= deadline) throw error;
      await sleep(delayMs, init.signal ?? undefined);
    } finally {
      if (!keepTimerForBody) {
        clearTimeout(timer);
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Gateway request failed.");
}

export async function readBoundedBytes(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) {
    await stream?.cancel().catch(() => undefined);
    signal.throwIfAborted();
  }
  if (!stream) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let onAbort: (() => void) | undefined;
  const abortPromise = signal
    ? new Promise<never>((_resolve, reject) => {
        onAbort = () => {
          void reader.cancel().catch(() => undefined);
          reject(signal.reason ?? new Error("Aborted"));
        };
        signal.addEventListener("abort", onAbort, { once: true });
      })
    : undefined;
  // Prevent unhandled rejections if abort fires between reads or during cleanup.
  abortPromise?.catch(() => undefined);

  try {
    signal?.throwIfAborted();
    while (true) {
      const next = abortPromise
        ? await Promise.race([reader.read(), abortPromise])
        : await reader.read();
      signal?.throwIfAborted();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error(`Response exceeded ${maxBytes} bytes.`);
      }
      chunks.push(next.value);
    }
    const output = new Uint8Array(new ArrayBuffer(total));
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output;
  } finally {
    if (signal && onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
    reader.releaseLock();
  }
}

export async function readBoundedJson(
  response: Response,
  maxBytes = DEFAULT_MAX_JSON_BYTES,
  externalSignal?: AbortSignal,
): Promise<unknown> {
  const deadline = responseDeadlines.get(response);
  const signal =
    deadline?.signal && externalSignal
      ? AbortSignal.any([deadline.signal, externalSignal])
      : (deadline?.signal ?? externalSignal);
  try {
    const bytes = await readBoundedBytes(response.body, maxBytes, signal);
    if (bytes.byteLength === 0) return {};
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    releaseGatewayResponse(response);
  }
}
