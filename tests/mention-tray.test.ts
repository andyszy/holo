// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { mentionSource } from "@/app/ui/drawer/useMentions";
import type { ChatPost, Me } from "@/net";

test("the tray keeps unread mentions private across account changes and opening the tray does not navigate", () => {
  const owner = "bea" as NonNullable<Me>["id"];
  const post = { id: "event" as ChatPost["id"], by: "andy", at: 123, text: "Hello <bea> @bea" };
  const inbox = { owner, more: true, items: [post] };
  const navigate = vi.fn();
  const source = mentionSource(owner, inbox, navigate);
  expect(source.unread).toBe(true);
  const html = renderToStaticMarkup(source.content);
  expect(html).toContain("andy mentioned you in #general");
  expect(html).toContain("Hello &lt;bea&gt; @bea");
  expect(html).toContain("Open post");
  expect(html).toContain("next unread mention");
  expect(navigate).not.toHaveBeenCalled();
  expect(mentionSource("cal" as typeof owner, inbox, navigate)).toEqual({ unread: false, content: null });
  expect(mentionSource(owner, { ...inbox, items: [] }, navigate)).toEqual({ unread: false, content: null });
});
