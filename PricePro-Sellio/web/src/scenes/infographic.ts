/**
 * Detailed infographic cards: the browser assembles each card of the AI's plan into an editable design —
 * the generated picture, the title, labels connected by thin lines to the components the vision model found
 * in that picture, close-up windows cut from the same picture, specification panels, measurement lines,
 * feature tiles and the price from the seller's data. Every value comes from the plan, which may only cite
 * the product data (server: infographic.ts). Element ids are stable, so previews do not redraw needlessly.
 */
import { fontWeight } from "../studio/fonts";
import { iconSrc } from "../studio/icons";
import type { Doc, El, Fill, ShapeEl, TextEl } from "../studio/types";
import { formatPrice, type DetailsView } from "./pipeline";

export type InfoCardType = "hero" | "materials" | "specs" | "components" | "features" | "usage";
export type InfoSource = "ai" | "seller" | "verified";
export type Box = [number, number, number, number];
export type InfoFact = { id: string; label: string; value: string; source: InfoSource };
export type Callout = { id: string; target: string; label: string; detail: string; factId?: string; source: InfoSource; point?: { x: number; y: number } | null; box?: Box | null };
export type InfoCard = {
  id: string; type: InfoCardType; title: string; subtitle: string; why: string;
  palette: { background: string; accent: string; text: string; panel: string }; font: string; side: "left" | "right" | "center";
  background: string; shot: string; scenario: string; person: boolean;
  callouts: Callout[]; facts: InfoFact[]; features: { title: string; text: string; icon: string; source: InfoSource; factId?: string }[];
  captions: string[]; closeups: { id: string; target: string; label: string; box?: Box | null }[];
  measures: (InfoFact & { axis: "width" | "height" | "depth" })[];
  conceptual: boolean; generationId?: string; productBox?: Box | null; located?: boolean; savedCardId?: string; createdAt: string;
  image: { status: string; resultUrl: string | null; resultUploadId: string | null; error: string | null };
};
export type InfographicSet = {
  id: string; createdAt: string; updatedAt: string; platform: string; ratio: "1:1" | "3:4" | "4:5" | "2:3"; size: { w: number; h: number };
  quality: "low" | "medium" | "high"; cards: InfoCard[]; skipped: { type: InfoCardType; reason: string }[]; hiddenInternal?: string[]; groupId?: string; locateError?: string;
};

export const CARD_TYPE_LABEL: Record<InfoCardType, string> = {
  hero: "Main presentation", materials: "Materials and construction", specs: "Technical specifications",
  components: "Components and details", features: "Features and benefits", usage: "Real-life use",
};
export const SOURCE_LABEL: Record<InfoSource, string> = { ai: "AI detected", seller: "From you", verified: "Verified" };
export const pendingImage = (c: InfoCard) => c.image.status === "queued" || c.image.status === "processing";
export const readyImage = (c: InfoCard) => c.image.status === "succeeded" && Boolean(c.image.resultUploadId);

type Ctx = { t: (k: string, v?: Record<string, string | number>) => string; lang: string; view?: DetailsView; name: string; kind: string };

function rgba(hex: string, a: number) {
  const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
const RATIO: Record<InfographicSet["ratio"], number> = { "1:1": 1, "3:4": 0.75, "4:5": 0.8, "2:3": 2 / 3 };

/**
 * The card as an editable design. `index` is its place in the set (the "01 ·" label). Before the picture is
 * ready the layout is drawn on the card's background colour, so the seller already sees the plan.
 */
export function infographicDoc(card: InfoCard, set: InfographicSet, index: number, ctx: Ctx): Doc {
  const { t } = ctx;
  const W = set.size.w, H = set.size.h, da = W / H, ia = RATIO[set.ratio] ?? da;
  const P = card.palette;
  const id = (k: string) => `${card.id}-${k}`;
  const els: El[] = [];
  // picture fractions → card fractions (the picture covers the card)
  const map = (x: number, y: number) => (ia > da ? { x: 0.5 + (x - 0.5) * (ia / da), y } : { x, y: 0.5 + (y - 0.5) * (da / ia) });
  const mapBox = (b: Box): Box => { const a = map(b[0], b[1]), z = map(b[0] + b[2], b[1] + b[3]); return [a.x, a.y, z.x - a.x, z.y - a.y]; };
  const unit = Math.min(W, H);
  /** A square of `s` (fraction of the shorter side) in card fractions. */
  const sq = (s: number) => ({ w: (s * unit) / W, h: (s * unit) / H });
  const text = (k: string, v: string, box: { x: number; y: number; w: number; h: number }, o: Partial<TextEl> = {}): TextEl => ({
    id: id(k), type: "text", text: v, font: "Inter", size: 26, weight: 500, color: P.text, align: "left", valign: "middle", ...box, name: k, ...o,
  });
  const rect = (k: string, box: { x: number; y: number; w: number; h: number }, fill: Fill, o: Partial<ShapeEl> = {}): ShapeEl => ({ id: id(k), type: "shape", shape: "rect", fill, radius: 22, ...box, name: k, ...o });
  const src = card.image.resultUploadId ? `/api/files/${card.image.resultUploadId}` : null;
  if (src) els.push({ id: id("photo"), type: "image", src, x: 0, y: 0, w: 1, h: 1, fit: "cover", name: "AI picture" });

  const side = card.side;
  const center = side === "center";
  const col = side === "left" ? { x: 0.57, w: 0.39 } : side === "right" ? { x: 0.04, w: 0.39 } : { x: 0.06, w: 0.88 };
  const align = center ? "center" as const : "left" as const;
  // a soft wash of the card colour behind the texts, so they stay readable on any picture
  if (src && center) els.push(rect("wash-top", { x: 0, y: 0, w: 1, h: 0.3 }, { type: "linear", angle: 180, stops: [[0, rgba(P.background, 0.92)], [0.6, rgba(P.background, 0.55)], [1, rgba(P.background, 0)]] }, { radius: 0 }));
  if (src && !center) {
    // the wash starts where the product ends (when it was found), at the latest at the text column
    const pbx = card.productBox ? mapBox(card.productBox) : null;
    const from = side === "left" ? Math.max(0.5, Math.min(col.x - 0.03, pbx ? pbx[0] + pbx[2] : 1)) : 0;
    const to = side === "left" ? 1 : Math.min(0.5, Math.max(col.x + col.w + 0.03, pbx ? pbx[0] : 0));
    els.push(rect("wash-side", { x: from, y: 0, w: to - from, h: 1 }, { type: "linear", angle: side === "left" ? 90 : 270, stops: [[0, rgba(P.background, 0)], [0.45, rgba(P.background, 0.78)], [1, rgba(P.background, 0.93)]] }, { radius: 0 }));
  }

  // header: "01 · Materials and construction", the title, the subtitle
  const isHero = card.type === "hero";
  const title = isHero ? (ctx.name || card.title) : card.title;
  els.push(text("eyebrow", `${String(index + 1).padStart(2, "0")} · ${t(CARD_TYPE_LABEL[card.type])}`, { x: col.x, y: 0.04, w: col.w, h: 0.03 }, { size: 21, weight: 700, color: P.accent, upper: true, spacing: 0.12, align }));
  els.push(text("title", title, { x: col.x, y: 0.072, w: col.w, h: isHero ? 0.11 : 0.09 }, { font: card.font, size: isHero ? 78 : 64, weight: fontWeight(card.font, 800), align, lineHeight: 1.02, role: "headline" }));
  let y = isHero ? 0.19 : 0.168;
  const sub = isHero ? [ctx.view?.brand?.value, ctx.kind].filter(Boolean).join(" · ") || card.subtitle : card.subtitle;
  if (sub) { els.push(text("subtitle", sub, { x: col.x, y, w: col.w, h: 0.05 }, { size: 26, color: rgba(P.text, 0.72), align, role: "subline" })); y += 0.06; }
  if (isHero && card.subtitle && sub !== card.subtitle) { els.push(text("tagline", card.subtitle, { x: col.x, y, w: col.w, h: 0.05 }, { size: 25, weight: 600, color: P.accent, align })); y += 0.06; }
  const top = y + 0.015;

  const sources = new Set<InfoSource>();
  const footY = 0.955;

  // ------------------------------------------------------------ labels with connector lines
  /** `labelsOn`: the side of the product the label column is on (the line leaves the label on the product's side). */
  const callouts = (labelsOn: "left" | "right", input: Callout[], region: { x: number; w: number; y0: number; y1: number }, numberFrom = 0) => {
    // in the order of their parts from top to bottom, so the lines do not cross; parts not found go last
    const list = [...input].sort((a, b) => (a.point ? a.point.y : 9) - (b.point ? b.point.y : 9));
    const n = list.length;
    if (!n) return;
    const gap = 0.012;
    const lh = Math.min(0.105, (region.y1 - region.y0 - gap * (n - 1)) / n);
    // labels follow their part's height where they can, without overlapping
    const want = list.map((k) => (k.point ? map(k.point.x, k.point.y).y - lh / 2 : Number.NaN));
    const ys: number[] = [];
    let cur = region.y0;
    list.forEach((_, i) => {
      const w0 = Number.isNaN(want[i]) ? cur : Math.max(cur, Math.min(want[i], region.y1 - (n - i) * (lh + gap) + gap));
      ys.push(w0); cur = w0 + lh + gap;
    });
    const over = cur - gap - region.y1;
    if (over > 0) for (let i = 0; i < ys.length; i++) ys[i] -= over;
    list.forEach((k, i) => {
      sources.add(k.source);
      const ly = ys[i];
      const num = numberFrom + i + 1;
      const nb = sq(0.046);
      els.push(rect(`call-bg-${k.id}`, { x: region.x, y: ly, w: region.w, h: lh }, rgba(P.panel, 0.93), { radius: 18 }));
      els.push({ id: id(`call-n-${k.id}`), type: "shape", shape: "circle", fill: P.accent, keep: true, x: region.x + 0.012, y: ly + lh / 2 - nb.h / 2, w: nb.w, h: nb.h, name: `Number ${num}` });
      els.push(text(`call-num-${k.id}`, String(num), { x: region.x + 0.012, y: ly + lh / 2 - nb.h / 2, w: nb.w, h: nb.h }, { size: 22, weight: 800, color: "#FFFFFF", align: "center" }));
      const tx = region.x + 0.024 + nb.w, tw = region.w - (tx - region.x) - 0.012;
      els.push(text(`call-label-${k.id}`, k.label, { x: tx, y: ly + 0.006, w: tw, h: k.detail ? lh * 0.48 : lh - 0.012 }, { size: 25, weight: 700, role: "label", name: `Label ${num}` }));
      if (k.detail) els.push(text(`call-detail-${k.id}`, k.detail, { x: tx, y: ly + lh * 0.48, w: tw, h: lh * 0.48 }, { size: 20, color: rgba(P.text, 0.72), valign: "top", role: "desc", name: `Detail ${num}` }));
      if (!k.point) return; // not found in the picture: a numbered label without a line
      const pt = map(k.point.x, k.point.y);
      const sx = labelsOn === "left" ? region.x + region.w : region.x, sy = ly + lh / 2;
      els.push(line(`call-line-${k.id}`, sx, sy, pt.x, pt.y, P.accent, `Line ${num}`));
    });
  };
  const line = (k: string, sx: number, sy: number, ex: number, ey: number, color: string, name: string, dot = true): ShapeEl => ({
    id: id(k), type: "shape", shape: "connector", fill: color, strokeW: 2.6, dot, startDot: true,
    x: Math.min(sx, ex), y: Math.min(sy, ey), w: Math.max(0.002, Math.abs(ex - sx)), h: Math.max(0.002, Math.abs(ey - sy)), flipX: sx > ex, flipY: sy > ey, name,
  });

  // close-up windows cut from the same picture, joined to their part by a line
  const closeups = (region: { x: number; w: number; y: number; h: number }) => {
    // ordered by where their parts are (left to right), so the lines do not cross each other
    const list = card.closeups.filter((c) => c.box && src).slice(0, 3).sort((a, b) => (a.box![0] + a.box![2] / 2) - (b.box![0] + b.box![2] / 2));
    if (!list.length) return 0;
    // the largest circle that fits the row (in px), at most 22% of the shorter side
    const px = Math.min(((region.w - 0.02 * (list.length - 1)) / list.length) * W, (region.h - 0.05) * H, 0.22 * unit);
    const win = sq(Math.max(0.05, px / unit));
    list.forEach((c, i) => {
      const b = c.box!;
      const cx = region.x + i * (win.w + 0.02) + (region.w - list.length * win.w - (list.length - 1) * 0.02) / 2;
      const cy = region.y;
      // zoom on the part: the region around its box fills the window
      const pw = W * win.w, ph = H * win.h, iw = ia >= 1 ? 1000 : 1000 * ia, ih = ia >= 1 ? 1000 / ia : 1000;
      const r = Math.max(b[2] * iw, b[3] * ih) * 1.5;
      const base = Math.max(pw / iw, ph / ih), scale = Math.max(1, pw / Math.max(1, r) / base);
      const dw = iw * base * scale, dh = ih * base * scale;
      const fx = b[0] + b[2] / 2, fy = b[1] + b[3] / 2;
      els.push({ id: id(`zoom-${c.id}`), type: "image", src: src!, fit: "cover", mask: "circle", zoom: scale, dx: (dw * (0.5 - fx)) / pw, dy: (dh * (0.5 - fy)) / ph, border: { color: P.accent, width: 5 }, x: cx, y: cy, ...win, name: `Close-up: ${c.label}` });
      els.push(text(`zoom-label-${c.id}`, c.label, { x: cx - 0.02, y: cy + win.h + 0.006, w: win.w + 0.04, h: 0.035 }, { size: 21, weight: 700, align: "center", bg: { fill: rgba(P.panel, 0.92), shape: "pill", padX: 12, padY: 5 } }));
      const part = mapBox(b), px = part[0] + part[2] / 2, py = part[1] + part[3] / 2;
      // the line leaves the window on the side facing its part
      const sx = px > cx + win.w ? cx + win.w : px < cx ? cx : cx + win.w / 2, sy = sx === cx + win.w / 2 ? cy : cy + win.h / 2;
      els.push(line(`zoom-line-${c.id}`, sx, sy, px, py, P.accent, `Close-up line: ${c.label}`));
    });
    return win.h + 0.05;
  };

  const body = { y0: top, y1: footY - 0.035 };
  if (card.type === "hero") {
    // selling points with icons, then the price from the seller's data
    const points = (card.facts.length ? card.facts.map((f) => ({ text: `${f.label}: ${f.value}`, source: f.source, icon: "circle-check" }))
      : card.features.map((f) => ({ text: f.title, source: f.source, icon: f.icon }))).slice(0, 3);
    const pr = ctx.view?.pricing;
    const priceH = pr?.price ? (pr.oldPrice ? 0.125 : 0.09) : 0;
    // centred product: selling points bottom-left, price bottom-right; side layouts: both in the text column
    const ptsH = points.length * 0.062;
    const pX = center ? (pr?.price ? 0.04 : 0.2) : col.x, pW = center ? (pr?.price ? 0.5 : 0.6) : col.w;
    const pTop = center ? footY - 0.035 - ptsH : Math.max(top, 0.32);
    points.forEach((p, i) => {
      sources.add(p.source);
      const py = pTop + i * 0.062;
      const ic = sq(0.032);
      els.push(rect(`point-bg-${i}`, { x: pX, y: py, w: pW, h: 0.052 }, rgba(P.panel, 0.92), { radius: 40 }));
      els.push({ id: id(`point-icon-${i}`), type: "image", src: iconSrc(p.icon, P.accent), fit: "contain", x: pX + 0.018, y: py + 0.026 - ic.h / 2, ...ic, name: `Icon ${i + 1}` });
      els.push(text(`point-${i}`, p.text, { x: pX + 0.03 + ic.w, y: py, w: pW - 0.05 - ic.w, h: 0.052 }, { size: 23, weight: 600, role: "label", name: `Selling point ${i + 1}` }));
    });
    if (pr?.price) {
      const pw = center ? 0.38 : col.w, px = center ? 0.58 : col.x;
      const py = center ? footY - 0.035 - priceH : pTop + ptsH + 0.02;
      els.push(rect("price-bg", { x: px, y: py, w: pw, h: priceH }, rgba(P.panel, 0.96), { radius: 26 }));
      if (pr.oldPrice) els.push(text("old-price", formatPrice(pr.oldPrice, pr.currency, ctx.lang), { x: px + 0.03, y: py + 0.012, w: pw - 0.06, h: 0.036 }, { size: 26, color: rgba(P.text, 0.55), strike: true, role: "oldPrice", name: "Previous price" }));
      els.push(text("price", formatPrice(pr.price, pr.currency, ctx.lang), { x: px + 0.03, y: py + (pr.oldPrice ? 0.05 : 0.014), w: pw - 0.06, h: 0.064 }, { font: card.font, size: 54, weight: fontWeight(card.font, 800), role: "price", name: "Price" }));
      const b = sq(0.13);
      if (pr.discount) els.push(text("discount", `−${pr.discount}%`, { x: px + pw - b.w * 0.7, y: py - b.h * 0.55, ...b }, { size: 34, weight: 800, color: "#FFFFFF", align: "center", role: "discount", name: "Discount", bg: { fill: "#E11D48", shape: "burst", padX: 16, padY: 16 } }));
      sources.add("seller");
    }
  } else if (card.type === "materials" || card.type === "components") {
    const zoomH = card.closeups.some((c) => c.box && src) ? 0.24 : 0;
    const region = { y0: body.y0, y1: body.y1 - zoomH };
    if (center) {
      const left = card.callouts.filter((k) => !k.point || k.point.x < 0.5), right = card.callouts.filter((k) => k.point && k.point.x >= 0.5);
      callouts("left", left, { x: 0.03, w: 0.3, ...region });
      callouts("right", right, { x: 0.67, w: 0.3, ...region }, left.length);
    } else callouts(side === "left" ? "right" : "left", card.callouts, { x: col.x, w: col.w, ...region });
    if (zoomH) closeups({ x: center ? 0.2 : col.x, w: center ? 0.6 : col.w, y: body.y1 - zoomH + 0.01, h: zoomH });
  } else if (card.type === "specs") {
    const pb = card.productBox && src ? mapBox(card.productBox) : null;
    // measurement lines around the product (only the seller's, verified or printed dimensions)
    const drawn = new Set<string>();
    // a line is drawn only where there is free room next to the product; otherwise the value is a spec row
    if (pb) for (const m of card.measures) {
      const c = P.accent;
      const pill = { size: 22, weight: 700, align: "center" as const, name: `Measure: ${m.label}`, bg: { fill: rgba(P.panel, 0.94), shape: "pill" as const, padX: 12, padY: 5 } };
      if (m.axis === "width") {
        const ly = pb[1] + pb[3] + 0.02;
        if (ly + 0.055 > footY - 0.01) continue;
        els.push(rect(`m-${m.id}-line`, { x: pb[0], y: ly, w: pb[2], h: 0.0028 }, c, { radius: 2 }));
        els.push(rect(`m-${m.id}-t1`, { x: pb[0], y: ly - 0.011, w: 0.0035, h: 0.025 }, c, { radius: 2 }));
        els.push(rect(`m-${m.id}-t2`, { x: pb[0] + pb[2] - 0.0035, y: ly - 0.011, w: 0.0035, h: 0.025 }, c, { radius: 2 }));
        els.push(text(`m-${m.id}`, `${m.label}: ${m.value}`, { x: pb[0], y: ly + 0.008, w: pb[2], h: 0.04 }, pill));
      } else if (m.axis === "height") {
        // the free side: away from the text column, or between the column and the product
        const colEnd = center ? 0 : side === "right" ? col.x + col.w : 1;
        const right = pb[0] + pb[2] + 0.075 <= (side === "left" ? col.x : 0.985);
        const left = pb[0] - 0.075 >= (side === "right" ? colEnd : 0.015);
        if (!right && !left) continue;
        const lx = right ? pb[0] + pb[2] + 0.02 : pb[0] - 0.02;
        els.push(rect(`m-${m.id}-line`, { x: lx, y: pb[1], w: 0.0035, h: pb[3] }, c, { radius: 2 }));
        els.push(rect(`m-${m.id}-t1`, { x: lx - 0.011, y: pb[1], w: 0.025, h: 0.0028 }, c, { radius: 2 }));
        els.push(rect(`m-${m.id}-t2`, { x: lx - 0.011, y: pb[1] + pb[3] - 0.0028, w: 0.025, h: 0.0028 }, c, { radius: 2 }));
        // a rotated label: its box is as long as the product is tall; after rotating it is 0.04 of the width thick
        const tw = (pb[3] * H) / W, th = (0.04 * W) / H, cx = lx + (right ? 0.034 : -0.031), cy = pb[1] + pb[3] / 2;
        els.push(text(`m-${m.id}`, `${m.label}: ${m.value}`, { x: cx - tw / 2, y: cy - th / 2, w: tw, h: th }, { ...pill, rot: -90 }));
      } else {
        if (pb[1] < top + 0.06) continue;
        els.push(text(`m-${m.id}`, `${m.label}: ${m.value}`, { x: pb[0] + pb[2] * 0.5, y: pb[1] - 0.05, w: pb[2] * 0.5, h: 0.04 }, pill));
      }
      sources.add(m.source);
      drawn.add(m.id);
    }
    const rows = [...card.facts, ...card.measures.filter((m) => !drawn.has(m.id) && !card.facts.some((f) => f.id === m.id))].slice(0, 9);
    if (rows.length) {
      const x = center ? 0.1 : col.x, w = center ? 0.8 : col.w;
      const rh = Math.min(0.07, (body.y1 - body.y0 - 0.03) / rows.length);
      const y0 = center ? body.y1 - rows.length * rh - 0.03 : body.y0;
      els.push(rect("spec-bg", { x, y: y0, w, h: rows.length * rh + 0.03 }, rgba(P.panel, 0.94), { radius: 24, name: "Specifications panel" }));
      rows.forEach((f, i) => {
        sources.add(f.source);
        const ry = y0 + 0.015 + i * rh;
        if (i) els.push(rect(`spec-sep-${i}`, { x: x + 0.025, y: ry, w: w - 0.05, h: 0.0016 }, rgba(P.text, 0.12), { radius: 0 }));
        els.push(text(`spec-label-${i}`, f.label, { x: x + 0.025, y: ry, w: w * 0.42, h: rh }, { size: 22, color: rgba(P.text, 0.65), name: `Spec ${i + 1}` }));
        els.push(text(`spec-value-${i}`, f.value, { x: x + w * 0.45, y: ry, w: w * 0.55 - 0.025, h: rh }, { size: 23, weight: 700, align: "right", role: "desc", name: `Value ${i + 1}` }));
      });
    }
  } else if (card.type === "features") {
    const list = card.features.slice(0, 6);
    const cols = center ? 3 : 1, rowsN = Math.ceil(list.length / cols);
    const x = center ? 0.05 : col.x, w = center ? 0.9 : col.w;
    const th = center ? 0.15 : Math.min(0.12, (body.y1 - body.y0 - 0.012 * (rowsN - 1)) / rowsN);
    const y0 = center ? body.y1 - rowsN * (th + 0.012) : body.y0;
    const tw = (w - 0.015 * (cols - 1)) / cols;
    list.forEach((f, i) => {
      sources.add(f.source);
      const cx = x + (i % cols) * (tw + 0.015), cy = y0 + Math.floor(i / cols) * (th + 0.012);
      const ic = sq(center ? 0.06 : 0.052);
      els.push(rect(`feat-bg-${i}`, { x: cx, y: cy, w: tw, h: th }, rgba(P.panel, 0.93), { radius: 22 }));
      els.push({ id: id(`feat-icon-bg-${i}`), type: "shape", shape: "circle", fill: rgba(P.accent, 0.14), keep: true, x: cx + 0.015, y: center ? cy + 0.015 : cy + th / 2 - ic.h / 2, ...ic, name: `Icon circle ${i + 1}` });
      els.push({ id: id(`feat-icon-${i}`), type: "image", src: iconSrc(f.icon, P.accent), fit: "contain", x: cx + 0.015 + ic.w * 0.2, y: (center ? cy + 0.015 : cy + th / 2 - ic.h / 2) + ic.h * 0.2, w: ic.w * 0.6, h: ic.h * 0.6, name: `Icon ${i + 1}` });
      const tx = center ? cx + 0.015 : cx + 0.03 + ic.w, tww = center ? tw - 0.03 : tw - 0.045 - ic.w;
      const ty = center ? cy + 0.025 + ic.h : cy + 0.008;
      els.push(text(`feat-title-${i}`, f.title, { x: tx, y: ty, w: tww, h: center ? 0.04 : th * 0.42 }, { size: 25, weight: 800, role: "label", name: `Feature ${i + 1}` }));
      if (f.text) els.push(text(`feat-text-${i}`, f.text, { x: tx, y: ty + (center ? 0.04 : th * 0.42), w: tww, h: center ? th - 0.07 - ic.h : th * 0.52 }, { size: 20, color: rgba(P.text, 0.72), valign: "top", role: "desc", name: `Feature text ${i + 1}` }));
    });
  } else {
    // real-life use: the scene speaks; short captions at the bottom
    const list = card.captions;
    list.forEach((c, i) => {
      const cy = footY - 0.045 - (list.length - i) * 0.062;
      els.push(text(`caption-${i}`, `✓  ${c}`, { x: 0.08, y: cy, w: 0.84, h: 0.052 }, { size: 25, weight: 700, align: "center", name: `Caption ${i + 1}`, bg: { fill: rgba(P.panel, 0.9), shape: "pill", padX: 20, padY: 8 } }));
    });
    sources.add("ai");
  }

  // an illustration of documented internal structure is never presented as a photograph
  if (card.conceptual) els.push(text("conceptual", t("Conceptual illustration — not a photo of the product"), { x: 0.04, y: 0.93, w: 0.6, h: 0.04 }, { size: 20, weight: 700, color: "#FFFFFF", name: "Conceptual note", bg: { fill: "rgba(17,24,39,0.82)", shape: "pill", padX: 14, padY: 6 } }));
  // where the information comes from (seller, verified, seen in the photo)
  const note = (["seller", "verified", "ai"] as InfoSource[]).filter((s) => sources.has(s)).map((s) => t(s === "ai" ? "seen in the photo" : s === "seller" ? "seller data" : "verified data")).join(" · ");
  if (note && !card.conceptual && card.type !== "usage") els.push(text("sources", `${t("Information")}: ${note}`, { x: col.x, y: footY, w: col.w, h: 0.03 }, { size: 17, color: rgba(P.text, 0.6), align, name: "Sources" }));
  return { v: 1, templateId: `infographic-${card.type}`, format: "custom", w: W, h: H, bg: P.background, els };
}
