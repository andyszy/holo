// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { messageSource } from "@/app/ui/drawer/useDMs";

test("the private tray reveals only a generic alert to the current account", () => {
  const navigate = vi.fn();
  const state = { account: "alice", alert: { unread: true, peer: "bea", text: "private words" } };
  const source = messageSource("alice", state, navigate);
  expect(source.unread).toBe(true);
  const html = renderToStaticMarkup(source.content);
  expect(html).toContain("New private messages");
  expect(html).not.toMatch(/alice|bea|private words/);
  expect(navigate).not.toHaveBeenCalled();
  for (const account of ["other", undefined]) {
    expect(messageSource(account, state, navigate)).toEqual({ available: false, unread: false, content: null });
  }
  expect(messageSource("alice", { account: "alice", alert: null }, navigate).available).toBe(false);
  expect(messageSource("alice", { account: "alice", alert: { unread: false } }, navigate))
    .toEqual({ available: true, unread: false, content: null });
});
