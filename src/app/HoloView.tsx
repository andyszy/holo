"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import type { NaturalLaw } from "@/law/types";
import { type Account, type Me, type Site, watchAccount, watchMe, watchObjects, watchPopulation, watchSites } from "@/net";
import type { HoloSound, HoloView as WorldView } from "./engine";
import AccountPanel from "./ui/chrome/AccountPanel";
import BuildDialog from "./ui/chrome/BuildDialog";
import Composer from "./ui/chrome/Composer";
import { PersonIcon, SidebarIcon, SoundIcon } from "./ui/chrome/icons";
import KeysPanel from "./ui/chrome/KeysPanel";
import { DRAWER_NAV_WIDTH, DRAWER_PAGE_WIDTH, PHONE_QUERY, placeLow, useMedia, useViewportWidth, useWidth } from "./ui/chrome/placement";
import SiteLabels from "./ui/chrome/SiteLabels";
import { asFractions, FULL, type Levels, loadLevels, MUTE_KEY, saveLevels } from "./ui/chrome/sound";
import { EDGE, GAP, safe, typing, Z_CHROME } from "./ui/chrome/style";
import Toasts, { type Toast } from "./ui/chrome/Toasts";
import { useInspector } from "./ui/chrome/useInspector";
import type { DrawerPage } from "./ui/drawer/Drawer";
import { aboutMinutes, type DrawerTheme, LIGHT, themeFor, unfocus, usdFromMicros } from "./ui/kit";

// The drawer carries every law's text: keep it out of the world's first load.
const Drawer = dynamic(() => import("./ui/drawer/Drawer"), { ssr: false });

/** The composer bar's place on a phone: above the walking pad and the jump button. */
const PHONE_COMPOSER_BOTTOM = 150;
/** "Build something" on a phone, at the top, clear of the pad. */
const PHONE_CTA_TOP = 14;
const CTA_HEIGHT = 44;
/** How far a low piece rises when it has to stand above the button row. */
const RISE = 40 + 12;

interface DrawerState {
  open: boolean;
  page: DrawerPage | null;
  /** Chosen from the world's clock when the drawer opens, and kept until it closes. */
  theme: DrawerTheme;
  /** The drawer's code has been asked for; keep it mounted from then on. */
  loaded: boolean;
}

const sitesToast = (s: Site, now: number): string =>
  `${s.by === "a visitor" ? "A visitor" : s.by}'s agent claimed a site · ${s.title}, ${aboutMinutes(s.doneAbout - now)}`;

export default function HoloView({ law }: { law: NaturalLaw }) {
  const ref = useRef<HTMLDivElement>(null);
  const sound = useRef<HoloSound | null>(null);
  const [view, setView] = useState<WorldView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  /** A finger is the main pointer: a phone or tablet. */
  const [touch, setTouch] = useState(false);

  const [muted, setMuted] = useState(false);
  const mutedNow = useRef(false);
  /** Sound is playing: the browser has had its click or key press. */
  const [playing, setPlaying] = useState(false);
  const [levels, setLevels] = useState<Levels>(FULL);

  const [me, setMe] = useState<Me | undefined>(undefined);
  const [account, setAccount] = useState<Account | undefined>(undefined);
  const [population, setPopulation] = useState<number | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  /** "Now" for dropping expired sites, from the subscription and a five-second tick. */
  const [now, setNow] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);

  /** Which glass panel is open above the buttons; one at a time. */
  const [panel, setPanel] = useState<"help" | "account" | null>(null);
  /** The Build dialog, opened on its waitlist form or not. */
  const [build, setBuild] = useState<{ waitlist: boolean } | null>(null);
  const [composer, setComposer] = useState(false);
  const [drawer, setDrawer] = useState<DrawerState>({ open: false, page: null, theme: LIGHT, loaded: false });

  const phone = useMedia(PHONE_QUERY);
  const viewport = useViewportWidth();
  const [measureRow, rowWidth] = useWidth();
  const [measureCta, ctaWidth] = useWidth();
  const [measureComposer, composerWidth] = useWidth();
  const cta = useRef<HTMLButtonElement | null>(null);
  const ctaRef = useCallback(
    (el: HTMLButtonElement | null) => {
      cta.current = el;
      measureCta(el);
    },
    [measureCta],
  );
  /** The Build dialog was opened from the keyboard, so the keyboard goes back to its button. */
  const ctaByKeyboard = useRef(false);

  // The world itself.
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const abort = new AbortController();
    import("./engine")
      .then(({ startHolo }) => startHolo(container, law, window.location.search, abort.signal))
      .then((handle) => {
        if (!handle) return;
        if (cancelled) {
          handle.stop();
          return;
        }
        const stopListening = handle.sound?.onRunning(setPlaying);
        const wasMuted = window.localStorage.getItem(MUTE_KEY) === "off";
        handle.sound?.setMuted(wasMuted);
        mutedNow.current = wasMuted;
        setMuted(wasMuted);
        const saved = loadLevels();
        handle.sound?.setLevels(asFractions(saved));
        setLevels(saved);
        sound.current = handle.sound;
        setView(handle.view);
        setTouch(window.matchMedia("(pointer: coarse)").matches);
        stop = () => {
          stopListening?.();
          sound.current = null;
          handle.stop();
        };
        // The bench takes screenshots: keep every piece of text off the screen.
        if (!handle.bench) setReady(true);
      })
      .catch((e: unknown) => {
        console.error(e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : e);
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      abort.abort();
      stop?.();
    };
  }, [law]);

  useEffect(() => watchMe(setMe), []);
  useEffect(() => watchAccount(setAccount), []);
  useEffect(() => watchPopulation(setPopulation), []);

  // Live sites, and a toast for each one claimed after the page opened.
  const toastId = useRef(1);
  const seenSites = useRef<Set<string> | null>(null);
  useEffect(
    () =>
      watchSites((rows) => {
        const t = Date.now();
        setSites(rows);
        setNow(t);
        const seen = seenSites.current;
        if (seen) {
          const fresh = rows.filter((s) => !seen.has(s.id) && s.expiresAt > t);
          if (fresh.length > 0) {
            const added = fresh.map((s) => ({ id: toastId.current++, siteId: s.id, text: sitesToast(s, t) }));
            setToasts((q) => [...q, ...added]);
          }
        }
        seenSites.current = new Set([...(seen ?? []), ...rows.map((s) => s.id)]);
      }),
    [],
  );

  // Built things landing after the page opened.
  const seenObjects = useRef<Set<string> | null>(null);
  useEffect(
    () =>
      watchObjects((rows) => {
        const seen = seenObjects.current;
        if (seen) {
          // Only public things: signing in makes citizens-only things visible, and they did not just land.
          const fresh = rows.filter((o) => !seen.has(o.id) && o.visibility === "public" && o.name);
          if (fresh.length > 0) {
            const added = fresh.map((o) => ({ id: toastId.current++, text: `${o.name} has landed` }));
            setToasts((q) => [...q, ...added]);
            sound.current?.play("chime");
          }
        }
        seenObjects.current = new Set([...(seen ?? []), ...rows.map((o) => o.id)]);
      }),
    [],
  );

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  const liveSites = useMemo(() => sites.filter((s) => s.expiresAt > now), [sites, now]);
  const toastDone = useCallback((id: number) => setToasts((q) => q.filter((t) => t.id !== id)), []);

  const toggleSound = useCallback(() => {
    const next = !mutedNow.current;
    mutedNow.current = next;
    sound.current?.setMuted(next);
    window.localStorage.setItem(MUTE_KEY, next ? "off" : "on");
    setMuted(next);
  }, []);

  const changeLevels = useCallback((next: Levels) => {
    setLevels(next);
    saveLevels(next);
    sound.current?.setLevels(asFractions(next));
  }, []);

  const togglePanel = useCallback(
    (which: "help" | "account") => {
      if (panel !== which) sound.current?.play("tick");
      setPanel(panel === which ? null : which);
    },
    [panel],
  );

  const openDrawer = useCallback(
    (page: DrawerPage | null) => {
      document.exitPointerLock?.();
      setPanel(null);
      if (drawer.open) {
        setDrawer({ ...drawer, page });
        return;
      }
      sound.current?.play("slide");
      setDrawer({ open: true, page, theme: view ? themeFor(view.dayPhase()) : LIGHT, loaded: true });
    },
    [drawer, view],
  );

  const closeDrawer = useCallback(() => setDrawer((d) => ({ ...d, open: false, page: null })), []);

  // The inspector: a click or tap on a thing in the world opens its card.
  const inspector = useInspector({ view, onOpenRecord: (event) => openDrawer({ kind: "record", event }), closed: drawer.open });
  const inspectAt = useRef(inspector.inspectAt);
  useEffect(() => {
    inspectAt.current = inspector.inspectAt;
    if (process.env.NODE_ENV !== "production" && view) (window as unknown as { __holoInspect?: unknown }).__holoInspect = view.inspect;
  }, [inspector.inspectAt, view]);
  const navigate = useCallback((page: DrawerPage | null) => setDrawer((d) => ({ ...d, page })), []);

  const openBuild = useCallback((waitlist: boolean) => {
    document.exitPointerLock?.();
    setPanel(null);
    sound.current?.play("tick");
    setBuild({ waitlist });
  }, []);

  const closeBuild = useCallback(() => {
    setBuild(null);
    if (ctaByKeyboard.current) {
      ctaByKeyboard.current = false;
      // After the "give the keys back to the walker" below has run.
      window.requestAnimationFrame(() => cta.current?.focus());
    }
  }, []);

  const openComposer = useCallback(() => {
    document.exitPointerLock?.();
    setComposer(true);
  }, []);

  // Closing the last open thing gives the keyboard back to the walker.
  const anyOpen = build !== null || panel !== null || composer || drawer.open;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !anyOpen) view?.focus();
    wasOpen.current = anyOpen;
  }, [anyOpen, view]);

  // A press on the world beside the open drawer closes it, and that press does nothing else:
  // the click after it does not take the mouse to look around.
  const closingPress = useRef(false);
  useEffect(() => {
    const world = ref.current;
    if (!drawer.open || !world) return;
    const onDown = () => {
      closingPress.current = true;
      closeDrawer();
    };
    world.addEventListener("pointerdown", onDown, true);
    return () => world.removeEventListener("pointerdown", onDown, true);
  }, [drawer.open, closeDrawer]);
  useEffect(() => {
    const world = ref.current;
    if (!world) return;
    let press: { x: number; y: number } | null = null;
    const onPress = (e: PointerEvent) => (press = { x: e.clientX, y: e.clientY });
    const onClick = (e: MouseEvent) => {
      if (closingPress.current) {
        closingPress.current = false;
        e.stopPropagation();
        return;
      }
      // A click or tap that was not a drag inspects what is under it; a hit keeps the walker from taking the mouse.
      const still = press !== null && Math.hypot(e.clientX - press.x, e.clientY - press.y) <= 8;
      if (still && !document.pointerLockElement && inspectAt.current(e.clientX, e.clientY)) e.stopPropagation();
    };
    world.addEventListener("pointerdown", onPress, true);
    // A press that turned into a drag ends with no click: forget it once the click, if any, has gone by.
    const onUp = () => window.setTimeout(() => (closingPress.current = false), 0);
    world.addEventListener("click", onClick, true);
    world.addEventListener("pointerup", onUp, true);
    return () => {
      world.removeEventListener("pointerdown", onPress, true);
      world.removeEventListener("click", onClick, true);
      world.removeEventListener("pointerup", onUp, true);
    };
  }, []);

  // Keys: ? M Tab Enter Esc, and the mouse taken to look around.
  useEffect(() => {
    if (!ready) return;
    /** The keyboard is not inside a menu, the drawer or a field: it belongs to the world. */
    const free = () => {
      const a = document.activeElement;
      return !a || a === document.body || a === document.documentElement || (ref.current?.contains(a) ?? false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (build) closeBuild();
        else if (panel) setPanel(null);
        else if (composer) setComposer(false);
        else if (drawer.page) navigate(null);
        else if (drawer.open) closeDrawer();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (e.key === "?") togglePanel("help");
      else if (e.code === "KeyM" && !e.repeat) toggleSound();
      else if (e.key === "Tab") {
        // Tab opens the drawer from the world, and closes it from there too. Inside the drawer, a menu or the
        // Build dialog it moves between their controls, as it does on any page.
        if (build || !free()) return;
        e.preventDefault();
        if (drawer.open) closeDrawer();
        else openDrawer(null);
      } else if (e.key === "Enter" && !e.repeat) {
        if (build || panel || !free()) return;
        e.preventDefault();
        if (composer) document.querySelector<HTMLInputElement>(".chrome-field")?.focus();
        else openComposer();
      }
    };
    // Taking the mouse to look around puts the menus away.
    const onLock = () => {
      if (!document.pointerLockElement) return;
      setPanel(null);
      setBuild(null);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerlockchange", onLock);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerlockchange", onLock);
    };
  }, [ready, build, panel, composer, drawer, closeBuild, closeDrawer, navigate, openDrawer, openComposer, togglePanel, toggleSound]);

  // Where the centred pieces stand: in the world still visible beside the drawer, clear of the button row.
  const drawerWidth = !phone && drawer.open ? (drawer.page ? DRAWER_PAGE_WIDTH : DRAWER_NAV_WIDTH) : 0;
  const low = (width: number, phoneBottom: number): CSSProperties => {
    if (phone) return { position: "fixed", left: 0, bottom: safe.bottom(phoneBottom), transform: `translateX(${viewport / 2}px) translateX(-50%)`, zIndex: Z_CHROME };
    const { center, raised } = placeLow(viewport, drawerWidth, rowWidth, width);
    return { position: "fixed", left: 0, bottom: safe.bottom(EDGE), transform: `translate(${center}px, ${raised ? -RISE : 0}px) translateX(-50%)`, zIndex: Z_CHROME };
  };
  const ctaStyle: CSSProperties = phone
    ? { position: "fixed", left: 0, top: safe.top(PHONE_CTA_TOP), transform: `translateX(${viewport / 2}px) translateX(-50%)`, zIndex: Z_CHROME }
    : low(ctaWidth, EDGE);
  const toastWidth = phone ? viewport - 32 : Math.min(640, viewport - drawerWidth - 2 * (drawer.open ? EDGE : EDGE + 40 + GAP));
  const toastStyle: CSSProperties = {
    position: "fixed",
    left: 0,
    top: safe.top(phone ? PHONE_CTA_TOP + CTA_HEIGHT + GAP : EDGE),
    width: Math.max(0, toastWidth),
    transform: `translateX(${phone ? viewport / 2 : (drawerWidth + viewport) / 2}px) translateX(-50%)`,
    zIndex: Z_CHROME,
  };

  const citizen = !!me;
  const silent = muted || !playing;
  const soundLabel = muted ? "Turn sound on" : playing ? "Turn sound off" : "Sound starts with your first click or key press";
  const hideDrawerButton = drawer.open && !phone;

  return (
    <>
      <div ref={ref} className="holo-root" />
      {ready && view && <SiteLabels sites={liveSites} view={view} />}
      {ready && inspector.card}
      {ready && drawer.loaded && (
        <Drawer
          open={drawer.open}
          page={drawer.page}
          onNavigate={navigate}
          onClose={closeDrawer}
          me={me ?? null}
          sites={liveSites}
          view={view}
          theme={drawer.theme}
          onOpenBuild={() => openBuild(false)}
        />
      )}
      {ready && (
        <>
          <button
            type="button"
            className="glass glass-round chrome-move"
            data-glass=""
            aria-label="Open the drawer"
            aria-expanded={drawer.open}
            tabIndex={hideDrawerButton ? -1 : undefined}
            style={{ position: "fixed", left: safe.left(EDGE), top: safe.top(phone ? PHONE_CTA_TOP + 2 : EDGE), zIndex: Z_CHROME, opacity: hideDrawerButton ? 0 : 1, pointerEvents: hideDrawerButton ? "none" : "auto" }}
            onClick={(e) => {
              unfocus(e);
              if (drawer.open) closeDrawer();
              else openDrawer(null);
            }}
          >
            <SidebarIcon />
          </button>

          {!composer && (
            <button
              ref={ctaRef}
              type="button"
              className="glass glass-pill chrome-move"
              data-glass=""
              aria-haspopup="dialog"
              aria-expanded={build !== null}
              style={{ ...ctaStyle, height: CTA_HEIGHT, padding: "0 22px", fontSize: 16, whiteSpace: "nowrap" }}
              onClick={(e) => {
                ctaByKeyboard.current = e.detail === 0;
                if (e.detail !== 0) unfocus(e);
                if (build) closeBuild();
                else openBuild(false);
              }}
            >
              Build something
            </button>
          )}

          {composer && (
            <Composer
              citizen={citizen}
              style={low(composerWidth, PHONE_COMPOSER_BOTTOM)}
              measure={measureComposer}
              onPosted={() => openDrawer({ kind: "channel", channel: "general" })}
              onClose={() => setComposer(false)}
            />
          )}

          <Toasts toast={toasts[0] ?? null} style={toastStyle} onDone={toastDone} onOpenSite={(siteId) => openDrawer({ kind: "build", siteId })} />

          <div ref={measureRow} style={{ position: "fixed", right: safe.right(EDGE), bottom: safe.bottom(EDGE), display: "flex", gap: GAP, alignItems: "center", zIndex: Z_CHROME }}>
            {/* A phone's row has the walking pad beside it; the balance is in the drawer there. */}
            {account && account.open && !phone && (
              <button
                type="button"
                className="glass glass-pill"
                data-glass=""
                aria-label={`Building balance ${usdFromMicros(account.balanceMicros)}: tokens and keys`}
                style={{ padding: "0 16px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
                onClick={(e) => {
                  unfocus(e);
                  openDrawer({ kind: "tokens" });
                }}
              >
                {usdFromMicros(account.balanceMicros)}
              </button>
            )}
            <button
              type="button"
              className={phone ? "glass glass-round" : "glass glass-pill"}
              data-glass=""
              aria-label={phone ? (me ? me.name : "Visitor") : undefined}
              aria-haspopup="dialog"
              aria-expanded={panel === "account"}
              onClick={(e) => {
                unfocus(e);
                togglePanel("account");
              }}
            >
              <PersonIcon />
              {!phone && (me ? me.name : "Visitor")}
            </button>
            <button
              type="button"
              className="glass glass-round"
              data-glass=""
              aria-label={soundLabel}
              title={soundLabel}
              aria-pressed={!muted}
              onClick={(e) => {
                unfocus(e);
                toggleSound();
              }}
            >
              <SoundIcon silent={silent} />
            </button>
            <button
              type="button"
              className="glass glass-round"
              data-glass=""
              style={{ fontSize: 17 }}
              aria-label="Keys and sound"
              aria-haspopup="dialog"
              aria-expanded={panel === "help"}
              onClick={(e) => {
                unfocus(e);
                togglePanel("help");
              }}
            >
              ?
            </button>
          </div>

          {panel === "account" && (
            <AccountPanel
              me={me}
              population={population}
              onTokens={() => openDrawer({ kind: "tokens" })}
              onWaitlist={() => openBuild(true)}
              onClose={() => setPanel(null)}
            />
          )}
          {panel === "help" && <KeysPanel touch={touch} levels={levels} onLevels={changeLevels} />}

          {build && (
            <BuildDialog
              citizen={citizen}
              population={population}
              waitlist={build.waitlist}
              onMakeKey={() => {
                setBuild(null);
                ctaByKeyboard.current = false;
                openDrawer({ kind: "tokens" });
              }}
              onClose={closeBuild}
            />
          )}
        </>
      )}
      {error && <div className="holo-error">The world could not start: {error}</div>}
    </>
  );
}
