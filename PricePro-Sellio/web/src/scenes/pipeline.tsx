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
export type ProductInfo = { brand: string; description: string; facts: { label: string; value: string; sure: boolean }[]; benefits: { text: string; icon: string }[]; unknown: string[]; group?: string; specs?: AiSpec[]; cardFacts?: string[] };
export type Details = {
  name?: string; brand?: string; material?: string; size?: string; description?: string;
  price?: number; oldPrice?: number; currency?: Currency; specs?: { label: string; value: string }[]; hidden?: string[];
  /** Characteristics the seller entered or corrected, by section. */
  fields?: SellerField[]; sku?: string; availability?: Availability;
};
export const SPEC_SECTIONS = ["general", "material", "internal", "exterior", "technical", "dimensions", "pricing", "benefits", "extra"] as const;
export type SpecSection = (typeof SPEC_SECTIONS)[number];
export type Availability = "in_stock" | "out_of_stock" | "preorder" | "limited";
export type SellerField = { section: SpecSection; key?: string; label: string; value: string };
/** Where a characteristic comes from (server: productSpec.ts). */
export type SpecSource = "ai" | "seller" | "verified" | "unknown";
export type ViewField = { id: string; section: SpecSection; key: string; label: string; value: string; source: SpecSource; evidence?: "visible" | "printed" | "inferred"; sure: boolean };
/** The detailed product information the server merged: seller data, verified data and what the AI could support. */
export type DetailsView = {
  analysed: boolean; detailed: boolean; group: string;
  name: { value: string; source: SpecSource }; brand: { value: string; source: SpecSource } | null; description: { value: string; source: SpecSource } | null;
  pricing: { price?: number; oldPrice?: number; currency: Currency; discount?: number; sku?: string; availability?: Availability };
  sections: { id: SpecSection; fields: ViewField[] }[]; cardFacts: ViewField[]; benefits: { text: string; icon: string }[];
};
type AiSpec = { section: SpecSection; key: string; label: string; value: string; source: string; evidence?: string };
export type Currency = "UZS" | "USD" | "RUB" | "KZT" | "EUR";
export type ProjectLike = { id: string; name: string; config: { studioMode?: string; platform?: string; details?: Details }; details?: DetailsView;
  product: { productName: string; category?: string; productType?: string; colors?: string[]; materials?: string[]; style?: string; intendedUse?: string; season?: string; seasonConfidence?: string;
    local?: { productName?: string; category?: string; productType?: string; colors?: string; style?: string; intendedUse?: string }; info?: ProductInfo } | null };

/** Where a piece of product information comes from. */
export type Source = "seller" | "image" | "guess" | "verified";
/** A merged characteristic as a fact with its source (an AI guess stays "guess"). */
export const factOf = (f: ViewField): Fact => ({ label: f.label, value: f.value, source: f.source === "seller" ? "seller" : f.source === "verified" ? "verified" : f.sure ? "image" : "guess" });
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
const TYPE = /^(turi|mahsulot turi|type|product type|тип|вид|тип товара)$/i;
const MATERIAL = /^(material|materiallar|mato|tarkib|material|материал|ткань|состав|composition|fabric)$/i;

/**
 * The product information in force: the seller's data first, then what the AI saw in the photo (facts it only
 * guessed are kept apart and never shown on a card as facts), without what the seller removed as wrong.
 */
export function productInfo(p: ProjectLike) {
  if (p.details) return fromView(p, p.details);
  const d = p.config.details ?? {};
  const lang = typeof document !== "undefined" ? document.documentElement.lang || "uz" : "uz";
  const SIZE = lang === "ru" ? "Размер" : lang === "en" ? "Size" : "O'lcham";
  const MAT = lang === "ru" ? "Материал" : "Material";
  const info = p.product?.info;
  const hidden = new Set((d.hidden ?? []).map((x) => x.toLowerCase()));
  // the AI's characteristics; for a product analysed without them, the analysis fields themselves (never the
  // guessed materials — those stay "not verified")
  const pr = p.product;
  const L = (uz: string, ru: string, en: string) => (lang === "ru" ? ru : lang === "en" ? en : uz);
  const fromAnalysis: { label: string; value: string; sure: boolean }[] = pr ? [
    { label: L("Turi", "Тип", "Type"), value: pr.local?.productType || pr.productType || "", sure: true },
    { label: L("Turkum", "Категория", "Category"), value: pr.local?.category || pr.category || "", sure: true },
    { label: L("Rang", "Цвет", "Colour"), value: pr.local?.colors || (pr.colors ?? []).join(", "), sure: true },
    { label: L("Uslub", "Стиль", "Style"), value: pr.local?.style || pr.style || "", sure: true },
    { label: L("Ishlatilishi", "Назначение", "Use"), value: pr.local?.intendedUse || pr.intendedUse || "", sure: true },
    { label: MAT, value: (pr.materials ?? []).join(", "), sure: false },
  ].filter((f) => f.value && f.value !== "Other") : [];
  const baseFacts = info?.facts?.length ? info.facts : fromAnalysis;
  const aiFacts: Fact[] = baseFacts.filter((f) => !hidden.has(f.label.toLowerCase())).map((f) => ({ label: f.label, value: f.value, source: f.sure ? "image" : "guess" }));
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
    /** "Perfume · Beauty" — what the product is, for a small label under the name. */
    kind: [pr?.local?.productType || aiFacts.find((f) => TYPE.test(f.label))?.value || pr?.productType, pr?.local?.category || pr?.category].filter((x, i, a) => x && x !== "Other" && a.indexOf(x) === i).slice(0, 2).join(" · "),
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
/** productInfo() from the server's merged view (the same data the image prompts use). */
function fromView(p: ProjectLike, v: DetailsView) {
  const all = v.sections.flatMap((s) => s.fields);
  const facts = all.filter((f) => f.value).map(factOf);
  const pr = p.product;
  const typeField = all.find((f) => f.key === "product_type" && f.value);
  const material = all.find((f) => f.section === "material" && f.value && f.sure)?.value;
  const src = (s: SpecSource): Source => (s === "seller" ? "seller" : s === "verified" ? "verified" : "image");
  return {
    name: v.name.value || p.name, nameSource: src(v.name.source),
    brand: v.brand?.value ?? "", brandSource: src(v.brand?.source ?? "ai"),
    description: v.description?.value ?? "", descriptionSource: src(v.description?.source ?? "ai"),
    price: v.pricing.price, oldPrice: v.pricing.oldPrice, currency: v.pricing.currency, discount: v.pricing.discount,
    material, facts, benefits: v.benefits,
    /** The 3–6 facts the AI chose for the cards (never guesses), topped up with the seller's data. */
    cardFacts: v.cardFacts.map(factOf),
    kind: [typeField?.value || pr?.local?.productType || pr?.productType, pr?.local?.category || pr?.category].filter((x, i, a) => x && x !== "Other" && a.indexOf(x) === i).slice(0, 2).join(" · "),
    unknown: all.filter((f) => !f.value).map((f) => f.label),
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
export const hasCard = (it: ItemLike) => Boolean(it.resultUploadId && (listing(it.concept?.mode)
  || (it.concept?.typography && it.concept.typography.placement !== "none" && (it.concept.typography.headline || it.concept.typography.features?.length))));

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
  if (listing(it.concept?.mode ?? p.config.studioMode) && it.resultUploadId) els.push(...infoBlocks(it, p, ty ?? { headline: "", font: "Montserrat", placement: "top", color: "#111111" }, lang));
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

/** A small icon for a characteristic, chosen from its label. */
function factIcon(label: string) {
  const l = label.toLowerCase();
  if (/materi|mato|tarkib|fabric|ткан|состав/.test(l)) return "layers";
  if (/rang|colou?r|цвет/.test(l)) return "palette";
  if (/o.lcham|hajm|size|dimens|volume|razmer|размер|объ|габарит|uzunlik|kenglik/.test(l)) return "ruler";
  if (/og.irlik|weight|вес/.test(l)) return "weight";
  if (/turi|type|тип|вид|turkum|categor|катег/.test(l)) return "tag";
  if (/uslub|style|стил|dizayn|design|дизайн/.test(l)) return "sparkles";
  if (/mavsum|season|сезон/.test(l)) return "sun";
  if (/brend|brand|бренд/.test(l)) return "award";
  if (/qadoq|packag|упаков/.test(l)) return "package";
  if (/hid|fragran|аромат/.test(l)) return "droplet";
  if (/ishlat|use|назнач|maqsad/.test(l)) return "check";
  return "circle-check";
}

/**
 * The card's information, laid out so the photo stays the main subject. Every card shows what is known — never
 * empty labels: the product name (or the AI's selling headline) with what it is, the price when the seller gave
 * one, and a compact panel with small icons. The AI's choice for the image (cardInfo) decides which panel —
 * characteristics, benefits or specifications — and the main card always carries the name, type and price.
 */
function infoBlocks(it: ItemLike, p: ProjectLike, ty: Typo, lang: string): El[] {
  const info = productInfo(p);
  const id = (k: string) => `${it.id}-${k}`;
  const out: El[] = [];
  const role = it.concept?.listingRole ?? "lifestyle";
  const asked = it.concept?.cardInfo ?? [];
  const main = role === "main";
  const placement = ty.placement === "none" ? "top" : ty.placement;
  const side = placement === "left" || placement === "right";
  const bottom = placement === "bottom";
  const right = placement === "right";
  const align = side ? (right ? "right" : "left") : "center";
  const hx = side ? (right ? 0.5 : 0.05) : 0.06, hw = side ? 0.45 : 0.88;
  const known = info.facts.filter((f) => f.source !== "guess" && f.value);
  // the heading: the product name on the main card, otherwise the AI's selling headline (or the name)
  const headline = (main ? info.name : ty.headline || info.name).trim();
  const headY = bottom ? 0.79 : side ? 0.07 : 0.045;
  out.push({ id: id("headline"), type: "text", role: "headline", text: headline, font: ty.font, size: headline.length > 26 ? 62 : 78, weight: fontWeight(ty.font, 800), color: ty.color,
    align, valign: "middle", shadow: true, x: hx, y: headY, w: hw, h: 0.11, name: "Headline" });
  // what the product is (and the brand) in a small label next to the heading
  const sub = [info.brand, info.kind].filter(Boolean).join(" · ");
  let zoneY = bottom ? headY - 0.065 : headY + 0.115;
  const chip = (key: string, text: string, box: { x: number; y: number; w: number; h: number }, dark = false): El => ({
    id: id(key), type: "text", role: "label", text, font: "Inter", size: 26, weight: dark ? 700 : 600, color: dark ? "#FFFFFF" : "#1F2937", align, valign: "middle", ...box, name: key,
    bg: { fill: dark ? "rgba(17,24,39,0.82)" : "rgba(255,255,255,0.9)", shape: "pill", padX: 16, padY: 7 },
  });
  if (sub && (main || role === "feature")) { out.push(chip("kind", sub, { x: hx, y: zoneY, w: hw, h: 0.05 }, true)); zoneY += bottom ? -0.065 : 0.065; }
  // feature labels: the AI's highlights, otherwise benefits — on the lifestyle and detail cards
  const labels = (ty.features?.length ? ty.features : info.benefits.map((b) => b.text)).filter(Boolean).slice(0, 3);
  if (!main && role !== "feature" && labels.length && (role === "detail" || asked.includes("features") || !info.benefits.length)) {
    labels.forEach((f, i) => out.push(chip(`feature-${i}`, f, side ? { x: hx, y: zoneY + (bottom ? -1 : 1) * i * 0.065, w: hw, h: 0.05 } : { x: 0.06 + (i * 0.88) / labels.length, y: zoneY, w: 0.88 / labels.length - 0.02, h: 0.05 })));
  }
  // the price: highlighted on the main and feature cards and wherever the AI asked for it
  const showPrice = Boolean(info.price) && (main || role === "feature" || asked.includes("price"));
  if (showPrice) {
    const px = right ? 0.05 : side ? 0.55 : 0.05, pw = 0.4;
    const py = bottom ? 0.05 : 0.83;
    const pAlign = right ? "left" : side ? "right" : "left";
    out.push({ id: id("price-bg"), type: "shape", shape: "rect", fill: "rgba(255,255,255,0.93)", radius: 22, x: px, y: py, w: pw, h: info.oldPrice ? 0.12 : 0.085, name: "Price panel" });
    if (info.oldPrice) out.push({ id: id("old-price"), type: "text", role: "oldPrice", text: formatPrice(info.oldPrice, info.currency, lang), font: "Inter", size: 26, weight: 500, color: "#6B7280", strike: true, align: pAlign, valign: "middle", x: px + 0.03, y: py + 0.01, w: pw - 0.06, h: 0.035, name: "Previous price" });
    out.push({ id: id("price"), type: "text", role: "price", text: formatPrice(info.price!, info.currency, lang), font: ty.font, size: 50, weight: fontWeight(ty.font, 800), color: "#111827", align: pAlign, valign: "middle", x: px + 0.03, y: py + (info.oldPrice ? 0.045 : 0.012), w: pw - 0.06, h: 0.06, name: "Price" });
    if (info.discount) out.push({ id: id("discount"), type: "text", role: "discount", text: `−${info.discount}%`, font: "Inter", size: 30, weight: 800, color: "#FFFFFF", align: "center", valign: "middle", x: right ? px + pw - 0.13 : side ? px - 0.02 : px + pw - 0.13, y: py - 0.035, w: 0.15, h: 0.05, name: "Discount", bg: { fill: "#E11D48", shape: "pill", padX: 14, padY: 6 } });
  }
  // the information panel with small icons: benefits on lifestyle cards (or when asked), characteristics on the
  // main card (the material first), a longer specification list on the feature card
  const benefitRows = info.benefits.slice(0, 3).map((b) => ({ icon: b.icon, text: b.text }));
  const factRows = (n: number) => {
    // the AI chose the card's facts from the detailed analysis (3–6, only facts): use them in its order
    if ("cardFacts" in info && info.cardFacts?.length) return info.cardFacts.filter((f) => !(info.kind && info.kind.includes(f.value))).slice(0, n).map((f) => ({ icon: factIcon(f.label), text: `${f.label}: ${f.value}` }));
    const mat = known.find((f) => MATERIAL.test(f.label) || f.label === "Material" || f.label === "Материал");
    const rest = known.filter((f) => f !== mat && !(info.kind && info.kind.includes(f.value)));
    return [...(mat ? [mat] : []), ...rest].slice(0, n).map((f) => ({ icon: factIcon(f.label), text: `${f.label}: ${f.value}` }));
  };
  const wantBenefits = benefitRows.length > 0 && (asked.includes("benefits") || role === "lifestyle") && !asked.includes("specs");
  const rows = main ? factRows(3) : role === "feature" || asked.includes("specs") || asked.includes("material") ? factRows(4) : wantBenefits ? benefitRows : factRows(3).length >= 2 ? factRows(3) : benefitRows;
  if (rows.length) {
    const panel = rows === benefitRows ? "benefits" : "specs";
    const pw = showPrice && !side ? 0.47 : 0.6, rowH = 0.056, ph = rows.length * rowH + 0.03;
    const px = side ? hx : showPrice ? 0.48 : 0.2;
    const py = side ? 0.86 - ph : bottom ? 0.05 : 0.95 - ph;
    out.push({ id: id(`${panel}-bg`), type: "shape", shape: "rect", fill: "rgba(255,255,255,0.9)", radius: 22, x: px, y: py, w: side ? hw : pw, h: ph, name: panel === "benefits" ? "Benefits panel" : "Specifications panel" });
    rows.forEach((r, i) => {
      const y = py + 0.015 + i * rowH;
      out.push({ id: id(`${panel}-icon-${i}`), type: "image", src: iconSrc(r.icon, "#0E7490"), fit: "contain", x: px + 0.02, y: y + 0.01, w: 0.038, h: rowH - 0.02, name: `Icon ${i + 1}` });
      out.push({ id: id(`${panel}-${i}`), type: "text", role: panel === "specs" ? "desc" : "label", text: r.text, font: "Inter", size: 23, weight: panel === "specs" ? 500 : 600, color: "#1F2937", align: "left", valign: "middle",
        x: px + 0.07, y, w: (side ? hw : pw) - 0.09, h: rowH, name: `${panel === "specs" ? "Spec" : "Benefit"} ${i + 1}` });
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
