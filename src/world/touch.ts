/**
 * Pointer controls on the world: a walking pad at the bottom left and a jump
 * button at the bottom right for touch screens, and look by dragging on the
 * world for every pointer (a finger, a pen, or the mouse's left button).
 *
 * Plain DOM and pointer events. The pad and button stay hidden until the
 * first touch, so a touch-screen laptop driven by mouse and keys never sees
 * them. A phone or tablet shows them from the start. A press on the world
 * that hardly moves is a click (a tap, for a finger), not a drag, and is
 * passed on to `onGesture`, which also hears when a drag begins. A mouse turns
 * nothing until its press becomes a drag; a finger turns the view from its
 * first pixel, so looking feels immediate, and still counts as a tap if it
 * lifts within TAP_SLOP of where it landed.
 */

export interface TouchTarget {
  /** How far the walking pad is pushed, each -1..1 (forward, right). */
  setPad(forward: number, right: number): void;
  /** Turn and tilt by a drag, radians. Positive yaw turns left, positive pitch looks up. */
  lookBy(yaw: number, pitch: number): void;
  jump(): void;
}

/** The pad's diameter and its knob's, in CSS pixels. */
const PAD_SIZE = 120;
const KNOB_SIZE = 52;
/** How far outside the pad a touch still catches it. */
const PAD_REACH = 30;
/** The share of the radius that does nothing, so a resting thumb stands still. */
const DEAD_ZONE = 0.12;
/** Radians of turn per CSS pixel of drag, for a finger or pen. */
const LOOK_RATE = 0.0045;
/** The same for the mouse: a little slower, since a mouse drags across a wider screen and more precisely. */
const MOUSE_LOOK_RATE = 0.003;
/** A mouse press that moves less than this (CSS pixels) is a click; past it, the press is a drag. */
const CLICK_SLOP = 4;
/** The same for a finger or pen, which wobbles more as it lands and lifts. */
const TAP_SLOP = 10;

/** How far a press may stray (CSS pixels, at most, from where it landed) and still be a click or a tap rather than a drag. */
export function pressSlop(pointer: "mouse" | "touch"): number {
  return pointer === "mouse" ? CLICK_SLOP : TAP_SLOP;
}

/** What a pointer did on the world: clicked or tapped (without dragging) at a point, or began a drag. */
export interface WorldGesture {
  kind: "click" | "drag";
  /** Where, in CSS pixels from the window's top left. */
  x: number;
  y: number;
}
const JUMP_SIZE = 48;

/**
 * The walking pad's push for a thumb at (dx, dy) from the pad's centre, in
 * screen pixels (dy grows downward). Up is forward and right is right. The
 * length is 0 inside the dead zone, 1 at the rim and beyond, and rises
 * smoothly from 0 at the dead zone's edge.
 */
export function padPush(dx: number, dy: number, radius: number): { forward: number; right: number } {
  const len = Math.hypot(dx, dy);
  if (!(radius > 0) || len === 0) return { forward: 0, right: 0 };
  const reach = Math.min(len / radius, 1);
  if (reach <= DEAD_ZONE) return { forward: 0, right: 0 };
  const t = (reach - DEAD_ZONE) / (1 - DEAD_ZONE);
  // A gentle curve: fine control for small pushes, full speed at the rim.
  const push = Math.pow(t, 1.5);
  // Adding 0 turns a negative zero into a plain zero.
  return { forward: (-dy / len) * push + 0, right: (dx / len) * push + 0 };
}

/** The clear glass of the page's chrome (the `glass` style in HoloView.tsx). */
const GLASS_BACKGROUND =
  "linear-gradient(165deg, rgba(255,255,255,0.17) 0%, rgba(255,255,255,0.04) 38%, rgba(255,255,255,0.02) 62%, rgba(255,255,255,0.09) 100%), rgba(10,14,20,0.22)";
const GLASS_SHADOW =
  "inset 0 1px 0 rgba(255,255,255,0.6), inset 0 0 0 1px rgba(255,255,255,0.28), inset 0 -1px 0 rgba(255,255,255,0.2), 0 1px 2px rgba(0,0,0,0.18), 0 8px 24px rgba(0,0,0,0.22)";

/** Styles every touch control shares: no callout, no selection, no tap flash, no browser gestures. */
function untouchable(el: HTMLElement): void {
  const s = el.style as CSSStyleDeclaration & Record<string, string>;
  s.touchAction = "none";
  s.userSelect = "none";
  s.webkitUserSelect = "none";
  s["webkitTouchCallout"] = "none";
  s["webkitTapHighlightColor"] = "transparent";
}

function isTouch(e: PointerEvent): boolean {
  return e.pointerType === "touch" || e.pointerType === "pen";
}

/**
 * Adds a walking pad, look-by-drag and a jump button for touch screens.
 * Returns the way to remove them. Does nothing visible until the first touch,
 * so a laptop with a touch screen that is driven by mouse and keys never sees it.
 */
export function attachTouch(container: HTMLElement, canvas: HTMLElement, target: TouchTarget, onGesture: (g: WorldGesture) => void = () => {}): () => void {
  const radius = PAD_SIZE / 2;
  const hitSize = PAD_SIZE + PAD_REACH * 2;

  // The pad's catch area: the pad plus a margin all round, so a thumb that
  // lands just off the rim still takes it.
  const padHit = document.createElement("div");
  padHit.setAttribute("aria-hidden", "true");
  Object.assign(padHit.style, {
    position: "fixed",
    left: `calc(${24 - PAD_REACH}px + env(safe-area-inset-left, 0px))`,
    bottom: `calc(${24 - PAD_REACH}px + env(safe-area-inset-bottom, 0px))`,
    width: `${hitSize}px`,
    height: `${hitSize}px`,
    borderRadius: "50%",
    display: "none",
    alignItems: "center",
    justifyContent: "center",
    zIndex: "10",
    pointerEvents: "auto",
  });
  untouchable(padHit);

  const pad = document.createElement("div");
  Object.assign(pad.style, {
    position: "relative",
    width: `${PAD_SIZE}px`,
    height: `${PAD_SIZE}px`,
    borderRadius: "50%",
    background: GLASS_BACKGROUND,
    boxShadow: GLASS_SHADOW,
    pointerEvents: "none",
  });

  const knob = document.createElement("div");
  Object.assign(knob.style, {
    position: "absolute",
    left: `${(PAD_SIZE - KNOB_SIZE) / 2}px`,
    top: `${(PAD_SIZE - KNOB_SIZE) / 2}px`,
    width: `${KNOB_SIZE}px`,
    height: `${KNOB_SIZE}px`,
    borderRadius: "50%",
    background: GLASS_BACKGROUND,
    boxShadow: GLASS_SHADOW,
    transition: "transform 120ms ease-out",
    pointerEvents: "none",
  });
  pad.appendChild(knob);
  padHit.appendChild(pad);

  // The jump button, above the chrome bar at the bottom right.
  const jumpButton = document.createElement("button");
  jumpButton.type = "button";
  jumpButton.setAttribute("aria-label", "Jump");
  Object.assign(jumpButton.style, {
    position: "fixed",
    right: "calc(20px + env(safe-area-inset-right, 0px))",
    bottom: "calc(76px + env(safe-area-inset-bottom, 0px))",
    width: `${JUMP_SIZE}px`,
    height: `${JUMP_SIZE}px`,
    padding: "0",
    border: "0",
    borderRadius: "50%",
    background: GLASS_BACKGROUND,
    boxShadow: GLASS_SHADOW,
    color: "#fff",
    display: "none",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    zIndex: "10",
    pointerEvents: "auto",
    transition: "transform 80ms ease-out",
  });
  untouchable(jumpButton);
  jumpButton.innerHTML =
    '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(0 1px 2px rgba(0,0,0,0.35))"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>';

  container.appendChild(padHit);
  container.appendChild(jumpButton);

  const previousTouchAction = canvas.style.touchAction;
  canvas.style.touchAction = "none";

  // Show the controls on the first touch anywhere, and keep them. A phone or
  // tablet, where a finger is the main pointer, shows them from the start.
  let shown = false;
  const show = () => {
    shown = true;
    padHit.style.display = "flex";
    jumpButton.style.display = "flex";
  };
  const onFirstTouch = (e: PointerEvent) => {
    if (!shown && e.pointerType === "touch") show();
  };
  if (window.matchMedia?.("(pointer: coarse)").matches) show();

  // The walking pad.
  let padPointer: number | null = null;
  const moveKnob = (dx: number, dy: number, animate: boolean) => {
    const len = Math.hypot(dx, dy);
    const scale = len > radius ? radius / len : 1;
    knob.style.transition = animate ? "transform 120ms ease-out" : "none";
    knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
  };
  const drivePad = (e: PointerEvent) => {
    const box = pad.getBoundingClientRect();
    const dx = e.clientX - (box.left + box.width / 2);
    const dy = e.clientY - (box.top + box.height / 2);
    moveKnob(dx, dy, false);
    const push = padPush(dx, dy, radius);
    target.setPad(push.forward, push.right);
  };
  const releasePad = () => {
    if (padPointer === null) return;
    const id = padPointer;
    padPointer = null;
    if (padHit.hasPointerCapture?.(id)) padHit.releasePointerCapture(id);
    moveKnob(0, 0, true);
    target.setPad(0, 0);
  };
  const onPadDown = (e: PointerEvent) => {
    if (!isTouch(e) || padPointer !== null) return;
    e.preventDefault();
    padPointer = e.pointerId;
    padHit.setPointerCapture(e.pointerId);
    drivePad(e);
  };
  const onPadMove = (e: PointerEvent) => {
    if (e.pointerId !== padPointer) return;
    e.preventDefault();
    drivePad(e);
  };
  const onPadEnd = (e: PointerEvent) => {
    if (e.pointerId === padPointer) releasePad();
  };

  // Looking: one drag at a time on the world turns the head. A mouse turns it only once the press has
  // moved past CLICK_SLOP, so a click leaves the view where it was.
  let lookPointer: number | null = null;
  let mouse = false;
  /** The press has strayed past its slop: it is a drag, and its release is no click or tap. */
  let dragging = false;
  /** A finger's look follows it from the first pixel, before it is known to be a drag. */
  let turning = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  const releaseLook = () => {
    if (lookPointer === null) return;
    const id = lookPointer;
    lookPointer = null;
    if (mouse) canvas.style.cursor = "";
    if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
  };
  const onLookDown = (e: PointerEvent) => {
    if (lookPointer !== null) return;
    const isMouse = e.pointerType === "mouse";
    if (!isTouch(e) && !(isMouse && e.button === 0)) return;
    lookPointer = e.pointerId;
    mouse = isMouse;
    dragging = false;
    turning = !isMouse;
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  };
  const onLookMove = (e: PointerEvent) => {
    if (e.pointerId !== lookPointer) return;
    if (!dragging && Math.hypot(e.clientX - startX, e.clientY - startY) >= pressSlop(mouse ? "mouse" : "touch")) {
      dragging = turning = true;
      if (mouse) canvas.style.cursor = "grabbing";
      onGesture({ kind: "drag", x: e.clientX, y: e.clientY });
    }
    if (!turning) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const rate = mouse ? MOUSE_LOOK_RATE : LOOK_RATE;
    // Drag right turns right (yaw falls); drag up looks up.
    if (dx !== 0 || dy !== 0) target.lookBy(-dx * rate, -dy * rate);
  };
  const onLookUp = (e: PointerEvent) => {
    if (e.pointerId !== lookPointer) return;
    const click = !dragging;
    releaseLook();
    if (click) onGesture({ kind: "click", x: e.clientX, y: e.clientY });
  };
  const onLookEnd = (e: PointerEvent) => {
    if (e.pointerId === lookPointer) releaseLook();
  };

  // The jump button fires on the press, not the release, so it feels immediate.
  const onJumpDown = (e: PointerEvent) => {
    if (!isTouch(e)) return;
    e.preventDefault();
    target.jump();
    jumpButton.style.transform = "scale(0.92)";
  };
  const onJumpUp = () => {
    jumpButton.style.transform = "";
  };
  // A mouse click on the button (if one ever reaches it) jumps too.
  const onJumpClick = (e: MouseEvent) => {
    if (e.detail === 0 || (e as PointerEvent).pointerType === "mouse") target.jump();
  };

  // Keep the page still: no scrolling, rubber-banding or pinch zoom while walking.
  const stopGesture = (e: TouchEvent) => {
    if (e.cancelable) e.preventDefault();
  };

  const releaseAll = () => {
    releasePad();
    releaseLook();
    onJumpUp();
  };
  const onVisibility = () => {
    if (document.visibilityState !== "visible") releaseAll();
  };

  window.addEventListener("pointerdown", onFirstTouch, true);
  padHit.addEventListener("pointerdown", onPadDown);
  padHit.addEventListener("pointermove", onPadMove);
  padHit.addEventListener("pointerup", onPadEnd);
  padHit.addEventListener("pointercancel", onPadEnd);
  padHit.addEventListener("lostpointercapture", onPadEnd);
  padHit.addEventListener("touchstart", stopGesture, { passive: false });
  padHit.addEventListener("touchmove", stopGesture, { passive: false });
  canvas.addEventListener("pointerdown", onLookDown);
  canvas.addEventListener("pointermove", onLookMove);
  canvas.addEventListener("pointerup", onLookUp);
  canvas.addEventListener("pointercancel", onLookEnd);
  canvas.addEventListener("lostpointercapture", onLookEnd);
  canvas.addEventListener("touchmove", stopGesture, { passive: false });
  jumpButton.addEventListener("pointerdown", onJumpDown);
  jumpButton.addEventListener("pointerup", onJumpUp);
  jumpButton.addEventListener("pointercancel", onJumpUp);
  jumpButton.addEventListener("pointerleave", onJumpUp);
  jumpButton.addEventListener("click", onJumpClick);
  jumpButton.addEventListener("touchstart", stopGesture, { passive: false });
  jumpButton.addEventListener("touchmove", stopGesture, { passive: false });
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    releaseAll();
    window.removeEventListener("pointerdown", onFirstTouch, true);
    padHit.removeEventListener("pointerdown", onPadDown);
    padHit.removeEventListener("pointermove", onPadMove);
    padHit.removeEventListener("pointerup", onPadEnd);
    padHit.removeEventListener("pointercancel", onPadEnd);
    padHit.removeEventListener("lostpointercapture", onPadEnd);
    padHit.removeEventListener("touchstart", stopGesture);
    padHit.removeEventListener("touchmove", stopGesture);
    canvas.removeEventListener("pointerdown", onLookDown);
    canvas.removeEventListener("pointermove", onLookMove);
    canvas.removeEventListener("pointerup", onLookUp);
    canvas.removeEventListener("pointercancel", onLookEnd);
    canvas.removeEventListener("lostpointercapture", onLookEnd);
    canvas.removeEventListener("touchmove", stopGesture);
    jumpButton.removeEventListener("pointerdown", onJumpDown);
    jumpButton.removeEventListener("pointerup", onJumpUp);
    jumpButton.removeEventListener("pointercancel", onJumpUp);
    jumpButton.removeEventListener("pointerleave", onJumpUp);
    jumpButton.removeEventListener("click", onJumpClick);
    jumpButton.removeEventListener("touchstart", stopGesture);
    jumpButton.removeEventListener("touchmove", stopGesture);
    window.removeEventListener("blur", releaseAll);
    document.removeEventListener("visibilitychange", onVisibility);
    canvas.style.touchAction = previousTouchAction;
    padHit.remove();
    jumpButton.remove();
  };
}
