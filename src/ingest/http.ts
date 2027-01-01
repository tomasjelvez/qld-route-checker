export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type HttpOptions = {
  fetch?: FetchLike;
  timeoutMs?: number;
  retries?: number;
  // Base delay before the first retry; doubles each time. Tests set it to 0.
  retryDelayMs?: number;
};

export const USER_AGENT = "qld-route-checker/0.1 (open data ingest)";

export class HttpError extends Error {
  readonly status: number | null;
  readonly url: string;

  constructor(message: string, status: number | null, url: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.url = url;
  }
}

const retryable = (status: number) => status === 429 || status >= 500;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// GET/POST with a timeout and a small, bounded number of retries for network errors, 429 and 5xx.
export async function fetchText(
  url: string,
  init: RequestInit = {},
  options: HttpOptions = {},
): Promise<string> {
  const { fetch: doFetch = fetch, timeoutMs = 60_000, retries = 2, retryDelayMs = 2_000 } = options;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(retryDelayMs * 2 ** (attempt - 1));
    try {
      const res = await doFetch(url, {
        ...init,
        headers: { "User-Agent": USER_AGENT, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return await res.text();
      lastError = new HttpError(`HTTP ${res.status}`, res.status, url);
      if (!retryable(res.status)) break;
    } catch (err) {
      lastError = err;
    }
  }
  if (lastError instanceof HttpError) throw lastError;
  throw new HttpError(`Request failed: ${(lastError as Error)?.message ?? "unknown error"}`, null, url);
}

export async function fetchJson(
  url: string,
  init: RequestInit = {},
  options: HttpOptions = {},
): Promise<unknown> {
  const text = await fetchText(url, init, options);
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError("Response is not valid JSON", null, url);
  }
}
