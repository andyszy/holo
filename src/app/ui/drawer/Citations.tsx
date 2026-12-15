"use client";

/**
 * What the steward cited: charter clauses by their titles, and laws by their
 * titles, each a link to its page in the drawer when it has one.
 */
import { Fragment, type ReactNode } from "react";

import { charterClauses } from "../../../../convex/steward/charter";
import { CHARTER_TEXT } from "@/law/library";
import type { DrawerPage } from "./Drawer";
import { CHARTER, findLaw } from "./laws";
import { C, InlineLink, small } from "./parts";

let titles: Map<string, string> | null = null;
function clauseTitle(id: string): string {
  titles ??= new Map(charterClauses(CHARTER_TEXT).map((c) => [c.id, c.title]));
  return titles.get(id) ?? id;
}

function joined(items: ReactNode[]): ReactNode {
  return items.map((item, i) => (
    <Fragment key={i}>
      {i > 0 ? ", " : ""}
      {item}
    </Fragment>
  ));
}

export default function Citations({ charterClauses: clauses, lawFiles, onNavigate }: { charterClauses: string[]; lawFiles: string[]; onNavigate?(page: DrawerPage): void }) {
  if (clauses.length === 0 && lawFiles.length === 0) return null;
  const open = (file: string) => (onNavigate ? () => onNavigate({ kind: "law", file }) : null);
  const laws = lawFiles.map((path) => {
    const file = path.replace(/^LAWS\//, "");
    const law = findLaw(file);
    const go = law ? open(file) : null;
    return go ? (
      <InlineLink key={path} onClick={go}>
        {law!.title}
      </InlineLink>
    ) : (
      <span key={path}>{law?.title ?? path}</span>
    );
  });
  const charter = clauses.map((id) => {
    const go = open(CHARTER);
    return go ? (
      <InlineLink key={id} onClick={go}>
        {clauseTitle(id)}
      </InlineLink>
    ) : (
      <span key={id}>{clauseTitle(id)}</span>
    );
  });
  return (
    <div style={{ ...small, color: C.ink, display: "grid", gap: 4 }}>
      {charter.length ? (
        <p style={{ margin: 0 }}>
          <span style={{ color: C.muted }}>The charter: </span>
          {joined(charter)}
        </p>
      ) : null}
      {laws.length ? (
        <p style={{ margin: 0 }}>
          <span style={{ color: C.muted }}>Laws: </span>
          {joined(laws)}
        </p>
      ) : null}
    </div>
  );
}
