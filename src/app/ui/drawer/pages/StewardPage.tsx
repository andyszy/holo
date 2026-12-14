"use client";

import type { DrawerPage } from "../Drawer";
import { Button, PageHead, body } from "../parts";

export default function StewardPage({ onNavigate }: { onNavigate(page: DrawerPage): void }) {
  return (
    <>
      <PageHead kicker="Steward" title="The steward takes office later" />
      <p style={body}>
        The steward will answer questions about the laws, explain what a change would cost, and help a citizen write a petition. Until then, the laws are all here to
        read.
      </p>
      <p style={body}>Petitions filed now wait on the docket until the steward takes office.</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 18 }}>
        <Button primary onClick={() => onNavigate({ kind: "laws" })}>
          Open the Holo code of laws
        </Button>
        <Button onClick={() => onNavigate({ kind: "docket" })}>Open the docket</Button>
      </div>
    </>
  );
}
