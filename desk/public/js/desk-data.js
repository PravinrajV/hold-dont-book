// The desk's own page facts. Every place here is fictional, like the town.
import { SHOP_ORIGIN } from "./origins.js";

export const PLACES = [
  { id: "cobble_chain", name: "Cobble & Chain Bike Repair", kind: "Bike repair", agentic: true, link: `${SHOP_ORIGIN}/`, what: "Its own agents answer about repairs, prices and open times, and can send the owner a hold request after you agree." },
  { id: "public_library", name: "Alder Bend Public Library (reading room)", kind: "Public library", agentic: false, link: null, what: "Open Tuesday to Saturday. No agent site yet, so this desk can't ask it anything." },
  { id: "farmers_market", name: "Mill Race Farmers Market", kind: "Market", agentic: false, link: null, what: "Saturdays in the warmer months. No agent site yet." },
];

export const DESK_FACTS = {
  about: "Alder Bend Neighbor Desk is a demo helper site on its own origin. It can load another site's published agents into your browser after you agree, and it never books anything.",
  howItAsks: "When it asks Cobble & Chain, a card shows you the request first. Cobble & Chain's own agents then run here in your browser, on this desk's model. If you send a hold request, Cobble & Chain opens its own window for your name and contact, so this desk never sees them.",
};
