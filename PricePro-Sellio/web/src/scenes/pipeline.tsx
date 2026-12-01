/**
 * The AI photo pipeline on the page: the five steps the work goes through, and opening a generated image in the
 * card editor (with the headline and typography from the AI's design plan).
 */
import { Check, Circle, Loader2 } from "lucide-react";
import { post } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { cx } from "../components/ui";
import { thumbOf } from "../cards/common";
import { fontWeight } from "../studio/fonts";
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

type Typo = { headline: string; font: string; placement: "top" | "bottom" | "left" | "right" | "none"; color: string };
type ItemLike = { id: string; resultUrl: string | null; resultUploadId: string | null; concept: { title: string; local?: { title?: string }; typography?: Typo } | null };
type ProjectLike = { id: string; name: string; config: { studioMode?: string; platform?: string }; product: { productName: string; local?: { productName?: string } } | null };
type Spec = { label: string; size: string };

const newId = () => Math.random().toString(36).slice(2, 10);
const sizeOf = (s?: string) => { const m = /(\d+)\D+(\d+)/.exec(s ?? ""); return m ? { w: Number(m[1]), h: Number(m[2]) } : null; };
function naturalSize(src: string) {
  return new Promise<{ w: number; h: number }>((ok) => {
    const img = new Image();
    img.onload = () => ok({ w: img.naturalWidth || 1024, h: img.naturalHeight || 1024 });
    img.onerror = () => ok({ w: 1024, h: 1024 });
    img.src = src;
  });
}

/** Saves the image as an editable card (photo + the AI's headline) and returns its set and id. */
export async function openInEditor(it: ItemLike, p: ProjectLike, platforms: Record<string, Spec>, t: (k: string) => string) {
  if (!it.resultUploadId || !it.resultUrl) throw new Error(t("This photo is not ready yet."));
  const market = p.config.studioMode === "marketplace" ? (p.config.platform ?? "uzum") : null;
  const nat = await naturalSize(it.resultUrl);
  // the marketplace's size, otherwise the photo's own proportions at 1080 px wide
  const target = (market && sizeOf(platforms[market]?.size)) || { w: 1080, h: Math.round((1080 * nat.h) / nat.w) };
  const name = (p.product?.local?.productName || p.product?.productName || p.name).slice(0, 80);
  const ty = it.concept?.typography;
  const els: El[] = [{ id: newId(), type: "image", src: `/api/files/${it.resultUploadId}`, x: 0, y: 0, w: 1, h: 1, fit: "cover", name: "AI photo" }];
  if (ty?.headline && ty.placement !== "none") {
    const side = ty.placement === "left" || ty.placement === "right";
    els.push({
      id: newId(), type: "text", role: "headline", text: ty.headline, font: ty.font, size: 64, weight: fontWeight(ty.font, 800), color: ty.color,
      align: side ? (ty.placement === "left" ? "left" : "right") : "center", valign: "middle", shadow: true,
      x: side ? (ty.placement === "left" ? 0.05 : 0.5) : 0.06, y: ty.placement === "bottom" ? 0.82 : side ? 0.42 : 0.05, w: side ? 0.45 : 0.88, h: 0.12, name: "Headline",
    });
  }
  const doc: Doc = { v: 1, templateId: "card-photo", format: "custom", w: target.w, h: target.h, bg: "#ffffff", els };
  const thumb = await thumbOf(doc);
  const title = it.concept?.local?.title || it.concept?.title || "";
  const r = await post<{ cards: { id: string; groupId: string }[] }>("/cards", {
    cards: [{
      name: `${name}${title ? ` · ${title}` : ""}`.slice(0, 120), marketplace: market ?? "universal", layout: "photo", photoUploadId: it.resultUploadId,
      input: { name, features: [], benefits: [], marketplace: market ?? "universal", language: document.documentElement.lang || "uz", fromScene: p.id },
      copy: { title: ty?.headline || name, subtitle: "", badge: "", benefits: [], specs: [], marketplaceTitle: name, description: "", bullets: [], adTexts: [], keywords: [] },
      doc, thumb,
    }],
  });
  return { group: r.cards[0].groupId, card: r.cards[0].id };
}
