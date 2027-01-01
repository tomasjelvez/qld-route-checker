import { describe, expect, it } from "vitest";
import { fetchText, HttpError, USER_AGENT, type FetchLike } from "@/ingest/http.ts";

function scripted(responses: (Response | Error)[]) {
  const seen: RequestInit[] = [];
  const f: FetchLike = async (_url, init) => {
    seen.push(init ?? {});
    const next = responses.shift();
    if (!next) throw new Error("no more scripted responses");
    if (next instanceof Error) throw next;
    return next;
  };
  return { f, seen };
}

describe("fetchText", () => {
  it("retries 5xx and 429 a limited number of times, then succeeds", async () => {
    const { f, seen } = scripted([
      new Response("", { status: 503 }),
      new Response("", { status: 429 }),
      new Response("ok"),
    ]);
    await expect(
      fetchText("https://example.invalid", {}, { fetch: f, retries: 2, retryDelayMs: 0 }),
    ).resolves.toBe("ok");
    expect(seen).toHaveLength(3);
  });

  it("gives up after the retry limit", async () => {
    const { f, seen } = scripted([
      new Response("", { status: 500 }),
      new Response("", { status: 500 }),
      new Response("", { status: 500 }),
      new Response("never reached"),
    ]);
    await expect(
      fetchText("https://example.invalid", {}, { fetch: f, retries: 2, retryDelayMs: 0 }),
    ).rejects.toThrow(HttpError);
    expect(seen).toHaveLength(3);
  });

  it("does not retry a 4xx client error", async () => {
    const { f, seen } = scripted([new Response("", { status: 404 }), new Response("ok")]);
    await expect(fetchText("https://example.invalid", {}, { fetch: f, retryDelayMs: 0 })).rejects.toThrow(
      /HTTP 404/,
    );
    expect(seen).toHaveLength(1);
  });

  it("retries network errors and timeouts", async () => {
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    const { f } = scripted([timeout as unknown as Error, new TypeError("fetch failed"), new Response("ok")]);
    await expect(fetchText("https://example.invalid", {}, { fetch: f, retryDelayMs: 0 })).resolves.toBe("ok");
  });

  it("sends a timeout signal and an app-only User-Agent", async () => {
    const { f, seen } = scripted([new Response("ok")]);
    await fetchText("https://example.invalid", {}, { fetch: f });
    expect(seen[0]!.signal).toBeInstanceOf(AbortSignal);
    expect((seen[0]!.headers as Record<string, string>)["User-Agent"]).toBe(USER_AGENT);
    expect(USER_AGENT).not.toMatch(/@/);
  });
});
