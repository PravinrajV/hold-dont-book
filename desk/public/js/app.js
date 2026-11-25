// The desk page. It renders its places from the same data its read action returns.
import { PLACES } from "./desk-data.js";

if (typeof document !== "undefined" && document.querySelector("#places")) {
  const list = document.querySelector("#places");
  for (const place of PLACES) {
    const card = document.createElement("article");
    card.className = `place${place.agentic ? " agentic" : ""}`;
    const h = document.createElement("h3");
    h.textContent = place.name;
    const kind = document.createElement("p");
    kind.className = "kind";
    kind.textContent = place.agentic ? `${place.kind} · agent site` : place.kind;
    const p = document.createElement("p");
    p.textContent = place.what;
    card.append(h, kind, p);
    if (place.link) {
      const a = document.createElement("a");
      a.href = place.link;
      a.textContent = "Open its own site";
      card.append(a);
    }
    list.append(card);
  }
}
