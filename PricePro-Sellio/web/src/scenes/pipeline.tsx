/**
 * The AI photo pipeline on the page: the five steps the work goes through, the marketplace card the AI designed
 * for every image (photo + headline + feature highlights from the AI's plan), and opening it in the card editor.
 */
import { Check, Circle, Loader2 } from "lucide-react";
import { post } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { cx } from "../components/ui";
import { saveBlob, slug, thumbOf } from "../cards/common";
import { ensureFonts, fontWeight } from "../studio/fonts";
import { exportDoc } from "../studio/render";
import { iconSrc } from "../studio/icons";
import { docFonts } from "../studio/thumbs";
import type { Doc, El } from "../studio/types";

export const PIPELINE = ["Analyzing product…", "Creating creative concept…", "Preparing image generation…", "Generating images…", "Finalizing results…"];

/** Steps by index: `done` are ticked, `active` spin (the analysis and the concept happen in the same AI call). */
export function PipelineSteps({ active, done, note }: { active: number[]; done: number[]; note?: string }) {
  const { t } = useI18n();
  return (
    <ol className="grid gap-1 text-xs sm:grid-cols-5" data-testid="pipeline-steps">
      {PIPELINE.map((label, k) => {
        const isDone = done.includes(k), isActive = active.includes(k);
        return (
          <li key={label} data-state={isDone ? "done" : isActive ? "active" : "wait"} className={cx("flex items-center gap-1.5 rounded-lg px-2 py-1", isActive ? "bg-brand-50 font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-200" : isDone ? "text-emerald-700 dark:text-emerald-300" : "muted")}>
            {isDone ? <Check className="h-3.5 w-3.5 shrink-0" /> : isActive ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <Circle className="h-3 w-3 shrink-0" />}
            <span className="min-w-0">{k + 1}. {t(label)}{isActive && note && k === 3 ? ` ${note}` : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}

type Typo = { headline: string; font: string; placement: "top" | "bottom" | "left" | "right" | "none"; color: string; features?: string[] };
export type CardBlock = "price" | "material" | "features" | "benefits" | "specs";
export type ItemLike = { id: string; resultUrl: string | null; resultUploadId: string | null; concept: { title: string; mode?: string; platform?: string; listingRole?: string; cardInfo?: CardBlock[]; local?: { title?: string }; typography?: Typo } | null };
export type ProductInfo = { brand: string; description: string; facts: { label: string; value: string; sure: boolean }[]; benefits: { text: string; icon: string }[]; unknown: string[] };
export type Details = {
  name?: string; brand?: string; material?: string; size?: string; description?: string;
  price?: number; oldPrice?: number; currency?: Currency; specs?: { label: string; value: string }[]; hidden?: string[];
};
export type Currency = "UZS" | "USD" | "RUB" | "KZT" | "EUR";
export type ProjectLike = { id: string; name: string; config: { studioMode?: string; platform?: string; details?: Details }; product: { productName: string; local?: { productName?: string }; info?: ProductInfo } | null };

/** Where a piece of product information comes from. */
export type Source = "seller" | "image" | "guess";
export type Fact = { label: string; value: string; source: Source };
/** "250 000 so'm", "$19.90", "1 200 ₽" … */
export function formatPrice(n: number, cur: Currency = "UZS", lang = "uz") {
  const num = (d: number) => new Intl.NumberFormat(lang === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: d }).format(n).replace(/\u00a0/g, " ");
  if (cur === "USD") return `$${num(2)}`;
  if (cur === "EUR") return `€${num(2)}`;
  if (cur === "RUB") return `${num(0)} ₽`;
  if (cur === "KZT") return `${num(0)} ₸`;
  return `${num(0)} ${lang === "ru" ? "сум" : lang === "en" ? "UZS" : "so'm"}`;
}
const MATERIAL = /^(material|materiallar|mato|tarkib|material|материал|ткань|состав|composition|fabric)$/i;

/**
 * The product information in force: the seller's data first, then what the AI saw in the photo (facts it only
 * guessed are kept apart and never shown on a card as facts), without what the seller removed as wrong.
 */
export function productInfo(p: ProjectLike) {
  const d = p.config.details ?? {};
  const lang = typeof document !== "undefined" ? document.documentElement.lang || "uz" : "uz";
  const SIZE = lang === "ru" ? "Размер" : lang === "en" ? "Size" : "O'lcham";
  const MAT = lang === "ru" ? "Материал" : "Material";
  const info = p.product?.info;
  const hidden = new Set((d.hidden ?? []).map((x) => x.toLowerCase()));
  const aiFacts: Fact[] = (info?.facts ?? []).filter((f) => !hidden.has(f.label.toLowerCase())).map((f) => ({ label: f.label, value: f.value, source: f.sure ? "image" : "guess" }));
  const sellerFacts: Fact[] = [
    ...(d.material ? [{ label: MAT, value: d.material, source: "seller" as const }] : []),
    ...(d.size ? [{ label: SIZE, value: d.size, source: "seller" as const }] : []),
    ...(d.specs ?? []).map((x) => ({ label: x.label, value: x.value, source: "seller" as const })),
  ];
  // a seller fact replaces the AI's fact with the same label (or the material)
  const replaced = (f: Fact) => sellerFacts.some((s) => s.label.toLowerCase() === f.label.toLowerCase() || (s.label === MAT && MATERIAL.test(f.label)));
  const facts = [...sellerFacts, ...aiFacts.filter((f) => !replaced(f))];
  const material = d.material ?? aiFacts.find((f) => f.source === "image" && MATERIAL.test(f.label))?.value;
  const price = d.price && d.price > 0 ? d.price : undefined;
  const oldPrice = price && d.oldPrice && d.oldPrice > price ? d.oldPrice : undefined;
  return {
    name: d.name || p.product?.local?.productName || p.product?.productName || p.name,
    nameSource: (d.name ? "seller" : "image") as Source,
    brand: d.brand || info?.brand || "", brandSource: (d.brand ? "seller" : "image") as Source,
    description: d.description || info?.description || "", descriptionSource: (d.description ? "seller" : "image") as Source,
    price, oldPrice, currency: d.currency ?? "UZS",
    discount: price && oldPrice ? Math.round(((oldPrice - price) / oldPrice) * 100) : undefined,
    material, facts, benefits: info?.benefits ?? [],
    // what the seller has since provided is no longer "unknown"
    unknown: (info?.unknown ?? []).filter((u) => !(
      (price && /narx|price|цена|стоим/i.test(u))
      || (d.size && /o'lcham|o‘lcham|hajm|size|dimension|volume|razmer|размер|объ[её]м|габарит|ml\b|мл/i.test(u))
      || (d.material && /material|mato\b|fabric|материал|ткань/i.test(u))
      || (d.brand && /brand|brend|бренд/i.test(u))
      || (d.specs ?? []).some((x) => u.toLowerCase().includes(x.label.toLowerCase()) || x.label.toLowerCase().includes(u.toLowerCase().split(/[\s(]/)[0]))
    )),
  };
}
type Spec = { label: string; size: string };

const listing = (m?: string) => m === "marketplace" || m === "auto";
const sizeOf = (s?: string) => { const m = /(\d+)\D+(\d+)/.exec(s ?? ""); return m ? { w: Number(m[1]), h: Number(m[2]) } : null; };
function naturalSize(src: string) {
  return new Promise<{ w: number; h: number }>((ok) => {
    const img = new Image();
    img.onload = () => ok({ w: img.naturalWidth || 1024, h: img.naturalHeight || 1024 });
    img.onerror = () => ok({ w: 1024, h: 1024 });
    img.src = src;
  });
}
/** The platform this image was made for (marketplace or universal studio), otherwise null. */
export const platformOf = (it: ItemLike, p: ProjectLike) => (listing(it.concept?.mode ?? p.config.studioMode) ? (it.concept?.platform ?? p.config.platform ?? "uzum") : null);
/** Whether the AI planned card text for this image. */
export const hasCard = (it: ItemLike) => Boolean(it.resultUploadId && it.concept?.typography && it.concept.typography.placement !== "none"
  && (listing(it.concept.mode) || it.concept.typography.headline || it.concept.typography.features?.length));

/**
 * The card the AI designed for a generated image: the photo full-bleed, its headline and up to three feature
 * highlights where the AI left space for them. Element ids are stable, so previews do not redraw needlessly.
 */
export function cardDoc(it: ItemLike, p: ProjectLike, platforms: Record<string, Spec>, natural?: { w: number; h: number }): Doc {
  const market = platformOf(it, p);
  const nat = natural ?? { w: 1080, h: 1080 };
  const size = (market && sizeOf(platforms[market]?.size)) || { w: 1080, h: Math.round((1080 * nat.h) / nat.w) };
  const ty = it.concept?.typography;
  const els: El[] = [{ id: `${it.id}-photo`, type: "image", src: `/api/files/${it.resultUploadId}`, x: 0, y: 0, w: 1, h: 1, fit: "cover", name: "AI photo" }];
  const lang = typeof document !== "undefined" ? document.documentElement.lang || "uz" : "uz";
  if (ty && ty.placement !== "none" && listing(it.concept?.mode ?? p.config.studioMode)) els.push(...infoBlocks(it, p, ty, lang));
  else if (ty && ty.placement !== "none") {
    const side = ty.placement === "left" || ty.placement === "right";
    const bottom = ty.placement === "bottom";
    const feats = (ty.features ?? []).slice(0, 3);
    const hx = side ? (ty.placement === "left" ? 0.05 : 0.5) : 0.06, hw = side ? 0.45 : 0.88;
    const headY = bottom ? (feats.length ? 0.68 : 0.82) : side ? 0.08 : 0.05;
    if (ty.headline) {
      els.push({
        id: `${it.id}-headline`, type: "text", role: "headline", text: ty.headline, font: ty.font, size: 82, weight: fontWeight(ty.font, 800), color: ty.color,
        align: side ? (ty.placement === "left" ? "left" : "right") : "center", valign: "middle", shadow: true, x: hx, y: headY, w: hw, h: 0.12, name: "Headline",
      });
    }
    feats.forEach((f, i) => {
      const box = side
        ? { x: hx, y: headY + 0.16 + i * 0.08, w: hw, h: 0.065 }
        : { x: 0.06 + (i * 0.88) / feats.length, y: bottom ? headY + 0.15 : headY + (ty.headline ? 0.15 : 0), w: 0.88 / feats.length - 0.02, h: 0.065 };
      els.push({
        id: `${it.id}-feature-${i}`, type: "text", role: "label", text: f, font: "Inter", size: 30, weight: 600, color: "#1F2937",
        align: side ? (ty.placement === "left" ? "left" : "right") : "center", valign: "middle", ...box, name: `Feature ${i + 1}`,
        bg: { fill: "rgba(255,255,255,0.9)", shape: "pill", padX: 16, padY: 8 },
      });
    });
  }
  return { v: 1, templateId: "card-photo", format: "custom", w: size.w, h: size.h, bg: "#ffffff", els };
}

const DEFAULT_BLOCKS: Record<string, CardBlock[]> = { main: ["price", "material"], lifestyle: ["benefits", "price"], detail: ["features"], feature: ["specs", "price"] };

/**
 * The card's information, laid out so the photo stays the main subject: the heading where the AI left space,
 * then up to three blocks the AI chose for this image — feature chips or a material label under the heading,
 * the price in a corner, and benefits with icons or a short specification panel. Missing data is never shown.
 */
function infoBlocks(it: ItemLike, p: ProjectLike, ty: Typo, lang: string): El[] {
  const info = productInfo(p);
  const id = (k: string) => `${it.id}-${k}`;
  const out: El[] = [];
  const main = it.concept?.listingRole === "main";
  const headline = main ? info.name : ty.headline || info.name;
  const side = ty.placement === "left" || ty.placement === "right";
  const bottom = ty.placement === "bottom";
  const right = ty.placement === "right";
  const align = side ? (right ? "right" : "left") : "center";
  const hx = side ? (right ? 0.5 : 0.05) : 0.06, hw = side ? 0.45 : 0.88;
  // which blocks: the AI's choice, otherwise by the image's job; only what is known
  const wanted = (it.concept?.cardInfo?.length ? it.concept.cardInfo : DEFAULT_BLOCKS[it.concept?.listingRole ?? "lifestyle"] ?? ["features"]);
  const features = (ty.features?.length ? ty.features : info.facts.filter((f) => f.source !== "guess").map((f) => f.value)).slice(0, 3);
  const specs = info.facts.filter((f) => f.source !== "guess").slice(0, 4);
  const has: Record<CardBlock, boolean> = { price: Boolean(info.price), material: Boolean(info.material), features: features.length > 0, benefits: info.benefits.length > 0, specs: specs.length >= 2 };
  const blocks = wanted.filter((b) => has[b]).slice(0, 3);
  // the heading
  const headY = bottom ? 0.8 : side ? 0.07 : 0.045;
  out.push({ id: id("headline"), type: "text", role: "headline", text: headline, font: ty.font, size: headline.length > 26 ? 64 : 80, weight: fontWeight(ty.font, 800), color: ty.color,
    align, valign: "middle", shadow: true, x: hx, y: headY, w: hw, h: 0.11, name: "Headline" });
  // zone under (or above) the heading: feature chips or the material label
  let zoneY = bottom ? headY - 0.08 : headY + 0.125;
  const chip = (key: string, text: string, box: { x: number; y: number; w: number; h: number }, strong = false): El => ({
    id: id(key), type: "text", role: "label", text, font: "Inter", size: 28, weight: strong ? 700 : 600, color: strong ? "#FFFFFF" : "#1F2937", align, valign: "middle", ...box, name: key,
    bg: { fill: strong ? "rgba(17,24,39,0.82)" : "rgba(255,255,255,0.9)", shape: "pill", padX: 16, padY: 8 },
  });
  if (blocks.includes("material")) {
    out.push(chip("material", info.material!, { x: hx, y: zoneY, w: hw, h: 0.055 }, true));
    zoneY += bottom ? -0.07 : 0.07;
  }
  if (blocks.includes("features")) {
    features.forEach((f, i) => out.push(chip(`feature-${i}`, f, side ? { x: hx, y: zoneY + (bottom ? -1 : 1) * i * 0.07, w: hw, h: 0.055 } : { x: 0.06 + (i * 0.88) / features.length, y: zoneY, w: 0.88 / features.length - 0.02, h: 0.055 })));
  }
  // the price: a tasteful block in the corner away from the heading
  if (blocks.includes("price") && info.price) {
    const px = right ? 0.05 : side ? 0.55 : 0.05, pw = 0.4;
    const py = bottom ? 0.05 : 0.83;
    const pAlign = right ? "left" : side ? "right" : "left";
    out.push({ id: id("price-bg"), type: "shape", shape: "rect", fill: "rgba(255,255,255,0.92)", radius: 22, x: px, y: py, w: pw, h: info.oldPrice ? 0.12 : 0.085, name: "Price panel" });
    if (info.oldPrice) out.push({ id: id("old-price"), type: "text", role: "oldPrice", text: formatPrice(info.oldPrice, info.currency, lang), font: "Inter", size: 26, weight: 500, color: "#6B7280", strike: true, align: pAlign, valign: "middle", x: px + 0.03, y: py + 0.01, w: pw - 0.06, h: 0.035, name: "Previous price" });
    out.push({ id: id("price"), type: "text", role: "price", text: formatPrice(info.price, info.currency, lang), font: ty.font, size: 50, weight: fontWeight(ty.font, 800), color: "#111827", align: pAlign, valign: "middle", x: px + 0.03, y: py + (info.oldPrice ? 0.045 : 0.012), w: pw - 0.06, h: 0.06, name: "Price" });
    if (info.discount) out.push({ id: id("discount"), type: "text", role: "discount", text: `−${info.discount}%`, font: "Inter", size: 30, weight: 800, color: "#FFFFFF", align: "center", valign: "middle", x: right ? px + pw - 0.13 : side ? px - 0.02 : px + pw - 0.13, y: py - 0.035, w: 0.15, h: 0.05, name: "Discount", bg: { fill: "#E11D48", shape: "pill", padX: 14, padY: 6 } });
  }
  // benefits with small icons, or a short specification panel, opposite the price
  const panel = blocks.includes("benefits") ? "benefits" : blocks.includes("specs") ? "specs" : null;
  if (panel) {
    const rows = panel === "benefits" ? info.benefits.slice(0, 3).map((b) => ({ icon: b.icon, text: b.text })) : specs.map((f) => ({ icon: "", text: `${f.label}: ${f.value}` }));
    const pw = 0.46, rowH = 0.058, ph = rows.length * rowH + 0.03;
    const px = side ? hx : blocks.includes("price") ? 0.49 : 0.27;
    const py = side ? 0.86 - ph : bottom ? 0.05 + (blocks.includes("price") ? 0 : 0) : 0.95 - ph;
    out.push({ id: id(`${panel}-bg`), type: "shape", shape: "rect", fill: "rgba(255,255,255,0.9)", radius: 22, x: px, y: py, w: pw, h: ph, name: panel === "benefits" ? "Benefits panel" : "Specifications panel" });
    rows.forEach((r, i) => {
      const y = py + 0.015 + i * rowH;
      if (r.icon) out.push({ id: id(`benefit-icon-${i}`), type: "image", src: iconSrc(r.icon, "#0E7490"), fit: "contain", x: px + 0.02, y: y + 0.008, w: 0.04, h: rowH - 0.016, name: `Icon ${i + 1}` });
      out.push({ id: id(`${panel}-${i}`), type: "text", role: panel === "specs" ? "desc" : "label", text: r.text, font: "Inter", size: 24, weight: panel === "specs" ? 500 : 600, color: "#1F2937", align: "left", valign: "middle",
        x: px + (r.icon ? 0.07 : 0.03), y, w: pw - (r.icon ? 0.09 : 0.06), h: rowH, name: `${panel === "specs" ? "Spec" : "Benefit"} ${i + 1}` });
    });
  }
  return out;
}


/** Downloads the finished card as a full-size PNG. */
export async function downloadCard(it: ItemLike, p: ProjectLike, platforms: Record<string, Spec>) {
  const doc = cardDoc(it, p, platforms, platformOf(it, p) ? undefined : await naturalSize(it.resultUrl!));
  await ensureFonts(docFonts(doc));
  saveBlob(await exportDoc(doc, "image/png"), `${slug(productInfo(p).name)}-card.png`);
}

/** Saves the image as an editable card (photo + the AI's texts) and returns its set and id. */
export async function openInEditor(it: ItemLike, p: ProjectLike, platforms: Record<string, Spec>, t: (k: string) => string) {
  if (!it.resultUploadId || !it.resultUrl) throw new Error(t("This photo is not ready yet."));
  const market = platformOf(it, p);
  const doc = cardDoc(it, p, platforms, market ? undefined : await naturalSize(it.resultUrl));
  // the editor gets its own element ids
  doc.els = doc.els.map((e) => ({ ...e, id: Math.random().toString(36).slice(2, 10) }));
  const thumb = await thumbOf(doc);
  const info = productInfo(p);
  const name = info.name.slice(0, 80);
  const ty = it.concept?.typography;
  const title = it.concept?.local?.title || it.concept?.title || "";
  const lang = document.documentElement.lang || "uz";
  const known = info.facts.filter((f) => f.source !== "guess");
  const r = await post<{ cards: { id: string; groupId: string }[] }>("/cards", {
    cards: [{
      name: `${name}${title ? ` · ${title}` : ""}`.slice(0, 120), marketplace: market ?? "universal", layout: "photo", photoUploadId: it.resultUploadId,
      input: { name, features: ty?.features ?? [], benefits: info.benefits.map((b) => b.text), marketplace: market ?? "universal", language: lang, fromScene: p.id,
        ...(info.price ? { price: formatPrice(info.price, info.currency, lang) } : {}), ...(info.oldPrice ? { oldPrice: formatPrice(info.oldPrice, info.currency, lang) } : {}) },
      copy: { title: ty?.headline || name, subtitle: info.brand, badge: info.discount ? `−${info.discount}%` : "", benefits: info.benefits.map((b) => ({ title: b.text, text: "", icon: b.icon })),
        specs: known.map((f) => ({ label: f.label, value: f.value })), marketplaceTitle: [info.brand, name].filter(Boolean).join(" "), description: info.description,
        bullets: [...(ty?.features ?? []), ...info.benefits.map((b) => b.text)].slice(0, 6), adTexts: [], keywords: [] },
      doc, thumb,
    }],
  });
  return { group: r.cards[0].groupId, card: r.cards[0].id };
}
