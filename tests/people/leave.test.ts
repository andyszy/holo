/**
 * Leaving when the tab closes: the citizen's leave goes over plain HTTP with
 * keepalive, so the browser still delivers it after the page is gone. A
 * mutation on the socket dies with the page, and the figure stood there until
 * the law's timeout ran out.
 */
import { describe, expect, test, vi } from "vitest";

import { leaveOverHttp } from "@/net/leave";
import { leavePresence, leavePresenceConfirmed } from "@/net/presence";

vi.mock("@/net/connection", () => ({ connect: () => null }));

const URL_ = "https://happy-animal-123.convex.cloud";
const TOKEN = "header.payload.signature";

const ok = () => new Response(JSON.stringify({ status: "success", value: null }), { status: 200 });

describe("leaving over HTTP", () => {
  test("starts the request before the call returns, with keepalive, the token in a header and never in the URL", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => ok());
    const done = leaveOverHttp(URL_, TOKEN, fetchMock);
    // Started at once: a pagehide handler gets no second chance.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await done;
    const [input, init] = fetchMock.mock.calls[0]!;
    const url = String(input);
    expect(url).toBe(`${URL_}/api/mutation`);
    expect(url).not.toContain(TOKEN);
    expect(init?.keepalive).toBe(true);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init?.body))).toMatchObject({ path: "presence:leave", args: [{}] });
  });

  test("without a session it sends nothing", async () => {
    const fetchMock = vi.fn(async () => ok());
    await leaveOverHttp(URL_, null, fetchMock);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(leaveOverHttp(URL_, null, fetchMock, { requireRequest: true }))
      .rejects.toThrow(/without an access token/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("ordinary leave remains best effort offline, but confirmed leave rejects without a connection", async () => {
    await expect(leavePresence()).resolves.toBeUndefined();
    await expect(leavePresenceConfirmed()).rejects.toThrow(/without a connection/);
  });

  test("a required leave resolves only after its server acknowledgement", async () => {
    let acknowledge!: (response: Response) => void;
    const fetchMock = vi.fn<typeof fetch>(() => new Promise(resolve => { acknowledge = resolve; }));
    let confirmed = false;
    const done = leaveOverHttp(URL_, TOKEN, fetchMock, { requireRequest: true }).then(() => { confirmed = true; });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(confirmed).toBe(false);
    acknowledge(ok());
    await done;
    expect(confirmed).toBe(true);
  });

  test("a refusal rejects, so the sender can stay quiet about it", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 401 }));
    await expect(leaveOverHttp(URL_, TOKEN, fetchMock)).rejects.toThrow();
  });
});
