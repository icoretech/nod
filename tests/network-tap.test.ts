import { describe, expect, it, vi } from "vitest";

import { installNetworkTap, isApiUrl } from "../src/x/network-tap.js";

const API_URL = "https://x.com/i/api/graphql/abc/HomeTimeline";

class FakeXhr extends EventTarget {
  responseType: XMLHttpRequestResponseType = "";
  responseText = "";
  response: unknown = null;
  openedWith: unknown[] = [];

  open(...args: unknown[]): void {
    this.openedWith = args;
  }

  respond(body: string): void {
    this.responseText = body;
    this.dispatchEvent(new Event("load"));
  }
}

const makeWindow = (fetchImpl: typeof fetch) => ({
  XMLHttpRequest: FakeXhr as unknown as typeof XMLHttpRequest,
  fetch: fetchImpl,
});

describe("isApiUrl", () => {
  it("matches X's API paths only", () => {
    expect(isApiUrl(API_URL)).toBe(true);
    expect(isApiUrl("https://api.x.com/graphql/example/HomeTimeline")).toBe(true);
    expect(isApiUrl("https://example.com/graphql/example/HomeTimeline")).toBe(false);
    expect(isApiUrl("https://example.com/path?next=/i/api/graphql/example/HomeTimeline")).toBe(
      false,
    );
    expect(isApiUrl("https://x.com/i/api/1.1/friendships/show.json")).toBe(true);
    expect(isApiUrl("https://abs.twimg.com/responsive-web/client-web/main.js")).toBe(false);
  });
});

describe("installNetworkTap", () => {
  it("reads XHR JSON responses from API calls and keeps the original open()", () => {
    const seen: unknown[] = [];
    const win = makeWindow(vi.fn());
    const restore = installNetworkTap(win, (json) => seen.push(json));

    const xhr = new win.XMLHttpRequest() as unknown as FakeXhr;
    xhr.open("POST", API_URL, true);
    xhr.respond('{"data":{"ok":true}}');
    expect(xhr.openedWith).toEqual(["POST", API_URL, true]);
    expect(seen).toEqual([{ data: { ok: true } }]);

    const other = new win.XMLHttpRequest() as unknown as FakeXhr;
    other.open("GET", "https://x.com/home");
    other.respond('{"ignored":true}');
    expect(seen).toHaveLength(1);

    restore();
  });

  it("reads fetch JSON responses without consuming the body X gets", async () => {
    const seen: unknown[] = [];
    const original = vi.fn(
      async () =>
        new Response('{"data":{"n":1}}', { headers: { "content-type": "application/json" } }),
    );
    const win = makeWindow(original as unknown as typeof fetch);
    const restore = installNetworkTap(win, (json) => seen.push(json));

    const response = await win.fetch(API_URL, { method: "POST" });
    expect(await response.json()).toEqual({ data: { n: 1 } });
    await vi.waitFor(() => expect(seen).toEqual([{ data: { n: 1 } }]));
    expect(original).toHaveBeenCalledWith(API_URL, { method: "POST" });

    restore();
    expect(win.fetch).toBe(original);
  });

  it("never lets a listener error reach X", () => {
    const win = makeWindow(vi.fn());
    const restore = installNetworkTap(win, () => {
      throw new Error("boom");
    });
    const xhr = new win.XMLHttpRequest() as unknown as FakeXhr;
    xhr.open("GET", API_URL);
    expect(() => xhr.respond("{}")).not.toThrow();
    restore();
  });
});

it("observes only the current API request when an XHR is reused or reopened", () => {
  const win = makeWindow(vi.fn());
  const seen: unknown[] = [];
  const restore = installNetworkTap(win, (json, url) => seen.push([url, json]));
  try {
    const xhr = new win.XMLHttpRequest() as unknown as FakeXhr;
    xhr.open("GET", API_URL);
    xhr.respond('{"first":true}');
    xhr.open("GET", "/home");
    xhr.respond('{"unrelated":true}');
    xhr.open("GET", API_URL);
    const next = "/i/api/2/example";
    xhr.open("GET", next);
    xhr.respond('{"last":true}');
    expect(seen).toEqual([
      [API_URL, { first: true }],
      [next, { last: true }],
    ]);
  } finally {
    restore();
  }
});
