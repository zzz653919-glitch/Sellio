/**
 * Dynamic Creative Style Engine: every new AI product image gets a fresh creative direction.
 *
 * A direction is a style family (luxury, minimalist studio, editorial, cinematic, lifestyle, futuristic 3D,
 * fashion campaign, creative commercial, outdoor, cosy home) plus camera, lighting, composition and colour
 * palette. Families are ranked by how well they suit the product's category; families, cameras, lights,
 * compositions, palettes and model poses used in the user's recent images are avoided.
 *
 * The AI creative director (smart scene, try-on) gets the allowed families and the recent looks and invents the
 * concept itself; the one-step AI advertisement gets a complete direction from here.
 */
import { all } from "../db/index.js";
import { safeJson } from "../lib/util.js";

export const STYLE_FAMILIES = {
  luxury: { name: "Luxury premium", look: "luxury premium campaign — rich materials (stone, velvet, brushed metal, glass), deep refined tones, sculpted light and elegant reflections", suits: ["jewel", "watch", "perfume", "fragrance", "cosmetic", "beauty", "skincare", "bag", "leather", "wallet", "premium", "sunglass", "pen", "accessor"] },
  minimal: { name: "Minimalist studio", look: "minimalist studio — a clean seamless set, one or two simple geometric forms, soft shadows and generous negative space", suits: [] },
  editorial: { name: "Modern editorial", look: "modern editorial — magazine-style composition, bold crops, graphic shadows and curated colour blocks", suits: ["fashion", "apparel", "cloth", "shoe", "sneaker", "bag", "cosmetic", "beauty", "furniture", "decor", "eyewear", "hat"] },
  cinematic: { name: "Cinematic advertising", look: "cinematic advertising — dramatic directional light, depth, atmosphere (haze, rim light) and a story moment", suits: ["electronic", "phone", "headphone", "speaker", "gadget", "shoe", "sneaker", "sport", "perfume", "automotive", "car", "drink", "beverage", "watch", "tool"] },
  lifestyle: { name: "Natural lifestyle", look: "natural lifestyle — the real place where the product is used, daylight, authentic candid feel", suits: ["home", "kitchen", "food", "beverage", "cloth", "apparel", "kid", "child", "baby", "furniture", "pet", "garden", "health", "book", "stationery", "toy"] },
  futuristic: { name: "Futuristic 3D", look: "futuristic 3D — a sleek rendered look, floating geometry, smooth gradients, glossy reflections and light trails", suits: ["electronic", "phone", "gadget", "headphone", "game", "sneaker", "cosmetic", "tech", "toy", "computer", "camera"] },
  fashion: { name: "Elegant fashion campaign", look: "elegant fashion campaign — a styled model, couture lighting, poised poses and a refined location", suits: ["fashion", "apparel", "cloth", "dress", "shirt", "jacket", "shoe", "bag", "jewel", "eyewear", "glasses", "watch", "hat", "cap", "scarf"] },
  commercial: { name: "Creative commercial", look: "creative commercial — a witty, surreal or playful arrangement with bold colour and an unexpected idea", suits: ["food", "drink", "beverage", "snack", "toy", "game", "kid", "cosmetic", "household", "clean", "stationery", "book"] },
  outdoor: { name: "Outdoor adventure", look: "outdoor adventure — a real landscape (mountains, forest, beach, city street) with natural light and energy", suits: ["sport", "outdoor", "shoe", "sneaker", "boot", "bag", "backpack", "bottle", "camera", "jacket", "bike", "camp"] },
  cozy: { name: "Warm cosy home", look: "warm cosy home — soft textiles, warm lamp light, calm intimate mood", suits: ["home", "textile", "blanket", "slipper", "candle", "mug", "tea", "coffee", "book", "pillow", "pajama", "kid", "baby", "decor"] },
} as const;
export type StyleFamily = keyof typeof STYLE_FAMILIES;
export const FAMILY_KEYS = Object.keys(STYLE_FAMILIES) as StyleFamily[];

const CAMERAS = ["straight-on eye level, 50 mm", "low angle looking up, 35 mm", "high angle three-quarter view", "top-down flat lay", "close macro detail with shallow depth of field", "wide environmental shot, 24 mm", "dynamic tilted angle", "side profile at product height", "over-the-shoulder perspective"];
const LIGHTS = ["soft diffused window light", "hard sunlight with crisp shadows", "golden-hour backlight with rim glow", "moody low-key light with one key light", "bright high-key studio light", "coloured gel accents", "dappled light through leaves", "dramatic spotlight", "soft overcast daylight"];
const COMPOSITIONS = ["centred hero with symmetric balance", "rule-of-thirds with negative space for text", "diagonal leading lines", "layered foreground and background depth", "tight crop filling the frame", "product on a pedestal or plinth", "floating product with a soft shadow", "repeating pattern of shapes around the product", "frame within a frame"];
const PALETTES = ["warm neutrals and cream", "deep jewel tones", "pastel soft tones", "monochrome matching the product colour", "bold complementary colours", "earthy natural greens and browns", "cool blues and silver", "black and gold", "bright sunny colours"];

export type Direction = { family: StyleFamily; camera: string; lighting: string; composition: string; palette: string };
/** What was used for an image (stored with the generation as settings.creativeStyle). */
export type UsedStyle = Omit<Partial<Direction>, "family"> & { family?: string; environment?: string; pose?: string; title?: string };

/** How well a family suits a product, from its category / name / type text (minimalist suits everything a little). */
export function fit(family: StyleFamily, productText: string) {
  const t = productText.toLowerCase();
  const hits = STYLE_FAMILIES[family].suits.filter((w) => t.includes(w)).length;
  return hits * 2 + (family === "minimal" ? 1 : 0);
}

/** The looks of the user's latest AI images (newest first). */
export async function recentStyles(userId: string, limit = 12): Promise<UsedStyle[]> {
  const rows = await all<{ settings_json: string }>("SELECT settings_json FROM generations WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?", userId, limit);
  return rows.map((r) => safeJson<{ creativeStyle?: UsedStyle }>(r.settings_json, {}).creativeStyle).filter((x): x is UsedStyle => Boolean(x));
}

/** Families to use now: suited to the product first, recently used ones left out (as long as others remain). */
export function allowedFamilies(productText: string, recent: UsedStyle[], avoidLast = 4, only?: readonly StyleFamily[]): StyleFamily[] {
  const used = new Set(recent.slice(0, only ? Math.min(avoidLast, only.length - 2) : avoidLast).map((r) => r.family));
  const ranked = [...(only ?? FAMILY_KEYS)].sort((a, b) => fit(b, productText) - fit(a, productText));
  const fresh = ranked.filter((f) => !used.has(f));
  return fresh.length >= 2 ? fresh : ranked;
}

function pickFrom(pool: readonly string[], used: (string | undefined)[], rnd: () => number) {
  const recent = new Set(used.filter(Boolean));
  const fresh = pool.filter((x) => !recent.has(x));
  const from = fresh.length ? fresh : pool;
  return from[Math.floor(rnd() * from.length)];
}

/**
 * A complete fresh direction for one image: a family that suits the product (picked among the best few that were
 * not used recently, so it is not always the same one) and camera, light, composition and palette that differ from
 * the recent images.
 */
export function pickDirection(productText: string, recent: UsedStyle[], rnd: () => number = Math.random): Direction {
  const allowed = allowedFamilies(productText, recent);
  const top = allowed.slice(0, Math.min(3, allowed.length));
  const family = top[Math.floor(rnd() * top.length)];
  const last = recent.slice(0, 5);
  return {
    family,
    camera: pickFrom(CAMERAS, last.map((r) => r.camera), rnd),
    lighting: pickFrom(LIGHTS, last.map((r) => r.lighting), rnd),
    composition: pickFrom(COMPOSITIONS, last.map((r) => r.composition), rnd),
    palette: pickFrom(PALETTES, last.map((r) => r.palette), rnd),
  };
}

/** Prompt lines for a direction (one-step AI advertisement). */
export function directionPrompt(d: Direction) {
  return [
    `Creative direction for this image — it must look like its own advertising campaign: ${STYLE_FAMILIES[d.family].look}.`,
    `Camera: ${d.camera}. Lighting: ${d.lighting}. Composition: ${d.composition}. Colour palette: ${d.palette}, chosen to flatter the product's own colours.`,
    "Every background element, surface and prop must suit this product and its use; add nothing irrelevant. If something in this direction does not suit the product, adapt it so it does.",
  ].join("\n");
}

/** Text for the AI creative director: the families it may use and the recent looks it must not repeat. */
export function styleBrief(productText: string, recent: UsedStyle[], count: number, only?: readonly StyleFamily[]) {
  const allowed = allowedFamilies(productText, recent, 4, only);
  const lines = recent.slice(0, 8).map((r) => [r.family && STYLE_FAMILIES[r.family as StyleFamily]?.name, r.environment, r.camera, r.composition, r.palette, r.pose].filter(Boolean).join("; ")).filter(Boolean);
  return [
    `Style families you may use now (best suited to this kind of product first; recently used ones are left out): ${allowed.map((f) => `${f} = ${STYLE_FAMILIES[f].name}`).join(", ")}. Pick the family that truly suits the product${count > 1 ? `; each of the ${count} concepts must use a different family${allowed.length < count ? " where possible" : ""}` : ""}.`,
    lines.length ? `The seller's recent images looked like this — do not repeat these styles, settings, camera angles, compositions, palettes or poses:\n- ${lines.join("\n- ")}` : "",
  ].filter(Boolean).join("\n");
}

/** Style families of Premium mode (luxury, high-end looks only). */
export const PREMIUM_FAMILIES: readonly StyleFamily[] = ["luxury", "cinematic", "minimal", "fashion", "editorial"];
