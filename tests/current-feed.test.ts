import { afterEach, expect, it } from "vitest";
import { type Decorator, installDecorator } from "../src/content/decorator.js";
import { RelationshipStore } from "../src/core/store.js";
import { relationshipsFromReact } from "../src/x/react-props.js";

let decorator: Decorator | undefined;
afterEach(() => {
  decorator?.teardown();
  document.body.replaceChildren();
});

// Current X post headers include an avatar link, a name with sibling badges,
// a separate handle link, and a timestamp. Quotes have their own article.
function post(handle: string) {
  const article = document.createElement("article");
  article.innerHTML = `<div class="x-middot-group">
    <div><div><a href="/${handle}"><img alt="@${handle}"></a></div>
      <div><span class="display-name"><a href="/${handle}"><div>Example</div></a><button>Verified</button></span>
        <span><a href="/${handle}"><span>@${handle}</span></a></span></div></div>
    <span><a href="/${handle}/status/1">1h</a></span></div>`;
  return article;
}

it("labels current headers after the name and verification mark, including nested quotes", () => {
  const outer = post("ExampleAuthor");
  const quote = post("ExampleQuote");
  outer.append(quote);
  document.body.append(outer);
  const store = new RelationshipStore();
  store.upsertMany([
    { handle: "exampleauthor", following: true, followedBy: true },
    { handle: "examplequote", following: false, followedBy: false },
  ]);
  decorator = installDecorator({ document, store });
  decorator.scan();
  decorator.scan();
  const badges = [...outer.querySelectorAll("[data-nod-badge]")];
  expect(badges.map((e) => e.textContent)).toEqual(["Mutual", "Doesn't follow you"]);
  expect(badges.every((e) => e.previousElementSibling?.textContent === "Verified")).toBe(true);
});

it("resolves the rendered tweet's Relay references when the network response was missed", () => {
  const article = post("Sample");
  document.body.append(article);
  const records = new Map<string, object>([
    ["tweet:1", { core: { __ref: "tweet-core" } }],
    ["tweet-core", { user_results: { __ref: "results" } }],
    ["results", { result: { __ref: "user:2" } }],
    [
      "user:2",
      {
        rest_id: "2",
        core: { __ref: "user-core" },
        relationship_perspectives: { __ref: "relationship" },
      },
    ],
    ["user-core", { screen_name: "Sample" }],
    ["relationship", { followed_by: true, following: false }],
  ]);
  const environment = { getStore: () => ({ getSource: () => records }) };
  records.delete("relationship");
  Object.assign(article, {
    __reactFiber$test: {
      memoizedProps: { tweet: { __id: "tweet:1", __fragments: {} } },
      return: { dependencies: { firstContext: { memoizedValue: { environment } } } },
    },
  });
  decorator = installDecorator({
    document,
    store: new RelationshipStore(),
    readReact: relationshipsFromReact,
  });
  decorator.scan();
  expect(article.querySelector("[data-nod-badge]")).toBeNull();
  records.set("relationship", { followed_by: true, following: false });
  decorator.scan();
  expect(article.querySelector("[data-nod-badge]")?.textContent).toBe("Follows you");
  // On narrow layouts there may be no profile navigation link. The Relay
  // viewer can arrive after the author was already cached and decorated.
  records.set("client:root", { "viewer_v2(context:1)": { __ref: "viewer" } });
  records.set("viewer", { user_results: { __ref: "results" } });
  decorator.scan();
  expect(article.querySelector("[data-nod-badge]")).toBeNull();
});

it("removes the badge when a recycled row stops being a post header", () => {
  const article = post("sample");
  document.body.append(article);
  const store = new RelationshipStore();
  store.upsertMany([{ handle: "sample", following: true, followedBy: true }]);
  decorator = installDecorator({ document, store });
  decorator.scan();
  expect(article.querySelector("[data-nod-badge]")).not.toBeNull();
  article.querySelector('a[href*="/status/"]')?.remove();
  decorator.scan();
  expect(article.querySelector("[data-nod-badge]")).toBeNull();
});

it("does not refill the cache from a previous viewer's rendered posts", () => {
  document.body.innerHTML = '<nav><a aria-label="Profile" href="/first"></a></nav>';
  const article = post("sample");
  document.body.append(article);
  const store = new RelationshipStore();
  decorator = installDecorator({
    document,
    store,
    readReact: () => [{ handle: "sample", following: true, followedBy: true }],
  });
  decorator.scan();
  expect(article.querySelector("[data-nod-badge]")?.textContent).toBe("Mutual");
  document.querySelector("nav a")?.setAttribute("href", "/second");
  decorator.scan();
  decorator.scan();
  expect(article.querySelector("[data-nod-badge]")).toBeNull();
  expect(store.size).toBe(0);
});
