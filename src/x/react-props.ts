import {
  extractRelationships,
  normalizeHandle,
  type RelationshipRecord,
  relationshipFromUser,
} from "../core/relationships.js";

/** How far up the React fiber tree to look for the `tweet` prop (seen at ~13 in Nov 2026). */
const MAX_FIBER_HOPS = 40;
/** A tweet prop holds the author, plus quoted/retweeted tweets and their authors. */
const MAX_PROP_DEPTH = 4;

type Data = Record<string, unknown>;
type RecordSource = { get(id: string): Data | null | undefined };
type Context = {
  memoizedValue?: { environment?: { getStore?: () => { getSource?: () => RecordSource } } };
  next?: Context | null;
};
type Fiber = {
  memoizedProps?: unknown;
  dependencies?: { firstContext?: Context | null };
  return?: Fiber | null;
};

function relaySource(fiber: Fiber | null): RecordSource | undefined {
  for (let hops = 0; fiber && hops < MAX_FIBER_HOPS; hops++, fiber = fiber.return ?? null) {
    for (let context = fiber.dependencies?.firstContext; context; context = context.next) {
      const source = context.memoizedValue?.environment?.getStore?.()?.getSource?.();
      if (source && typeof source.get === "function") return source;
    }
  }
  return undefined;
}

function linked(source: RecordSource, ref: unknown): Data | null | undefined {
  if (typeof ref === "object" && ref !== null && "__ref" in ref && typeof ref.__ref === "string") {
    return source.get(ref.__ref);
  }
}

/** Both a tweet's core and the signed-in viewer point to a User through user_results. */
function linkedUser(source: RecordSource, parent: Data | null | undefined) {
  return linked(source, linked(source, parent?.user_results)?.result);
}

export function viewerHandleFromRelay(article: Element): string | null {
  const source = relaySource(fiberOf(article));
  if (!source) return null;
  const root = source.get("client:root");
  for (const key of Object.keys(root ?? {})) {
    if (key !== "viewer_v2" && !key.startsWith("viewer_v2(")) continue;
    const viewer = linkedUser(source, linked(source, root?.[key]));
    const handle = linked(source, viewer?.core)?.screen_name;
    if (typeof handle === "string") return normalizeHandle(handle);
  }
  return null;
}

/**
 * Fallback source: reads the relationship straight from the React props X
 * attached to a rendered tweet. Covers tweets whose API response we missed.
 */
export function relationshipsFromReact(article: Element): RelationshipRecord[] {
  const first = fiberOf(article);
  let fiber = first;
  for (let hops = 0; fiber && hops < MAX_FIBER_HOPS; hops++) {
    const props = fiber.memoizedProps;
    if (typeof props === "object" && props !== null && "tweet" in props) {
      const { tweet } = props as { tweet: unknown };
      if (typeof tweet === "object" && tweet !== null) {
        if ("__id" in tweet && typeof tweet.__id === "string") {
          // Relay fragment props only carry pointers. Read this post's author
          // from the existing store, without traversing unrelated records.
          const source = relaySource(first);
          if (!source) return [];
          const post = source.get(tweet.__id);
          const author = linkedUser(source, linked(source, post?.core));
          if (!author) return [];
          const record = relationshipFromUser({
            rest_id: author.rest_id,
            core: linked(source, author.core),
            relationship_perspectives: linked(source, author.relationship_perspectives),
          });
          return record ? [record] : [];
        }
        return extractRelationships(tweet, MAX_PROP_DEPTH);
      }
    }
    fiber = fiber.return ?? null;
  }
  return [];
}

function fiberOf(element: Element): Fiber | null {
  const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
  if (!key) {
    return null;
  }
  const fiber = (element as unknown as Record<string, unknown>)[key];
  return typeof fiber === "object" && fiber !== null ? (fiber as Fiber) : null;
}
