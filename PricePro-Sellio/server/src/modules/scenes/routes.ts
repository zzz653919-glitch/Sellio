/**
 * Smart Product Scene Generator — an autonomous AI creative director and product photographer.
 *
 * Two stages:
 *  1. Product understanding + creative direction — a vision model (OpenAI first, when its key is set) looks at the
 *     photo, describes the product, and INVENTS an original advertising concept for it: no list of backgrounds,
 *     props or seasons to pick from. Each concept says what it is, why it fits this product, the setting, props,
 *     whether a model is used, light, camera, style, and a detailed scene description for the image model.
 *     One call (for one or several concepts) = one AI text request of the plan.
 *  2. Image generation — the photo and the concept go to the image model with fixed product-identity rules.
 *     Each image is one AI image of the plan; a failed one is not counted.
 *
 * Modes: Auto creative (the AI decides everything) or Custom (the seller adds directions such as "more luxurious";
 * the AI still designs the scene). Several images can be different concepts or different shots of one concept.
 *
 * Scene Memory: a project keeps the photos, the product analysis, every concept the AI designed, the current
 * concept (which the seller may fine-tune), the instructions, the prompts and the images.
 */
import { Router } from "express";
import { z } from "zod";
import { all, get, run } from "../../db/index.js";
import { AppError, badRequest, notConfigured, notFound } from "../../lib/errors.js";
import { newId, nowIso, safeJson } from "../../lib/util.js";
import { param, parseBody } from "../../lib/validate.js";
import { currentUser, requireAuth, requireVerified } from "../../middleware/auth.js";
import { serviceLimiter } from "../../middleware/rateLimit.js";
import { getOwnedUpload, readUpload } from "../../services/storage.js";
import { features } from "../../config.js";
import { completeJson, LANGUAGE_NAME } from "../../services/llm.js";
import { assertWithinLimit, recordAiRequest } from "../../services/plans.js";
import { createGeneration, getGeneration } from "../studio/service.js";
import { FAMILY_KEYS, PREMIUM_FAMILIES, recentStyles, STYLE_FAMILIES, styleBrief, type StyleFamily } from "../../services/styleEngine.js";
import { colourName, marketSpec, marketSpecs, type MarketSpec } from "../../services/marketplaceSpecs.js";
import { CARD_ICONS } from "../cards/routes.js";
import { buildInfographicPrompt, cleanLocate, cleanPlan, LOCATE_SYSTEM, locateTargets, locateText, planSystem, planText, type Infographic, type InfoCard } from "./infographic.js";
import { AVAILABILITY, cleanCardFacts, cleanGroup, cleanSpecs, imageFacts, productDetails, sellerFieldSchema, sellerFieldsText, SPEC_JSON, SPEC_RULES, tidySellerFields, type Availability, type CategoryGroup, type SellerField, type SpecField } from "./productSpec.js";

export const scenesRouter = Router();
scenesRouter.use(requireAuth);

const AUDIENCES = ["women", "men", "unisex", "kids", "baby", "pets", "general"] as const;
const SEASONS = ["winter", "spring", "summer", "autumn", "all", "uncertain"] as const;
const RATIOS = { "1:1": "square", "2:3": "portrait", "3:2": "landscape" } as const;
const COUNTS = [1, 2, 4] as const;
/** Optional directions the seller can add with one click (Custom mode); free text is allowed too. */
const SUGGESTIONS = ["Make it more luxurious", "Use a natural outdoor environment", "Create a winter atmosphere", "Use a human model", "No human model", "Make the background minimal", "Make it bright and playful", "Make it cinematic and dramatic"];
const PRODUCT_LOCAL = ["productName", "category", "productType", "colors", "style", "intendedUse", "notVisible"] as const;
const CONCEPT_LOCAL = ["title", "summary", "why", "environment", "accessories", "model", "photography"] as const;

export type Product = {
  productName: string; category: string; subcategory: string; productType: string;
  colors: string[]; shape: string; materials: string[]; texture: string; style: string;
  visibleDetails: string[]; intendedUse: string; audience: (typeof AUDIENCES)[number];
  season: (typeof SEASONS)[number]; seasonConfidence: "high" | "medium" | "low";
  notVisible: string; photoHasPerson: boolean;
  local: Partial<Record<(typeof PRODUCT_LOCAL)[number], string>>;
  /** Virtual try-on only: whether and how the product is worn. */
  tryon?: TryOn;
  /** Product information for the description and the cards, written in the seller's language. */
  info?: ProductInfo;
};

/**
 * What the AI could tell from the photo, for the cards and the description (seller language). `sure: false` marks
 * a reasonable guess that must not be shown as a fact; `unknown` lists what the photo cannot tell (price, size…).
 */
export type ProductInfo = {
  brand: string; description: string;
  facts: { label: string; value: string; sure: boolean }[];
  benefits: { text: string; icon: string }[];
  unknown: string[];
  /** Detailed analysis (productSpec.ts): the product group, every characteristic by section with its evidence, and the card's facts. */
  group?: CategoryGroup; specs?: SpecField[]; cardFacts?: string[];
  /** The information was asked for with the detailed checklist (so an older analysis is completed only once). */
  detailed?: boolean;
};
/** Product data the seller entered or corrected; it always wins over the AI's analysis. */
export type Details = {
  name?: string; brand?: string; material?: string; size?: string; description?: string;
  price?: number; oldPrice?: number; currency?: (typeof CURRENCIES)[number];
  specs?: { label: string; value: string }[];
  /** Labels (or "section:key" ids) of AI facts the seller removed as wrong. */
  hidden?: string[];
  /** Characteristics the seller entered or corrected, by section (they replace the AI's field with the same key). */
  fields?: SellerField[];
  sku?: string; availability?: Availability;
};
export const CURRENCIES = ["UZS", "USD", "RUB", "KZT", "EUR"] as const;
export const detailsSchema = z.object({
  name: z.string().trim().max(120).optional(), brand: z.string().trim().max(60).optional(),
  material: z.string().trim().max(120).optional(), size: z.string().trim().max(120).optional(),
  description: z.string().trim().max(1500).optional(),
  price: z.number().positive().max(1e12).optional(), oldPrice: z.number().positive().max(1e12).optional(),
  currency: z.enum(CURRENCIES).optional(),
  specs: z.array(z.object({ label: z.string().trim().min(1).max(40), value: z.string().trim().min(1).max(80) })).max(12).optional(),
  hidden: z.array(z.string().trim().max(100)).max(60).optional(),
  fields: z.array(sellerFieldSchema).max(80).optional(),
  sku: z.string().trim().max(60).optional(),
  availability: z.enum(AVAILABILITY).optional(),
});
/** The information blocks a card can show; the AI picks 1–3 per image so the card is never crowded. */
export const CARD_BLOCKS = ["price", "material", "features", "benefits", "specs"] as const;

/** Where a wearable product goes on the body. */
export const SLOTS = ["top", "bottom", "dress", "outerwear", "full_outfit", "footwear", "socks", "wrist", "eyewear", "headwear", "bag", "neck", "ears", "fingers", "belt", "scarf", "other"] as const;
export type TryOn = {
  wearable: boolean; slot: (typeof SLOTS)[number]; placement: string; outfit: string; reason: string; local: { placement?: string; reason?: string };
  /** The AI's judgement: does showing it worn by a person present THIS product best (marketplace photos follow it)? */
  onModel?: boolean;
};
/** How much of the model the photo shows, so the product is clearly visible where it is worn. */
const FRAMING: Record<TryOn["slot"], string> = {
  top: "waist-up to full-body framing; the whole garment visible, front facing or three-quarter",
  bottom: "full-body or hips-down framing; the whole garment visible from waist to hem",
  dress: "full-body framing; the whole dress visible from neckline to hem",
  outerwear: "full-body or knee-up framing; the whole jacket or coat visible, worn properly",
  full_outfit: "full-body framing",
  footwear: "framing that shows the feet and shoes large and clear (full body from a low angle, or legs and feet); the shoes stand on the ground with correct perspective and contact shadows",
  socks: "lower-leg and feet framing; the socks clearly visible",
  wrist: "medium close-up of the arm and hand; the watch or bracelet on the wrist, facing the camera, dial and details sharp",
  eyewear: "head-and-shoulders portrait; the glasses sit correctly on the nose and ears, lenses and frame clearly visible",
  headwear: "head-and-shoulders or waist-up portrait; the hat or cap sits naturally on the head at the right size",
  bag: "three-quarter or full-body framing; the bag carried on the shoulder, arm or in the hand, fully visible and not covered",
  neck: "close-up of the neck and collarbone; the necklace or pendant lying naturally",
  ears: "close-up portrait from the side or three-quarter; the earrings clearly visible",
  fingers: "close-up of the hand; the ring on a finger, detail sharp",
  belt: "waist framing; the belt worn through the belt loops, buckle visible",
  scarf: "waist-up portrait; the scarf worn naturally",
  other: "framing in which the product is clearly visible where it is worn",
};

export type Concept = {
  id: string; createdAt: string;
  /** The seller's directions this concept was designed for ("" in Auto creative mode). */
  forInstructions: string;
  title: string; summary: string; why: string;
  environment: string; atmosphere: string; accessories: string[];
  model: { use: boolean; age: "adult" | "child" | "none"; description: string; pose: string; styling: string;
    /** How the person presents the product (the AI decides): worn, held, used or presented. */
    interaction?: Interaction };
  lighting: string; camera: string; composition: string; style: string; effects: string;
  /** Style family (Dynamic Creative Style Engine) and colour palette. */
  styleFamily: StyleFamily | "other"; palette: string;
  /** Design plan details: hex palette, where the product sits, the card headline and its typography. */
  colors?: string[]; productPosition?: string;
  typography?: { headline: string; font: string; placement: "top" | "bottom" | "left" | "right" | "none"; color: string;
    /** Up to 3 short feature highlights for the card, only what the photo supports (seller language). */
    features?: string[] };
  /** Marketplace mode: the image's job in the listing ("main" follows the platform's main-image rules). */
  listingRole?: "main" | "lifestyle" | "detail" | "feature";
  /** Which product information this image's card shows (the AI decides; never all at once). */
  cardInfo?: (typeof CARD_BLOCKS)[number][];
  /** A detailed scene description written by the AI for the image model. */
  scenePrompt: string;
  local: Partial<Record<(typeof CONCEPT_LOCAL)[number], string>>;
  /** The seller changed it by hand. */
  edited?: boolean;
  /** The studio mode (and marketplace) it was made for. */
  mode?: StudioMode; platform?: string;
};

export type ModelPref = "auto" | "woman" | "man";
/** "auto": the universal studio — the AI decides presentation, people, scenes and the cards (one workflow). */
export type StudioMode = "auto" | "premium" | "creative" | "marketplace";
export const STUDIO_MODES = ["auto", "premium", "creative", "marketplace"] as const;
/** Modes that make a set of listing images and cards for a platform. */
export const isListing = (m: StudioMode | undefined) => m === "marketplace" || m === "auto";
export const INTERACTIONS = ["wearing", "holding", "using", "presenting", "none"] as const;
export type Interaction = (typeof INTERACTIONS)[number];
export type Config = {
  mode: "auto" | "custom"; instructions: string; quality: "low" | "medium" | "high"; ratio: keyof typeof RATIOS; concept: Concept | null; modelPref?: ModelPref;
  /** Premium, Creative or Marketplace images. */
  studioMode?: StudioMode;
  /** Marketplace mode: the platform whose image rules apply. */
  platform?: string;
  /** Smart scene: "auto" = wearable products are shown on a model (virtual try-on) when the mode allows it. */
  tryon?: "auto" | "off";
  /** Product data from the seller (name, price, material, specs…): used in the plans, the images and the cards. */
  details?: Details;
};
type Stored = { product: Product; concepts: Concept[] };

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const list = (v: unknown, n = 8, max = 80) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);
function oneOf<T extends string>(v: unknown, options: readonly T[], fallback: T): T {
  const s = typeof v === "string" ? v.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  return (options as readonly string[]).includes(s) ? (s as T) : fallback;
}
const localOf = <K extends string>(raw: unknown, keys: readonly K[], long: readonly K[] = []) =>
  Object.fromEntries(keys.map((k) => [k, str(((raw ?? {}) as Record<string, unknown>)[k], long.includes(k) ? 500 : 200)]).filter(([, v]) => v)) as Partial<Record<K, string>>;

export function cleanProduct(raw: Record<string, unknown>): Product {
  return {
    productName: str(raw.productName, 120) || "Product",
    category: str(raw.category, 60) || "Other",
    subcategory: str(raw.subcategory, 60),
    productType: str(raw.productType, 80),
    colors: list(raw.colors, 6, 40),
    shape: str(raw.shape, 120),
    materials: list(raw.materials, 6, 40),
    texture: str(raw.texture, 120),
    style: str(raw.style, 120),
    visibleDetails: list(raw.visibleDetails, 8, 120),
    intendedUse: str(raw.intendedUse, 160),
    audience: oneOf(raw.audience, AUDIENCES, "general"),
    season: oneOf(raw.season, SEASONS, "uncertain"),
    seasonConfidence: oneOf(raw.seasonConfidence, ["high", "medium", "low"] as const, "low"),
    notVisible: str(raw.notVisible, 240),
    photoHasPerson: raw.photoHasPerson === true,
    local: localOf(raw.local, PRODUCT_LOCAL, ["notVisible"]),
    ...(raw.tryon && typeof raw.tryon === "object" ? { tryon: cleanTryOn(raw.tryon as Record<string, unknown>) } : {}),
    ...(raw.info && typeof raw.info === "object" ? { info: cleanInfo(raw.info as Record<string, unknown>) } : {}),
  };
}

const ICON_SET = new Set<string>(CARD_ICONS);
export function cleanInfo(i: Record<string, unknown>): ProductInfo {
  const facts = (Array.isArray(i.facts) ? i.facts : []).filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object")
    .map((f) => ({ label: str(f.label, 40), value: str(f.value, 80), sure: f.sure !== false && f.sure !== "false" })).filter((f) => f.label && f.value).slice(0, 10);
  const benefits = (Array.isArray(i.benefits) ? i.benefits : []).filter((b): b is Record<string, unknown> => Boolean(b) && typeof b === "object")
    .map((b) => ({ text: str(b.text, 60), icon: ICON_SET.has(String(b.icon)) ? String(b.icon) : "check" })).filter((b) => b.text).slice(0, 4);
  const specs = cleanSpecs(i.specs);
  if (!specs.length) return { brand: str(i.brand, 60), description: str(i.description, 1500), facts, benefits, unknown: list(i.unknown, 8, 60), ...(i.detailed === true ? { detailed: true } : {}) };
  // the short fact list (older cards, the image prompt) comes from the detailed analysis
  const derived = specs.filter((f) => f.value && ["general", "material", "exterior"].includes(f.section)).slice(0, 10).map((f) => ({ label: f.label, value: f.value, sure: f.evidence !== "inferred" }));
  const unknown = [...new Set([...list(i.unknown, 8, 60), ...specs.filter((f) => !f.value).map((f) => f.label)])].slice(0, 20);
  return { brand: str(i.brand, 60), description: str(i.description, 1500), facts: facts.length ? facts : derived, benefits, unknown, group: cleanGroup(i.group), specs, cardFacts: cleanCardFacts(i.cardFacts), ...(i.detailed === true ? { detailed: true } : {}) };
}

export function cleanTryOn(t: Record<string, unknown>): TryOn {
  const slot = oneOf(t.slot, SLOTS, "other");
  return {
    wearable: t.wearable === true || t.wearable === "true",
    onModel: t.onModel === undefined ? undefined : t.onModel === true || t.onModel === "true",
    slot, placement: str(t.placement, 300), outfit: str(t.outfit, 300), reason: str(t.reason, 300),
    local: localOf(t.local, ["placement", "reason"] as const, ["placement", "reason"]),
  };
}

/**
 * Virtual try-on: every concept shows the product worn by a person. Children's products get a child model,
 * others an adult; the seller's choice of a woman or a man is applied.
 */
export function wornBy(c: Concept, p: Product, pref: ModelPref = "auto"): Concept {
  const child = p.audience === "kids" || p.audience === "baby";
  const who = child ? "" : pref === "woman" ? "an adult woman" : pref === "man" ? "an adult man" : "";
  const description = who && !new RegExp(pref === "woman" ? "\\b(woman|female|girl)\\b" : "\\b(man|male)\\b", "i").test(c.model.description)
    ? `${who}${c.model.description ? `, ${c.model.description.replace(/^(an? )?(adult )?(woman|man|female|male|person|model)[, ]*/i, "")}` : ""}` : c.model.description;
  return { ...c, model: { ...c.model, use: true, age: child ? "child" : "adult", description } };
}

/** Fonts the card editor has (the AI picks the headline font from these). */
export const CARD_FONTS = ["Montserrat", "Playfair Display", "Inter", "Oswald", "Nunito", "Rubik", "Poppins", "Raleway", "Cormorant Garamond", "Bebas Neue", "DM Serif Display", "Bodoni Moda", "Archivo Black", "Anton", "Plus Jakarta Sans"] as const;
function cleanTypography(v: unknown): Concept["typography"] {
  const t = (v ?? {}) as Record<string, unknown>;
  const font = CARD_FONTS.find((f) => f.toLowerCase() === String(t.font ?? "").trim().toLowerCase()) ?? "Montserrat";
  const color = typeof t.color === "string" && /^#[0-9a-fA-F]{6}$/.test(t.color.trim()) ? t.color.trim().toUpperCase() : "#111111";
  return { headline: str(t.headline, 60), font, placement: oneOf(t.placement, ["top", "bottom", "left", "right", "none"] as const, "top"), color, features: list(t.features, 3, 40) };
}

/** Makes a concept from the model safe and complete. A child model only for children's products. */
export function cleanConcept(raw: Record<string, unknown>, product: Product, forInstructions: string): Concept {
  const m = (raw.model ?? {}) as Record<string, unknown>;
  let use = m.use === true || m.use === "true";
  let age = oneOf(m.age, ["adult", "child", "none"] as const, use ? "adult" : "none");
  if (age === "child" && product.audience !== "kids" && product.audience !== "baby") age = "adult";
  if (age === "none") use = false;
  if (!use) age = "none";
  return {
    id: newId(), createdAt: nowIso(), forInstructions,
    title: str(raw.title, 80) || "Creative concept",
    summary: str(raw.summary, 400),
    why: str(raw.why, 400),
    environment: str(raw.environment, 300),
    atmosphere: str(raw.atmosphere, 200),
    accessories: list(raw.accessories, 6, 80),
    model: { use, age, description: use ? str(m.description, 200) : "", pose: use ? str(m.pose, 160) : "", styling: use ? str(m.styling, 200) : "",
      interaction: use ? oneOf(m.interaction, INTERACTIONS.filter((x) => x !== "none"), product.tryon?.wearable ? "wearing" : "holding") : "none" },
    lighting: str(raw.lighting, 200),
    camera: str(raw.camera, 160),
    composition: str(raw.composition, 200),
    style: str(raw.style, 160),
    effects: str(raw.effects, 160),
    styleFamily: oneOf(raw.styleFamily, [...FAMILY_KEYS, "other"] as const, "other"),
    palette: str(raw.palette, 160),
    colors: (Array.isArray(raw.colors) ? raw.colors : []).filter((x): x is string => typeof x === "string" && /^#[0-9a-fA-F]{6}$/.test(x.trim())).map((x) => x.trim().toUpperCase()).slice(0, 6),
    productPosition: str(raw.productPosition, 160),
    typography: cleanTypography(raw.typography),
    listingRole: oneOf(raw.listingRole, ["main", "lifestyle", "detail", "feature"] as const, "lifestyle"),
    cardInfo: [...new Set((Array.isArray(raw.cardInfo) ? raw.cardInfo : []).map((x) => String(x).trim().toLowerCase()))].filter((x): x is (typeof CARD_BLOCKS)[number] => (CARD_BLOCKS as readonly string[]).includes(x)).slice(0, 3),
    scenePrompt: str(raw.scenePrompt, 1500),
    local: localOf(raw.local, CONCEPT_LOCAL, ["summary", "why"]),
  };
}

const DIRECTOR_SYSTEM = `You are an award-winning creative director, art director, commercial product photographer and stylist.
First understand the product in the photo (the item being sold — not the person or background around it). Describe only what you can see; never invent brand names, materials or features.
ACCURACY: never invent a price, discount, material, composition, dimensions, weight, volume, ingredients or technical specifications from a photo. A material or property you only guess is marked "sure": false (in "info.specs": evidence "inferred"); what the photo cannot tell stays empty and goes into "info.unknown". Data the seller provides is authoritative: use it as given and never contradict or extend it.
Then INVENT original advertising concepts for THIS product. There is no list of backgrounds, props or seasons to choose from: imagine the scene yourself, as a top agency would for a campaign.
Rules for every concept:
- Every element must have a reason connected to this product's type, materials, colours, style, use and audience. Do not use a generic studio backdrop unless it truly is the best idea. Do not add flowers, snow, neon, luxury decor or a human model to products they do not suit.
- Decide yourself whether a person helps. Clothing, shoes, bags, jewellery and watches are often best worn or held; many products are best without a person. If a person is used: an adult, a new fictional person, unless the product is for children ("audience": "kids" or "baby"), then a child model of a suitable age, fully and modestly dressed, natural catalogue pose.
- Choose a season only when the product clearly belongs to one; when unsure keep the scene season-neutral.
- The product stays exactly as it is and is the clear, well-lit main subject; props complement it and never hide it.
- "scenePrompt": 4–8 sentences for an image model describing the whole photograph — setting, surfaces, props, model and pose, light, camera and lens, composition, mood — and how the product (called "the product from the reference image") is presented. Never describe changes to the product itself.
- When several concepts are asked for, make them genuinely different (different setting, atmosphere and composition), not small variations.
- If the seller gives directions, follow them while you keep the creative responsibility.
DYNAMIC STYLE: every new image must look like a completely different professional campaign. Vary the style family, setting, camera angle and perspective, lighting and shadows, colour palette, composition, props and, with people, the model and pose. Style families: ${FAMILY_KEYS.map((f) => `${f} (${STYLE_FAMILIES[f].look})`).join("; ")}. Choose families that suit the product; never pick one only to be different if it does not suit it.`;

const TRYON_RULES = `
VIRTUAL TRY-ON: this is a try-on photo shoot. Decide whether the product is worn or carried on the body (clothing, shoes, socks, watches, bracelets, glasses, hats, caps, bags, jewellery, belts, scarves…). If it is, every concept shows a person wearing or carrying THIS product exactly where it belongs ("tryon.placement"), in a pose that shows it best; the rest of the outfit is simple and complementary and never competes with the product ("tryon.outfit"). If the product is not worn (furniture, food, electronics, cosmetics bottles…), set "tryon.wearable": false and explain why in "tryon.reason".`;
/** AI photo: the AI decides how to present the product — worn by a person, alone, in a lifestyle setting or another scene. */
const PRESENT_RULES = `
PRESENTATION: decide yourself, for each concept, how THIS product is shown best: worn or carried by a suitable person, the product alone, in a lifestyle setting, or another fitting advertising scene. Base it on the actual product: clothing is usually best worn; shoes, bags, watches, glasses and jewellery may be worn or shown as a product scene, whichever suits this item; perfume gets a premium product scene; electronics a fitting technology setting; furniture a realistic interior; food an appetising scene. When a person wears or carries it, it is exactly this product where it belongs ("tryon.placement"), and the rest of the outfit never competes with it ("tryon.outfit"). Set "tryon.onModel" to whether a person shows this product best. When a concept uses a person, set "model.interaction": "wearing" (only for products worn on the body), "holding" (carried or held in the hands — e.g. a bag, perfume, a phone), "using" (in use, e.g. headphones on, a tool in action) or "presenting" (shown towards the camera).`;

/** Marketplace mode: the AI designs listing images within the platform's rules (no fixed template). */
function marketRules(spec: MarketSpec, withMain = true) {
  if (!withMain) return `
MARKETPLACE MODE for ${spec.label}: design images that sell this product in a ${spec.label} listing, deciding everything yourself from the actual product. Platform rules for every image: format ${spec.ratio}; the product fills about ${spec.fill}% of the frame, fully visible, sharp, true to its real colours and proportions; no watermarks, borders, price tags or text drawn in the image (the headline in "typography" is added later as editable text, so leave calm space for it where you place it).
The listing already has its MAIN image on a plain background, so do NOT design another plain or empty background: every concept is another selling image ("listingRole": "lifestyle", "detail" or "feature") with its own designed environment, background colour palette, light, camera angle, composition and decorative elements chosen for THIS product; each clearly different from the others and from the earlier concepts, the product always the clear, fully visible hero.`;
  return `
MARKETPLACE MODE for ${spec.label}: design images that sell this product in a ${spec.label} listing, deciding everything yourself from the actual product. Platform rules for every image: format ${spec.ratio}; the product fills about ${spec.fill}% of the frame, fully visible, sharp, true to its real colours and proportions; no watermarks, borders, price tags or text drawn in the image (the headline in "typography" is added later as editable text, so leave calm space for it where you place it).
The FIRST concept is the MAIN listing image ("listingRole": "main"): a clean ${colourName(spec.background)} (${spec.background}) background, ${spec.shadow === "soft" ? "a soft natural shadow" : "no shadow"}, the product ${spec.modelPhotos ? "alone or worn by a model if that shows it best" : "alone (no models on this platform)"}, nothing else in the frame.
Any further concepts are other selling images of the same listing ("lifestyle", "detail" or "feature"): choose a fitting environment, background, colour palette, light, camera angle, composition and decorative elements for THIS product; each clearly different from the others, the product always the clear, fully visible hero.`;
}

/** The universal studio: the AI designs a whole listing — hero card image, people when they help, scenes — for the platform. */
function universalRules(spec: MarketSpec, withMain = true) {
  const base = `
UNIVERSAL PRODUCT STUDIO for ${spec.label}: you are the creative director, photographer, stylist and card designer in one. From the actual product decide everything yourself — no template: whether a person helps (wearing, holding, using or presenting it) or the product is best alone, the environment, background, palette, light, camera, composition, decorative elements and the card's typography. Platform rules for every image: format ${spec.ratio}; the product (or the product on the model) is the clear hero, fully visible, sharp, true to its real colours and proportions; no watermarks, borders, price tags or text drawn in the image — the headline and feature highlights in "typography" are added later as editable card text, so leave calm space where you place them.${spec.modelPhotos ? "" : " This platform does not allow people in its images: no person in any concept."}
Do not give every product the same plain white background: design backgrounds that suit THIS product (a clean studio colour or gradient, a fitting surface, a simple set or a real environment) and differ between the concepts.`;
  if (!withMain) return `${base}
The listing already has its main image, so every concept is another selling image ("listingRole": "lifestyle", "detail" or "feature"), each clearly different from the others and from the earlier concepts.`;
  return `${base}
The FIRST concept is the main card image ("listingRole": "main"): ${spec.plainMain
    ? `the platform requires a clean ${colourName(spec.background)} (${spec.background}) background with nothing else in the frame, ${spec.shadow === "soft" ? "a soft natural shadow" : "no shadow"}`
    : "the most attractive, uncluttered presentation of the product — a designed background that suits it, the product large and centred"}${spec.modelPhotos ? "; shown on or with a person only if that sells it best" : ""}.
Further concepts are other selling images: "lifestyle" (in a real setting or in use, with a person when that helps), "detail" (close-up of real visible details) or "feature" (a composition with space for the feature highlights).`;
}

const MODE_RULES: Record<"premium" | "creative", string> = {
  premium: `
PREMIUM MODE: design luxury, high-end commercial concepts only. Colour palette limited to black, white, gold, beige, champagne and ivory (plus the product's own colours). Elegant luxury sets: polished marble or travertine, velvet, silk, brushed brass or gold, smoked glass, sculpted stone pedestals, mirror reflections. Professional studio lighting with sculpted highlights, cinematic shadows and refined reflections. Sophisticated, minimal, balanced compositions with few, refined props. Between images vary the set, surface, camera and light while staying premium.`,
  creative: `
CREATIVE MODE: act as an independent creative director. Invent unique advertising ideas: unexpected but relevant settings, experimental camera angles and perspectives, creative lighting and compositions, complementary props you choose yourself, and a different atmosphere every time. Never repeat recent designs.`,
};

const TRYON_JSON = `{"wearable": true|false, "slot": "${SLOTS.join("|")}", "placement": "exactly how and where it is worn, e.g. worn on the left wrist, dial facing out", "outfit": "complementary clothing that does not compete", "reason": "one sentence LOCAL", "onModel": true|false}`;

const INFO_JSON = `{"brand": "only if a brand name or logo is clearly readable, else empty", "description": "4–7 sentences in the SELLER language for the product page: what it is, what it is made of (only what is visible, printed or given by the seller), its construction and design details, what makes it useful, who or what it suits and its practical advantages — specific to THIS product, no generic filler, no invented facts",
    ${SPEC_JSON},
    "benefits": [{"text": "2–6 word advantage supported by the photo or seller data (SELLER language)", "icon": "${CARD_ICONS.join("|")}"}],
    "unknown": ["what cannot be determined from the photo, in the SELLER language (e.g. price, dimensions, exact material)"]}`;
const PRODUCT_JSON = `"product": {"productName": "short generic name", "category": "", "subcategory": "", "productType": "", "colors": [""], "shape": "", "materials": ["only if visible or obvious"], "texture": "", "style": "",
  "visibleDetails": ["prints, logos, text, hardware… exactly as seen"], "intendedUse": "", "audience": "women|men|unisex|kids|baby|pets|general",
  "season": "winter|spring|summer|autumn|all|uncertain", "seasonConfidence": "high|medium|low", "notVisible": "what the photo does not show", "photoHasPerson": true|false,
  "info": ${INFO_JSON}}`;
const CONCEPT_JSON = `{"title": "2–4 word concept name", "summary": "one or two sentences: the concept", "why": "why this suits the product", "environment": "", "atmosphere": "",
  "accessories": ["props / styling items"], "model": {"use": true|false, "age": "adult|child|none", "description": "", "pose": "", "styling": "", "interaction": "wearing|holding|using|presenting|none"},
  "lighting": "", "camera": "angle and lens", "composition": "", "style": "photography style", "styleFamily": "${FAMILY_KEYS.join("|")}|other", "palette": "colour palette", "colors": ["#RRGGBB", "3–5 hex colours of the palette"], "productPosition": "where and how large the product sits in the frame", "effects": "special visual effects or empty",
  "typography": {"headline": "a 2–5 word selling headline for the card (in the SELLER language), only supported facts, or empty", "font": "${CARD_FONTS.join("|")}", "placement": "top|bottom|left|right|none", "color": "#RRGGBB readable on the background", "features": ["0–3 feature highlights of 1–4 words (SELLER language), only what the photo shows or the analysis supports"]},
  "listingRole": "main|lifestyle|detail|feature", "cardInfo": ["1–3 of: price (only when the seller gave a price), material (only when known), features, benefits, specs — the information that deserves attention on THIS image's card; different images may show different information"], "scenePrompt": ""}`;

async function userLanguage(userId: string) {
  return (await get<{ language: string }>("SELECT language FROM user_settings WHERE user_id = ?", userId))?.language ?? "en";
}

/**
 * The AI call: looks at the photo and returns the product analysis (unless it is already known) and `count`
 * new concepts. `avoid`: titles of earlier concepts, so new ones are different.
 */
export async function direct(userId: string, uploadId: string, opts: {
  product?: Product | null; previous?: Product | null; count: number; instructions: string; avoid: string[]; kind?: Kind; modelPref?: ModelPref;
  studioMode?: StudioMode;
  /** Marketplace mode: the platform's image rules. */
  market?: MarketSpec;
  /** Marketplace mode: whether the first concept is the main (plain background) image; false when the project already has one. */
  withMain?: boolean;
  /** "always": virtual try-on project; "auto": wearable products are shown worn; "off": no try-on. */
  tryonMode?: "always" | "auto" | "off";
  /** Product data from the seller (authoritative). */
  details?: Details;
}): Promise<Stored> {
  const tryonMode = opts.tryonMode ?? (opts.kind === "tryon" ? "always" : "off");
  const tryon = tryonMode !== "off";
  const studioMode = opts.studioMode ?? "creative";
  if (!features.llm) throw notConfigured("llm", "AI image analysis is not connected on this server. An administrator must set OPENAI_API_KEY.");
  await assertWithinLimit(userId, "ai");
  const up = await getOwnedUpload(userId, uploadId);
  const lang = await userLanguage(userId);
  const needProduct = !opts.product;
  // a product analysed before product information existed: ask for it now (same call)
  const needInfo = !needProduct && !opts.product?.info?.detailed;
  const conceptLocal = CONCEPT_LOCAL.map((k) => `"${k}": ""`).join(", ");
  const productLocal = PRODUCT_LOCAL.map((k) => `"${k}": ""`).join(", ");
  const langName = LANGUAGE_NAME[lang] ?? "English";
  let productJson = lang === "en" ? PRODUCT_JSON : PRODUCT_JSON.replace(/}$/, `, "local": {${productLocal}} (these texts in ${langName}, for the seller)}`);
  // The try-on assessment is always made: every mode decides whether the product is shown worn.
  productJson = productJson.replace(/}$/, `, "tryon": ${TRYON_JSON.replace("LOCAL", lang === "en" ? "" : `, "local": {"placement": "", "reason": ""} (in ${langName})`)}}`);
  const system = `${DIRECTOR_SYSTEM}${studioMode === "auto" ? universalRules(opts.market ?? marketSpec(undefined), opts.withMain !== false) : studioMode === "marketplace" ? marketRules(opts.market ?? marketSpec(undefined), opts.withMain !== false) : MODE_RULES[studioMode]}${tryonMode === "always" ? TRYON_RULES : tryonMode === "auto" ? PRESENT_RULES : ""}
The SELLER language for "typography.headline" is ${langName}.
${needProduct || needInfo ? SPEC_RULES : ""}
Return JSON only, in English: {${needProduct ? `${productJson},\n` : needInfo ? `"productInfo": ${INFO_JSON},\n` : ""}"concepts": [${opts.count} × ${CONCEPT_JSON}]}`
    + (lang === "en" ? "" : `\nIn every concept also add "local": {${conceptLocal}} written in ${LANGUAGE_NAME[lang] ?? "English"} for the seller ("model": the person decision in one short phrase, "photography": light, camera and style in one short phrase).`);
  const parts = [
    opts.product ? `The product (already analysed): ${JSON.stringify({ ...opts.product, local: undefined })}.` : "",
    opts.previous ? `This is another photo of a product analysed before: ${JSON.stringify({ ...opts.previous, local: undefined })}. Update the analysis with what this photo shows.` : "",
    `Design ${opts.count} original advertising concept${opts.count > 1 ? "s, each clearly different from the others" : ""} for it.`,
    opts.avoid.length ? `Do not repeat these earlier concepts: ${opts.avoid.slice(0, 12).join("; ")}.` : "",
    styleBrief([opts.product?.category, opts.product?.subcategory, opts.product?.productType, opts.product?.productName, opts.previous?.category, opts.previous?.productName].filter(Boolean).join(" "), await recentStyles(userId), opts.count, studioMode === "premium" ? PREMIUM_FAMILIES : undefined),
    opts.instructions ? `The seller's directions: "${opts.instructions}".` : "Auto creative mode: decide everything yourself.",
    tryon && opts.modelPref && opts.modelPref !== "auto" ? `The seller wants ${opts.modelPref === "woman" ? "a woman" : "a man"} as the model (unless the product is for children).` : "",
    tryon && opts.product?.tryon ? `How it is worn: ${opts.product.tryon.placement}.` : "",
    sellerData(opts.details),
  ].filter(Boolean).join("\n");
  const raw = await completeJson<Record<string, unknown>>({
    system, prefer: "openai", maxTokens: 2800 + 1200 * opts.count + (needProduct || needInfo ? 2600 : 0),
    messages: [{ role: "user", content: parts, images: [{ mime: up.mime, data: await readUpload(up) }] }],
  });
  const rawProduct = (raw.product ?? {}) as Record<string, unknown>;
  // the information object is sometimes returned next to "product" instead of inside it: keep it either way
  const rawInfo = [rawProduct.info, raw.info, raw.productInfo].find((x) => x && typeof x === "object") as Record<string, unknown> | undefined;
  const fresh = opts.product
    ? (needInfo && rawInfo ? { ...opts.product, info: cleanInfo(rawInfo) } : opts.product)
    : cleanProduct({ ...rawProduct, ...(rawInfo ? { info: rawInfo } : {}) });
  // information that came back for the detailed checklist is not asked for again
  const product: Product = fresh.info && (needProduct || needInfo) ? { ...fresh, info: { ...fresh.info, detailed: true } } : fresh;
  const concepts = (Array.isArray(raw.concepts) ? raw.concepts : raw.concept ? [raw.concept] : [])
    .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
    .slice(0, opts.count)
    .map((c) => cleanConcept(c, product, opts.instructions))
    .map((c) => ({ ...c, mode: studioMode }))
    // Marketplace: at most one main image — the first concept, and only when one is wanted.
    .map((c, i) => (isListing(studioMode) && c.listingRole === "main" && (opts.withMain === false || i > 0) ? { ...c, listingRole: "lifestyle" as const } : c))
    // Try-on projects always show the product worn; otherwise the AI's own choice is kept (and a person wearing
    // a wearable product gets the try-on rules: the model choice, a child for children's products).
    .map((c) => ((tryonMode === "always" ? product.tryon?.wearable !== false : tryonMode === "auto" && product.tryon?.wearable === true && c.model.use) ? wornBy(c, product, opts.modelPref) : c))
    .filter((c) => c.scenePrompt || c.environment);
  if (!concepts.length) throw new AppError(502, "UPSTREAM_ERROR", "The AI returned no usable creative concept. Try again.", { service: "llm" });
  await recordAiRequest(userId, "scene_concepts");
  return { product, concepts };
}

/** Drops empty values; the previous price only counts when it is higher than the price. */
export function tidyDetails(d: z.infer<typeof detailsSchema>): Details {
  const out: Details = {};
  for (const k of ["name", "brand", "material", "size", "description"] as const) if (d[k]) out[k] = d[k];
  if (d.price) { out.price = d.price; out.currency = d.currency ?? "UZS"; if (d.oldPrice && d.oldPrice > d.price) out.oldPrice = d.oldPrice; }
  if (d.specs?.length) out.specs = d.specs;
  if (d.hidden?.length) out.hidden = d.hidden;
  const fields = tidySellerFields(d.fields);
  if (fields.length) out.fields = fields;
  if (d.sku) out.sku = d.sku;
  if (d.availability) out.availability = d.availability;
  return out;
}

/** The seller's product data for the AI (stage 1) — authoritative; also says whether a price exists for the cards. */
export function sellerData(d: Details | undefined) {
  const facts = [
    d?.name && `name: ${d.name}`, d?.brand && `brand: ${d.brand}`, d?.material && `material: ${d.material}`, d?.size && `size / dimensions: ${d.size}`,
    ...(d?.specs ?? []).map((x) => `${x.label}: ${x.value}`),
    ...sellerFieldsText(d),
    d?.price ? `price: ${d.price} ${d.currency ?? ""}`.trim() : "", d?.oldPrice && d.price && d.oldPrice > d.price ? `previous price: ${d.oldPrice} ${d.currency ?? ""}`.trim() : "",
    d?.description && `seller's description: ${d.description}`,
    d?.hidden?.length && `the seller marked these as wrong — do not use them: ${d.hidden.join(", ")}`,
  ].filter(Boolean);
  return `${facts.length ? `Seller-provided product data (authoritative; use it as given, never contradict or extend it): ${facts.join("; ")}.` : "The seller has not provided product data."} ${d?.price ? "A price is available for the cards." : "No price is available: never use \"price\" in cardInfo and never mention a price or discount."}`;
}
/** The seller's facts the image model must respect (material, size, brand). */
const sellerFacts = (d: Details | undefined) => [d?.material && `material: ${d.material}`, d?.size && `size: ${d.size}`, d?.brand && `brand: ${d.brand}`].filter(Boolean).join("; ");
/** What the analysis is sure about (type, colour…), so the image keeps the real product's look; never drawn as text. */
const knownFacts = (p: Product, d: Details | undefined) => imageFacts(productDetails(p, d));

/** Stage 2 prompt: the AI's scene, wrapped in fixed product-identity rules. */
const MODE_IMAGE: Record<"premium" | "creative", string> = {
  premium: "PREMIUM MODE — a luxury, high-end commercial photograph: an elegant luxury set; colour palette limited to black, white, gold, beige, champagne and ivory plus the product's own colours; professional studio lighting with sculpted highlights; cinematic shadows and refined reflections; a sophisticated, balanced composition with few, refined props; flawless high-end finish.",
  creative: "CREATIVE MODE — an original, unexpected but relevant advertising idea with creative lighting, an experimental camera angle and a distinctive atmosphere; every element supports the product.",
};
const MARKET_ANGLES = ["front view, straight on at the product's height", "three-quarter view from the front left", "side view (or back view for clothing and bags)", "close-up of the most important detail, still on the same plain background"];

/** Stage 2 prompt in Marketplace mode: the AI's design plan within the platform's rules. */
export function buildMarketplacePrompt(p: Product, c: Concept, spec: MarketSpec, person: boolean, variant = 0, seller?: Details) {
  const product = [p.productName, p.productType && `(${p.productType})`].filter(Boolean).join(" ");
  const details = [p.colors.length ? `colours: ${p.colors.join(", ")}` : "", p.materials.length ? `materials: ${p.materials.join(", ")}` : "", p.visibleDetails.length ? `details: ${p.visibleDetails.join("; ")}` : ""].filter(Boolean).join("; ");
  const crop = spec.ratio !== "1:1" && spec.ratio !== "2:3";
  const child = p.audience === "kids" || p.audience === "baby";
  const main = c.listingRole === "main";
  // Marketplace mode keeps the platform's plain main image; the universal studio only when the platform requires it.
  const plain = main && (c.mode !== "auto" || spec.plainMain);
  const how = c.model.interaction && c.model.interaction !== "none" ? c.model.interaction : "wearing";
  const texts = [c.typography?.headline ? "a headline" : "", c.typography?.features?.length ? "feature highlights" : ""].filter(Boolean).join(" and ");
  const panels = (c.cardInfo ?? []).some((b) => b === "price" || b === "benefits" || b === "specs");
  const space = texts && c.typography!.placement !== "none"
    ? ` Leave calm empty space at the ${c.typography!.placement} for ${texts} (added later as card text; draw no text).${panels ? ` Also keep the ${c.typography!.placement === "bottom" ? "top" : "bottom"} corners free of important product details: small price and information panels go there.` : ""}`
    : "";
  const personWho = `${child ? "a child model of a suitable age, fully and modestly dressed, natural catalogue pose" : "an adult model"}${c.model.description ? ` (${c.model.description})` : ""}`;
  const personRule = "A new, fictional person — never copy any person from the reference photo. Correct anatomy, natural hands and fingers.";
  return [
    `Professional e-commerce ${main ? "main listing" : "listing"} image for ${spec.label} of the product in the reference image: ${product}${details ? ` — ${details}` : ""}.`,
    sellerFacts(seller) ? `Seller's product data (true; keep the product consistent with it): ${sellerFacts(seller)}.` : "",
    knownFacts(p, seller) ? `Identified product facts (keep the product consistent with them; draw no text): ${knownFacts(p, seller)}.` : "",
    "THE PRODUCT MUST STAY EXACTLY THE SAME as in the reference image: the same shape, proportions, colours, print and pattern, logos, text, labels, materials and every visible detail. Do not redesign, simplify, recolour or replace it, and do not add features it does not have.",
    `Design concept "${c.title}": ${c.summary}`,
    p.notVisible ? `The reference does not show: ${p.notVisible}. Keep those parts simple and consistent with the visible design — do not invent details for them.` : "",
    plain
      ? `Background: a seamless, perfectly even ${colourName(spec.background)} background (${spec.background}) filling the whole frame — no scene and no props.`
      : [main ? "The main card image: an uncluttered composition, the product large and clearly the hero." : "", c.scenePrompt, c.environment && `Setting: ${c.environment}.`, c.atmosphere && `Atmosphere: ${c.atmosphere}.`, c.accessories.length ? `Decorative elements (few, complementary, never covering the product): ${c.accessories.join(", ")}.` : ""].filter(Boolean).join("\n"),
    c.palette || c.colors?.length ? `Colour palette: ${[c.palette, c.colors?.join(", ")].filter(Boolean).join(" — ")}.` : "",
    person && how === "wearing"
      ? `Shown worn: ${personWho} wearing the product ${p.tryon?.placement || "as it is meant to be worn"}${c.model.pose ? `, ${c.model.pose}` : ""}; styling that does not compete with the product${p.tryon?.outfit ? ` (${p.tryon.outfit})` : ""}. It is exactly this item, not a similar one: natural fit, drape and folds that follow the body. ${personRule}`
      : person
        ? `Shown with a person: ${personWho} ${how === "holding" ? "naturally holding or carrying" : how === "using" ? "using" : "presenting"} the product${c.model.pose ? `, ${c.model.pose}` : ""}; the hands never cover its front, logo or main details, and it keeps its real size relative to the person. ${personRule}`
        : main ? "The product alone: no person, no hands, no mannequin visible (clothing with an invisible-mannequin look that keeps its 3D shape; shoes as a pair)." : "",
    `Product position: ${c.productPosition || "centred"}, filling about ${spec.fill}% of the image's longer side, the whole product visible and nothing cropped.${crop ? ` Keep extra space above and below — the image will be cropped to ${spec.ratio}.` : ""}${space}`,
    `Lighting: ${c.lighting || "soft, even, colour-accurate studio lighting"}; true-to-life colours and materials${plain ? `; ${spec.shadow === "soft" ? "a soft natural contact shadow directly under the product" : "no shadow and no reflection"}` : ""}.`,
    `Camera: ${c.camera || "straight on at the product's height"}${variant > 0 ? `; this shot: ${MARKET_ANGLES[variant % MARKET_ANGLES.length]}` : ""}; no lens distortion; accurate proportions and scale.`,
    c.composition ? `Composition: ${c.composition}.` : "",
    "No text, captions, price tags, badges, watermarks, borders, frames or collages; no logos other than those on the product. Sharp, high-resolution commercial product photography.",
    c.forInstructions ? `Seller's directions (only if they do not break the marketplace rules): ${c.forInstructions}.` : "",
  ].filter(Boolean).join("\n");
}

export function buildScenePrompt(p: Product, c: Concept, instructions: string, variant = 0, tryon = false, seller?: Details) {
  const product = [p.productName, p.productType && `(${p.productType})`].filter(Boolean).join(" ");
  const details = [
    p.colors.length ? `colours: ${p.colors.join(", ")}` : "",
    p.materials.length ? `materials: ${p.materials.join(", ")}` : "",
    p.shape ? `shape: ${p.shape}` : "",
    p.visibleDetails.length ? `details: ${p.visibleDetails.join("; ")}` : "",
  ].filter(Boolean).join("; ");
  const person = !c.model.use ? "No person in the image."
    : c.model.age === "child"
      ? `A child model of a suitable age for the product, fully and modestly dressed, natural and happy catalogue pose (family-friendly commercial photo)${c.model.description ? `: ${c.model.description}` : ""}.`
      : `An adult model${c.model.description ? `: ${c.model.description}` : ""}.`;
  return [
    `Professional commercial advertising photograph of the product in the reference image: ${product}${details ? ` — ${details}` : ""}.`,
    sellerFacts(seller) ? `Seller's product data (true; keep the product consistent with it): ${sellerFacts(seller)}.` : "",
    knownFacts(p, seller) ? `Identified product facts (keep the product consistent with them; draw no text): ${knownFacts(p, seller)}.` : "",
    "THE PRODUCT MUST STAY EXACTLY THE SAME as in the reference image: the same shape, proportions, colours, print and pattern, logos, text, labels, materials, stitching and every visible detail. Do not redesign, simplify, recolour or replace it with a similar item, and do not add features it does not have.",
    p.notVisible ? `The reference does not show: ${p.notVisible}. Keep those parts simple and consistent with the visible design.` : "",
    tryon && p.tryon?.wearable ? [
      `VIRTUAL TRY-ON: the person is wearing the product from the reference image — ${p.tryon.placement || "exactly where it belongs on the body"}. It is the same item, not a similar one: identical colours, pattern, print, logos, shape and details.`,
      "Make it look really worn: correct size for the body, natural fit, drape, folds and creases that follow the body and pose, seams and edges in the right places, realistic fabric or material texture, correct perspective and contact shadows where it touches the body or the ground. Correct anatomy: natural hands, fingers, feet and face.",
      p.tryon.outfit ? `Rest of the outfit (simple, complementary, never covering or competing with the product): ${p.tryon.outfit}.` : "",
      `Framing: ${FRAMING[p.tryon.slot]}.`,
    ].filter(Boolean).join("\n") : "",
    c.mode === "premium" || c.mode === "creative" ? MODE_IMAGE[c.mode] : "",
    `Creative concept "${c.title}": ${c.summary}`,
    c.scenePrompt,
    c.environment ? `Setting: ${c.environment}.` : "",
    c.atmosphere ? `Atmosphere: ${c.atmosphere}.` : "",
    c.accessories.length ? `Props and styling (complementary, never covering the product): ${c.accessories.join(", ")}.` : "",
    person,
    c.model.use ? `${c.model.pose ? `Pose: ${c.model.pose}. ` : ""}${c.model.styling ? `Styling: ${c.model.styling}. ` : ""}Create a new, fictional person — never copy any person who appears in the reference photo; use the reference only for the product. Realistic proportions and natural skin.` : "",
    c.lighting ? `Lighting: ${c.lighting}.` : "",
    c.camera ? `Camera: ${c.camera}.` : "",
    c.composition ? `Composition: ${c.composition}.` : "",
    c.style ? `Photography style: ${c.style}${c.styleFamily && c.styleFamily !== "other" ? ` (${STYLE_FAMILIES[c.styleFamily].name})` : ""}.` : "",
    c.palette ? `Colour palette: ${c.palette}.` : "",
    c.effects ? `Visual effects: ${c.effects}.` : "",
    instructions ? `Seller's directions: ${instructions}.` : "",
    "The product is the main subject: sharp, fully visible, well lit. Realistic materials, light and shadows; high-end advertising quality. No text, captions, watermarks or borders. Logos and labels must not be distorted.",
    variant > 0 ? `Shot ${variant + 1}: a different angle or composition of the same concept and product.` : "",
  ].filter(Boolean).join("\n");
}

// ---------------------------------------------------------------- storage
type Kind = "scene" | "tryon";
type ProjectRow = { id: string; user_id: string; kind: Kind; name: string; upload_id: string; product_key: string; analysis_json: string | null; config_json: string; settings_json: string; created_at: string; updated_at: string };
type ItemRow = { id: string; project_id: string; user_id: string; generation_id: string; config_json: string; prompt: string; created_at: string };

const DEFAULT_CONFIG: Config = { mode: "auto", instructions: "", quality: "medium", ratio: "1:1", concept: null, modelPref: "auto", studioMode: "creative", platform: "uzum", tryon: "auto" };

/** How a project uses virtual try-on: always (try-on projects), automatically for wearable products, or not. */
const tryonModeOf = (kind: Kind, cfg: Config): "always" | "auto" | "off" =>
  kind === "tryon" ? "always" : cfg.tryon === "off" || (isListing(cfg.studioMode) && !marketSpec(cfg.platform).modelPhotos) ? "off" : "auto";
/** Whether this product is shown on a person in this project. */
/** A concept still matches the settings (mode, marketplace, directions) unless the seller edited it by hand. */
const matches = (c: Concept | null | undefined, cfg: Config, wanted: string): c is Concept =>
  Boolean(c) && (c!.edited || (c!.forInstructions === wanted && (c!.mode ?? "creative") === (cfg.studioMode ?? "creative") && (!isListing(cfg.studioMode) || c!.platform === cfg.platform)));

/**
 * Stage 1 for every mode: the AI (vision) analyses the product and designs the concepts — for Marketplace mode
 * within the chosen platform's image rules.
 */
/** Whether the project already has a main (plain background) marketplace image for this platform that did not fail. */
async function hasMainImage(projectId: string, platform: string | undefined) {
  return Boolean(await get(
    `SELECT 1 FROM scene_items i LEFT JOIN generations g ON g.id = i.generation_id
     WHERE i.project_id = ? AND json_extract(i.config_json, '$.concept.listingRole') = 'main'
       AND COALESCE(json_extract(i.config_json, '$.concept.platform'), 'uzum') = ? AND COALESCE(g.status, 'failed') <> 'failed'`,
    projectId, platform ?? "uzum"));
}

async function design(userId: string, uploadId: string, kind: Kind, cfg: Config, opts: {
  product?: Product | null; previous?: Product | null; count: number; avoid: string[];
  /** The project: in Marketplace mode a second main image is not designed when it already has one. */
  projectId?: string; withMain?: boolean;
}): Promise<Stored> {
  const studioMode = cfg.studioMode ?? "creative";
  const instructions = cfg.mode === "custom" ? cfg.instructions : "";
  const market = isListing(studioMode);
  const withMain = market && opts.withMain !== false && !(opts.projectId && await hasMainImage(opts.projectId, cfg.platform));
  const r = await direct(userId, uploadId, {
    ...opts, instructions, kind, modelPref: cfg.modelPref, studioMode, tryonMode: tryonModeOf(kind, cfg), details: cfg.details,
    ...(market ? { market: marketSpec(cfg.platform), withMain } : {}),
  });
  return market ? { ...r, concepts: r.concepts.map((c) => ({ ...c, platform: cfg.platform ?? "uzum" })) } : r;
}
/** The My Projects type and title prefix of each kind. */
const PROJECT_TYPE = { scene: "scene_project", tryon: "tryon_project" } as const;
const TITLE = { scene: "Scene", tryon: "Try-on" } as const;
const stored = (p: ProjectRow) => {
  const s = safeJson<Partial<Stored> | null>(p.analysis_json ?? "null", null);
  return s?.product ? { product: s.product, concepts: s.concepts ?? [] } : null;
};
const configOf = (p: ProjectRow): Config => ({ ...DEFAULT_CONFIG, ...safeJson<Partial<Config>>(p.config_json, {}) });

/** "kids dinosaur print t-shirt|clothing" — used to find earlier projects of the same kind of product. */
const productKey = (a: Product) => `${a.productName.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim()}|${a.category.toLowerCase()}`;
function similarity(a: string, b: string) {
  const [na, ca] = a.split("|"), [nb, cb] = b.split("|");
  if (!na || !nb || ca !== cb) return 0;
  const A = new Set(na.split(" ")), B = new Set(nb.split(" "));
  const inter = [...A].filter((x) => B.has(x)).length;
  return inter / new Set([...A, ...B]).size;
}

async function ownedProject(userId: string, id: string) {
  const p = await get<ProjectRow>("SELECT * FROM scene_projects WHERE id = ? AND user_id = ?", id, userId);
  if (!p) throw notFound("Project not found");
  return p;
}

async function serializeItem(userId: string, i: ItemRow) {
  let gen: { status: string; resultUrl: string | null; resultUploadId: string | null; error: string | null } = { status: "failed", resultUrl: null, resultUploadId: null, error: "The image was deleted" };
  try {
    const g = await getGeneration(userId, i.generation_id);
    gen = { status: g.status, resultUrl: g.resultUrl, resultUploadId: g.resultUploadId, error: g.error };
  } catch { /* removed from the history */ }
  const c = safeJson<{ concept?: Concept; instructions?: string; quality?: string; ratio?: string; favorite?: boolean }>(i.config_json, {});
  return { id: i.id, generationId: i.generation_id, favorite: Boolean(c.favorite), concept: c.concept ?? null, instructions: c.instructions ?? "", quality: c.quality ?? null, ratio: c.ratio ?? null, prompt: i.prompt, createdAt: i.created_at, ...gen };
}

/** An earlier project of the same kind of product, whose concept can be reused. */
async function findSimilar(userId: string, p: ProjectRow) {
  if (!p.product_key) return null;
  const rows = await all<ProjectRow>("SELECT * FROM scene_projects WHERE user_id = ? AND id != ? AND kind = ? AND product_key != '' ORDER BY updated_at DESC LIMIT 50", userId, p.id, p.kind);
  let best: ProjectRow | null = null, score = 0;
  for (const r of rows) { const s = similarity(p.product_key, r.product_key); if (s > score) { score = s; best = r; } }
  if (!best || score < 0.5 || !configOf(best).concept) return null;
  return { id: best.id, name: best.name, originalUrl: `/api/files/${best.upload_id}`, conceptTitle: configOf(best).concept!.local.title || configOf(best).concept!.title };
}

async function serializeProject(userId: string, p: ProjectRow, full = true) {
  const s = stored(p);
  const config = configOf(p);
  const settings = safeJson<Record<string, unknown>>(p.settings_json, {});
  const items = full ? await all<ItemRow>("SELECT * FROM scene_items WHERE project_id = ? AND user_id = ? ORDER BY created_at, rowid", p.id, userId) : [];
  const count = full ? items.length : ((await get<{ n: number }>("SELECT COUNT(*) AS n FROM scene_items WHERE project_id = ?", p.id))?.n ?? 0);
  return {
    id: p.id, kind: p.kind, name: p.name, uploadId: p.upload_id, originalUrl: `/api/files/${p.upload_id}`,
    product: s?.product ?? null,
    /** The detailed product information in force (seller data + verified + what the AI could support, with sources). */
    details: productDetails(s?.product ?? null, config.details, await userLanguage(userId)),
    notWearable: p.kind === "tryon" && s?.product?.tryon?.wearable === false, concepts: full ? s?.concepts ?? [] : undefined, config,
    analysisError: typeof settings.analysisError === "string" ? settings.analysisError : null,
    photos: Array.isArray(settings.photos) ? (settings.photos as string[]).map((id) => ({ uploadId: id, url: `/api/files/${id}` })) : [],
    cardGroups: Array.isArray(settings.cardGroups) ? settings.cardGroups : [],
    /** The detailed infographic card set (plan, pictures, located labels). */
    infographic: full ? await serializeInfographic(userId, (settings.infographic ?? null) as Infographic | null) : undefined,
    imageCount: count, createdAt: p.created_at, updatedAt: p.updated_at,
    items: full ? await Promise.all(items.map((i) => serializeItem(userId, i))) : undefined,
    similar: full ? await findSimilar(userId, p) : undefined,
  };
}

/** Keeps the product analysis and the concept history (newest first, at most 30). */
async function saveDirection(userId: string, p: ProjectRow, result: Stored, opts: { setCurrent: boolean; rename?: boolean }) {
  const old = stored(p);
  const concepts = [...result.concepts, ...(old?.concepts ?? [])].slice(0, 30);
  const config = configOf(p);
  if (opts.setCurrent) config.concept = result.concepts[0];
  const settings = safeJson<Record<string, unknown>>(p.settings_json, {});
  delete settings.analysisError;
  const name = opts.rename ? (result.product.local.productName || result.product.productName) : p.name;
  await run("UPDATE scene_projects SET name = ?, analysis_json = ?, config_json = ?, product_key = ?, settings_json = ?, updated_at = ? WHERE id = ?",
    name, JSON.stringify({ product: result.product, concepts }), JSON.stringify(config), productKey(result.product), JSON.stringify(settings), nowIso(), p.id);
  if (name !== p.name) await run("UPDATE projects SET title = ? WHERE user_id = ? AND type = ? AND ref_id = ?", `${TITLE[p.kind]} — ${name}`, userId, PROJECT_TYPE[p.kind], p.id);
}

/** Not configured and plan limits are shown to the user; other AI failures are stored so they can try again. */
async function keepError(p: ProjectRow, err: unknown) {
  if (err instanceof AppError && (err.code === "LIMIT_REACHED" || err.code === "SERVICE_NOT_CONFIGURED")) throw err;
  const settings = safeJson<Record<string, unknown>>(p.settings_json, {});
  settings.analysisError = err instanceof Error ? err.message : "The AI could not analyse the photo.";
  await run("UPDATE scene_projects SET settings_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(settings), nowIso(), p.id);
}

const avoidOf = (p: ProjectRow) => (stored(p)?.concepts ?? []).map((c) => c.title);
/** A concept the seller picks by hand is accepted for the current directions (it is not redesigned before generating). */
const accepted = (c: Concept, cfg: Config): Concept => ({ ...c, forInstructions: cfg.mode === "custom" ? cfg.instructions : "" });

// ---------------------------------------------------------------- API
scenesRouter.get("/options", (_req, res) => {
  res.json({ imageAi: features.imageGeneration, visionAi: features.llm, modes: STUDIO_MODES, platforms: marketSpecs(), styles: Object.fromEntries(FAMILY_KEYS.map((f) => [f, STYLE_FAMILIES[f].name])), counts: COUNTS, ratios: Object.keys(RATIOS), qualities: ["low", "medium", "high"], suggestions: SUGGESTIONS });
});

scenesRouter.get("/projects", async (req, res) => {
  const user = currentUser(req);
  // "all": AI photo lists smart-scene and earlier try-on projects together
  const kind = req.query.kind === "tryon" ? "tryon" : req.query.kind === "all" ? null : "scene";
  const rows = kind
    ? await all<ProjectRow>("SELECT * FROM scene_projects WHERE user_id = ? AND kind = ? ORDER BY updated_at DESC LIMIT 100", user.id, kind)
    : await all<ProjectRow>("SELECT * FROM scene_projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100", user.id);
  res.json({ items: await Promise.all(rows.map((p) => serializeProject(user.id, p, false))) });
});

const NOT_WORN = "This product is not worn on the body, so it cannot be tried on. Use Smart scene to photograph it.";

/**
 * A new project: the AI studies the photo and designs the first concept right away. Virtual try-on also starts
 * the photos at once (`generate`), so the seller only uploads the product.
 */
scenesRouter.post("/projects", requireVerified, serviceLimiter, async (req, res) => {
  const user = currentUser(req);
  const b = parseBody(req, z.object({
    uploadId: z.uuid(), instructions: z.string().trim().max(400).default(""),
    kind: z.enum(["scene", "tryon"]).default("scene"),
    modelPref: z.enum(["auto", "woman", "man"]).default("auto"),
    studioMode: z.enum(STUDIO_MODES).default("creative"),
    platform: z.string().refine((k) => k in marketSpecs(), "Unknown marketplace").default("uzum"),
    tryon: z.enum(["auto", "off"]).default("auto"),
    /** Optional product data from the seller (name, price, material…), used from the first plan on. */
    details: detailsSchema.optional(),
    generate: z.number().int().refine((n) => n === 0 || (COUNTS as readonly number[]).includes(n), "Choose 1, 2 or 4 photos").default(0),
    quality: z.enum(["low", "medium", "high"]).default("medium"),
    ratio: z.enum(Object.keys(RATIOS) as [keyof typeof RATIOS, ...(keyof typeof RATIOS)[]]).optional(),
  }));
  const up = await getOwnedUpload(user.id, b.uploadId);
  if (up.kind !== "product") throw badRequest("Choose an uploaded product image.");
  if (!features.llm) throw notConfigured("llm", "AI image analysis is not connected on this server. An administrator must set OPENAI_API_KEY.");
  await assertWithinLimit(user.id, "ai"); // checked before anything is stored
  const id = newId(), now = nowIso();
  const name = (up.original_name ?? "").replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim().slice(0, 120) || "Product";
  // Try-on photos are portrait by default: a person fits better.
  const config: Config = { ...DEFAULT_CONFIG, mode: b.instructions ? "custom" : "auto", instructions: b.instructions, modelPref: b.modelPref, quality: b.quality, ratio: b.ratio ?? (b.kind === "tryon" ? "2:3" : "1:1"), studioMode: b.studioMode, platform: b.platform, tryon: b.tryon, ...(b.details ? { details: tidyDetails(b.details) } : {}) };
  await run("INSERT INTO scene_projects (id,user_id,kind,name,upload_id,config_json,settings_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
    id, user.id, b.kind, name, up.id, JSON.stringify(config), JSON.stringify({ photos: [up.id] }), now, now);
  await run("INSERT OR IGNORE INTO projects (id,user_id,type,ref_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", newId(), user.id, PROJECT_TYPE[b.kind], id, `${TITLE[b.kind]} — ${name}`, now, now);
  let p = await ownedProject(user.id, id);
  let started: Awaited<ReturnType<typeof startMany>> | null = null;
  try {
    // Several photos at once: each gets its own concept, all designed in this one AI call.
    const r = await design(user.id, up.id, b.kind, config, { count: Math.max(1, b.generate), avoid: [] });
    await saveDirection(user.id, p, r, { setCurrent: true, rename: true });
    p = await ownedProject(user.id, id);
    if (b.generate > 0 && !(b.kind === "tryon" && r.product.tryon?.wearable === false)) {
      // The photos are counted in the plan; a limit reached here is shown, the analysis is kept.
      // Each photo is its own concept, all designed in the one AI call above.
      try { started = await startMany(user.id, p, r.product, Array.from({ length: b.generate }, (_, i) => r.concepts[i % r.concepts.length]), configOf(p), null); }
      catch (err) { if (!(err instanceof AppError && err.code === "LIMIT_REACHED")) throw err; started = { created: [], limitMessage: err.message, limitResetsAt: (err.details as { resetsAt?: string } | undefined)?.resetsAt ?? null }; }
    }
  } catch (err) {
    try { await keepError(p, err); } catch (shown) {
      // not configured / the plan limit was reached between the check and the call: nothing useful was made
      await run("DELETE FROM scene_projects WHERE id = ?", id);
      await run("DELETE FROM projects WHERE user_id = ? AND type = ? AND ref_id = ?", user.id, PROJECT_TYPE[b.kind], id);
      throw shown;
    }
  }
  res.status(201).json({ project: await serializeProject(user.id, await ownedProject(user.id, id)), limitMessage: started?.limitMessage ?? null, limitResetsAt: started?.limitResetsAt ?? null });
});

scenesRouter.get("/projects/:id", async (req, res) => {
  const user = currentUser(req);
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, param(req, "id"))) });
});

/** Analyse the product again and design a new first concept (after an error, or for a fresh start). */
scenesRouter.post("/projects/:id/analyze", requireVerified, serviceLimiter, async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  const cfg = configOf(p);
  try {
    const r = await design(user.id, p.upload_id, p.kind, cfg, { count: 1, avoid: avoidOf(p), projectId: p.id });
    await saveDirection(user.id, p, r, { setCurrent: true, rename: !stored(p) });
  } catch (err) { await keepError(p, err); }
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

/** New creative concept(s) for the known product, following the seller's directions in Custom mode. */
scenesRouter.post("/projects/:id/concepts", requireVerified, serviceLimiter, async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  const b = parseBody(req, z.object({ mode: z.enum(["auto", "custom"]).optional(), instructions: z.string().trim().max(400).optional(), count: z.number().int().min(1).max(4).default(1) }));
  const s = stored(p);
  if (!s) throw badRequest("The product has not been analysed yet. Press Analyse again.");
  const cfg = configOf(p);
  const mode = b.mode ?? cfg.mode, instructions = b.instructions ?? cfg.instructions;
  await run("UPDATE scene_projects SET config_json = ? WHERE id = ?", JSON.stringify({ ...cfg, mode, instructions }), p.id);
  const fresh = await ownedProject(user.id, p.id);
  const r = await design(user.id, p.upload_id, p.kind, { ...cfg, mode, instructions }, { product: s.product, count: b.count, avoid: avoidOf(p), projectId: p.id });
  await saveDirection(user.id, fresh, r, { setCurrent: true });
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)), concepts: r.concepts });
});

/** Another photo of the same product: analysed with the earlier analysis as context, with a new concept. */
scenesRouter.post("/projects/:id/photo", requireVerified, serviceLimiter, async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  const b = parseBody(req, z.object({ uploadId: z.uuid() }));
  const up = await getOwnedUpload(user.id, b.uploadId);
  if (up.kind !== "product") throw badRequest("Choose an uploaded product image.");
  const settings = safeJson<Record<string, unknown>>(p.settings_json, {});
  const photos = [...new Set([...(Array.isArray(settings.photos) ? settings.photos as string[] : [p.upload_id]), up.id])].slice(-10);
  await run("UPDATE scene_projects SET upload_id = ?, settings_json = ? WHERE id = ?", up.id, JSON.stringify({ ...settings, photos }), p.id);
  const fresh = await ownedProject(user.id, p.id);
  const cfg = configOf(fresh);
  try {
    const r = await design(user.id, up.id, p.kind, cfg, { previous: stored(p)?.product ?? null, count: 1, avoid: avoidOf(p), projectId: p.id });
    // A concept the seller edited by hand is kept as the current one.
    await saveDirection(user.id, fresh, r, { setCurrent: !cfg.concept?.edited });
  } catch (err) { await keepError(fresh, err); }
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

const conceptEdit = z.object({
  title: z.string().trim().min(1).max(80), summary: z.string().trim().max(400), environment: z.string().trim().max(300), atmosphere: z.string().trim().max(200),
  accessories: z.array(z.string().trim().min(1).max(80)).max(6), lighting: z.string().trim().max(200), camera: z.string().trim().max(160),
  composition: z.string().trim().max(200), style: z.string().trim().max(160), effects: z.string().trim().max(160),
  model: z.object({ use: z.boolean(), description: z.string().trim().max(200), pose: z.string().trim().max(160), styling: z.string().trim().max(200) }),
}).partial();

scenesRouter.patch("/projects/:id", async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  const b = parseBody(req, z.object({
    name: z.string().trim().min(1).max(120).optional(),
    mode: z.enum(["auto", "custom"]).optional(),
    instructions: z.string().trim().max(400).optional(),
    quality: z.enum(["low", "medium", "high"]).optional(),
    ratio: z.enum(Object.keys(RATIOS) as [keyof typeof RATIOS, ...(keyof typeof RATIOS)[]]).optional(),
    modelPref: z.enum(["auto", "woman", "man"]).optional(),
    studioMode: z.enum(STUDIO_MODES).optional(),
    platform: z.string().refine((k) => k in marketSpecs(), "Unknown marketplace").optional(),
    tryon: z.enum(["auto", "off"]).optional(),
    /** Make an earlier concept of this project the current one. */
    conceptId: z.uuid().optional(),
    /** Fine-tune the current concept by hand. */
    concept: conceptEdit.optional(),
    cardGroups: z.array(z.uuid()).max(50).optional(),
    /** Use an earlier photo of this project as the main one. */
    uploadId: z.uuid().optional(),
    /** The seller's product data (replaces the saved data); used by the next plans, images and cards. */
    details: detailsSchema.optional(),
  }));
  const cfg = configOf(p);
  const settings = safeJson<Record<string, unknown>>(p.settings_json, {});
  if (b.mode) cfg.mode = b.mode;
  if (b.instructions !== undefined) cfg.instructions = b.instructions;
  if (b.quality) cfg.quality = b.quality;
  if (b.ratio) cfg.ratio = b.ratio;
  // A new mode, marketplace or try-on choice: the next photos get a concept made for it.
  if (b.studioMode) cfg.studioMode = b.studioMode;
  if (b.platform) cfg.platform = b.platform;
  if (b.tryon) cfg.tryon = b.tryon;
  if (b.details) cfg.details = tidyDetails(b.details);
  if (b.modelPref && b.modelPref !== cfg.modelPref) {
    cfg.modelPref = b.modelPref;
    // the current concept is shown with the chosen model (try-on)
    const product = stored(p)?.product;
    if (p.kind === "tryon" && cfg.concept && product && product.tryon?.wearable !== false) cfg.concept = wornBy(cfg.concept, product, b.modelPref);
  }
  if (b.conceptId) {
    const c = (stored(p)?.concepts ?? []).find((x) => x.id === b.conceptId);
    if (!c) throw badRequest("This concept is not part of the project.");
    cfg.concept = accepted(c, cfg);
  }
  if (b.concept) {
    if (!cfg.concept) throw badRequest("There is no concept to change yet.");
    const product = stored(p)?.product;
    const m = b.concept.model ? { ...cfg.concept.model, ...b.concept.model } : cfg.concept.model;
    // the person rules still apply to a hand-edited concept
    const age = !m.use ? "none" : m.age !== "none" ? m.age : (product?.audience === "kids" || product?.audience === "baby" ? "child" : "adult");
    // Hand-edited texts replace the AI's translated ones, which no longer match.
    cfg.concept = { ...cfg.concept, ...b.concept, model: { ...m, age }, edited: true, local: {} };
  }
  if (b.cardGroups) settings.cardGroups = [...new Set(b.cardGroups)];
  let upload = p.upload_id;
  if (b.uploadId) {
    if (!(Array.isArray(settings.photos) && (settings.photos as string[]).includes(b.uploadId))) throw badRequest("This photo is not part of the project.");
    upload = (await getOwnedUpload(user.id, b.uploadId)).id;
  }
  await run("UPDATE scene_projects SET name = ?, config_json = ?, settings_json = ?, upload_id = ?, updated_at = ? WHERE id = ?",
    b.name ?? p.name, JSON.stringify(cfg), JSON.stringify(settings), upload, nowIso(), p.id);
  if (b.name) await run("UPDATE projects SET title = ? WHERE user_id = ? AND type = ? AND ref_id = ?", `${TITLE[p.kind]} — ${b.name}`, user.id, PROJECT_TYPE[p.kind], p.id);
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

/** Reuse the current concept of an earlier project (the same kind of product). */
scenesRouter.post("/projects/:id/apply-from", async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  const b = parseBody(req, z.object({ projectId: z.uuid() }));
  const src = await ownedProject(user.id, b.projectId);
  const c = configOf(src).concept;
  if (!c) throw badRequest("That project has no concept yet.");
  const s = stored(p);
  if (!s) throw badRequest("The product has not been analysed yet. Press Analyse again.");
  const copy: Concept = { ...c, id: newId(), createdAt: nowIso() };
  const cfg = configOf(p);
  // the seller's product data comes along when this project has none (the same product, entered once)
  const srcDetails = configOf(src).details;
  if (!cfg.details && srcDetails) cfg.details = srcDetails;
  await run("UPDATE scene_projects SET analysis_json = ?, config_json = ?, updated_at = ? WHERE id = ?",
    JSON.stringify({ product: s.product, concepts: [copy, ...s.concepts].slice(0, 30) }), JSON.stringify({ ...cfg, concept: accepted(copy, cfg) }), nowIso(), p.id);
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

scenesRouter.delete("/projects/:id", async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  await run("DELETE FROM scene_items WHERE project_id = ? AND user_id = ?", p.id, user.id);
  await run("DELETE FROM scene_projects WHERE id = ?", p.id);
  await run("DELETE FROM projects WHERE user_id = ? AND type = ? AND ref_id = ?", user.id, PROJECT_TYPE[p.kind], p.id);
  res.json({ ok: true });
});

async function startScene(userId: string, p: ProjectRow, product: Product, c: Concept, cfg: Config, variant: number) {
  const market = isListing(c.mode);
  const spec = marketSpec(c.platform ?? cfg.platform);
  // A person is shown when the AI decided so: Marketplace mode only for wearable products; the universal studio
  // also for holding, using or presenting (never "wearing" a product the analysis says is not worn).
  const person = c.mode === "auto" ? c.model.use && spec.modelPhotos && (c.model.interaction !== "wearing" || product.tryon?.wearable !== false)
    : market ? c.model.use && product.tryon?.wearable === true && spec.modelPhotos : p.kind === "tryon" ? product.tryon?.wearable !== false : tryonModeOf(p.kind, cfg) !== "off" && c.model.use && product.tryon?.wearable === true;
  const prompt = market ? buildMarketplacePrompt(product, c, spec, person, variant, cfg.details) : buildScenePrompt(product, c, cfg.mode === "custom" ? cfg.instructions : "", variant, person, cfg.details);
  // Marketplace images use the platform's format; 3:4 and 4:5 are cut from a portrait image.
  const size = market ? (spec.ratio === "1:1" ? "square" : "portrait") : RATIOS[cfg.ratio];
  const cropRatio = market && spec.ratio !== "1:1" && spec.ratio !== "2:3" ? spec.ratio : undefined;
  const g = await createGeneration(userId, {
    uploadId: p.upload_id, productName: product.productName, category: "Other", style: "auto", background: "auto",
    settings: {
      size, cropRatio, quality: cfg.quality, lighting: "soft", instructions: `${p.kind === "tryon" ? "Virtual try-on" : "Smart scene"} · ${c.mode ?? "creative"} · ${c.title}`, customPrompt: prompt,
      // remembered so the next images avoid this look
      creativeStyle: { family: c.styleFamily, title: c.title, environment: c.environment, camera: c.camera, lighting: c.lighting, composition: c.composition, palette: c.palette, pose: c.model.use ? c.model.pose : undefined },
    },
  });
  const row: ItemRow = {
    id: newId(), project_id: p.id, user_id: userId, generation_id: g.id as string,
    config_json: JSON.stringify({ concept: c, instructions: cfg.mode === "custom" ? cfg.instructions : "", quality: cfg.quality, ratio: cfg.ratio, variant }), prompt, created_at: nowIso(),
  };
  await run("INSERT INTO scene_items (id,project_id,user_id,generation_id,config_json,prompt,created_at) VALUES (?,?,?,?,?,?,?)",
    row.id, row.project_id, row.user_id, row.generation_id, row.config_json, row.prompt, row.created_at);
  return row;
}

/**
 * Start one photo per concept. `variantBase`: null = every photo is its own concept (no shot number);
 * otherwise shots are numbered after the photos already in the project. Stops at the plan's limit and keeps
 * what was started.
 */
async function startMany(userId: string, p: ProjectRow, product: Product, concepts: Concept[], cfg: Config, variantBase?: number | null) {
  const base = variantBase === null ? 0 : variantBase ?? ((await get<{ n: number }>("SELECT COUNT(*) AS n FROM scene_items WHERE project_id = ?", p.id))?.n ?? 0);
  const created: ItemRow[] = [];
  let limitMessage: string | null = null, limitResetsAt: string | null = null;
  for (let i = 0; i < concepts.length; i++) {
    try {
      created.push(await startScene(userId, p, product, concepts[i], cfg, variantBase === null ? 0 : base + i));
    } catch (err) {
      if (err instanceof Error && "status" in err && (err as { status: number }).status === 429 && created.length) {
        limitMessage = err.message;
        const d = (err as { details?: { resetsAt?: unknown } }).details;
        limitResetsAt = typeof d?.resetsAt === "string" ? d.resetsAt : null;
        break;
      }
      throw err;
    }
  }
  const now = nowIso();
  await run("UPDATE scene_projects SET updated_at = ? WHERE id = ?", now, p.id);
  // My Projects lists the latest work first
  await run("UPDATE projects SET updated_at = ? WHERE user_id = ? AND type = ? AND ref_id = ?", now, userId, PROJECT_TYPE[p.kind], p.id);
  return { created, limitMessage, limitResetsAt };
}

/**
 * Generate 1, 2 or 4 photos. "concepts": every photo is a different, newly designed concept (one AI text request
 * for all of them); "shots": the current concept, in different shots. In Custom mode a concept designed for other
 * directions is redesigned first, so the seller's directions are always followed.
 */
scenesRouter.post("/projects/:id/generate", requireVerified, serviceLimiter, async (req, res) => {
  const user = currentUser(req);
  let p = await ownedProject(user.id, param(req, "id"));
  const b = parseBody(req, z.object({
    count: z.number().int().refine((n) => (COUNTS as readonly number[]).includes(n), "Choose 1, 2 or 4 photos").default(1),
    /** "concepts" (default): every photo gets a fresh creative concept; "shots": shots of the current concept. */
    variety: z.enum(["concepts", "shots"]).default("concepts"),
    mode: z.enum(["auto", "custom"]).optional(),
    instructions: z.string().trim().max(400).optional(),
    quality: z.enum(["low", "medium", "high"]).optional(),
    ratio: z.enum(Object.keys(RATIOS) as [keyof typeof RATIOS, ...(keyof typeof RATIOS)[]]).optional(),
    studioMode: z.enum(STUDIO_MODES).optional(),
    platform: z.string().refine((k) => k in marketSpecs(), "Unknown marketplace").optional(),
  }));
  const s = stored(p);
  if (!s) throw badRequest("The product has not been analysed yet. Press Analyse again.");
  if (p.kind === "tryon" && s.product.tryon?.wearable === false) throw badRequest(NOT_WORN);
  const cfg: Config = { ...configOf(p), ...(b.mode ? { mode: b.mode } : {}), ...(b.instructions !== undefined ? { instructions: b.instructions } : {}), ...(b.quality ? { quality: b.quality } : {}), ...(b.ratio ? { ratio: b.ratio } : {}), ...(b.studioMode ? { studioMode: b.studioMode } : {}), ...(b.platform ? { platform: b.platform } : {}) };
  await run("UPDATE scene_projects SET config_json = ? WHERE id = ?", JSON.stringify(cfg), p.id);
  p = await ownedProject(user.id, p.id);
  const wanted = cfg.mode === "custom" ? cfg.instructions : "";
  let concepts: Concept[];
  let designed: Concept[] = [];
  let product = s.product;
  // A concept shown to the seller but not photographed yet is used first (they saw and accepted it).
  const current = cfg.concept;
  const unused = matches(current, cfg, wanted)
    && !(await get("SELECT 1 FROM scene_items WHERE project_id = ? AND json_extract(config_json, '$.concept.id') = ?", p.id, current.id));
  // Marketplace: every image is a new design (shots of one concept would repeat the same plain main image).
  const variety = isListing(cfg.studioMode) ? "concepts" : b.variety;
  if (variety === "concepts") {
    const need = b.count - (unused ? 1 : 0);
    if (need > 0) { const r = await design(user.id, p.upload_id, p.kind, cfg, { product: s.product, count: need, avoid: avoidOf(p), projectId: p.id, withMain: !(unused && current?.listingRole === "main") }); designed = r.concepts; product = r.product; }
    concepts = [...(unused ? [current!] : []), ...Array.from({ length: need }, (_, i) => designed[i % designed.length])];
  } else {
    let c = cfg.concept;
    if (!matches(c, cfg, wanted)) {
      const r = await design(user.id, p.upload_id, p.kind, cfg, { product: s.product, count: 1, avoid: avoidOf(p), projectId: p.id });
      designed = r.concepts; product = r.product;
      c = designed[0];
    }
    concepts = Array.from({ length: b.count }, () => c!);
  }
  // the design may have completed the analysis (product information): keep what it returned
  if (designed.length) { await saveDirection(user.id, p, { product, concepts: designed }, { setCurrent: true }); p = await ownedProject(user.id, p.id); }
  const r = await startMany(user.id, p, product, concepts, cfg, variety === "concepts" ? null : undefined);
  res.status(202).json({ items: await Promise.all(r.created.map((i) => serializeItem(user.id, i))), concepts: designed, limitMessage: r.limitMessage, limitResetsAt: r.limitResetsAt });
});

async function ownedItem(userId: string, id: string) {
  const i = await get<ItemRow>("SELECT * FROM scene_items WHERE id = ? AND user_id = ?", id, userId);
  if (!i) throw notFound("Image not found");
  return i;
}

/** The same concept again: "regenerate" replaces the picture, "variation" adds another shot. */
async function again(userId: string, itemId: string, replace: boolean) {
  const i = await ownedItem(userId, itemId);
  const p = await ownedProject(userId, i.project_id);
  const s = stored(p);
  if (!s) throw badRequest("The product has not been analysed yet. Press Analyse again.");
  const saved = safeJson<{ concept?: Concept; instructions?: string; quality?: Config["quality"]; ratio?: Config["ratio"] }>(i.config_json, {});
  const c = saved.concept ?? configOf(p).concept;
  if (!c) throw badRequest("There is no concept to change yet.");
  const cfg: Config = { ...configOf(p), mode: saved.instructions ? "custom" : "auto", instructions: saved.instructions ?? "", quality: saved.quality ?? "medium", ratio: saved.ratio ?? "1:1" };
  const n = (await get<{ n: number }>("SELECT COUNT(*) AS n FROM scene_items WHERE project_id = ?", p.id))?.n ?? 0;
  const row = await startScene(userId, p, s.product, c, cfg, n);
  await run("UPDATE scene_projects SET updated_at = ? WHERE id = ?", nowIso(), p.id);
  if (!replace) return serializeItem(userId, row);
  await run("UPDATE scene_items SET generation_id = ?, prompt = ?, config_json = ? WHERE id = ?", row.generation_id, row.prompt, row.config_json, i.id);
  await run("DELETE FROM scene_items WHERE id = ?", row.id);
  return serializeItem(userId, await ownedItem(userId, i.id));
}
scenesRouter.post("/items/:id/regenerate", requireVerified, serviceLimiter, async (req, res) => {
  res.status(202).json({ item: await again(currentUser(req).id, param(req, "id"), true) });
});
scenesRouter.post("/items/:id/variation", requireVerified, serviceLimiter, async (req, res) => {
  res.status(202).json({ item: await again(currentUser(req).id, param(req, "id"), false) });
});

/** Make the concept of a photo the current one again (it is added to the history if it is not there). */
scenesRouter.post("/items/:id/use-concept", async (req, res) => {
  const user = currentUser(req);
  const i = await ownedItem(user.id, param(req, "id"));
  const p = await ownedProject(user.id, i.project_id);
  const c = safeJson<{ concept?: Concept }>(i.config_json, {}).concept;
  if (!c) throw badRequest("This photo has no concept saved.");
  const s = stored(p);
  const concepts = s ? (s.concepts.some((x) => x.id === c.id) ? s.concepts : [c, ...s.concepts].slice(0, 30)) : [c];
  await run("UPDATE scene_projects SET analysis_json = ?, config_json = ?, updated_at = ? WHERE id = ?",
    JSON.stringify({ product: s?.product, concepts }), JSON.stringify({ ...configOf(p), concept: accepted(c, configOf(p)) }), nowIso(), p.id);
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

/** Mark a photo as a favourite (or not). */
scenesRouter.patch("/items/:id", async (req, res) => {
  const user = currentUser(req);
  const i = await ownedItem(user.id, param(req, "id"));
  const b = parseBody(req, z.object({ favorite: z.boolean() }));
  const c = safeJson<Record<string, unknown>>(i.config_json, {});
  await run("UPDATE scene_items SET config_json = ? WHERE id = ?", JSON.stringify({ ...c, favorite: b.favorite }), i.id);
  res.json({ item: await serializeItem(user.id, await ownedItem(user.id, i.id)) });
});

scenesRouter.delete("/items/:id", async (req, res) => {
  const user = currentUser(req);
  const i = await ownedItem(user.id, param(req, "id"));
  await run("DELETE FROM scene_items WHERE id = ?", i.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- detailed infographic card sets
const infographicOf = (p: ProjectRow) => (safeJson<Record<string, unknown>>(p.settings_json, {}).infographic ?? null) as Infographic | null;
async function saveInfographic(p: ProjectRow, ig: Infographic | null) {
  const settings = safeJson<Record<string, unknown>>(p.settings_json, {});
  if (ig) settings.infographic = { ...ig, updatedAt: nowIso() }; else delete settings.infographic;
  await run("UPDATE scene_projects SET settings_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(settings), nowIso(), p.id);
}
/** Each card with the state of its picture. */
async function serializeInfographic(userId: string, ig: Infographic | null) {
  if (!ig) return null;
  return {
    ...ig,
    cards: await Promise.all(ig.cards.map(async (c) => {
      let image: { status: string; resultUrl: string | null; resultUploadId: string | null; error: string | null } = { status: "not_started", resultUrl: null, resultUploadId: null, error: null };
      if (c.generationId) {
        try { const g = await getGeneration(userId, c.generationId); image = { status: g.status, resultUrl: g.resultUrl, resultUploadId: g.resultUploadId, error: g.error }; }
        catch { image = { status: "failed", resultUrl: null, resultUploadId: null, error: "The image was deleted" }; }
      }
      return { ...c, image };
    })),
  };
}
const sizeOfSpec = (s: string) => { const m = /(\d+)\D+(\d+)/.exec(s); return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 1080, h: 1080 }; };

/** One AI image for a card (counted in the plan; a failed one is given back). */
async function startInfographicImage(userId: string, p: ProjectRow, product: Product, card: InfoCard, ig: Infographic, details: Details | undefined) {
  const spec = marketSpec(ig.platform);
  const view = productDetails(product, details, await userLanguage(userId));
  const g = await createGeneration(userId, {
    uploadId: p.upload_id, productName: view.name.value || product.productName, category: "Other", style: "auto", background: "auto",
    settings: {
      size: ig.ratio === "1:1" ? "square" : "portrait", cropRatio: ig.ratio !== "1:1" && ig.ratio !== "2:3" ? ig.ratio : undefined, quality: ig.quality, lighting: "soft",
      instructions: `Infographic · ${card.type} · ${card.title}`, customPrompt: buildInfographicPrompt(product, card, view, spec),
    },
  });
  return g.id as string;
}
const limitOf = (err: unknown) => (err instanceof AppError && err.code === "LIMIT_REACHED"
  ? { message: err.message, resetsAt: (err.details as { resetsAt?: string } | undefined)?.resetsAt ?? null } : null);

/**
 * Plan the infographic set (one AI text request: the vision model designs the cards from the photo and the
 * product data) and start one AI image per card. A new set replaces the previous plan; saved cards stay in
 * My Projects.
 */
scenesRouter.post("/projects/:id/infographic", requireVerified, serviceLimiter, async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  const b = parseBody(req, z.object({ max: z.number().int().min(3).max(6).default(6), quality: z.enum(["low", "medium", "high"]).optional() }));
  const s = stored(p);
  if (!s) throw badRequest("The product has not been analysed yet. Press Analyse again.");
  if (!features.llm) throw notConfigured("llm", "AI image analysis is not connected on this server. An administrator must set OPENAI_API_KEY.");
  await assertWithinLimit(user.id, "ai");
  const cfg = configOf(p);
  const lang = await userLanguage(user.id);
  const spec = marketSpec(cfg.platform);
  const view = productDetails(s.product, cfg.details, lang);
  const up = await getOwnedUpload(user.id, p.upload_id);
  const raw = await completeJson<Record<string, unknown>>({
    system: await planSystem(LANGUAGE_NAME[lang] ?? "English", spec, b.max), prefer: "openai", maxTokens: 6500,
    messages: [{ role: "user", content: planText(view, s.product, spec), images: [{ mime: up.mime, data: await readUpload(up) }] }],
  });
  const plan = await cleanPlan(raw, view, { max: b.max, modelPhotos: spec.modelPhotos, kids: s.product.audience === "kids" || s.product.audience === "baby" });
  if (!plan.cards.length) throw new AppError(502, "UPSTREAM_ERROR", "The AI returned no usable infographic plan. Try again.", { service: "llm" });
  await recordAiRequest(user.id, "infographic_plan");
  const now = nowIso();
  const ig: Infographic = { id: newId(), createdAt: now, updatedAt: now, platform: cfg.platform ?? "uzum", ratio: spec.ratio, size: sizeOfSpec(spec.size), quality: b.quality ?? cfg.quality, ...plan };
  let limit: ReturnType<typeof limitOf> = null;
  for (const card of ig.cards) {
    try { card.generationId = await startInfographicImage(user.id, p, s.product, card, ig, cfg.details); }
    catch (err) { limit = limitOf(err); if (!limit) throw err; break; } // the plan is kept: the rest can be made later
  }
  await saveInfographic(p, ig);
  await run("UPDATE projects SET updated_at = ? WHERE user_id = ? AND type = ? AND ref_id = ?", nowIso(), user.id, PROJECT_TYPE[p.kind], p.id);
  res.status(201).json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)), limitMessage: limit?.message ?? null, limitResetsAt: limit?.resetsAt ?? null });
});

async function infographicCard(userId: string, projectId: string, cardId: string) {
  const p = await ownedProject(userId, projectId);
  const ig = infographicOf(p);
  const card = ig?.cards.find((c) => c.id === cardId);
  if (!ig || !card) throw notFound("Card not found");
  return { p, ig, card };
}

/** A new picture for one card (same design; its labels are located again). */
scenesRouter.post("/projects/:id/infographic/cards/:cardId/regenerate", requireVerified, serviceLimiter, async (req, res) => {
  const user = currentUser(req);
  const { p, ig, card } = await infographicCard(user.id, param(req, "id"), param(req, "cardId"));
  const s = stored(p);
  if (!s) throw badRequest("The product has not been analysed yet. Press Analyse again.");
  const generationId = await startInfographicImage(user.id, p, s.product, card, ig, configOf(p).details);
  // the saved copy stays in My Projects as the earlier version; the new picture is saved as a new card
  const reset = { ...card, generationId, savedCardId: undefined, located: false, productBox: null, callouts: card.callouts.map((k) => ({ ...k, point: null, box: null })), closeups: card.closeups.map((k) => ({ ...k, box: null })) };
  await saveInfographic(p, { ...ig, cards: ig.cards.map((c) => (c.id === card.id ? reset : c)) });
  res.status(202).json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

/**
 * Find the labelled parts in the finished pictures (one AI text request for all of them), so every connector
 * line ends on its component. Parts that are not found get a numbered label without a line.
 */
scenesRouter.post("/projects/:id/infographic/locate", requireVerified, serviceLimiter, async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  const ig = infographicOf(p);
  if (!ig) throw badRequest("Create the infographic set first.");
  const ready: { card: InfoCard; uploadId: string }[] = [];
  for (const c of ig.cards) {
    if (c.located || !c.generationId) continue;
    try { const g = await getGeneration(user.id, c.generationId); if (g.status === "succeeded" && g.resultUploadId) ready.push({ card: c, uploadId: g.resultUploadId }); } catch { /* deleted */ }
  }
  if (ready.length) {
    if (!features.llm) throw notConfigured("llm", "AI image analysis is not connected on this server. An administrator must set OPENAI_API_KEY.");
    await assertWithinLimit(user.id, "ai");
    let located: InfoCard[] | null = null;
    try {
      const images = await Promise.all(ready.map(async (r) => { const u = await getOwnedUpload(user.id, r.uploadId); return { mime: u.mime, data: await readUpload(u) }; }));
      const raw = await completeJson<Record<string, unknown>>({
        system: LOCATE_SYSTEM, prefer: "openai", maxTokens: 400 + 260 * ready.reduce((n, r) => n + 1 + locateTargets(r.card).length, 0),
        messages: [{ role: "user", content: locateText(ready.map((r) => r.card)), images }],
      });
      located = cleanLocate(raw, ready.map((r) => r.card));
      await recordAiRequest(user.id, "infographic_locate");
    } catch (err) {
      if (err instanceof AppError && (err.code === "LIMIT_REACHED" || err.code === "SERVICE_NOT_CONFIGURED")) throw err;
      await saveInfographic(p, { ...ig, locateError: err instanceof Error ? err.message : "The labels could not be placed." });
      return res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
    }
    // the set may have changed meanwhile (a card regenerated): only matching pictures are updated
    const fresh = infographicOf(await ownedProject(user.id, p.id)) ?? ig;
    const byId = new Map(located.map((c, i) => [c.id, { c, gen: ready[i].card.generationId }]));
    await saveInfographic(await ownedProject(user.id, p.id), { ...fresh, locateError: undefined, cards: fresh.cards.map((c) => { const l = byId.get(c.id); return l && l.gen === c.generationId ? l.c : c; }) });
  }
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

const calloutEdit = z.object({ id: z.string().max(40), label: z.string().trim().max(60), detail: z.string().trim().max(120) });
/** Reorder the cards, correct their texts, or link the saved, editable cards (My Projects). */
scenesRouter.patch("/projects/:id/infographic", async (req, res) => {
  const user = currentUser(req);
  const p = await ownedProject(user.id, param(req, "id"));
  const ig = infographicOf(p);
  if (!ig) throw badRequest("Create the infographic set first.");
  const b = parseBody(req, z.object({
    order: z.array(z.string().max(40)).max(12).optional(),
    cards: z.array(z.object({ id: z.string().max(40), title: z.string().trim().max(80).optional(), subtitle: z.string().trim().max(160).optional(), savedCardId: z.uuid().nullable().optional(), callouts: z.array(calloutEdit).max(8).optional() })).max(12).optional(),
    groupId: z.uuid().nullable().optional(),
  }));
  let cards = ig.cards;
  if (b.order) {
    if (b.order.length !== cards.length || !cards.every((c) => b.order!.includes(c.id))) throw badRequest("The order must list every card once.");
    cards = b.order.map((id) => cards.find((c) => c.id === id)!);
  }
  for (const e of b.cards ?? []) {
    const i = cards.findIndex((c) => c.id === e.id);
    if (i < 0) throw badRequest("This card is not part of the set.");
    const c = cards[i];
    cards[i] = {
      ...c, ...(e.title !== undefined ? { title: e.title || c.title } : {}), ...(e.subtitle !== undefined ? { subtitle: e.subtitle } : {}),
      ...(e.savedCardId !== undefined ? { savedCardId: e.savedCardId ?? undefined } : {}),
      // the seller's wording replaces the AI's; a corrected callout counts as the seller's information
      ...(e.callouts ? { callouts: c.callouts.map((k) => { const x = e.callouts!.find((y) => y.id === k.id); return x ? { ...k, label: x.label || k.label, detail: x.detail, source: x.label !== k.label || x.detail !== k.detail ? "seller" as const : k.source } : k; }) } : {}),
    };
  }
  if (b.groupId !== undefined) {
    if (b.groupId && !(await get("SELECT 1 FROM product_cards WHERE user_id = ? AND group_id = ? LIMIT 1", user.id, b.groupId))) throw notFound("Card set not found");
    if (b.groupId) {
      const settings = safeJson<Record<string, unknown>>(p.settings_json, {});
      const groups = Array.isArray(settings.cardGroups) ? settings.cardGroups as string[] : [];
      if (!groups.includes(b.groupId)) { settings.cardGroups = [...groups, b.groupId]; await run("UPDATE scene_projects SET settings_json = ? WHERE id = ?", JSON.stringify(settings), p.id); }
    }
  }
  await saveInfographic(await ownedProject(user.id, p.id), { ...ig, cards, ...(b.groupId !== undefined ? { groupId: b.groupId ?? undefined } : {}) });
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

/** Remove one card from the set (a saved copy in My Projects is kept). */
scenesRouter.delete("/projects/:id/infographic/cards/:cardId", async (req, res) => {
  const user = currentUser(req);
  const { p, ig, card } = await infographicCard(user.id, param(req, "id"), param(req, "cardId"));
  await saveInfographic(p, ig.cards.length > 1 ? { ...ig, cards: ig.cards.filter((c) => c.id !== card.id) } : null);
  res.json({ project: await serializeProject(user.id, await ownedProject(user.id, p.id)) });
});

/** For My Projects. */
export async function sceneProjectSummary(userId: string, id: string) {
  const p = await ownedProject(userId, id);
  const rows = await all<ItemRow>("SELECT * FROM scene_items WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 12", p.id, userId);
  let thumb: string | null = null;
  for (const r of rows) { const it = await serializeItem(userId, r); if (it.resultUrl) { thumb = it.resultUrl; break; } }
  const n = (await get<{ n: number }>("SELECT COUNT(*) AS n FROM scene_items WHERE project_id = ?", p.id))?.n ?? 0;
  return { name: p.name, thumbnailUrl: thumb ?? `/api/files/${p.upload_id}`, imageCount: n };
}
