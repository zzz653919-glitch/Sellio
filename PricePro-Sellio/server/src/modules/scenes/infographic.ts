/**
 * Detailed marketplace infographic sets — a multi-card product presentation (main card, materials and
 * construction, technical specifications, components and details, features and benefits, real-life use).
 *
 * The pipeline (routes.ts runs it):
 *  1. the product analysis and the seller's / verified data already exist (productSpec.ts: the merged view);
 *  2. PLAN — the vision model, as creative director and infographic designer, decides which cards are useful
 *     for THIS product and designs each one: its job, title, palette, font, the camera shot and background of
 *     its picture, the components to point at, the facts on it, close-ups and measurement lines. It may only
 *     cite facts by their id from the merged view: every value printed on a card comes from the data, never
 *     from the AI's imagination (cleanPlan);
 *  3. IMAGES — one image-generation request per card, with fixed product-identity rules and NO text drawn;
 *  4. LOCATE — once the pictures are ready, the vision model finds, in each generated picture, the product's
 *     box and every component a label points at, so connector lines end on the right part (cleanLocate);
 *  5. the browser assembles editable cards (vector text, lines, panels, close-ups) that the seller reviews,
 *     edits in the card editor, saves to My Projects and downloads.
 */
import { CARD_ICONS } from "../cards/routes.js";
import { colourName, type MarketSpec } from "../../services/marketplaceSpecs.js";
import { newId, nowIso } from "../../lib/util.js";
import { imageFacts, type ProductDetailsView, type ViewField } from "./productSpec.js";

export const INFO_CARD_TYPES = ["hero", "materials", "specs", "components", "features", "usage"] as const;
export type InfoCardType = (typeof INFO_CARD_TYPES)[number];
/** Where a value on a card comes from (unknown values never reach a card). */
export type InfoSource = "ai" | "seller" | "verified";
/** x, y, width, height as fractions of the picture. */
export type Box = [number, number, number, number];
export type InfoFact = { id: string; label: string; value: string; source: InfoSource };
export type Callout = {
  id: string;
  /** The component in the picture, in English (for locating it). */
  target: string;
  label: string;
  /** A short explanation: the fact's value when it cites one, otherwise what the part visibly is or does. */
  detail: string;
  factId?: string;
  source: InfoSource;
  /** Found in the generated picture (fractions); null = not found, so no connector is drawn. */
  point?: { x: number; y: number } | null;
  box?: Box | null;
};
export type Closeup = { id: string; target: string; label: string; box?: Box | null };
export type Measure = InfoFact & { axis: "width" | "height" | "depth" };
export type InfoCard = {
  id: string; type: InfoCardType;
  title: string; subtitle: string; why: string;
  palette: { background: string; accent: string; text: string; panel: string };
  font: string;
  /** Where the product sits: the text and labels use the other side. */
  side: "left" | "right" | "center";
  /** For the image model (English). */
  background: string; shot: string; scenario: string;
  person: boolean;
  callouts: Callout[];
  /** Specification rows / selling points — facts cited from the data. */
  facts: InfoFact[];
  features: { title: string; text: string; icon: string; source: InfoSource; factId?: string }[];
  captions: string[];
  closeups: Closeup[];
  measures: Measure[];
  /** An illustration of documented internal structure — never presented as a photo. */
  conceptual: boolean;
  generationId?: string;
  /** The product in the generated picture (fractions), after locating. */
  productBox?: Box | null;
  located?: boolean;
  /** The saved, editable card in the card editor (My Projects). */
  savedCardId?: string;
  createdAt: string;
};
export type Infographic = {
  id: string; createdAt: string; updatedAt: string;
  platform: string; ratio: MarketSpec["ratio"]; size: { w: number; h: number }; quality: "low" | "medium" | "high";
  cards: InfoCard[];
  /** Card types the AI decided not to make, and why. */
  skipped: { type: InfoCardType; reason: string }[];
  /** Components the AI wanted to show inside the product although nothing documents them (left out). */
  hiddenInternal?: string[];
  /** The saved card set in My Projects. */
  groupId?: string;
  locateError?: string;
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, fallback: string) => (typeof v === "string" && HEX.test(v.trim()) ? v.trim().toUpperCase() : fallback);
const DIGIT = /\d/;
const ICONS = new Set<string>(CARD_ICONS);
/** Parts hidden inside a product: shown only when the seller or verified data documents them. */
const INTERNAL = /\b(inside|internal|interior structure|inner (frame|spring|springs|mechanism|filling|core|structure|layer|board|circuit)|cut-?away|cross[- ]section|x-ray|exploded|circuit board|pcb|battery cell|spring unit|filling|padding inside)\b|ichki|внутр/i;
const MEASURE_KEY = /(^|_)(width|height|length|depth|diameter|thickness|dimensions?|kenglik|balandlik|uzunlik|chuqurlik|ширина|высота|длина|глубина)(_|$)/i;
const fontsOf = async () => (await import("./routes.js")).CARD_FONTS as readonly string[];

const TYPE_JOB: Record<InfoCardType, string> = {
  hero: "main product presentation: the product large and premium, name, main selling points and price when known",
  materials: "materials and construction: material composition, surface and finish, how it is made and assembled, with labels connected to the parts",
  specs: "technical specifications: dimensions, weight, capacity, parameters, compatibility — a clear specification panel and measurement lines",
  components: "components and details: close-ups of the important parts, each part named with its function",
  features: "features and benefits: the main advantages and capabilities as icon tiles with short explanations",
  usage: "real-life use: how the product is used, in a realistic setting or operating state",
};

/** The facts a card may cite: known (seller, verified, or seen / printed — never a guess). */
export function usableFacts(view: ProductDetailsView) {
  return view.sections.flatMap((s) => s.fields).filter((f) => f.value && f.sure && f.source !== "unknown");
}
const toSource = (f: ViewField): InfoSource => (f.source === "seller" ? "seller" : f.source === "verified" ? "verified" : "ai");
const asFact = (f: ViewField): InfoFact => ({ id: f.id, label: f.label, value: f.value, source: toSource(f) });

/** The design request for the vision model (system prompt). */
export async function planSystem(langName: string, spec: MarketSpec, max: number) {
  const fonts = await fontsOf();
  return `You are the creative director, product photographer, technical illustrator and infographic designer of a premium marketplace studio.
Design a DETAILED INFOGRAPHIC CARD SET for the product in the photo, for a ${spec.label} listing (format ${spec.ratio}). It must explain the product visually, like the best professional marketplace infographics: large high-quality product pictures, different useful angles, labels connected by thin lines to exact components, specification panels, material and construction explanations, icon feature tiles, close-up detail windows, measurement lines, real-life use.
Decide yourself which cards are actually useful for THIS product (at most ${max}, at least 3 when the data allows). Card types: ${INFO_CARD_TYPES.map((t) => `${t} — ${TYPE_JOB[t]}`).join("; ")}.
Do not force sections that this product does not need: skip a card when there is too little real information for it, and say why in "skipped". Adapt to the category — furniture: front, side and configurations, frame, upholstery, filling, support, load only when documented; electronics: ports, connectors, buttons, interfaces, compatibility; musical instruments: body, neck, strings, bridge, tuning pegs, materials, construction; clothing: fabric, lining, seams, pockets, buttons, fit, sizes, shown worn when useful; apply the same intelligence to every other category.
ACCURACY (critical):
- Facts are given as a list with ids. Spec rows, measurements and any number, material, composition, dimension, weight, capacity, load, price or technical value on a card MUST cite a fact by its "id". Never write such values yourself, never estimate them from the photo, never invent hidden components, internal mechanisms, materials or certifications.
- A callout without a fact names a component that is VISIBLE in the photo and what it visibly is or does, in plain words, without numbers.
- The internal structure is shown only when facts in the "internal" section from the seller or verified data document it; then set "conceptual": true (it becomes a clearly labelled illustration, never a photo). Otherwise do not point at anything inside the product.
- Prices are added by the system from the seller's data — never write a price or discount.
VISUAL DESIGN: every card gets its own professional composition — not one repeated template. Choose palettes that suit the product (background, accent, text, panel colours with good contrast), a font, which side the product sits on (labels and panels use the other side, or "center" with labels around it), the camera angle (vary angles across the set: front, three-quarter, side, top, close), and a background for the image model. Pictures contain NO text — every label is added later as editable graphics.
All visible texts ("title", "subtitle", "label", "detail", "features", "captions", "skipped.reason", "why") are in ${langName}; "target", "background", "shot", "scenario" are in English for the image and vision models.
Return JSON only:
{"cards": [{"type": "${INFO_CARD_TYPES.join("|")}", "title": "2–5 words", "subtitle": "at most 12 words, supported by the data", "why": "one sentence: why this card is useful for this product",
  "palette": {"background": "#RRGGBB", "accent": "#RRGGBB", "text": "#RRGGBB", "panel": "#RRGGBB"}, "font": "${fonts.join("|")}", "side": "left|right|center",
  "background": "the picture's background / set for the image model", "shot": "camera angle, framing and light for the image model", "scenario": "usage card only: the real-life scene", "person": true|false,
  "callouts": [{"target": "the exact visible part, e.g. 'metal zipper pull on the chest pocket'", "label": "1–4 words", "detail": "at most 8 words, or empty", "factId": "id or empty"}],
  "facts": ["fact ids for the specification rows or the main card's selling points"],
  "features": [{"title": "1–4 words", "text": "at most 12 words", "icon": "${CARD_ICONS.join("|")}", "factId": "id or empty"}],
  "captions": ["usage card: 0–3 short captions of the scene"],
  "closeups": [{"target": "visible part to show enlarged", "label": "1–3 words"}],
  "measures": [{"factId": "id of a dimension fact", "axis": "width|height|depth"}],
  "conceptual": false}],
 "skipped": [{"type": "card type", "reason": "why it is not useful or what information is missing"}]}
Callouts: 3–6 on materials and components cards, at most 3 on others, none on usage. Close-ups: 0–3. Features: 3–6 on the features card.`;
}

/** The data for the plan (user message next to the photo). */
export function planText(view: ProductDetailsView, product: { productName: string; category?: string; productType?: string; visibleDetails?: string[]; notVisible?: string; intendedUse?: string; audience?: string; tryon?: { wearable: boolean; placement: string } }, spec: MarketSpec) {
  const facts = usableFacts(view);
  const unknown = view.sections.flatMap((s) => s.fields).filter((f) => !f.value || !f.sure).map((f) => f.label);
  return [
    `Product: ${view.name.value || product.productName}${view.brand ? ` (brand: ${view.brand.value})` : ""}; category: ${[product.category, product.productType].filter(Boolean).join(" / ")}; group: ${view.group}.`,
    product.visibleDetails?.length ? `Visible details: ${product.visibleDetails.join("; ")}.` : "",
    product.intendedUse ? `Intended use: ${product.intendedUse}.` : "",
    product.notVisible ? `The photo does not show: ${product.notVisible}.` : "",
    product.tryon?.wearable ? `It is worn: ${product.tryon.placement}.` : "",
    view.description ? `Description (${view.description.source === "seller" ? "seller" : "AI, from the photo"}): ${view.description.value}` : "",
    facts.length ? `FACTS you may cite (id | section | label: value | source):\n${facts.map((f) => `${f.id} | ${f.section} | ${f.label}: ${f.value} | ${f.source === "ai" ? (f.evidence === "printed" ? "printed on the product" : "seen in the photo") : f.source}`).join("\n")}` : "FACTS: none beyond what the photo shows.",
    unknown.length ? `NOT KNOWN (never state these): ${unknown.join(", ")}.` : "",
    view.benefits.length ? `Benefits from the analysis: ${view.benefits.map((b) => b.text).join("; ")}.` : "",
    view.pricing.price ? "The seller gave a price: the main card will show it (do not write it)." : "No price is known: no price on any card.",
    spec.modelPhotos ? "" : "This marketplace allows no people in images: \"person\": false everywhere.",
  ].filter(Boolean).join("\n");
}

/**
 * Keeps only what the data supports: cited facts are replaced by their exact value from the data, numbers the
 * AI wrote itself are removed, hidden internal parts are dropped unless documented.
 */
export async function cleanPlan(raw: Record<string, unknown>, view: ProductDetailsView, opts: { max: number; modelPhotos: boolean; kids: boolean }) {
  const fonts = await fontsOf();
  const facts = usableFacts(view);
  const byId = new Map(facts.map((f) => [f.id, f]));
  const fact = (v: unknown) => byId.get(str(v, 80));
  const documentedInternal = facts.some((f) => f.section === "internal" && (f.source === "seller" || f.source === "verified"));
  const hiddenInternal: string[] = [];
  const seen = new Set<InfoCardType>();
  const cards: InfoCard[] = [];
  const now = nowIso();
  for (const c of (Array.isArray(raw.cards) ? raw.cards : []) as Record<string, unknown>[]) {
    if (!c || typeof c !== "object") continue;
    const type = str(c.type, 20) as InfoCardType;
    if (!(INFO_CARD_TYPES as readonly string[]).includes(type) || seen.has(type)) continue;
    seen.add(type);
    const pal = (c.palette ?? {}) as Record<string, unknown>;
    const callouts: Callout[] = [];
    for (const k of (Array.isArray(c.callouts) ? c.callouts : []) as Record<string, unknown>[]) {
      if (type === "usage" || !k || typeof k !== "object") continue;
      const target = str(k.target, 140), label = str(k.label, 40);
      if (!target || !label) continue;
      const f = fact(k.factId);
      if (INTERNAL.test(target) && !(f && f.section === "internal" && f.source !== "ai")) { hiddenInternal.push(label); continue; }
      if (!f && DIGIT.test(label)) continue;
      const detail = f ? f.value.slice(0, 80) : str(k.detail, 70);
      // "Old molniya — Old molniya": a label that only repeats the fact's value takes the fact's name
      const same = f && label.toLowerCase() === detail.toLowerCase();
      callouts.push({ id: newId(), target, label: same ? f.label.slice(0, 40) : label, detail: !f && DIGIT.test(detail) ? "" : detail, ...(f ? { factId: f.id } : {}), source: f ? toSource(f) : "ai" });
    }
    const features: InfoCard["features"] = [];
    for (const x of (Array.isArray(c.features) ? c.features : []) as Record<string, unknown>[]) {
      if (!x || typeof x !== "object") continue;
      const f = fact(x.factId);
      const title = str(x.title, 40);
      if (!title || (!f && DIGIT.test(title))) continue;
      const text = f ? `${f.label}: ${f.value}`.slice(0, 100) : str(x.text, 100);
      features.push({ title, text: !f && DIGIT.test(text) ? "" : text, icon: ICONS.has(str(x.icon, 30)) ? str(x.icon, 30) : "circle-check", source: f ? toSource(f) : "ai", ...(f ? { factId: f.id } : {}) });
    }
    const measures: Measure[] = [];
    for (const m of (Array.isArray(c.measures) ? c.measures : []) as Record<string, unknown>[]) {
      const f = m && typeof m === "object" ? fact(m.factId) : undefined;
      const axis = str(m?.axis, 10) as Measure["axis"];
      // measurement lines only from the seller's, verified or printed dimensions — never from the photo
      if (!f || f.section !== "dimensions" || !MEASURE_KEY.test(f.key) || (f.source === "ai" && f.evidence !== "printed")) continue;
      if (!["width", "height", "depth"].includes(axis) || measures.some((x) => x.axis === axis || x.id === f.id)) continue;
      measures.push({ ...asFact(f), axis });
    }
    const conceptual = type === "components" && documentedInternal && c.conceptual === true;
    const card: InfoCard = {
      id: newId(), type,
      title: str(c.title, 60) || view.name.value, subtitle: DIGIT.test(str(c.subtitle, 120)) ? "" : str(c.subtitle, 120), why: str(c.why, 200),
      palette: { background: hex(pal.background, "#F4F1EC"), accent: hex(pal.accent, "#0E7490"), text: hex(pal.text, "#111827"), panel: hex(pal.panel, "#FFFFFF") },
      font: fonts.includes(str(c.font, 40)) ? str(c.font, 40) : "Montserrat",
      side: (["left", "right", "center"] as const).find((s) => s === c.side) ?? (type === "usage" || type === "hero" ? "center" : "left"),
      background: str(c.background, 400), shot: str(c.shot, 300), scenario: type === "usage" ? str(c.scenario, 500) : "",
      person: type === "usage" && opts.modelPhotos && c.person === true,
      callouts: callouts.slice(0, type === "materials" || type === "components" ? 6 : 3),
      facts: [...new Set((Array.isArray(c.facts) ? c.facts : []).map((id) => fact(id)).filter((f): f is ViewField => Boolean(f)))].slice(0, type === "hero" ? 3 : 8).map(asFact),
      features: features.slice(0, 6),
      captions: type === "usage" ? (Array.isArray(c.captions) ? c.captions : []).map((x) => str(x, 60)).filter((x) => x && !DIGIT.test(x)).slice(0, 3) : [],
      closeups: (Array.isArray(c.closeups) ? c.closeups : []).map((x: Record<string, unknown>) => ({ id: newId(), target: str(x?.target, 140), label: str(x?.label, 30) }))
        .filter((x) => x.target && x.label && !DIGIT.test(x.label) && !INTERNAL.test(x.target)).slice(0, 3),
      measures, conceptual, createdAt: now,
    };
    // a card with nothing to say is not made
    const content = card.callouts.length + card.facts.length + card.features.length + card.closeups.length + card.measures.length + card.captions.length;
    if (type !== "hero" && type !== "usage" && content === 0) continue;
    if (opts.kids && card.person) card.scenario = `${card.scenario} Any child shown is fully and modestly dressed, in a natural, family-friendly pose.`.trim();
    cards.push(card);
  }
  // the main card always opens the set
  cards.sort((a, b) => (a.type === "hero" ? -1 : b.type === "hero" ? 1 : 0));
  if (!cards.some((c) => c.type === "hero")) {
    cards.unshift({
      id: newId(), type: "hero", title: view.name.value, subtitle: "", why: "", palette: { background: "#F4F1EC", accent: "#0E7490", text: "#111827", panel: "#FFFFFF" },
      font: "Montserrat", side: "center", background: "", shot: "", scenario: "", person: false, callouts: [], facts: view.cardFacts.filter((f) => f.sure).slice(0, 3).map(asFact),
      features: [], captions: [], closeups: [], measures: [], conceptual: false, createdAt: now,
    });
  }
  const skipped = (Array.isArray(raw.skipped) ? raw.skipped : []).map((s: Record<string, unknown>) => ({ type: str(s?.type, 20) as InfoCardType, reason: str(s?.reason, 200) }))
    .filter((s) => (INFO_CARD_TYPES as readonly string[]).includes(s.type) && s.reason && !cards.some((c) => c.type === s.type));
  return { cards: cards.slice(0, Math.max(1, opts.max)), skipped, hiddenInternal: [...new Set(hiddenInternal)].slice(0, 10) };
}

const SHOT: Record<InfoCardType, string> = {
  hero: "A premium advertising hero shot: the product large, sharp and attractive, sculpted professional light, refined shadows, an uncluttered set.",
  materials: "A close, detailed three-quarter view under soft raking light that shows the real surface texture, stitching, joints and finish of the materials; the product fills most of its side of the frame.",
  specs: "A straight-on, orthographic-style view (no perspective distortion, no wide-angle lens) on a plain seamless background; the whole product visible, at most 50% of the frame width and 60% of its height, with clear margins of at least 8% on every side — measurement lines are drawn around it later.",
  components: "The most informative view, with every visible component unobstructed, evenly lit and sharp; nothing covers the product.",
  features: "A clean, attractive product shot with calm space around it for feature tiles.",
  usage: "A realistic lifestyle photograph of the product in use in its natural environment.",
};

/** The image-generation prompt of one card: its picture only, no text. */
export function buildInfographicPrompt(p: { productName: string; productType?: string; colors?: string[]; visibleDetails?: string[]; notVisible?: string; audience?: string; tryon?: { wearable: boolean; placement: string; outfit?: string } }, card: InfoCard, view: ProductDetailsView, spec: MarketSpec) {
  const name = [view.name.value || p.productName, p.productType && `(${p.productType})`].filter(Boolean).join(" ");
  const facts = imageFacts(view);
  const internal = usableFacts(view).filter((f) => f.section === "internal" && f.source !== "ai").map((f) => `${f.label}: ${f.value}`).join("; ");
  const child = p.audience === "kids" || p.audience === "baby";
  const place = card.side === "center"
    ? "The product is centred horizontally in the lower 72% of the frame and occupies about 55% of the frame height; keep the top 26% calm and empty for the title, with calm, even margins around the product where labels are placed later."
    : `Place the product in the ${card.side} 55% of the frame; keep the ${card.side === "left" ? "right" : "left"} 40% a calm, empty, evenly lit background area — text panels and labels go there later.`;
  return [
    `Base picture for a professional marketplace infographic card (${TYPE_JOB[card.type]}) for ${spec.label}, of the product in the reference image: ${name}${p.colors?.length ? ` — colours: ${p.colors.join(", ")}` : ""}${p.visibleDetails?.length ? `; details: ${p.visibleDetails.join("; ")}` : ""}.`,
    facts ? `Identified product facts (keep the product consistent with them; draw no text): ${facts}.` : "",
    "THE PRODUCT MUST STAY EXACTLY THE SAME as in the reference image: the same shape, proportions, colours, print and pattern, logos, text, labels, materials, stitching and every visible detail. Do not redesign, simplify, recolour or replace it, and do not add components, buttons, ports, pockets or features it does not have.",
    p.notVisible ? `The reference does not show: ${p.notVisible}. Keep those parts simple and consistent with the visible design — never invent details for them.` : "",
    card.conceptual
      ? `A clean, clearly illustrative technical cutaway rendering (an illustration, not a photograph) of the product, its outside identical to the reference, opened to show ONLY this documented internal structure: ${internal}. Nothing else is invented inside.`
      : SHOT[card.type],
    card.type === "usage" && card.scenario ? `Scene: ${card.scenario}` : "",
    card.type === "usage" && card.person
      ? `${child ? "A child model of a suitable age, fully and modestly dressed, natural catalogue pose" : "An adult model"} ${p.tryon?.wearable ? `wearing the product ${p.tryon.placement || "as it is meant to be worn"}${p.tryon.outfit ? `; the rest of the outfit simple and complementary (${p.tryon.outfit})` : ""}` : "using the product naturally; the hands never cover its front, logo or main details"}. A new, fictional person — never copy a person from the reference photo. Correct anatomy and natural hands.`
      : card.type === "usage" ? "No person in the image unless only hands are needed to show the use." : "No person, no hands.",
    card.shot ? `Camera and light: ${card.shot}.` : "",
    card.background ? `Background and set: ${card.background}.` : "",
    `Colour palette of the card: background ${card.palette.background} (${colourName(card.palette.background)}), accent ${card.palette.accent}; the picture's background harmonises with it.`,
    card.type === "usage" ? "" : place,
    "Absolutely NO text, letters, numbers, labels, captions, arrows, lines, icons, badges, price tags, watermarks, frames, borders or collage panels in the image — every annotation is added later as editable graphics. No logos other than those on the product.",
    "Sharp, high-resolution, true-to-life colours and materials, correct proportions and scale, high-end commercial quality.",
  ].filter(Boolean).join("\n");
}

/** Finding the labelled parts in the generated pictures (one vision request for the set). */
export const LOCATE_SYSTEM = `You locate product parts in product photos for infographic labels. For every image you get a numbered list of targets.
Coordinates are fractions of the image: x from the left edge (0) to the right edge (1), y from the top (0) to the bottom (1).
For each image return the bounding box of the whole product ("product": [x, y, width, height]) and for each target whether it is clearly visible; if it is, the point exactly ON that part where a label line should end ("x", "y") and the part's bounding box ("box"). If a target is not visible, set "found": false — never guess a position.
Return JSON only: {"images": [{"card": "card id", "product": [x, y, w, h], "targets": [{"n": 1, "found": true, "x": 0.5, "y": 0.5, "box": [x, y, w, h]}]}]}`;

export function locateText(cards: InfoCard[]) {
  return cards.map((c, i) => `Image ${i + 1} (card "${c.id}"): ${locateTargets(c).map((t, k) => `${k + 1}. ${t}`).join("; ") || "no targets — only the product box"}`).join("\n");
}
/** Callouts first, then the close-ups. */
export const locateTargets = (c: InfoCard) => [...c.callouts.map((k) => k.target), ...c.closeups.map((k) => k.target)];

const frac = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null);
function box(v: unknown): Box | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const [x, y, w, h] = v.map(frac);
  if (x === null || y === null || w === null || h === null || w < 0.01 || h < 0.01) return null;
  return [x, y, Math.min(w, 1 - x), Math.min(h, 1 - y)];
}

/** Applies the located positions; a part that was not found keeps no point (its label gets no connector). */
export function cleanLocate(raw: Record<string, unknown>, cards: InfoCard[]): InfoCard[] {
  const images = (Array.isArray(raw.images) ? raw.images : []) as Record<string, unknown>[];
  return cards.map((c, i) => {
    const r = images.find((x) => x && x.card === c.id) ?? images[i];
    const product = r ? box(r.product) : null;
    const targets = (Array.isArray(r?.targets) ? r!.targets : []) as Record<string, unknown>[];
    const at = (n: number) => {
      const t = targets.find((x) => x && Number(x.n) === n + 1);
      if (!t || t.found !== true) return { point: null, box: null };
      const x = frac(t.x), y = frac(t.y);
      const b = box(t.box);
      // a point far outside the product cannot be on one of its parts
      const inside = x !== null && y !== null && (!product || (x >= product[0] - 0.04 && x <= product[0] + product[2] + 0.04 && y >= product[1] - 0.04 && y <= product[1] + product[3] + 0.04));
      return inside ? { point: { x: x!, y: y! }, box: b } : { point: null, box: null };
    };
    return {
      ...c, located: true, productBox: product,
      callouts: c.callouts.map((k, n) => ({ ...k, ...at(n) })),
      closeups: c.closeups.map((k, n) => ({ ...k, box: at(c.callouts.length + n).box })),
    };
  });
}
