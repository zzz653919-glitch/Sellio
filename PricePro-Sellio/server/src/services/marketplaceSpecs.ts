/**
 * Image requirements of the marketplaces (Marketplace mode). The defaults follow the platforms' published
 * guidance for main product images; an administrator can change any of them in Admin → Settings, because
 * platforms update their rules.
 */
import { settings } from "./settings.js";

export type MarketSpec = {
  label: string;
  /** Width:height of the finished image. */
  ratio: "1:1" | "3:4" | "4:5" | "2:3";
  /** Background colour (hex). */
  background: string;
  /** How much of the frame the product fills (percent of the longer side). */
  fill: number;
  shadow: "none" | "soft";
  /** Whether wearable products may be shown on a model. */
  modelPhotos: boolean;
  /** Recommended upload size, for information. */
  size: string;
};

export const DEFAULT_SPECS: Record<string, MarketSpec> = {
  uzum: { label: "Uzum Market", ratio: "3:4", background: "#FFFFFF", fill: 85, shadow: "soft", modelPhotos: true, size: "1080×1440" },
  wildberries: { label: "Wildberries", ratio: "3:4", background: "#FFFFFF", fill: 85, shadow: "soft", modelPhotos: true, size: "900×1200" },
  ozon: { label: "Ozon", ratio: "3:4", background: "#FFFFFF", fill: 85, shadow: "soft", modelPhotos: true, size: "900×1200" },
  yandex: { label: "Yandex Market", ratio: "3:4", background: "#FFFFFF", fill: 85, shadow: "soft", modelPhotos: true, size: "900×1200" },
  amazon: { label: "Amazon", ratio: "1:1", background: "#FFFFFF", fill: 85, shadow: "none", modelPhotos: true, size: "2000×2000" },
  shopify: { label: "Shopify", ratio: "1:1", background: "#F7F7F7", fill: 80, shadow: "soft", modelPhotos: true, size: "2048×2048" },
  etsy: { label: "Etsy", ratio: "4:5", background: "#F5F3EF", fill: 80, shadow: "soft", modelPhotos: true, size: "2000×2500" },
  other: { label: "Other marketplaces", ratio: "1:1", background: "#FFFFFF", fill: 85, shadow: "soft", modelPhotos: true, size: "1200×1200" },
};
export const PLATFORM_KEYS = Object.keys(DEFAULT_SPECS);

/** The specs in force: the defaults with the administrator's changes. */
export function marketSpecs(): Record<string, MarketSpec> {
  const o = settings().marketplaceSpecs ?? {};
  return Object.fromEntries(PLATFORM_KEYS.map((k) => [k, { ...DEFAULT_SPECS[k], ...(o[k] ?? {}) }]));
}
export function marketSpec(key: string | undefined): MarketSpec {
  const all = marketSpecs();
  return all[key ?? ""] ?? all.uzum;
}

/** A readable colour name for the prompt (the hex is given too). */
export function colourName(hex: string) {
  const h = hex.toUpperCase();
  if (h === "#FFFFFF") return "pure white";
  const n = parseInt(h.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const light = (r + g + b) / 3;
  return light > 235 ? "very light neutral (off-white)" : light > 200 ? "light grey" : "solid colour";
}
