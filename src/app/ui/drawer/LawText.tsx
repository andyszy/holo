/**
 * Renders the Markdown tree from ./markdown as React elements. Text is only
 * ever text: no HTML from a law file reaches the page.
 */
import type { CSSProperties, ReactNode } from "react";

import { FONT, MONO, REPOSITORY } from "../kit";
import type { Block, Inline } from "./markdown";
import { C } from "./parts";

const codeInline: CSSProperties = { fontFamily: MONO, fontSize: "0.86em", padding: "1px 5px", borderRadius: 5, background: C.wash, overflowWrap: "anywhere" };

/** Where a relative link in a law file points: the same file's folder on GitHub. */
function resolve(href: string, base: string): string {
  if (/^https?:\/\//i.test(href)) return href;
  try {
    return new URL(href, `${REPOSITORY}/blob/main/${base}`).toString();
  } catch {
    return REPOSITORY;
  }
}

function inline(nodes: Inline[], base: string): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return n.v;
      case "code":
        return (
          <code key={i} style={codeInline}>
            {n.v}
          </code>
        );
      case "strong":
        return (
          <strong key={i} style={{ fontWeight: 700 }}>
            {inline(n.c, base)}
          </strong>
        );
      case "em":
        return <em key={i}>{inline(n.c, base)}</em>;
      case "link":
        return n.href === null ? (
          <span key={i}>{inline(n.c, base)}</span>
        ) : (
          <a key={i} href={resolve(n.href, base)} target="_blank" rel="noreferrer" style={{ color: C.accent, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3 }}>
            {inline(n.c, base)}
          </a>
        );
    }
  });
}

const p: CSSProperties = { margin: "0 0 14px", font: `400 15px/1.6 ${FONT}`, color: C.ink };
const headingStyle = (level: number): CSSProperties =>
  level <= 2
    ? { margin: "26px 0 8px", font: `700 17px/1.3 ${FONT}`, color: C.ink }
    : { margin: "20px 0 6px", font: `700 15px/1.35 ${FONT}`, color: C.ink };

function blocks(bs: Block[], base: string, tight = false): ReactNode[] {
  return bs.map((b, i) => {
    switch (b.t) {
      case "heading": {
        const style = headingStyle(b.level);
        return b.level <= 2 ? (
          <h2 key={i} style={style}>
            {inline(b.c, base)}
          </h2>
        ) : (
          <h3 key={i} style={style}>
            {inline(b.c, base)}
          </h3>
        );
      }
      case "paragraph":
        return (
          <p key={i} style={tight ? { ...p, margin: i === bs.length - 1 ? 0 : "0 0 8px" } : p}>
            {inline(b.c, base)}
          </p>
        );
      case "code":
        return (
          <pre key={i} style={{ margin: "0 0 14px", padding: "10px 12px", borderRadius: 10, background: C.wash, color: C.ink, font: `400 12.5px/1.5 ${MONO}`, overflowX: "auto", whiteSpace: "pre" }}>
            {b.v}
          </pre>
        );
      case "list": {
        const items = b.items.map((item, j) => (
          <li key={j} style={{ margin: "0 0 8px", paddingLeft: 4 }}>
            {blocks(item, base, true)}
          </li>
        ));
        const style: CSSProperties = { margin: tight ? "8px 0 0" : "0 0 14px", paddingLeft: b.ordered ? 24 : 20, font: `400 15px/1.6 ${FONT}`, color: C.ink };
        return b.ordered ? (
          <ol key={i} start={b.start} style={style}>
            {items}
          </ol>
        ) : (
          <ul key={i} style={style}>
            {items}
          </ul>
        );
      }
    }
  });
}

/** A law's body. `base` is the file's path in the repository, for relative links. */
export default function LawText({ tree, base }: { tree: Block[]; base: string }) {
  return <div>{blocks(tree, base)}</div>;
}
