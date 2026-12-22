"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

import type { NaturalLaw } from "@/law/types";
import { type Account, type Me, type Site, type WorldObject, watchAccount, watchMe, watchShare, watchSites } from "@/net";
import { watchVisitorAvatarAct } from "@/net/visitorsHere";
import { lookUpWatch, WATCH_POLL_FOR_MS, WATCH_POLL_MS, type WatchAnswer, watchCodeFrom } from "@/net/watch";
import { AGENT_INTRO } from "./about";
import type { HoloSound, HoloView as WorldView } from "./engine";
import type { BeingPick } from "@/world/beings/hookup";
import AccountPanel from "./ui/chrome/AccountPanel";
import BeingCard, { type CardSubject } from "./ui/chrome/BeingCard";
import BuildBox from "./ui/chrome/BuildBox";
import BuildDialog from "./ui/chrome/BuildDialog";
import DrawerPill from "./ui/chrome/DrawerPill";
import { BuildLabel, LegislateIcon, PersonIcon, SoundIcon, ViewIcon } from "./ui/chrome/icons";
import KeysPanel from "./ui/chrome/KeysPanel";
import { buildStandPoint, type Notice, noticePage, noticesThatFit, PHONE_MAX_NOTICES, siteNoticeText, siteStandPoint } from "./ui/chrome/noticeRules";
import Notices, { NOTICE_GAP, NOTICE_WIDTH, SHADOW_ROOM, Veil, VEIL_MS } from "./ui/chrome/Notices";
import Welcome, { markWelcomed, useWelcomeStored } from "./ui/chrome/Welcome";
import { welcomeShows } from "./ui/chrome/welcomeRules";
import { watchActions, watchCard, watchGoesOn } from "./ui/chrome/watchRules";
import { shareActions, shareCard, sharePlace } from "./ui/chrome/shareRules";
import { shareMeta, type ShareAnswer } from "@/hooks/share";
import WorldTip, { type TipAt, WALKING_KEYS } from "./ui/chrome/WorldTip";
import { COMPACT_DRAWER_QUERY, DRAWER_NAV_WIDTH, DRAWER_PAGE_WIDTH, PHONE_QUERY, placeBuildBox, useKeyboardInset, useMedia, useSize, useViewportHeight, useViewportWidth } from "./ui/chrome/placement";
import SiteLabels from "./ui/chrome/SiteLabels";
import { asFractions, FULL, type Levels, loadLevels, MUTE_KEY, saveLevels } from "./ui/chrome/sound";
import { EDGE, GAP, safe, typing, Z_CHROME } from "./ui/chrome/style";
import { useInspector } from "./ui/chrome/useInspector";
import { useNotices } from "./ui/chrome/useNotices";
import { afterVisitorDisclosure } from "./ui/chrome/visitorDisclosure";
import type { DrawerPage } from "./ui/drawer/Drawer";
import { type DrawerTheme, LIGHT, themeFor, unfocus, usdFromMicros } from "./ui/kit";

// The drawer carries every law's text: keep it out of the world's first load.
const Drawer = dynamic(() => import("./ui/drawer/Drawer"), { ssr: false });

/** The jump button's size and height above the bottom (src/world/touch.ts); the view button sits beside it on a touch screen. */
const TOUCH_BUTTON = 48;
const TOUCH_BUTTON_BOTTOM = 76;
/** The build box's place on a phone: above the walking pad and the jump button. */
const PHONE_COMPOSER_BOTTOM = 150;
/** The walking pad and its touch margin extend this far from the left (src/world/touch.ts). */
const PAD_RIGHT = 174;
/** Room for the visitor account pill, including a wrapped name and gaps above the pad. */
const VISITOR_ACCOUNT_TOP = PAD_RIGHT + 2 * GAP + 88;
/** The top row on a phone, where the drawer's pill sits; the notices start below it. */
const PHONE_CTA_TOP = 14;
const CTA_HEIGHT = 44;
/** How far a low piece rises when it has to stand above the button row. */
const RISE = 40 + 12;
/** The phone's drawer sheet covers this share of the screen's height (globals.css). */
const PHONE_SHEET = 0.62;
/**
 * One notice card's height, as measured at 1440x900 and 390x844: 48 px with no
 * detail, 70 with one line of it, 89 with two and 109 with three. The tallest
 * common card and the gap under it are the estimate, so the stack never runs
 * into the chrome below.
 */
const NOTICE_HEIGHT = 89 + NOTICE_GAP;
/** The visitor's welcome card on a computer; on a phone it takes the screen's width less its margins. */
const WELCOME_WIDTH = 430;

interface DrawerState {
  open: boolean;
  page: DrawerPage | null;
  /** Chosen from the world's clock when the drawer opens, and kept until it closes. */
  theme: DrawerTheme;
  /** The drawer's code has been asked for; keep it mounted from then on. */
  loaded: boolean;
}

const noSubscription = () => () => {};
type VisitorWorldView = WorldView & {
  visitorName?: string | null;
  beginVisitorPresence?: () => void;
  setVisitorAvatarAct?: (active: boolean | null) => void;
};

/**
 * The world. `origin` is the site's address, for the line about Holo in the
 * server-rendered page. `watch` is set on a watch link's page (src/app/token/page.tsx).
 * `share` is what a share link shows, on its page (src/app/b/[ref]/page.tsx).
 */
export default function HoloView({
  law,
  origin,
  watch = false,
  share: initialShare,
  shareRef,
}: {
  law: NaturalLaw;
  origin?: string;
  watch?: boolean;
  share?: ShareAnswer | "unreachable";
  shareRef?: string;
}) {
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
  /** Seeing yourself from behind (third person) rather than through your own eyes. */
  const [behind, setBehind] = useState(false);

  const [me, setMe] = useState<Me | undefined>(undefined);
  const [disclosedView, setDisclosedView] = useState<WorldView | null>(null);
  const [visitorAvatarAct, setVisitorAvatarAct] = useState<boolean | null>(null);
  const openedBeforeVisitorAct = useRef(false);
  const [account, setAccount] = useState<Account | undefined>(undefined);
  const [sites, setSites] = useState<Site[]>([]);
  /** "Now" for dropping expired sites, from the subscription and a five-second tick. */
  const [now, setNow] = useState(0);

  /** Which glass panel is open above the buttons; one at a time. */
  const [panel, setPanel] = useState<"help" | "account" | null>(null);
  /** Null closes the own-agent dialog. An empty string gives it the original line. */
  const [buildIdea, setBuildIdea] = useState<string | null>(null);
  const build = buildIdea !== null;
  const [phoneBuild, setPhoneBuild] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const buildToggle = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const welcomeStored = useWelcomeStored();
  const [drawer, setDrawer] = useState<DrawerState>({ open: false, page: null, theme: LIGHT, loaded: false });

  const phone = useMedia(PHONE_QUERY);
  const hideDrawerButton = drawer.open && !phone;
  const compactDrawer = useMedia(COMPACT_DRAWER_QUERY);
  const phoneBoxOpen = phone && phoneBuild && !drawer.open;
  const keyboardInset = useKeyboardInset(phoneBoxOpen);
  const viewport = useViewportWidth();
  const viewportHeight = useViewportHeight();
  const [measureRow, rowWidth] = useSize("width");
  const [measureLeft, leftWidth] = useSize("width");
  const [measureStack, stackHeight] = useSize("height");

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
        const petition = Number(new URLSearchParams(window.location.search).get("petition"));
        if (!watch && Number.isSafeInteger(petition) && petition > 0) {
          setDrawer({ open: true, loaded: true, page: { kind: "petition", number: petition }, theme: handle.view ? themeFor(handle.view.dayPhase()) : LIGHT });
        }
        setBehind(handle.view?.viewMode() === "third");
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
  }, [law, watch]);

  // The screenshot bench leaves ready false even after the world starts.
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  const clipAbout = !error && (ready || (hydrated && new URLSearchParams(window.location.search).get("bench") === "1"));

  // A watch link (src/net/watch.ts): the code is read from the address once, then taken out of it,
  // and kept in this ref only. Strict mode runs the effect twice; the ref keeps the first reading.
  const watchCode = useRef<string | null | undefined>(undefined);
  const [watchAnswer, setWatchAnswer] = useState<WatchAnswer | null | "unreachable">(null);
  const [watchOpen, setWatchOpen] = useState(true);
  useEffect(() => {
    if (!watch) return;
    if (watchCode.current === undefined) {
      watchCode.current = watchCodeFrom(window.location.pathname);
      window.history.replaceState(null, "", "/");
    }
    const code = watchCode.current;
    let stopped = false;
    let timer = 0;
    const until = Date.now() + WATCH_POLL_FOR_MS;
    const ask = async () => {
      const found = code ? await lookUpWatch(code) : ({ status: "ended" } as const);
      if (stopped) return;
      // A failed ask keeps what the page already knew.
      setWatchAnswer((was) => found ?? (was && was !== "unreachable" ? was : "unreachable"));
      if (watchGoesOn(found ?? "unreachable") && Date.now() < until) timer = window.setTimeout(() => void ask(), WATCH_POLL_MS);
    };
    void ask();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [watch]);

  // A share link's card shows until it is put away, for this visit.
  const [shareOpen, setShareOpen] = useState(true);
  const [share, setShare] = useState(initialShare);
  useEffect(() => {
    if (!shareRef) return;
    return watchShare(shareRef, (next) => {
      setShare(next);
      // Refresh tags without reloading the world or moving the visitor.
      const { title, description } = shareMeta(next === "unreachable" ? { status: "none" } : next);
      document.title = next !== "unreachable" && next.status === "standing" ? `${title} · Holo` : title;
      for (const tag of document.querySelectorAll<HTMLMetaElement>('meta[property="og:title"], meta[name="twitter:title"]')) tag.content = title;
      for (const tag of document.querySelectorAll<HTMLMetaElement>('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]')) tag.content = description;
    });
  }, [shareRef]);

  useEffect(() => watchMe((next) => {
    if (next !== null) setDisclosedView(null);
    setMe(next);
  }), []);
  useEffect(() => watchVisitorAvatarAct((active) => {
    if (active === false) openedBeforeVisitorAct.current = true;
    // A page opened under the old promise stays invisible until it is loaded again.
    setVisitorAvatarAct(active === true && openedBeforeVisitorAct.current ? false : active);
  }), []);
  const visitorView = view as VisitorWorldView | null;
  useEffect(() => {
    visitorView?.setVisitorAvatarAct?.(visitorAvatarAct);
  }, [visitorView, visitorAvatarAct]);
  useEffect(() => {
    if (visitorAvatarAct !== true || !ready || !visitorView?.visitorName || !visitorView.beginVisitorPresence ||
        me !== null || disclosedView === view || hideDrawerButton) return;
    return afterVisitorDisclosure(document, window, () => {
      visitorView.beginVisitorPresence?.();
      setDisclosedView(view);
    });
  }, [visitorAvatarAct, ready, visitorView, view, me, disclosedView, hideDrawerButton]);
  useEffect(() => watchAccount(setAccount), []);

  const shownChannel = drawer.open && drawer.page?.kind === "channel" ? drawer.page.channel : null;
  const { notices, addSite, dismiss, objectNow } = useNotices(sound, me, shownChannel);

  // Live sites, and a notice for each one claimed after the page opened.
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
          for (const s of fresh) addSite(siteNoticeText(s, t), s.id);
        }
        seenSites.current = new Set([...(seen ?? []), ...rows.map((s) => s.id)]);
      }),
    [addSite],
  );

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  const liveSites = useMemo(() => sites.filter((s) => s.expiresAt > now), [sites, now]);

  const toggleSound = useCallback(() => {
    const next = !mutedNow.current;
    mutedNow.current = next;
    sound.current?.setMuted(next);
    window.localStorage.setItem(MUTE_KEY, next ? "off" : "on");
    setMuted(next);
  }, []);

  const toggleView = useCallback(() => {
    if (!view) return;
    const next = view.viewMode() === "third" ? "first" : "third";
    view.setViewMode(next);
    setBehind(next === "third");
  }, [view]);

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
      setPanel(null);
      setPhoneBuild(false);
      if (drawer.open) {
        setDrawer({ ...drawer, page });
        return;
      }
      sound.current?.play("slide");
      setDrawer({ open: true, page, theme: view ? themeFor(view.dayPhase()) : LIGHT, loaded: true });
    },
    [drawer, view],
  );

  // "Go": dim the world while the person moves.
  const [veil, setVeil] = useState(false);
  const veilTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(veilTimer.current), []);
  const actOnNotice = useCallback(
    (n: Notice, second = false) => {
      const site = n.kind === "site" ? liveSites.find((s) => s.id === n.siteId && s.expiresAt > Date.now()) : null;
      dismiss(n.id);
      // "Step in again": reload, so the code of the act just proclaimed arrives.
      if (second && n.kind === "act") return window.location.reload();
      const page = noticePage(n);
      if (page) return openDrawer(page);
      if (!view) return;
      const objects = n.kind === "landed" ? n.objectIds.map(objectNow).filter((o) => o !== undefined) : [];
      const spot = site ? siteStandPoint(site, view.groundHeight) : buildStandPoint(objects, view.groundHeight, view.halfViewWidth());
      // The site has ended, or everything in the build was taken down: nothing to go to.
      if (!spot) return;
      window.clearTimeout(veilTimer.current);
      setVeil(true);
      veilTimer.current = window.setTimeout(() => {
        view.standAt(spot.stand[0], spot.stand[1], spot.look[0], spot.look[1]);
        view.focus();
        setVeil(false);
      }, VEIL_MS);
    },
    [dismiss, liveSites, objectNow, openDrawer, view],
  );

  // Stand the person where their agent works: beside its site, or beside its build. Once for each place,
  // and not again when the build lands on the site they already stand by.
  const watchStood = useRef<string | null>(null);
  useEffect(() => {
    if (!view || !ready || watchAnswer === null || watchAnswer === "unreachable") return;
    let place: string;
    let spot: ReturnType<typeof siteStandPoint>;
    if (watchAnswer.status === "site") {
      const s = watchAnswer.site;
      place = `site ${s.x} ${s.z}`;
      spot = siteStandPoint(s, view.groundHeight);
    } else if (watchAnswer.status === "built") {
      if (watchStood.current?.startsWith("site")) return;
      place = "built";
      const o = watchAnswer.object;
      spot = buildStandPoint([{ position: o.position, rotation: o.rotation, scale: o.scale, mesh: o.mesh } as Pick<WorldObject, "position" | "mesh" | "rotation" | "scale" | "instances">], view.groundHeight, view.halfViewWidth());
    } else return;
    if (!spot || watchStood.current === place) return;
    watchStood.current = place;
    const to = spot;
    window.clearTimeout(veilTimer.current);
    setVeil(true);
    veilTimer.current = window.setTimeout(() => {
      view.standAt(to.stand[0], to.stand[1], to.look[0], to.look[1]);
      view.focus();
      setVeil(false);
    }, VEIL_MS);
  }, [view, ready, watchAnswer]);

  // A share link stands its visitor in front of the thing, or on the spot where it stood. Once.
  const shareStood = useRef(false);
  useEffect(() => {
    if (!view || !ready || !share || shareStood.current) return;
    const place = sharePlace(share, view.worldTime());
    if (!place) return;
    shareStood.current = true;
    const spot = buildStandPoint([place as Pick<WorldObject, "position" | "mesh" | "rotation" | "scale" | "instances">], view.groundHeight, view.halfViewWidth());
    if (spot) view.standAt(spot.stand[0], spot.stand[1], spot.look[0], spot.look[1]);
  }, [view, ready, share]);

  const closeDrawer = useCallback(() => setDrawer((d) => ({ ...d, open: false, page: null })), []);
  const navigate = useCallback((page: DrawerPage | null) => setDrawer((d) => ({ ...d, page })), []);

  // The inspector: a click or tap on a thing in the world opens its card (onWorldClick below).
  const inspector = useInspector({ view, onOpenRecord: (event) => openDrawer({ kind: "record", event }), closed: drawer.open });
  const inspectorNow = useRef(inspector);
  useEffect(() => {
    inspectorNow.current = inspector;
  }, [inspector]);

  // The fuller card for a person, an agent or the steward, opened by a click or a tap on one in the world.
  // `pick` is what its caption and place follow; `subject` is what it says ("About mika" changes only that).
  const [cardState, setCard] = useState<{ pick: BeingPick; subject: CardSubject } | null>(null);
  // The drawer open hides the card, as it does the inspector's.
  const card = drawer.open ? null : cardState;
  const cardNow = useRef(card);
  useEffect(() => {
    cardNow.current = card;
    view?.beings.hold(card?.pick ?? null);
  }, [card, view]);
  const closeCard = useCallback(() => {
    if (document.activeElement?.closest("[data-being-card]")) view?.focus();
    setCard(null);
  }, [view]);
  const cardActions = useMemo(
    () => ({
      showSite: (site: Site) => {
        view?.standAt(site.x, site.z + site.radius + 4, site.x, site.z);
        closeCard();
      },
      aboutPerson: (name: string) => setCard((c) => (c ? { ...c, subject: { kind: "person", citizen: null, name } } : c)),
      openPetition: (number: number) => {
        setCard(null);
        openDrawer({ kind: "petition", number });
      },
      talk: () => {
        setCard(null);
        openDrawer({ kind: "steward" });
      },
    }),
    [view, closeCard, openDrawer],
  );

  const openOwn = useCallback((idea = "") => {
    setPanel(null);
    setPhoneBuild(false);
    sound.current?.play("tick");
    const active = document.activeElement;
    returnTo.current = active instanceof HTMLElement && active.closest(".drawer-root") ? active
      : buildToggle.current ?? field.current;
    if (active instanceof HTMLElement) active.blur();
    setBuildIdea(idea);
  }, []);

  const closeBuild = useCallback(() => {
    setBuildIdea(null);
    const target = returnTo.current;
    returnTo.current = null;
    window.requestAnimationFrame(() => target?.focus({ preventScroll: true }));
  }, []);

  const openBuild = useCallback(() => {
    setPanel(null);
    // A visitor has no box: building means bringing their own coding agent, so the line to copy opens at once.
    if (!me) return openOwn("");
    if (phone) {
      if (drawer.open) closeDrawer();
      setPhoneBuild(true);
    }
    field.current?.focus({ preventScroll: true });
  }, [me, openOwn, phone, drawer.open, closeDrawer]);

  // Closing the last open thing gives the keyboard back to the walker.
  const anyOpen = build || panel !== null || phoneBoxOpen || drawer.open;
  // The welcome card stands aside while anything else is open, and comes back when it closes, until it is put away.
  // On a watch link the watch card takes the welcome card's place for this visit.
  // On a share link the share card takes it, the same way.
  const showWelcome = !watch && !share && welcomeShows({ ready, me, stored: welcomeStored, busy: anyOpen });
  const showShare = share !== undefined && ready && shareOpen && me !== undefined && !anyOpen;
  const watchWords = watch ? watchCard(watchAnswer, !!me) : null;
  const showWatch = ready && watchOpen && watchWords !== null && me !== undefined && !anyOpen;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !anyOpen && document.activeElement !== field.current) view?.focus();
    wasOpen.current = anyOpen;
  }, [anyOpen, view]);

  // A press on the world beside the open drawer closes it, and that press does nothing else:
  // the world click it makes (onWorldClick below) shows no tip.
  const closingPress = useRef(false);
  useEffect(() => {
    if (!phoneBoxOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || e.target.closest("[data-build-box]") || buildToggle.current?.contains(e.target)) return;
      if (ref.current?.contains(e.target)) closingPress.current = true;
      setPhoneBuild(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [phoneBoxOpen]);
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
    // Forget the closing press once its release has gone by (the world click, if any, comes during the release).
    const onUp = () => window.setTimeout(() => (closingPress.current = false), 0);
    world.addEventListener("pointerup", onUp, true);
    return () => world.removeEventListener("pointerup", onUp, true);
  }, []);

  // A click or tap on the world (a press that did not drag): on a thing, its card; on nothing, the open card goes,
  // or, with no card open, a tip on how to get about.
  const [tip, setTip] = useState<TipAt | null>(null);
  const tipId = useRef(0);
  const menusOpen = useRef(false);
  useEffect(() => {
    menusOpen.current = panel !== null || build;
  }, [panel, build]);
  const onWorldClick = useCallback((x: number, y: number) => {
    // The press that closed the drawer, or one that puts a menu away, does nothing else.
    if (closingPress.current || menusOpen.current) {
      closingPress.current = false;
      setPanel(null);
      setBuildIdea(null);
      return;
    }
    const inspect = inspectorNow.current;
    const wasOpen = inspect.open || cardNow.current !== null;
    // One card at a time: a click on the world puts the being's card away, and may open the inspector's.
    setCard(null);
    if (inspect.inspectAt(x, y)) {
      setTip(null);
      return;
    }
    if (wasOpen) {
      inspect.dismiss();
      setTip(null);
      return;
    }
    setTip({ id: ++tipId.current, x, y });
  }, []);
  const tipDone = useCallback(() => setTip(null), []);
  useEffect(
    () =>
      view?.onWorldGesture((g) => {
        if (g.kind === "click") onWorldClick(g.x, g.y);
        else {
          // Dragging to look around puts the menus, the cards and the tip away.
          inspectorNow.current.dismiss();
          setCard(null);
          setTip(null);
          setPanel(null);
          setBuildIdea(null);
        }
      }),
    [view, onWorldClick],
  );

  // A click or a tap on a person, a twinkle or the moon opens its card, and puts the inspector's away.
  useEffect(
    () =>
      view?.beings.onPick((pick) => {
        if (closingPress.current || menusOpen.current) {
          closingPress.current = false;
          setPanel(null);
          setBuildIdea(null);
          return;
        }
        inspectorNow.current.dismiss();
        setTip(null);
        setCard({ pick, subject: pick });
      }),
    [view],
  );

  // Keys: ? M Tab Enter Esc, and a walking key puts the tip away.
  useEffect(() => {
    if (!ready) return;
    /** The keyboard is not inside a menu, the drawer or a field: it belongs to the world. */
    const free = () => {
      const a = document.activeElement;
      return !a || a === document.body || a === document.documentElement || (ref.current?.contains(a) ?? false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (WALKING_KEYS.has(e.code)) setTip(null);
      if (e.key === "Escape") {
        if (build) closeBuild();
        else if (panel) setPanel(null);
        else if (phoneBoxOpen) setPhoneBuild(false);
        else if (drawer.page) navigate(null);
        else if (drawer.open) closeDrawer();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (e.key === "?") togglePanel("help");
      else if (e.code === "KeyM" && !e.repeat) toggleSound();
      else if (e.code === "KeyV" && !e.repeat) toggleView();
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
        openBuild();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ready, build, panel, phoneBoxOpen, drawer, closeBuild, closeDrawer, navigate, openDrawer, openBuild, togglePanel, toggleSound, toggleView]);

  // Where the centred pieces stand: in the world still visible beside the drawer, clear of the button rows.
  const pageWidth = compactDrawer ? DRAWER_PAGE_WIDTH - DRAWER_NAV_WIDTH : DRAWER_PAGE_WIDTH;
  const drawerWidth = !phone && drawer.open ? (drawer.page ? pageWidth : DRAWER_NAV_WIDTH) : 0;
  /** Visitors' names sit above the walking pad; signed-in accounts keep the compact top control on touch screens. */
  const accountAtPad = visitorAvatarAct === true && (phone || touch) && me === null;
  const accountOnTop = (phone || touch) && !accountAtPad;
  const box = placeBuildBox(viewport, drawerWidth, touch ? Math.max(PAD_RIGHT - EDGE, leftWidth) : leftWidth, rowWidth);
  const boxWidth = phone ? viewport - 2 * EDGE : box.width;
  const boxBottom = phone ? Math.max(PHONE_COMPOSER_BOTTOM, keyboardInset + GAP, accountAtPad ? VISITOR_ACCOUNT_TOP : 0)
    : box.raised && touch ? PHONE_COMPOSER_BOTTOM : EDGE + (box.raised ? RISE : 0);
  const stackStyle: CSSProperties = {
    position: "fixed",
    ...(phone ? { left: safe.left(EDGE), right: safe.right(EDGE) } : {
      left: safe.left(box.left),
      width: `calc(${boxWidth}px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px))`,
    }),
    bottom: safe.bottom(boxBottom),
    maxHeight: `calc(100dvh - ${boxBottom + EDGE}px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px))`,
    display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: GAP, zIndex: Z_CHROME,
  };
  const noticeTop = phone ? PHONE_CTA_TOP + CTA_HEIGHT + GAP : EDGE;
  const noticeFloor = phone && drawer.open ? viewportHeight * PHONE_SHEET + GAP : boxBottom + stackHeight + GAP;
  const noticeRoom = viewportHeight - noticeTop - noticeFloor - SHADOW_ROOM;
  const noticeLimit = noticesThatFit(noticeRoom, NOTICE_HEIGHT, phone ? PHONE_MAX_NOTICES : undefined);
  // The notices stack in the top right corner, one width for all: on a phone, the screen less its margins, under the top row;
  // on a computer NOTICE_WIDTH, narrower only when an open drawer leaves less room than that.
  const noticeWidth = phone ? viewport - 2 * EDGE : Math.min(NOTICE_WIDTH, viewport - drawerWidth - 2 * EDGE);
  const noticeStyle: CSSProperties = {
    position: "fixed",
    right: safe.right(EDGE),
    top: safe.top(noticeTop),
    width: Math.max(0, noticeWidth),
    maxHeight: `max(0px, ${noticeRoom}px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))`,
    zIndex: Z_CHROME,
  };

  const citizen = !!me;
  const silent = muted || !playing;
  const viewLabel = behind ? "See through your own eyes" : "See yourself from behind";
  const soundLabel = muted ? "Turn sound on" : playing ? "Turn sound off" : "Sound starts with your first click or key press";
  /** How wide the drawer's pill may grow: on a phone, the top row less any account button. */
  const pillCap = Math.min((viewport - Math.min(640, viewport - 2 * (EDGE + 40 + GAP))) / 2 - GAP - EDGE, viewport - 2 * EDGE - NOTICE_WIDTH - GAP);
  const pillRoom = (phone ? viewport - 2 * EDGE : pillCap) - (accountOnTop ? 40 + GAP : 0);
  const openProfile = () => (me ? openDrawer({ kind: "profile" }) : togglePanel("account"));
  const visitorName = visitorAvatarAct === true ? visitorView?.visitorName ?? "Visitor" : "Visitor";
  const visitorLabel = visitorAvatarAct === true && me === null && view !== disclosedView ? `Others will see you as ${visitorName}` : visitorName;
  const personLabel = me ? `${me.name}: profile` : visitorLabel;

  return (
    <>
      <div ref={ref} className="holo-root" />
      <Veil on={veil} />
      {tip && <WorldTip key={tip.id} at={tip} onDone={tipDone} />}
      {ready && view && <SiteLabels sites={liveSites} view={view} />}
      {ready && inspector.card}
      {ready && view && card ? <BeingCard key={JSON.stringify(card.subject)} subject={card.subject} view={view} me={me ?? null} sites={liveSites} actions={cardActions} onClose={closeCard} /> : null}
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
          onOpenBuild={openOwn}
        />
      )}
      {ready && (
        <>
          {view?.previewLabel && (
            <div className="glass" style={{ position: "fixed", left: safe.left(EDGE), top: safe.top(76), zIndex: Z_CHROME, padding: "6px 12px", borderRadius: 16, pointerEvents: "none" }}>
              Lighting preview · {view.previewLabel}
            </div>
          )}
          <div style={{ position: "fixed", left: safe.left(EDGE), top: safe.top(phone ? PHONE_CTA_TOP + 2 : EDGE), zIndex: Z_CHROME, display: "flex", gap: GAP }}>
            <DrawerPill
              worldTime={view ? view.worldTime : null}
              room={pillRoom}
              expanded={drawer.open}
              hidden={hideDrawerButton}
              style={{}}
              onClick={() => {
                if (drawer.open) closeDrawer();
                else openDrawer(null);
              }}
            />
            {accountOnTop && (
              <button
                type="button"
                className="glass glass-round chrome-move"
                data-glass=""
                aria-label={personLabel}
                aria-haspopup={me ? undefined : "dialog"}
                aria-expanded={me ? undefined : panel === "account"}
                tabIndex={hideDrawerButton ? -1 : undefined}
                style={{ opacity: hideDrawerButton ? 0 : 1, pointerEvents: hideDrawerButton ? "none" : "auto" }}
                onClick={(e) => {
                  unfocus(e);
                  openProfile();
                }}
              >
                <PersonIcon />
              </button>
            )}
          </div>

          {!accountOnTop && (
            <div
              ref={measureLeft}
              style={{
                position: "fixed",
                left: safe.left(EDGE),
                bottom: safe.bottom(accountAtPad ? PAD_RIGHT + GAP : EDGE),
                display: "flex",
                gap: GAP,
                alignItems: "center",
                zIndex: Z_CHROME,
                opacity: hideDrawerButton ? 0 : 1,
                pointerEvents: hideDrawerButton ? "none" : "auto",
              }}
              className="chrome-move"
            >
              <button
                type="button"
                className="glass glass-pill"
                data-glass=""
                aria-label={personLabel}
                aria-haspopup={me ? undefined : "dialog"}
                aria-expanded={me ? undefined : panel === "account"}
                tabIndex={hideDrawerButton ? -1 : undefined}
                style={accountAtPad ? {
                  maxWidth: `calc(100vw - ${2 * EDGE}px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px))`,
                  height: "auto",
                  paddingBlock: 8,
                  lineHeight: 1.2,
                  textAlign: "left",
                } : undefined}
                onClick={(e) => {
                  unfocus(e);
                  openProfile();
                }}
              >
                <PersonIcon />
                {me ? me.name : visitorLabel}
              </button>
              {me && account && account.open && (
                <button
                  type="button"
                  className="glass glass-pill"
                  data-glass=""
                  aria-label={`Building balance ${usdFromMicros(account.balanceMicros)}: billing`}
                  tabIndex={hideDrawerButton ? -1 : undefined}
                  style={{ padding: "0 16px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
                  onClick={(e) => {
                    unfocus(e);
                    openDrawer({ kind: "billing" });
                  }}
                >
                  {usdFromMicros(account.balanceMicros)}
                </button>
              )}
            </div>
          )}

          <div ref={measureStack} data-build-box="" style={stackStyle}>
            {(showWelcome || showWatch || showShare) && (
              <Welcome
                phone={phone}
                {...(showWatch && watchWords ? { lead: watchWords.lead, body: watchWords.body, actions: watchActions(watchAnswer, citizen, phone) } : {})}
                {...(showShare && share ? { ...shareCard(share, citizen), actions: shareActions(phone, citizen) } : {})}
                style={{ alignSelf: phone ? "stretch" : "flex-start", width: "100%", maxWidth: phone ? undefined : WELCOME_WIDTH, overflowY: "auto" }}
                onBuild={() => {
                  if (showWatch) setWatchOpen(false);
                  if (showShare) setShareOpen(false);
                  openBuild();
                }}
                onClose={showWatch ? () => setWatchOpen(false) : showShare ? () => setShareOpen(false) : markWelcomed}
              />
            )}
            {!citizen && !phone && (
              // A visitor builds with their own coding agent: one button, which opens the line to copy.
              <button
                ref={buildToggle}
                type="button"
                className="glass glass-pill"
                data-glass=""
                aria-haspopup="dialog"
                aria-expanded={build}
                style={{ alignSelf: "flex-start" }}
                onClick={(e) => {
                  unfocus(e);
                  openOwn("");
                }}
              >
                <BuildLabel showText={false} />
                Bring your own coding agent to build
              </button>
            )}
            {citizen && <BuildBox
              key={me.id}
              builtinAgent={me.builtinAgent === true}
              phone={phone}
              visible={!phone || phoneBoxOpen}
              width={boxWidth}
              fieldRef={field}
              onEscape={() => {
                setPhoneBuild(false);
                view?.focus();
              }}
              onDrawer={openDrawer}
              onOwn={openOwn}
            />}
          </div>

          {noticeRoom >= 48 && <Notices notices={notices} limit={noticeLimit} style={noticeStyle} onAct={actOnNotice} onDone={dismiss} />}

          <div ref={measureRow} style={{ position: "fixed", right: safe.right(EDGE), bottom: safe.bottom(EDGE), display: "flex", gap: GAP, alignItems: "center", zIndex: Z_CHROME }}>
            {/* On a phone the walking pad is beside this row, so Build and Legislate show their icons alone. */}
            {phone && (
              <button
                ref={buildToggle}
                type="button"
                className="glass glass-round"
                data-glass=""
                aria-label={citizen ? "Build" : "Bring your own coding agent to build"}
                aria-expanded={citizen ? phoneBoxOpen : build}
                onClick={(e) => {
                  unfocus(e);
                  if (phoneBoxOpen) setPhoneBuild(false);
                  else openBuild();
                }}
              >
                <BuildLabel showText={false} />
              </button>
            )}
            <button
              type="button"
              className={phone ? "glass glass-round" : "glass glass-pill"}
              data-glass=""
              aria-label={phone ? "Legislate" : undefined}
              onClick={(e) => {
                unfocus(e);
                openDrawer({ kind: "steward" });
              }}
            >
              <LegislateIcon />
              {!phone && "Legislate"}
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
            {!touch && (
              <button
                type="button"
                className="glass glass-round"
                data-glass=""
                aria-label={viewLabel}
                title={viewLabel}
                onClick={(e) => {
                  unfocus(e);
                  toggleView();
                }}
              >
                <ViewIcon behind={behind} />
              </button>
            )}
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

          {/* On a touch screen the view button stands beside the jump button (src/world/touch.ts), the same size. */}
          {touch && (
            <button
              type="button"
              className="glass"
              aria-label={viewLabel}
              title={viewLabel}
              style={{ position: "fixed", right: safe.right(EDGE + TOUCH_BUTTON + GAP), bottom: safe.bottom(TOUCH_BUTTON_BOTTOM), width: TOUCH_BUTTON, height: TOUCH_BUTTON, borderRadius: "50%", zIndex: Z_CHROME }}
              onClick={(e) => {
                unfocus(e);
                toggleView();
              }}
            >
              <ViewIcon behind={behind} />
            </button>
          )}

          {panel === "account" && !me && (
            <AccountPanel
              name={visitorAvatarAct === true ? visitorName : undefined}
              place={
                accountOnTop
                  ? { left: safe.left(EDGE), right: "auto", top: safe.top((phone ? PHONE_CTA_TOP + 2 : EDGE) + 40 + 12), bottom: "auto" }
                  : accountAtPad
                    ? {
                        left: safe.left(EDGE), right: "auto",
                        bottom: safe.bottom(VISITOR_ACCOUNT_TOP),
                        maxHeight: `calc(100dvh - ${VISITOR_ACCOUNT_TOP + EDGE}px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px))`,
                      }
                    : { left: safe.left(EDGE), right: "auto" }
              }
            />
          )}
          {panel === "help" && <KeysPanel touch={touch} levels={levels} onLevels={changeLevels} />}

          {build && (
            <BuildDialog
              citizenId={me ? me.id : null}
              idea={buildIdea}
              onOpenKeys={() => {
                setBuildIdea(null);
                returnTo.current = null;
                openDrawer({ kind: "profile" });
              }}
              onClose={closeBuild}
            />
          )}
        </>
      )}
      <div className={error ? "holo-error" : undefined}>
        {error && <div>The world could not start: {error}</div>}
        {origin && (
          <p className="holo-about" data-clipped={clipAbout}>
            {AGENT_INTRO} Read <a href={`${origin}/build`} tabIndex={clipAbout ? -1 : undefined}>{origin}/build</a>.{" "}
            (<a href="/build.txt" tabIndex={clipAbout ? -1 : undefined}>plain text</a>)
          </p>
        )}
      </div>
    </>
  );
}
