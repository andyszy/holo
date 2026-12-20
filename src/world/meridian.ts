import { Vector3, type PerspectiveCamera } from "three";
import { catalog, decodeDrawing, type Drawing, type Puff } from "./constellations";
import type { StarAtlas } from "./starAtlas";
import type { ViewRig } from "./view/thirdPerson";
import type { Walker } from "./walker";

const observatory = "jh7fp96y90cmgxy8cwtx4f87zd8mc2yx";
const key = "holo-meridian-v1";

// Cloudburst Map compass, adapted to the walker's negative clockwise yaw.
function compass(root: HTMLElement, walker: Walker, rig: ViewRig) {
  const button = document.createElement("button");
  button.className = "north-compass";
  button.type = "button";
  button.title = "Drag to rotate · Click for north";
  button.setAttribute("aria-label", "Drag to rotate, click to face north");
  button.innerHTML = `<svg width="64" height="64" viewBox="-32 -32 64 64" fill="currentColor" aria-hidden="true">
    <g>
      <path d="M-20 0H20M0 21V-15" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
      <path d="M0-24 4.5-11 0-14-4.5-11Z"/>
    </g>
    <text text-anchor="middle" dy=".36em" font-family="system-ui, sans-serif" font-size="11" font-weight="600">N</text>
  </svg>`;
  root.append(button);
  const cross = button.querySelector("g")!, north = button.querySelector("text")!;
  let start = 0, last = 0, dragged = false, yaw = NaN, pitch = NaN;
  function turn(angle: number) {
    walker.lookBy(angle, 0);
    rig.noteLook();
  }
  button.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    button.setPointerCapture(e.pointerId);
    start = last = e.clientX;
    dragged = false;
  };
  button.onpointermove = e => {
    if (!button.hasPointerCapture(e.pointerId) || (!dragged && Math.abs(e.clientX - start) < 3)) return;
    dragged = true;
    turn((e.clientX - last) * Math.PI / 180);
    last = e.clientX;
  };
  button.onclick = e => {
    if (!dragged || !e.detail) turn(-walker.yaw);
    if (e.detail) button.blur();
  };
  button.onkeydown = e => {
    if (e.code === "Space") e.stopPropagation();
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.stopPropagation();
    e.preventDefault();
    turn((e.key === "ArrowLeft" ? -1 : 1) * Math.PI / 12);
  };
  return () => {
    if (yaw === walker.yaw && pitch === walker.pitch) return;
    yaw = walker.yaw;
    pitch = walker.pitch;
    const tilt = Math.max(0.39, Math.abs(Math.sin(pitch)));
    cross.setAttribute("transform", `scale(1 ${tilt}) rotate(${yaw * 180 / Math.PI})`);
    const x = Math.sin(yaw), y = -Math.cos(yaw) * tilt;
    const offset = 24 + 9 / Math.hypot(x, y);
    north.setAttribute("transform", `translate(${x * offset} ${y * offset})`);
  };
}

const hints = {
  Look: "Drag to aim · Walk away to leave",
  Connect: "Tap two stars · Repeat to disconnect",
  Paint: "Hold to grow a cloud · Drag to paint",
  Move: "Drag a painted cloud",
  Erase: "Brush away painted clouds",
};
type Tool = keyof typeof hints;

export function attachMeridian(canvas: HTMLCanvasElement, camera: PerspectiveCamera, walker: Walker,
  rig: ViewRig, atlas: StarAtlas, normalFov: () => number) {
  const root = document.createElement("div");
  canvas.parentElement!.append(root);
  const sync = compass(root, walker, rig);
  const panel = document.createElement("section");
  panel.className = "meridian";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Meridian observatory");
  root.append(panel);
  const toolbar = document.createElement("div");
  const hint = document.createElement("div");
  hint.setAttribute("role", "status");
  const notice = document.createElement("div");
  notice.textContent = "Lines and painted clouds stay here until erased or storage is cleared or lost. Anyone using this browser profile can see them. Holo never sends them or adds them to the world record.";
  const credit = document.createElement("a");
  credit.href = "https://github.com/astronexus/HYG-Database/tree/main/hyg/CURRENT";
  credit.target = "_blank";
  credit.rel = "noreferrer";
  credit.textContent = "Stars: HYG v4 · David Nash, adapted";
  const license = credit.cloneNode() as HTMLAnchorElement;
  license.href = "https://creativecommons.org/licenses/by-sa/4.0/";
  license.textContent = "CC BY-SA 4.0";
  const credits = document.createElement("div");
  credits.append(credit, " · ", license);
  const drawing = atlas.drawing;
  let tool: Tool = "Look", active = false, guides = false, zoom = false, wasThird = false;
  let anchor: number | undefined;
  let drag: { id: number; puff?: Puff } | undefined;
  const history: Drawing[] = [];
  const warning = document.createElement("div");
  function unavailable() {
    warning.textContent = "Cannot use saved sky · New edits may last only this visit.";
  }
  try {
    const saved = localStorage.getItem(key);
    if (saved) {
      Object.assign(drawing, decodeDrawing(saved));
      atlas.chart();
      atlas.clouds();
    }
  } catch {
    unavailable();
  }
  function save() {
    try {
      localStorage.setItem(key, JSON.stringify(drawing));
      warning.textContent = "";
    } catch {
      unavailable();
    }
  }
  function checkpoint() {
    history.push(structuredClone(drawing));
    if (history.length > 10) history.shift();
    undo.disabled = false;
  }
  function button(label: string, run: () => void) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onkeydown = e => { if (e.code === "Space") e.stopPropagation(); };
    b.onclick = e => {
      if (!drag) run();
      if (e.detail) canvas.focus({ preventScroll: true });
    };
    toolbar.append(b);
    return b;
  }
  function select(next: Tool) {
    tool = next;
    anchor = undefined;
    hint.textContent = hints[next];
    for (const [name, b] of tools) b.setAttribute("aria-pressed", String(name === next));
    atlas.chart(guides);
  }
  function resize() {
    const fov = normalFov();
    camera.fov = zoom ? 360 / Math.PI * Math.atan(Math.tan(fov * Math.PI / 360) / 2) : fov;
    camera.updateProjectionMatrix();
    magnify.setAttribute("aria-pressed", String(zoom));
  }
  function enter(value: boolean) {
    finish();
    active = value;
    toolbar.hidden = hint.hidden = !active;
    open.hidden = notice.hidden = credits.hidden = active;
    guides = zoom = false;
    guide.setAttribute("aria-pressed", "false");
    resize();
    select("Look");
    if (value) {
      wasThird = rig.mode === "third";
      rig.setMode("first", true);
      walker.lookBy(Math.PI - walker.yaw, 1.05 - walker.pitch);
    } else if (wasThird) rig.setMode("third", true);
  }
  const open = button("Use telescope", () => enter(true));
  panel.append(notice, warning, credits, open, hint, toolbar);
  toolbar.hidden = hint.hidden = true;
  const magnify = button("2×", () => { zoom = !zoom; resize(); });
  const guide = button("Guides", () => {
    guides = !guides;
    guide.setAttribute("aria-pressed", String(guides));
    atlas.chart(guides, anchor);
  });
  const tools = (Object.keys(hints) as Tool[]).map(name => [name, button(name, () => select(name))] as const);
  const undo = button("Undo", () => {
    Object.assign(drawing, history.pop());
    undo.disabled = !history.length;
    select(tool);
    atlas.clouds();
    save();
  });
  undo.disabled = true;
  button("Leave", () => enter(false));

  function connect(ray: Vector3) {
    const target = ray.applyMatrix3(atlas.rotation.value);
    let nearest: number | undefined;
    let limit = 2 * Math.tan(camera.fov * Math.PI / 360) * 24 / canvas.clientHeight;
    for (const [id, star] of catalog) {
      const distance = star.direction.distanceTo(target);
      if (distance >= limit) continue;
      nearest = id;
      limit = distance;
    }
    if (nearest === undefined) {
      hint.textContent = "Aim closer to a star";
      return;
    }
    if (anchor && anchor !== nearest) {
      checkpoint();
      const index = drawing.links.findIndex(pair => pair.includes(anchor!) && pair.includes(nearest!));
      if (index === -1) drawing.links.push([anchor, nearest]);
      else drawing.links.splice(index, 1);
      save();
    }
    anchor = anchor === nearest ? undefined : nearest;
    hint.textContent = anchor ? `HIP ${anchor} · Choose the next star` : hints.Connect;
    atlas.chart(guides, anchor);
  }
  function stroke(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const ray = new Vector3((e.clientX - rect.left) * 2 / rect.width - 1, 1 - (e.clientY - rect.top) * 2 / rect.height, 0.5)
      .unproject(camera).sub(camera.position).normalize();
    if (ray.y < 0.05) {
      hint.textContent = "Aim above the horizon";
      return;
    }
    if (tool === "Connect") return connect(ray);
    const x = ray.x / (1 + ray.y), y = ray.z / (1 + ray.y);
    const distance = (p: Puff) => Math.hypot(x - p.x, y - p.y);
    if (!drag) {
      checkpoint();
      canvas.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId };
      if (tool === "Move") drag.puff = drawing.clouds.findLast(p => distance(p) < p.radius * 1.4);
    }
    if (tool === "Paint" && (!drag.puff || distance(drag.puff) > 0.023)) {
      if (drawing.clouds.length >= 256) {
        hint.textContent = "Cloud layer full · Erase some clouds first";
        return;
      }
      drag.puff = { x, y, radius: 0.037 };
      drawing.clouds.push(drag.puff);
    } else if (tool === "Move" && drag.puff) {
      Object.assign(drag.puff, { x, y });
    } else if (tool === "Erase") {
      drawing.clouds = drawing.clouds.filter(p => distance(p) > p.radius + 0.02);
    }
    dirty = true;
  }
  let dirty = false;
  function finish(e?: PointerEvent) {
    if (!drag || (e && drag.id !== e.pointerId)) return;
    drag = undefined;
    save();
  }
  const controller = new AbortController();
  const { signal } = controller;
  canvas.addEventListener("pointerdown", e => {
    if (!active || tool === "Look") return;
    e.stopImmediatePropagation();
    if (!drag && e.isPrimary && e.button === 0) stroke(e);
  }, { capture: true, signal });
  canvas.addEventListener("pointermove", e => {
    if (drag?.id === e.pointerId) stroke(e);
  }, { signal });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"] as const)
    canvas.addEventListener(event, finish, { signal });
  window.addEventListener("pagehide", () => finish(), { signal });
  window.addEventListener("resize", () => { if (zoom) resize(); }, { signal });
  window.addEventListener("keydown", e => {
    if (active && e.key === "Escape") enter(false);
  }, { signal });
  return {
    update(dt: number) {
      sync();
      const here = walker.support === observatory && !walker.piloting;
      if (active && (!here || rig.mode !== "first")) enter(false);
      if (panel.hidden === here) panel.hidden = !here;
      if (tool === "Paint" && drag?.puff && drag.puff.radius < 0.16) {
        drag.puff.radius = Math.min(0.16, drag.puff.radius + dt * 0.07);
        dirty = true;
      }
      if (dirty) atlas.clouds();
      dirty = false;
    },
    dispose() {
      finish();
      controller.abort();
      root.remove();
    },
  };
}
