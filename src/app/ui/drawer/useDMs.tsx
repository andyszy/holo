"use client";

import { useEffect, useState } from "react";
import type { Me } from "@/net";
import { type MessageAlert, watchMessageAlert } from "./messages";
import type { DrawerProps } from "./Drawer";
import { Button, ErrorLine } from "./parts";

type AlertState = { account: string; alert: MessageAlert | "error" };

export function useDMs(me: Me, onNavigate: DrawerProps["onNavigate"]) {
  const account = me?.id;
  const [state, setState] = useState<AlertState | null>(null);
  if (state && state.account !== account) setState(null);
  useEffect(() => {
    if (account) return watchMessageAlert(account, alert => setState({ account, alert }), () => setState({ account, alert: "error" }));
  }, [account]);
  return messageSource(account, state, onNavigate);
}

export function messageSource(account: string | undefined, state: AlertState | null, onNavigate: DrawerProps["onNavigate"]) {
  const alert = account && state?.account === account ? state.alert : null;
  if (alert === "error") return { available: false, unread: false, content: <ErrorLine>Could not load private alerts.</ErrorLine> };
  const unread = alert?.unread ?? false;
  return {
    available: alert !== null,
    unread,
    content: unread ? <Button onClick={() => onNavigate({ kind: "messages" })}>New private messages</Button> : null,
  };
}
