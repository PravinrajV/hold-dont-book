// Creates the page's one shop object. The page's own buttons, site-actions.js and site.js
// all use App.page, so the assistant and the manual page follow one set of rules.
import { ShopModel } from "./shop-model.js";

export class App {
  static page = new ShopModel({
    storage: typeof sessionStorage !== "undefined" ? sessionStorage : undefined,
  });
}

if (typeof document !== "undefined" && document.querySelector("#shop-app")) {
  const { ShopView } = await import("./shop-view.js");
  new ShopView(App.page, document).start();
}
