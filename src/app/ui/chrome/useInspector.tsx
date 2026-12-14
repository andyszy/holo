"use client";

/**
 * The inspector, for the page: point at a thing in the world and read its
 * record. `inspectAt` picks once, from a click or a tap; the card then stays
 * until Esc, its close button, a click elsewhere, walking away, or opening
 * its record. Nothing here runs per frame: while a card is open, a timer reads
 * where the eye is four times a second.
 */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { type ThingRecord, watchObjects, watchThingRecord, type WorldObject } from "@/net";
import type { HoloView } from "../../engine";
import InspectCard from "./InspectCard";
import { cardFacts } from "./inspectFacts";

/** How far the eye may move from where it was before the card goes, metres. */
const WANDER = 4;
/** A press that moves farther than this before it lifts is a drag, not a click, CSS pixels. */
const CLICK_SLOP = 8;

export interface Inspector {
  /** Open the card for the thing under (clientX, clientY), CSS pixels. True when there was one to show. */
  inspectAt(clientX: number, clientY: number): boolean;
  /** Put the card away. */
  dismiss(): void;
  /** A card is showing. */
  open: boolean;
  /** The card, to render with the rest of the chrome. */
  card: ReactNode;
}

interface Picked {
  id: string;
  x: number;
  y: number;
  eye: { x: number; y: number; z: number };
  at: number;
}

export function useInspector({ view, onOpenRecord, closed = false }: {
  view: HoloView | null;
  /** Open the drawer at a build's record (its event id). */
  onOpenRecord(event: string): void;
  /** True while something else has the screen (the drawer): the card goes away. */
  closed?: boolean;
}): Inspector {
  const [rows, setRows] = useState<WorldObject[]>([]);
  const rowsNow = useRef<WorldObject[]>([]);
  useEffect(
    () =>
      watchObjects((list) => {
        rowsNow.current = list;
        setRows(list);
      }),
    [],
  );

  const [picked, setPicked] = useState<Picked | null>(null);
  const [record, setRecord] = useState<{ id: string; value: ThingRecord | null | undefined } | null>(null);

  // The drawer opening puts the card away.
  const [wasClosed, setWasClosed] = useState(closed);
  if (closed !== wasClosed) {
    setWasClosed(closed);
    if (closed) setPicked(null);
  }

  const row = picked ? rows.find((r) => r.id === picked.id) : undefined;
  const facts = picked ? cardFacts(row, record?.id === picked.id ? record.value : undefined, picked.at) : null;
  /** The thing whose card is showing. */
  const shown = picked && facts ? picked.id : null;

  const dismiss = useCallback(() => {
    // The keyboard was in the card: give it back to the world.
    if (document.activeElement?.closest("[data-inspect-card]")) view?.focus();
    setPicked(null);
  }, [view]);

  const inspectAt = useCallback(
    (clientX: number, clientY: number): boolean => {
      if (!view || closed) return false;
      const { id } = view.inspect.pick(clientX, clientY);
      const at = Date.now();
      if (id === null || !cardFacts(rowsNow.current.find((r) => r.id === id), undefined, at)) return false;
      setPicked({ id, x: clientX, y: clientY, eye: view.inspect.eye(), at });
      return true;
    },
    [view, closed],
  );

  // The record, while its card is open.
  const pickedId = picked?.id ?? null;
  useEffect(() => {
    if (pickedId === null) return;
    return watchThingRecord(pickedId, (value) => setRecord({ id: pickedId, value }));
  }, [pickedId]);

  // The mark on the thing, while its card shows.
  useEffect(() => {
    if (!view || shown === null) return;
    view.inspect.highlight(shown);
    return () => view.inspect.highlight(null);
  }, [view, shown]);

  // Esc, a click elsewhere, and walking away put the card away.
  const startEye = picked?.eye;
  useEffect(() => {
    if (!view || shown === null || !startEye) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc closes the card first, and only the card.
      e.stopPropagation();
      dismiss();
    };
    let press: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      const inCard = e.target instanceof Element && e.target.closest("[data-inspect-card]");
      press = inCard ? null : { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) <= CLICK_SLOP) dismiss();
      press = null;
    };
    const timer = window.setInterval(() => {
      const eye = view.inspect.eye();
      if (Math.hypot(eye.x - startEye.x, eye.z - startEye.z) > WANDER) dismiss();
    }, 250);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
    };
  }, [view, shown, startEye, dismiss]);

  const card =
    picked && facts ? (
      <InspectCard
        key={`${picked.id}:${picked.at}`}
        facts={facts}
        x={picked.x}
        y={picked.y}
        onClose={dismiss}
        onOpenRecord={(event) => {
          setPicked(null);
          onOpenRecord(event);
        }}
      />
    ) : null;

  return { inspectAt, dismiss, open: shown !== null, card };
}
