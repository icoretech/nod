import type { RelationshipRecord } from "../core/relationships.js";
import type { RelationshipStore } from "../core/store.js";
import { BADGE_ATTR, BADGE_HANDLE_ATTR, badgeCopy, badgeKind, createBadge } from "../ui/badge.js";
import { themeOf } from "../ui/theme.js";
import { badgeSlot, handleOf, SELECTORS } from "../x/selectors.js";
import { createViewer } from "../x/viewer.js";

/** Set on <html> so content.css can switch the badge palette for X's dark themes. */
export const THEME_ATTR = "data-nod-theme";

export type DecoratorOptions = {
  document: Document;
  store: RelationshipStore;
  viewer?: ReturnType<typeof createViewer>;
  /** Optional fallback that reads relationships from a rendered tweet. */
  readReact?: (article: Element) => RelationshipRecord[];
};

export type Decorator = {
  /** Synchronously badges everything currently on the page. */
  scan(): void;
  teardown(): void;
};

/**
 * Keeps a relationship badge (mutual / follows you / doesn't follow you) next to
 * every tweet author's name. Idempotent:
 * re-scanning an already correct page touches nothing, so our own insertions
 * cannot feed the MutationObserver in a loop.
 */
export function installDecorator({
  document: doc,
  store,
  readReact,
  viewer = createViewer(doc, () => store.clear()),
}: DecoratorOptions): Decorator {
  const win = doc.defaultView;
  const renderedFor = new WeakMap<Element, string>();
  let pending = false;
  let stopped = false;

  const syncTheme = (): void => {
    const background = doc.body && win ? win.getComputedStyle(doc.body).backgroundColor : "";
    const theme = themeOf(background);
    if (doc.documentElement.getAttribute(THEME_ATTR) !== theme) {
      doc.documentElement.setAttribute(THEME_ATTR, theme);
    }
  };

  const scan = (): void => {
    if (stopped) return;
    syncTheme();
    const viewerHandle = viewer.currentHandle();
    for (const badge of doc.querySelectorAll(`[${BADGE_ATTR}]`)) {
      if (!badge.closest(SELECTORS.userName)) badge.remove();
    }
    for (const userName of doc.querySelectorAll(SELECTORS.userName)) {
      decorate(userName, viewerHandle);
    }
  };

  const schedule = (): void => {
    if (pending) {
      return;
    }
    pending = true;
    const run = (): void => {
      pending = false;
      scan();
    };
    if (win?.requestAnimationFrame) {
      win.requestAnimationFrame(run);
    } else {
      setTimeout(run, 16);
    }
  };

  const decorate = (userName: Element, viewer: string | null): void => {
    const handle = handleOf(userName);
    // A previous account's posts can still be mounted after the profile link switches.
    const article = readReact && userName.closest(SELECTORS.tweet);
    if (article && viewer && !renderedFor.has(article)) renderedFor.set(article, viewer);
    const existing = userName.querySelector<HTMLElement>(`[${BADGE_ATTR}]`);
    if (handle && handle === viewer) {
      existing?.remove();
      return;
    }
    let relationship = handle ? store.get(handle) : undefined;

    if (
      handle &&
      !relationship &&
      readReact &&
      article &&
      (!viewer || renderedFor.get(article) === viewer)
    ) {
      // A quote can have older props than a network update for another author.
      const author = readReact(article).find((record) => record.handle === handle);
      if (author) {
        store.upsertMany([author]);
        relationship = author;
      }
    }

    const kind = badgeKind(relationship);
    const lang = doc.documentElement.lang || "en";
    if (
      existing &&
      kind &&
      existing.getAttribute(BADGE_ATTR) === kind &&
      existing.getAttribute(BADGE_HANDLE_ATTR) === handle &&
      existing.title === badgeCopy(kind, lang).title
    ) {
      return;
    }
    existing?.remove();
    if (!kind || !handle) {
      return;
    }

    const badge = createBadge(doc, kind, handle, lang);
    const { parent, before } = badgeSlot(userName);
    parent.insertBefore(badge, before);
  };

  const observer = new MutationObserver(schedule);
  observer.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributeFilter: ["href", "lang"],
  });
  if (doc.body) observer.observe(doc.body, { attributeFilter: ["style", "class"] });
  const unsubscribe = store.subscribe(schedule);
  schedule();

  return {
    scan,
    teardown() {
      stopped = true;
      observer.disconnect();
      unsubscribe();
      for (const badge of doc.querySelectorAll(`[${BADGE_ATTR}]`)) {
        badge.remove();
      }
      doc.documentElement.removeAttribute(THEME_ATTR);
    },
  };
}
