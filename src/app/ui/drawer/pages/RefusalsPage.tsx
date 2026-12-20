"use client";

import { useEffect, useState } from "react";
import { type PublicRefusal, watchRefusals } from "@/net";
import { FONT, whenPosted } from "../../kit";
import type { DrawerPage } from "../Drawer";
import { C, Empty, PageHead, TextButton } from "../parts";
import { useNow } from "../useNow";

export default function RefusalsPage({ onNavigate }: { onNavigate(page: DrawerPage): void }) {
  const now = useNow(60_000);
  const [rows, setRows] = useState<PublicRefusal[]>();
  useEffect(() => watchRefusals(setRows), []);
  return (
    <>
      <PageHead kicker="Building · public" title="Recent refusals" />
      {rows?.length === 0 ? <Empty>No public refusals yet.</Empty> : null}
      <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {rows?.map(row => (
          <li key={row.id} style={{ padding: "10px 0", borderTop: `1px solid ${C.rule}`, font: `500 14px/1.4 ${FONT}`, color: C.ink }}>
            <strong>{row.lead}</strong>
            <p style={{ margin: "3px 0" }}>{row.reason}</p>
            <span style={{ color: C.muted, fontSize: 12.5 }}>{whenPosted(row.at, now)} · </span>
            <TextButton onClick={() => onNavigate({ kind: "law", file: row.file })}>Read the law</TextButton>
          </li>
        ))}
      </ol>
    </>
  );
}
