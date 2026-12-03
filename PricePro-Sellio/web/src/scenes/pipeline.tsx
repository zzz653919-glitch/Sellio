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
export type ItemLike = { id: string; resultUrl: string | null; resultUploadId: string | null; concept: { title: string; mode?: string; platform?: string; local?: { title?: string }; typography?: Typo } | null };
export type ProjectLike = { id: string; name: string; config: { studioMode?: string; platform?: string }; product: { productName: string; local?: { productName?: string } } | null };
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
export const hasCard = (it: ItemLike) => Boolean(it.resultUploadId && it.concept?.typography && it.concept.typography.placement !== "none" && (it.concept.typography.headline || it.concept.typography.features?.length));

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
  if (ty && ty.placement !== "none") {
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

const nameOf = (p: ProjectLike) => (p.product?.local?.productName || p.product?.productName || p.name).slice(0, 80);

/** Downloads the finished card as a full-size PNG. */
export async function downloadCard(it: ItemLike, p: ProjectLike, platforms: Record<string, Spec>) {
  const doc = cardDoc(it, p, platforms, platformOf(it, p) ? undefined : await naturalSize(it.resultUrl!));
  await ensureFonts(docFonts(doc));
  saveBlob(await exportDoc(doc, "image/png"), `${slug(nameOf(p))}-card.png`);
}

/** Saves the image as an editable card (photo + the AI's texts) and returns its set and id. */
export async function openInEditor(it: ItemLike, p: ProjectLike, platforms: Record<string, Spec>, t: (k: string) => string) {
  if (!it.resultUploadId || !it.resultUrl) throw new Error(t("This photo is not ready yet."));
  const market = platformOf(it, p);
  const doc = cardDoc(it, p, platforms, market ? undefined : await naturalSize(it.resultUrl));
  // the editor gets its own element ids
  doc.els = doc.els.map((e) => ({ ...e, id: Math.random().toString(36).slice(2, 10) }));
  const thumb = await thumbOf(doc);
  const name = nameOf(p);
  const ty = it.concept?.typography;
  const title = it.concept?.local?.title || it.concept?.title || "";
  const r = await post<{ cards: { id: string; groupId: string }[] }>("/cards", {
    cards: [{
      name: `${name}${title ? ` · ${title}` : ""}`.slice(0, 120), marketplace: market ?? "universal", layout: "photo", photoUploadId: it.resultUploadId,
      input: { name, features: ty?.features ?? [], benefits: [], marketplace: market ?? "universal", language: document.documentElement.lang || "uz", fromScene: p.id },
      copy: { title: ty?.headline || name, subtitle: "", badge: "", benefits: (ty?.features ?? []).map((x) => ({ title: x, text: "", icon: "check" })), specs: [], marketplaceTitle: name, description: "", bullets: ty?.features ?? [], adTexts: [], keywords: [] },
      doc, thumb,
    }],
  });
  return { group: r.cards[0].groupId, card: r.cards[0].id };
}
