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
      <div style={{ marginTop: 18 }}>
        <Button primary onClick={() => onNavigate({ kind: "laws" })}>
          Open the Holo code of laws
        </Button>
      </div>
    </>
  );
}
