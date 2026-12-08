/**
 * Detailed product information ("Mahsulot haqida batafsil"): a structured, category-aware product specification.
 *
 * Data flow: the vision model looks at the uploaded photo and fills a checklist chosen for the product's category
 * (clothing, shoes, electronics, furniture, perfume…), section by section, saying for every value HOW it knows it:
 *   "visible"  — seen in the photo (colour, collar, pockets, number of buttons…)
 *   "printed"  — read from text on the product, its label or packaging ("500 ml", "100% cotton", a model number)
 *   "inferred" — a reasonable guess that is NOT a fact (shown as unverified, never on a card or in the image prompt)
 * Fields it cannot determine stay in the list with an empty value, so the seller sees what is missing.
 *
 * The analysis is checked on the server, not just trusted: a photo cannot tell a price, a SKU, stock, real
 * dimensions or weight, hidden internal construction, composition percentages, ingredients or technical figures,
 * so such values are kept only when they were read from printed text — otherwise they become "unknown".
 * Prices, discounts, SKU and availability come from the seller only.
 *
 * The seller's data (config.details) always wins over the AI's; `productDetails()` merges both into the single
 * view the API returns, the cards show and the next image prompts use. A source "verified" is supported for data
 * from a product database or marketplace import; nothing in this server produces it yet.
 */
import { z } from "zod";

export const SPEC_SECTIONS = ["general", "material", "internal", "exterior", "technical", "dimensions", "pricing", "benefits", "extra"] as const;
export type SpecSection = (typeof SPEC_SECTIONS)[number];
export const CATEGORY_GROUPS = ["clothing", "shoes", "bags", "jewelry", "accessories", "electronics", "appliances", "furniture", "home", "beauty", "perfume", "food", "kids_toys", "sports", "auto", "other"] as const;
export type CategoryGroup = (typeof CATEGORY_GROUPS)[number];
export type SpecSource = "ai" | "seller" | "verified" | "unknown";
export const EVIDENCE = ["visible", "printed", "inferred"] as const;
export type Evidence = (typeof EVIDENCE)[number];
export const AVAILABILITY = ["in_stock", "out_of_stock", "preorder", "limited"] as const;
export type Availability = (typeof AVAILABILITY)[number];

/** One characteristic as the AI stored it. */
export type SpecField = { section: SpecSection; key: string; label: string; value: string; source: "ai" | "unknown" | "verified"; evidence?: Evidence };
/** A characteristic the seller entered or corrected (it replaces the AI's field with the same section + key). */
export type SellerField = { section: SpecSection; key: string; label: string; value: string };

/** What the AI checks for each kind of product, section by section (English keys; labels are written by the AI). */
const COMMON: Partial<Record<SpecSection, string[]>> = {
  general: ["product_type", "category", "subcategory", "model", "main_color", "color_variants", "style", "target_audience"],
  benefits: ["intended_use", "key_advantages", "suitable_for"],
  extra: ["care_instructions", "country_of_origin", "warranty", "package_contents"],
};
export const CATEGORY_CHECKLIST: Record<CategoryGroup, Partial<Record<SpecSection, string[]>>> = {
  clothing: {
    general: ["fit", "season"], material: ["fabric_type", "composition", "texture", "fabric_thickness", "finish"],
    internal: ["inner_lining", "insulation", "inner_layers"],
    exterior: ["collar", "sleeves", "closure", "buttons", "zippers", "pockets", "seams_stitching", "print_or_pattern", "hem_and_cuffs"],
    technical: ["stretch"], dimensions: ["available_sizes", "length"],
  },
  shoes: {
    general: ["season", "usage"], material: ["upper_material", "sole_material", "lining_material", "insole_material"],
    internal: ["insole_structure", "inner_lining", "cushioning"],
    exterior: ["closure_type", "toe_shape", "heel_type", "sole_construction", "decorative_details"],
    technical: ["waterproofing"], dimensions: ["available_sizes", "heel_height"],
  },
  bags: {
    material: ["main_material", "lining_material", "hardware_material"], internal: ["compartments", "inner_pockets", "inner_lining"],
    exterior: ["closure", "straps_and_handles", "outer_pockets", "hardware"], technical: ["capacity"], dimensions: ["height", "width", "depth", "weight"],
  },
  jewelry: { material: ["metal", "stones", "plating", "finish"], exterior: ["design", "setting", "clasp"], dimensions: ["size", "weight"] },
  accessories: {
    material: ["main_material", "secondary_materials"], exterior: ["design_elements", "closure", "hardware"],
    technical: ["mechanism", "water_resistance"], dimensions: ["size"],
  },
  electronics: {
    material: ["body_material"], internal: ["processor_chipset", "memory_storage", "internal_components"],
    exterior: ["buttons_and_controls", "visible_ports", "display", "camera_modules"],
    technical: ["processor", "battery_capacity", "display_specs", "connectivity", "compatibility", "power", "operating_system"],
    dimensions: ["height", "width", "depth", "weight"],
  },
  appliances: {
    material: ["body_material"], internal: ["motor_or_heating_element", "internal_components"], exterior: ["controls", "display", "attachments"],
    technical: ["power", "capacity", "voltage", "modes"], dimensions: ["height", "width", "depth", "weight"],
  },
  furniture: {
    material: ["frame_material", "upholstery", "filling_material", "finish"], internal: ["support_structure", "springs", "frame_construction"],
    exterior: ["legs", "armrests", "design", "moving_parts"], technical: ["load_capacity", "assembly", "transformation_mechanism"],
    dimensions: ["height", "width", "depth", "seat_height", "weight"],
  },
  home: { material: ["main_material", "secondary_materials"], exterior: ["design", "finish", "components"], technical: ["capacity"], dimensions: ["height", "width", "depth", "weight"] },
  beauty: {
    material: ["ingredients", "texture_or_formula", "packaging_material"], exterior: ["packaging_type", "applicator_or_dispenser"],
    technical: ["volume", "product_form", "skin_or_hair_type"], extra: ["shelf_life"],
  },
  perfume: {
    material: ["fragrance_notes", "bottle_material", "packaging_material"], exterior: ["bottle_design", "cap", "sprayer"],
    technical: ["volume", "concentration"], dimensions: ["bottle_height"],
  },
  food: { material: ["ingredients", "allergens"], exterior: ["packaging"], technical: ["net_weight_or_volume", "nutrition", "shelf_life", "storage"] },
  kids_toys: { material: ["main_material"], exterior: ["components", "moving_parts"], technical: ["age_range", "batteries", "safety"], dimensions: ["height", "width", "depth"] },
  sports: { material: ["main_material"], exterior: ["design", "grip"], technical: ["level", "usage"], dimensions: ["size", "weight"] },
  auto: { material: ["main_material"], exterior: ["design", "components"], technical: ["compatibility", "fitment"], dimensions: ["size"] },
  other: { material: ["main_material", "secondary_materials"], exterior: ["design_elements", "components"], technical: ["key_specifications"], dimensions: ["height", "width", "length", "weight"] },
};

/** The checklist for the prompt: every group with its section keys (compact). */
export function checklistText() {
  const merged = (g: CategoryGroup) => SPEC_SECTIONS.filter((s) => s !== "pricing")
    .map((s) => [s, [...(COMMON[s] ?? []), ...(CATEGORY_CHECKLIST[g][s] ?? [])]] as const)
    .filter(([, keys]) => keys.length)
    .map(([s, keys]) => `${s}: ${keys.join(", ")}`).join("; ");
  return CATEGORY_GROUPS.map((g) => `- ${g}: ${merged(g)}`).join("\n");
}

/** The JSON the vision model returns inside "info" (see INFO_JSON in routes.ts). */
export const SPEC_JSON = `"group": "${CATEGORY_GROUPS.join("|")}",
    "specs": [{"section": "${SPEC_SECTIONS.filter((s) => s !== "pricing").join("|")}", "key": "a key from the checklist of the group (or a short snake_case key for another important characteristic)", "label": "the characteristic's name in the SELLER language", "value": "the value in the SELLER language, or empty when it cannot be determined", "evidence": "visible|printed|inferred"}],
    "cardFacts": ["3–6 keys of the most important characteristics for the advertising card — only values that are visible or printed (or the seller's), never inferred ones"]`;

export const SPEC_RULES = `
DETAILED PRODUCT ANALYSIS ("info.specs"): first choose "group" for the product, then go through EVERY key of that group's checklist below and add one entry per key (plus other important characteristics you clearly see). Use "evidence":
- "visible": you can see it in the photo (colour, collar type, number of pockets, zipper, stitching, sole pattern, visible ports, legs…);
- "printed": you READ it from text on the product, its label, tag or packaging (e.g. "500 ml", "100% cotton", a model name) — quote it faithfully;
- "inferred": a likely but unconfirmed guess (e.g. the fabric looks like cotton) — mark it honestly.
Leave "value" empty (and evidence "inferred") when the photo cannot tell it. NEVER invent: any price or discount, SKU, stock, exact dimensions or weight, hidden internal construction, composition percentages, ingredients, fragrance notes, processor, battery, power or other technical figures, warranty or origin — unless printed text in the photo states them. Brand only if a logo or name is clearly readable. Internal structure only when it is actually visible (e.g. an open bag shows its lining and compartments). Never output a "pricing" section: prices come from the seller.
Checklists by group:
${checklistText()}`;

const SECTION_SET = new Set<string>(SPEC_SECTIONS);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : typeof v === "number" ? String(v).slice(0, max) : "");
export const slugKey = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "field";
/** Values that say "unknown" in any of the app's languages are treated as empty. */
const EMPTY = /^(-+|—|n\/?a|none|unknown|not visible|not specified|cannot be determined|aniqlanmagan|noma'?lum|ma'lumot mavjud emas|неизвестно|не указано|не определено|нет данных)$/i;

/** Keys whose value a photo can only give when it is printed on the product or packaging. */
const PRINTED_ONLY = /(^|_)(sku|barcode|price|discount|availability|stock|weight|ingredients?|allergens?|nutrition|fragrance_notes|warranty|origin|certific|shelf_life|composition|battery|processor|chipset|memory|storage|power|voltage|capacity|load_capacity|concentration|volume|net_weight)/;

/**
 * The server-side guard: a value the photo cannot support becomes "unknown" (empty), whatever the model said.
 * Returns the field as it may be stored.
 */
export function guardField(f: SpecField): SpecField {
  if (f.source !== "ai" || !f.value) return f;
  const unknown: SpecField = { ...f, value: "", source: "unknown", evidence: undefined };
  const printed = f.evidence === "printed";
  if (f.section === "pricing") return unknown;
  if (PRINTED_ONLY.test(f.key) && !printed) return unknown;
  // real dimensions cannot be measured from a photo
  if (f.section === "dimensions" && !printed) return unknown;
  // hidden construction is never guessed
  if (f.section === "internal" && f.evidence === "inferred") return unknown;
  // figures (mAh, GHz, W, GB, %, cm…) need readable text
  if ((f.section === "technical" || f.section === "extra" || f.section === "material") && /\d/.test(f.value) && !printed) return unknown;
  return f;
}

/** Cleans the model's "specs" list: known sections, short texts, one entry per section + key, guarded. */
export function cleanSpecs(raw: unknown): SpecField[] {
  const seen = new Set<string>();
  const out: SpecField[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const section = String(o.section ?? "").toLowerCase().trim();
    if (!SECTION_SET.has(section) || section === "pricing") continue;
    const label = str(o.label, 60);
    const key = slugKey(str(o.key, 60) || label);
    let value = str(o.value, 300);
    if (EMPTY.test(value)) value = "";
    const evidence = (EVIDENCE as readonly string[]).includes(String(o.evidence)) ? (o.evidence as Evidence) : "inferred";
    const id = `${section}:${key}`;
    if (!label || seen.has(id)) continue;
    seen.add(id);
    out.push(guardField({ section: section as SpecSection, key, label, value, source: value ? "ai" : "unknown", evidence: value ? evidence : undefined }));
    if (out.length >= 80) break;
  }
  return out;
}

export const cleanGroup = (v: unknown): CategoryGroup => ((CATEGORY_GROUPS as readonly string[]).includes(String(v)) ? (v as CategoryGroup) : "other");
export const cleanCardFacts = (v: unknown) => (Array.isArray(v) ? v.map((x) => slugKey(str(x, 60).split(":").pop() ?? "")).filter((x) => x !== "field") : []).slice(0, 6);

/** Seller fields in the request (PATCH details.fields). */
export const sellerFieldSchema = z.object({
  section: z.enum(SPEC_SECTIONS), key: z.string().trim().max(60).optional(),
  label: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(300),
});
export const tidySellerFields = (fields: z.infer<typeof sellerFieldSchema>[] | undefined): SellerField[] => {
  const seen = new Set<string>();
  return (fields ?? []).map((f) => ({ section: f.section, key: slugKey(f.key || f.label), label: f.label, value: f.value }))
    .filter((f) => { const id = `${f.section}:${f.key}`; if (seen.has(id)) return false; seen.add(id); return true; }).slice(0, 80);
};

// ------------------------------------------------------------------ the merged view
export type ViewField = { id: string; section: SpecSection; key: string; label: string; value: string; source: SpecSource; evidence?: Evidence; sure: boolean };
type InfoLike = { brand?: string; description?: string; facts?: { label: string; value: string; sure: boolean }[]; benefits?: { text: string; icon: string }[]; group?: CategoryGroup; specs?: SpecField[]; cardFacts?: string[] };
type ProductLike = { productName: string; category?: string; productType?: string; colors?: string[]; materials?: string[]; style?: string; intendedUse?: string; local?: Record<string, string | undefined>; info?: InfoLike };
export type DetailsLike = {
  name?: string; brand?: string; material?: string; size?: string; description?: string; price?: number; oldPrice?: number; currency?: string;
  specs?: { label: string; value: string }[]; hidden?: string[]; fields?: SellerField[]; sku?: string; availability?: Availability;
};

const LABELS: Record<string, Record<"uz" | "ru" | "en", string>> = {
  main_material: { uz: "Material", ru: "Материал", en: "Material" },
  available_sizes: { uz: "O'lcham", ru: "Размер", en: "Size" },
  product_type: { uz: "Turi", ru: "Тип", en: "Type" },
  category: { uz: "Turkum", ru: "Категория", en: "Category" },
  main_color: { uz: "Rang", ru: "Цвет", en: "Colour" },
  style: { uz: "Uslub", ru: "Стиль", en: "Style" },
  intended_use: { uz: "Ishlatilishi", ru: "Назначение", en: "Use" },
  materials: { uz: "Material", ru: "Материал", en: "Material" },
};
const label = (k: string, lang: string) => LABELS[k]?.[(lang === "ru" || lang === "en" ? lang : "uz") as "uz" | "ru" | "en"] ?? k;
const MATERIAL_KEY = /(^|_)(material|fabric|composition|upholstery|metal)(_|$)|^main_material$/;
const SIZE_KEY = /(^|_)(sizes?|dimensions?)$/;

/** The AI fields of a product: its specs, or — for a product analysed before specs existed — its facts and analysis. */
function aiFields(p: ProductLike, lang: string): SpecField[] {
  const info = p.info;
  if (info?.specs?.length) return info.specs;
  const facts = info?.facts?.length ? info.facts : [
    { label: label("product_type", lang), value: p.local?.productType || p.productType || "", sure: true },
    { label: label("category", lang), value: p.local?.category || p.category || "", sure: true },
    { label: label("main_color", lang), value: p.local?.colors || (p.colors ?? []).join(", "), sure: true },
    { label: label("style", lang), value: p.local?.style || p.style || "", sure: true },
    { label: label("intended_use", lang), value: p.local?.intendedUse || p.intendedUse || "", sure: true },
    { label: label("materials", lang), value: (p.materials ?? []).join(", "), sure: false },
  ].filter((f) => f.value && f.value !== "Other");
  return facts.map((f) => ({ section: "general" as const, key: slugKey(f.label), label: f.label, value: f.value, source: "ai" as const, evidence: f.sure ? "visible" as const : "inferred" as const }));
}

/**
 * The product information in force, for the API, the cards and the image prompts: seller data first, then
 * verified data, then what the AI could support; unknown fields stay visible as unknown; hidden AI fields are left out.
 */
export function productDetails(p: ProductLike | null | undefined, d: DetailsLike = {}, lang = "uz") {
  const hidden = new Set((d.hidden ?? []).map((x) => x.toLowerCase()));
  const isHidden = (f: { section: string; key: string; label: string }) => hidden.has(`${f.section}:${f.key}`.toLowerCase()) || hidden.has(f.label.toLowerCase());
  const ai = p ? aiFields(p, lang).filter((f) => !isHidden(f)) : [];
  // the seller's fields: the new structured list, plus the older single inputs (material, size, specifications)
  const seller: SellerField[] = [
    ...(d.fields ?? []),
    ...(d.material ? [{ section: "material" as const, key: "main_material", label: label("main_material", lang), value: d.material }] : []),
    ...(d.size ? [{ section: "dimensions" as const, key: "available_sizes", label: label("available_sizes", lang), value: d.size }] : []),
    ...(d.specs ?? []).map((x) => ({ section: "technical" as const, key: slugKey(x.label), label: x.label, value: x.value })),
  ];
  const fields: ViewField[] = [];
  const add = (f: ViewField) => { if (!fields.some((x) => x.id === f.id)) fields.push(f); };
  for (const s of seller) add({ id: `${s.section}:${s.key}`, section: s.section, key: s.key, label: s.label, value: s.value, source: "seller", sure: true });
  const replaced = (f: SpecField) => fields.some((x) => x.section === f.section && (x.key === f.key || x.label.toLowerCase() === f.label.toLowerCase()
    || (x.key === "main_material" && MATERIAL_KEY.test(f.key)) || (x.key === "available_sizes" && SIZE_KEY.test(f.key))));
  for (const f of ai) {
    if (replaced(f)) continue;
    const source: SpecSource = f.value ? (f.source === "verified" ? "verified" : "ai") : "unknown";
    add({ id: `${f.section}:${f.key}`, section: f.section, key: f.key, label: f.label, value: f.value, source, evidence: f.evidence, sure: source === "verified" || (source === "ai" && f.evidence !== "inferred") });
  }
  const sections = SPEC_SECTIONS.filter((s) => s !== "pricing").map((id) => ({ id, fields: fields.filter((f) => f.section === id) })).filter((s) => s.fields.length);
  const price = d.price && d.price > 0 ? d.price : undefined;
  const oldPrice = price && d.oldPrice && d.oldPrice > price ? d.oldPrice : undefined;
  // the card: the AI's choice of 3–6 facts (only facts, never guesses), topped up with the seller's data
  const factual = fields.filter((f) => f.value && f.sure);
  const chosen = (p?.info?.cardFacts ?? []).map((k) => factual.find((f) => f.key === k || f.id === k)).filter((f): f is ViewField => Boolean(f));
  const order: SpecSection[] = ["material", "dimensions", "technical", "exterior", "general", "internal", "benefits", "extra"];
  const rest = [...factual.filter((f) => f.source !== "ai"), ...order.flatMap((s) => factual.filter((f) => f.section === s && f.source === "ai"))]
    .filter((f) => !/^(product_type|category|subcategory)$/.test(f.key));
  const cardFacts = [...new Set([...chosen, ...rest])].slice(0, 6);
  const info = p?.info;
  return {
    analysed: Boolean(p), detailed: Boolean(info?.specs?.length), group: info?.group ?? "other",
    name: d.name ? { value: d.name, source: "seller" as SpecSource } : { value: p?.local?.productName || p?.productName || "", source: (p ? "ai" : "unknown") as SpecSource },
    brand: d.brand ? { value: d.brand, source: "seller" as SpecSource } : info?.brand ? { value: info.brand, source: "ai" as SpecSource } : null,
    description: d.description ? { value: d.description, source: "seller" as SpecSource } : info?.description ? { value: info.description, source: "ai" as SpecSource } : null,
    pricing: {
      price, oldPrice, currency: d.currency ?? "UZS", discount: price && oldPrice ? Math.round(((oldPrice - price) / oldPrice) * 100) : undefined,
      sku: d.sku || undefined, availability: d.availability,
    },
    sections, cardFacts, benefits: info?.benefits ?? [],
  };
}
export type ProductDetailsView = ReturnType<typeof productDetails>;

/** The facts the image model must keep (look only — never drawn as text): seller data and what is certain. */
export function imageFacts(view: ProductDetailsView) {
  return view.sections.filter((s) => ["general", "material", "exterior", "dimensions"].includes(s.id))
    .flatMap((s) => s.fields).filter((f) => f.value && f.sure).slice(0, 14).map((f) => `${f.label}: ${f.value}`).join("; ");
}

/** The seller's structured data for the creative director (stage 1). */
export function sellerFieldsText(d: DetailsLike | undefined) {
  return [...(d?.fields ?? []).map((f) => `${f.label}: ${f.value}`), d?.sku ? `SKU: ${d.sku}` : "", d?.availability ? `availability: ${d.availability.replace("_", " ")}` : ""].filter(Boolean);
}
