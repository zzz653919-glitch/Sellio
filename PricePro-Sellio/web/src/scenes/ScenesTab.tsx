/**
 * Smart Product Scene Generator (AI Product Studio tab) — an autonomous AI creative director.
 *  1. Upload a product photo. 2. The AI studies the product and INVENTS an advertising concept for it
 *  (no fixed list of backgrounds or props) and explains it. 3. Auto creative: just generate; Custom: add
 *  directions ("more luxurious"…) and the AI redesigns. 4. Generate one or several photos — several different
 *  concepts, or several shots of one. 5. Download, regenerate, add shots, reuse a concept, make product cards.
 * Projects remember the product analysis, every concept, the directions and the photos (Scene Memory).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Brain, Camera, Check, Copy, Download, Eye, ImagePlus, LayoutGrid, Lightbulb, Loader2, Palette, Pencil, Plus, RefreshCw, Shirt, Sparkles, Trash2, UploadCloud, Users, Wand2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ErrorAlert, IntegrationNotice, LimitRenew } from "../components/shared";
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Select, Tabs, Toggle, cx, useToast } from "../components/ui";
import { del, errorMessage, get, patch, post, upload } from "../lib/api";
import { timeAgo } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { imageResetsAt, renewsText } from "../lib/limit";
import type { Usage } from "../lib/types";
import { CreateCard } from "../cards/CreateCard";
import { SlideViewer } from "../cards/SlideViewer";
import { useCards } from "../cards/common";
import { ModeCards, ModeOptions, type MarketSpec, type StudioMode } from "./ModeCards";

type Concept = {
  id: string; createdAt: string; forInstructions: string; edited?: boolean;
  title: string; summary: string; why: string; environment: string; atmosphere: string; accessories: string[];
  model: { use: boolean; age: "adult" | "child" | "none"; description: string; pose: string; styling: string };
  lighting: string; camera: string; composition: string; style: string; effects: string; scenePrompt: string;
  styleFamily?: string; palette?: string; mode?: StudioMode; platform?: string;
  local: Partial<Record<"title" | "summary" | "why" | "environment" | "accessories" | "model" | "photography", string>>;
};
type Product = {
  productName: string; category: string; subcategory: string; productType: string; colors: string[]; materials: string[]; style: string;
  visibleDetails: string[]; intendedUse: string; audience: string; season: string; seasonConfidence: "high" | "medium" | "low"; notVisible: string;
  local: Partial<Record<"productName" | "category" | "style" | "intendedUse" | "notVisible", string>>;
  tryon?: { wearable: boolean; slot: string; placement: string; outfit: string; reason: string; local: { placement?: string; reason?: string } };
};
export type Kind = "scene" | "tryon";
type ModelPref = "auto" | "woman" | "man";
const MODEL_PREF: [ModelPref, string][] = [["auto", "AI chooses"], ["woman", "Woman"], ["man", "Man"]];
const SLOT: Record<string, string> = {
  top: "Top", bottom: "Trousers / skirt", dress: "Dress", outerwear: "Outerwear", full_outfit: "Full outfit", footwear: "Shoes", socks: "Socks",
  wrist: "Wrist", eyewear: "Glasses", headwear: "Headwear", bag: "Bag", neck: "Neck", ears: "Ears", fingers: "Ring", belt: "Belt", scarf: "Scarf", other: "Other",
};
type Config = {
  mode: "auto" | "custom"; instructions: string; quality: "low" | "medium" | "high"; ratio: "1:1" | "2:3" | "3:2"; concept: Concept | null; modelPref?: ModelPref;
  studioMode?: StudioMode; platform?: string; tryon?: "auto" | "off";
};
type Item = { id: string; generationId: string; concept: Concept | null; instructions: string; status: string; resultUrl: string | null; resultUploadId: string | null; error: string | null; createdAt: string };
type Project = {
  id: string; kind: Kind; notWearable: boolean; name: string; uploadId: string; originalUrl: string; product: Product | null; concepts?: Concept[]; config: Config; analysisError: string | null;
  photos: { uploadId: string; url: string }[]; cardGroups: string[]; imageCount: number; createdAt: string; updatedAt: string; items?: Item[];
  similar?: { id: string; name: string; originalUrl: string; conceptTitle: string } | null;
};
type Options = { imageAi: boolean; visionAi: boolean; counts: number[]; suggestions: string[]; styles?: Record<string, string>; platforms?: Record<string, MarketSpec> };

const AUDIENCE: Record<string, string> = { women: "Women", men: "Men", unisex: "Unisex", kids: "Kids", baby: "Baby", pets: "Pets", general: "Everyone" };
const SEASON: Record<string, string> = { winter: "Winter", spring: "Spring", summer: "Summer", autumn: "Autumn", all: "All-season", uncertain: "Not clear" };
const SURE: Record<string, string> = { high: "sure", medium: "fairly sure", low: "not sure" };
const RATIO_LABEL: Record<string, string> = { "1:1": "Square 1:1", "2:3": "Portrait 2:3", "3:2": "Landscape 3:2" };
const QUALITY_LABEL: Record<string, string> = { low: "Fast (low)", medium: "Standard", high: "High quality" };
const pending = (i: Item) => i.status !== "succeeded" && i.status !== "failed";
const titleOf = (c: Concept) => c.local.title || c.title;

function useUploadPhoto() {
  return async (file: File) => {
    const fd = new FormData(); fd.append("file", file);
    return (await upload<{ upload: { id: string } }>("/studio/uploads", fd)).upload.id;
  };
}

/** A row of choice chips. */
function Chips<T extends string>({ value, onChange, options, testId }: { value: T; onChange: (v: T) => void; options: [T, string][]; testId?: string }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-1.5" data-testid={testId}>
      {options.map(([v, label]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} data-value={v}
          className={cx("rounded-full border px-3 py-1 text-xs font-semibold transition", value === v ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 hover:border-brand-300 dark:border-slate-700")}>{t(label)}</button>
      ))}
    </div>
  );
}

type ModeChoice = { studioMode: StudioMode; platform: string; tryon: "auto" | "off" };

function NewProject({ onCreated, kind, choice }: { onCreated: (id: string, limit?: { message: string; resetsAt: string | null }) => void; kind: Kind; choice: ModeChoice }) {
  const { t } = useI18n();
  const tryon = kind === "tryon";
  const [modelPref, setModelPref] = useState<ModelPref>("auto");
  const [count, setCount] = useState("2");
  const ref = useRef<HTMLInputElement>(null);
  const send = useUploadPhoto();
  const [stage, setStage] = useState<"idle" | "upload" | "analyse">("idle");
  const [error, setError] = useState<unknown>(null);
  const [drag, setDrag] = useState(false);
  const pick = async (file?: File) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setError(new Error(t("Use a PNG, JPG or WEBP image."))); return; }
    if (file.size > 10 * 1024 * 1024) { setError(new Error(t("The image is larger than 10 MB."))); return; }
    setStage("upload"); setError(null);
    try {
      const id = await send(file);
      setStage("analyse");
      const r = await post<{ project: Project; limitMessage: string | null; limitResetsAt: string | null }>("/scenes/projects",
        tryon ? { uploadId: id, kind, modelPref, generate: Number(count), ...choice } : { uploadId: id, ...choice });
      onCreated(r.project.id, r.limitMessage ? { message: r.limitMessage, resetsAt: r.limitResetsAt } : undefined);
    } catch (e) { setError(e); } finally { setStage("idle"); if (ref.current) ref.current.value = ""; }
  };
  const busy = stage !== "idle";
  return (
    <Card className="space-y-3 p-5">
      <h3 className="font-semibold">{t("1. Upload the product photo")}</h3>
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} data-testid="scene-input" />
      <div role="button" tabIndex={0} aria-disabled={busy} onClick={() => !busy && ref.current?.click()} onKeyDown={(e) => !busy && (e.key === "Enter" || e.key === " ") && ref.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy) void pick(e.dataTransfer.files?.[0]); }}
        className={cx("flex min-h-52 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition", drag ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-300 hover:border-brand-400 dark:border-slate-700")}>
        {busy ? <Loader2 className="h-8 w-8 animate-spin text-brand-600" /> : <UploadCloud className="h-9 w-9 text-brand-500" />}
        <p className="font-medium" data-testid="scene-stage">{stage === "upload" ? t("Uploading securely…") : stage === "analyse" ? t(tryon ? "The AI is choosing a model and how to wear the product…" : "The AI creative director is studying your product…") : t("Drag & drop a product photo")}</p>
        <p className="max-w-md text-xs muted">{stage === "analyse" ? t(tryon ? "Then the photos start by themselves. This takes up to half a minute." : "It works out what the product is and invents an advertising concept for it. This takes up to half a minute.")
          : t(tryon ? "Clothing, shoes, watches, glasses, bags, jewellery, caps and hats. A clear photo of the whole product, without a person, works best." : "Any product: clothing, shoes, bags, perfume, electronics, furniture, food… A clear photo of the whole product works best.")}</p>
      </div>
      {tryon && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div><p className="mb-1.5 text-sm font-semibold">{t("Model")}</p><Chips value={modelPref} onChange={setModelPref} options={MODEL_PREF} testId="tryon-model" /></div>
          <div><p className="mb-1.5 text-sm font-semibold">{t("Photos to make right away")}</p><Chips value={count} onChange={setCount} options={[["1", "1"], ["2", "2"], ["4", "4"]]} testId="tryon-count" /></div>
          <p className="text-[11px] muted sm:col-span-2">{t("Children's products always get a child model. Each photo is one AI image of your plan; the analysis is one AI text request.")}</p>
        </div>
      )}
      {error != null && <ErrorAlert error={error} />}
    </Card>
  );
}

function Intro({ kind }: { kind: Kind }) {
  const { t } = useI18n();
  if (kind === "tryon") {
    const steps = ["Upload the product", "The AI recognises how it is worn", "It chooses a model, pose and scene", "The photos are made automatically", "Results and cards"];
    return (
      <Card className="space-y-3 p-5">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Shirt className="h-5 w-5 text-brand-600" />{t("AI Virtual Try-On")}</h2>
        <p className="text-sm muted">{t("Upload a product that is worn — clothing, shoes, a watch, glasses, a bag, jewellery, a cap or hat. The AI recognises it, chooses a suitable model and pose, puts the product on the model where it belongs, and creates the background, light and styling. You only upload the photo.")}</p>
        <ol className="flex flex-wrap gap-2 text-xs">
          {steps.map((x, k) => <li key={x} className="flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 dark:bg-slate-800"><b className="text-brand-600">{k + 1}</b>{t(x)}</li>)}
        </ol>
        <p className="flex gap-1.5 text-xs muted"><ImagePlus className="mt-0.5 h-3.5 w-3.5 shrink-0" />{t("The model and scene are new; the product keeps its design, colours, logos and details. Parts the photo does not show cannot be reproduced exactly — check the results against the real product.")}</p>
      </Card>
    );
  }
  const steps = ["Upload the product", "The AI invents a concept", "Accept or give directions", "Generate", "Results and cards"];
  return (
    <Card className="space-y-3 p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold"><Sparkles className="h-5 w-5 text-brand-600" />{t("AI Creative Director")}</h2>
      <p className="text-sm muted">{t("Upload any product photo. The AI studies it like a creative director and photographer, invents an original advertising scene for this very product — setting, atmosphere, props, model or not, light and camera — explains the idea, and makes the photos.")}</p>
      <ol className="flex flex-wrap gap-2 text-xs">
        {steps.map((x, k) => <li key={x} className="flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 dark:bg-slate-800"><b className="text-brand-600">{k + 1}</b>{t(x)}</li>)}
      </ol>
      <p className="flex gap-1.5 text-xs muted"><ImagePlus className="mt-0.5 h-3.5 w-3.5 shrink-0" />{t("Only the scene is invented: the product keeps its shape, colours, logos and details. Parts the photo does not show cannot be reproduced exactly — check the results against the real product.")}</p>
    </Card>
  );
}

/** What the AI understood about the product. */
function ProductCard({ p, onPhoto, onAnalyse, busy, onMain, onScene, sceneBusy }: { p: Project; onPhoto: (f: File) => void; onAnalyse: () => void; busy: boolean; onMain: (uploadId: string) => void; onScene?: () => void; sceneBusy?: boolean }) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  const a = p.product;
  const L = (k: keyof Product["local"], en: string) => a?.local?.[k] || en;
  const row = (label: string, value: ReactNode) => value ? <div className="flex gap-2 text-sm"><span className="w-28 shrink-0 muted">{label}</span><span className="min-w-0 flex-1 font-medium">{value}</span></div> : null;
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center gap-2"><Brain className="h-5 w-5 text-brand-600" /><h3 className="flex-1 font-semibold">{t("2. Product detected")}</h3>
        <Button size="sm" variant="ghost" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={busy} onClick={onAnalyse} data-testid="scene-reanalyse">{t("Analyse again")}</Button></div>
      <div className="flex flex-wrap gap-2">
        {(p.photos.length ? p.photos : [{ uploadId: p.uploadId, url: p.originalUrl }]).map((ph) => (
          <button key={ph.uploadId} type="button" onClick={() => onMain(ph.uploadId)} title={t("Use this photo")}
            className={cx("h-14 w-14 overflow-hidden rounded-lg border-2 bg-slate-50 dark:bg-slate-800", ph.uploadId === p.uploadId ? "border-brand-500" : "border-transparent opacity-70 hover:opacity-100")}>
            <img src={ph.url} alt="" className="h-full w-full object-contain" />
          </button>
        ))}
        <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPhoto(f); e.target.value = ""; }} data-testid="scene-photo-input" />
        <button type="button" onClick={() => ref.current?.click()} disabled={busy} title={t("Add another photo of this product")}
          className="grid h-14 w-14 place-items-center rounded-lg border-2 border-dashed border-slate-300 text-slate-400 hover:border-brand-400 hover:text-brand-600 dark:border-slate-700"><Plus className="h-5 w-5" /></button>
      </div>
      {p.analysisError && <Alert tone="error" title={t("The AI could not analyse the photo")}>{t(p.analysisError)}</Alert>}
      {p.notWearable && (
        <div data-testid="tryon-not-wearable"><Alert tone="warning" title={t("This product is not worn on the body")}
          action={onScene && <Button size="sm" variant="secondary" loading={sceneBusy} onClick={onScene}>{t("Photograph it in Smart scene")}</Button>}>
          {a?.tryon?.local.reason || a?.tryon?.reason || t("Virtual try-on is for clothing, shoes and accessories.")}
        </Alert></div>
      )}
      {busy && <p className="flex items-center gap-2 text-sm muted"><Loader2 className="h-4 w-4 animate-spin" />{t("The AI creative director is studying your product…")}</p>}
      {a && (
        <div className="space-y-1.5" data-testid="scene-analysis">
          <p className="text-base font-bold" data-testid="scene-product">{L("productName", a.productName)}</p>
          {row(t("Category"), [L("category", a.category), a.local?.category ? "" : a.subcategory].filter(Boolean).join(" · "))}
          {row(t("For"), t(AUDIENCE[a.audience] ?? a.audience))}
          {row(t("Season"), <>{t(SEASON[a.season] ?? a.season)} {a.season !== "uncertain" && <span className="text-xs muted">({t(SURE[a.seasonConfidence])})</span>}</>)}
          {row(t("Colours"), a.colors.length ? <span className="flex flex-wrap gap-1">{a.colors.map((c) => <Badge key={c}>{c}</Badge>)}</span> : null)}
          {row(t("Materials"), a.materials.join(", "))}
          {row(t("Style"), L("style", a.style))}
          {row(t("Intended use"), L("intendedUse", a.intendedUse))}
          {p.kind === "tryon" && a.tryon?.wearable && row(t("How it is worn"), <span data-testid="tryon-placement"><Badge tone="brand">{t(SLOT[a.tryon.slot] ?? a.tryon.slot)}</Badge> {a.tryon.local.placement || a.tryon.placement}</span>)}
          {p.kind === "tryon" && a.tryon?.wearable && a.tryon.outfit && row(t("Styling"), a.tryon.outfit)}
          {a.notVisible && <p className="flex gap-1.5 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{t("Not visible in the photo")}: {L("notVisible", a.notVisible)}</p>}
        </div>
      )}
    </Card>
  );
}

/** The AI's creative concept, explained before generating; can be replaced, fine-tuned or picked from history. */
function ConceptCard({ p, onNew, busyNew, onPick, onSave, saving, styles }: {
  p: Project; onNew: () => void; busyNew: boolean; onPick: (id: string) => void; onSave: (edit: Partial<Concept>) => void; saving: boolean; styles: Record<string, string>;
}) {
  const { t } = useI18n();
  const c = p.config.concept;
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Concept | null>(null);
  useEffect(() => { setEditing(false); setForm(null); }, [c?.id, c?.edited]);
  if (!c) return null;
  const row = (icon: ReactNode, label: string, value?: string) => value ? <div className="flex gap-2 text-sm"><span className="mt-0.5 shrink-0 text-brand-600">{icon}</span><span><span className="muted">{label}: </span>{value}</span></div> : null;
  const modelText = c.local.model || (!c.model.use ? t("No person — the product alone tells the story.") : `${t(c.model.age === "child" ? "Child model" : "Adult model")}${c.model.description ? ` — ${c.model.description}` : ""}`);
  const photography = c.local.photography || [c.lighting, c.camera, c.style].filter(Boolean).join(" · ");
  // The form starts from the texts the seller reads (their language); edited texts go to the image AI as they are.
  const f = form ?? { ...c, title: c.local.title || c.title, summary: c.local.summary || c.summary, environment: c.local.environment || c.environment };
  const set = <K extends keyof Concept>(k: K, v: Concept[K]) => setForm({ ...f, [k]: v });
  return (
    <div data-testid="scene-concept"><Card className="space-y-3 border-brand-200 p-4 dark:border-brand-500/30">
      <div className="flex flex-wrap items-center gap-2">
        <Lightbulb className="h-5 w-5 text-amber-500" />
        <h3 className="flex-1 font-semibold">{t("3. AI creative concept")}</h3>
        {c.edited && <Badge tone="amber">{t("edited by you")}</Badge>}
      </div>
      <div className="rounded-xl bg-gradient-to-br from-brand-50 to-violet-50 p-3 dark:from-brand-500/10 dark:to-violet-500/10">
        <p className="text-base font-bold" data-testid="scene-concept-title">{titleOf(c)}</p>
        {c.styleFamily && styles[c.styleFamily] && <Badge tone="brand" className="mt-1">{t(styles[c.styleFamily])}</Badge>}
        <p className="mt-1 text-sm">{c.local.summary || c.summary}</p>
      </div>
      <div className="space-y-1.5">
        {row(<Sparkles className="h-4 w-4" />, t("Why it fits"), c.local.why || c.why)}
        {row(<Camera className="h-4 w-4" />, t("Environment"), c.local.environment || [c.environment, c.atmosphere].filter(Boolean).join(" — "))}
        {row(<Palette className="h-4 w-4" />, t("Accessories"), c.local.accessories || c.accessories.join(", ") || t("None"))}
        {row(<Users className="h-4 w-4" />, t("Human model"), modelText)}
        {row(<Camera className="h-4 w-4" />, t("Photography"), photography)}
        {c.effects && !c.local.photography && row(<Wand2 className="h-4 w-4" />, t("Effects"), c.effects)}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon={<RefreshCw className="h-4 w-4" />} loading={busyNew} onClick={onNew} data-testid="scene-new-concept">{t("New concept")}</Button>
        <Button size="sm" variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => { setEditing(!editing); setForm(null); }} data-testid="scene-finetune">{t("Fine-tune")}</Button>
      </div>
      {editing && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700" data-testid="scene-concept-form">
          <p className="text-xs muted">{t("Change any part of the AI's idea. The texts go to the image AI as they are (any language).")}</p>
          <Field label={t("Concept name")}><Input value={f.title} maxLength={80} onChange={(e) => set("title", e.target.value)} /></Field>
          <Field label={t("Idea")}><textarea className="input min-h-[56px]" value={f.summary} maxLength={400} onChange={(e) => set("summary", e.target.value)} /></Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("Environment")}><Input value={f.environment} maxLength={300} onChange={(e) => set("environment", e.target.value)} data-field="environment" /></Field>
            <Field label={t("Atmosphere")}><Input value={f.atmosphere} maxLength={200} onChange={(e) => set("atmosphere", e.target.value)} /></Field>
            <Field label={t("Accessories")}><Input value={f.accessories.join(", ")} placeholder={t("comma separated")} onChange={(e) => set("accessories", e.target.value.split(",").map((x) => x.trimStart()).slice(0, 6))} data-field="accessories" /></Field>
            <Field label={t("Lighting")}><Input value={f.lighting} maxLength={200} onChange={(e) => set("lighting", e.target.value)} /></Field>
            <Field label={t("Camera angle")}><Input value={f.camera} maxLength={160} onChange={(e) => set("camera", e.target.value)} /></Field>
            <Field label={t("Photography style")}><Input value={f.style} maxLength={160} onChange={(e) => set("style", e.target.value)} /></Field>
          </div>
          <Toggle checked={f.model.use} onChange={(v) => set("model", { ...f.model, use: v })} label={t("Use a human model")} description={t("Children's products get a child model, other products an adult.")} />
          {f.model.use && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("Model description")}><Input value={f.model.description} maxLength={200} onChange={(e) => set("model", { ...f.model, description: e.target.value })} /></Field>
              <Field label={t("Pose")}><Input value={f.model.pose} maxLength={160} onChange={(e) => set("model", { ...f.model, pose: e.target.value })} /></Field>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setForm(null); }}>{t("Cancel")}</Button>
            <Button size="sm" loading={saving} disabled={!form} data-testid="scene-concept-save" onClick={() => form && onSave({
              title: form.title.trim() || titleOf(c), summary: form.summary, environment: form.environment, atmosphere: form.atmosphere,
              accessories: form.accessories.map((x) => x.trim()).filter(Boolean), lighting: form.lighting, camera: form.camera, style: form.style,
              model: { ...form.model, age: form.model.age },
            })}>{t("Save changes")}</Button>
          </div>
        </div>
      )}
      {(p.concepts?.length ?? 0) > 1 && (
        <div>
          <p className="mb-1 text-xs font-semibold muted">{t("Earlier concepts")}</p>
          <div className="flex flex-wrap gap-1.5" data-testid="scene-history">
            {p.concepts!.map((x) => (
              <button key={x.id} type="button" onClick={() => x.id !== c.id && onPick(x.id)} aria-pressed={x.id === c.id}
                className={cx("rounded-full border px-2.5 py-1 text-[11px] font-semibold", x.id === c.id ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 hover:border-brand-300 dark:border-slate-700")}>{titleOf(x)}</button>
            ))}
          </div>
        </div>
      )}
    </Card></div>
  );
}

export default function ScenesTab({ kind = "scene" }: { kind?: Kind }) {
  const tryon = kind === "tryon";
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const projectId = params.get("project");
  const mode = params.get("mode") === "cards" ? "cards" : "photos";
  const go = (p: Record<string, string>) => setParams({ tab: tryon ? "tryon" : "scene", ...p });
  const sendPhoto = useUploadPhoto();

  const options = useQuery({ queryKey: ["scene-options"], queryFn: () => get<Options>("/scenes/options"), staleTime: 300_000 });
  const projects = useQuery({ queryKey: ["scene-projects", kind], queryFn: () => get<{ items: Project[] }>(`/scenes/projects?kind=${kind}`).then((r) => r.items), enabled: !projectId });
  const project = useQuery({
    queryKey: ["scene-project", projectId], enabled: Boolean(projectId),
    queryFn: () => get<{ project: Project }>(`/scenes/projects/${projectId}`).then((r) => r.project),
    refetchInterval: (q) => ((q.state.data?.items ?? []).some(pending) ? 2500 : false),
  });
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => get<{ usage: Usage }>("/subscription"), staleTime: 10_000 });
  const cards = useCards();
  const p = project.data;

  // creative controls (start from the saved ones; saved automatically)
  type Ctl = Pick<Config, "mode" | "instructions" | "quality" | "ratio" | "modelPref">;
  const [ctl, setCtlState] = useState<Ctl | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { setCtlState(null); setDirty(false); }, [projectId]);
  useEffect(() => { if (p && !ctl) setCtlState({ mode: p.config.mode, instructions: p.config.instructions, quality: p.config.quality, ratio: p.config.ratio, modelPref: p.config.modelPref ?? "auto" }); }, [p, ctl]);
  const setCtl = (c: Partial<Ctl>) => { setCtlState((x) => (x ? { ...x, ...c } : x)); setDirty(true); };
  useEffect(() => {
    if (!dirty || !ctl || !p) return;
    const h = setTimeout(() => { void patch(`/scenes/projects/${p.id}`, ctl).then(() => setDirty(false)).catch(() => {}); }, 900);
    return () => clearTimeout(h);
  }, [dirty, ctl, p]);

  const [count, setCount] = useState(1);
  const [choice, setChoiceState] = useState<ModeChoice>(() => {
    try { const v = JSON.parse(localStorage.getItem("pp_studio_mode") ?? "null"); if (v?.studioMode) return v; } catch { /* storage unavailable */ }
    return { studioMode: "creative", platform: "uzum", tryon: "auto" };
  });
  const setChoice = (c: ModeChoice) => { setChoiceState(c); try { localStorage.setItem("pp_studio_mode", JSON.stringify(c)); } catch { /* ignore */ } };
  const [variety, setVariety] = useState<"concepts" | "shots">("concepts");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewing, setViewing] = useState<number | null>(null);
  const [toDelete, setToDelete] = useState<Item | null>(null);
  const [delProject, setDelProject] = useState(false);
  const conceptRef = useRef<HTMLDivElement>(null);

  const requests = sub.data?.usage.metrics.requests;
  const left = requests ? Math.max(0, requests.limit - requests.used) : null;
  const renews = imageResetsAt(requests);
  const items = p?.items ?? [];
  const running = items.some(pending);
  const done = items.filter((i) => !pending(i)).length;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["scene-project", projectId] });
    qc.invalidateQueries({ queryKey: ["scene-projects"] });
    qc.invalidateQueries({ queryKey: ["subscription"] });
    qc.invalidateQueries({ queryKey: ["projects"] });
  };
  const setProject = (np: Project) => { qc.setQueryData(["scene-project", np.id], np); refresh(); };
  const wanted = ctl?.mode === "custom" ? ctl.instructions.trim() : "";
  // a new concept is designed first when the current one was made for other directions
  const studioMode: StudioMode = p?.config.studioMode ?? "creative";
  const market = studioMode === "marketplace";
  // a concept made for other directions or another mode is redesigned before generating (marketplace: no AI text request)
  const redesign = !market && Boolean(p?.config.concept && !p.config.concept.edited && (p.config.concept.forInstructions !== wanted || (p.config.concept.mode ?? "creative") !== studioMode));
  // the concept on screen is used first if no photo was made with it yet; every other photo gets a fresh concept
  const currentUsed = Boolean(p?.config.concept && (p.items ?? []).some((i) => i.concept?.id === p.config.concept!.id));
  const textRequest = market ? false : variety === "concepts" ? (redesign || currentUsed || count > 1) : redesign;

  const generate = useMutation({
    mutationFn: () => post<{ items: Item[]; concepts: Concept[]; limitMessage: string | null; limitResetsAt: string | null }>(`/scenes/projects/${projectId}/generate`, { count, variety, ...(ctl ?? {}) }),
    onSuccess: (r) => {
      setDirty(false); refresh();
      if (r.limitMessage) toast("error", `${t("Only {n} photos were started: the plan limit is used up.", { n: r.items.length })}${r.limitResetsAt ? ` ${renewsText(r.limitResetsAt, sub.data?.usage.timezone)}` : ""}`);
      else toast("success", r.concepts.length > 1 ? t("{n} different concepts are being photographed.", { n: r.concepts.length }) : t("{n} photos are being generated.", { n: r.items.length }));
    },
  });
  const newConcept = useMutation({
    mutationFn: () => post<{ project: Project }>(`/scenes/projects/${projectId}/concepts`, { count: 1, ...(ctl ? { mode: ctl.mode, instructions: ctl.instructions } : {}) }).then((r) => r.project),
    onSuccess: (np) => { setDirty(false); setProject(np); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const editConcept = useMutation({
    mutationFn: (body: Record<string, unknown>) => patch<{ project: Project }>(`/scenes/projects/${projectId}`, body).then((r) => r.project),
    onSuccess: setProject,
    onError: (e) => toast("error", errorMessage(e)),
  });
  const useConcept = useMutation({
    mutationFn: (itemId: string) => post<{ project: Project }>(`/scenes/items/${itemId}/use-concept`).then((r) => r.project),
    onSuccess: (np) => { setProject(np); conceptRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); toast("success", t("This concept is the current one again.")); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const again = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: "regenerate" | "variation" }) => post(`/scenes/items/${id}/${kind}`),
    onSuccess: () => refresh(),
    onError: (e) => toast("error", errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/scenes/items/${id}`),
    onSuccess: (_r, id) => { setToDelete(null); setSelected((x) => { const n = new Set(x); n.delete(id); return n; }); refresh(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const analyse = useMutation({
    mutationFn: async (photo?: File) => {
      if (photo) return (await post<{ project: Project }>(`/scenes/projects/${projectId}/photo`, { uploadId: await sendPhoto(photo) })).project;
      return (await post<{ project: Project }>(`/scenes/projects/${projectId}/analyze`)).project;
    },
    onSuccess: setProject,
    onError: (e) => toast("error", errorMessage(e)),
  });
  const mainPhoto = useMutation({
    mutationFn: (uploadId: string) => patch<{ project: Project }>(`/scenes/projects/${projectId}`, { uploadId }).then((r) => r.project),
    onSuccess: setProject,
    onError: (e) => toast("error", errorMessage(e)),
  });
  const reuse = useMutation({
    mutationFn: (sourceId: string) => post<{ project: Project }>(`/scenes/projects/${projectId}/apply-from`, { projectId: sourceId }).then((r) => r.project),
    onSuccess: (np) => { setProject(np); toast("success", t("The earlier concept is applied.")); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const toScene = useMutation({
    mutationFn: () => post<{ project: Project }>("/scenes/projects", { uploadId: p!.uploadId }).then((r) => r.project),
    onSuccess: (np) => { qc.invalidateQueries({ queryKey: ["scene-projects"] }); nav(`/studio?tab=scene&project=${np.id}`); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const setMode = useMutation({
    mutationFn: (body: Partial<ModeChoice>) => patch<{ project: Project }>(`/scenes/projects/${projectId}`, body).then((r) => r.project),
    onSuccess: (np) => { setProject(np); setChoice({ studioMode: np.config.studioMode ?? "creative", platform: np.config.platform ?? "uzum", tryon: np.config.tryon ?? "auto" }); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const removeProject = useMutation({
    mutationFn: () => del(`/scenes/projects/${projectId}`),
    onSuccess: () => { setDelProject(false); qc.invalidateQueries({ queryKey: ["scene-projects"] }); qc.invalidateQueries({ queryKey: ["projects"] }); go({}); },
    onError: (e) => toast("error", errorMessage(e)),
  });

  const gallery = useMemo(() => (p ? [
    { id: "original", label: t("Original photo"), src: p.originalUrl, uploadId: p.uploadId, item: null as Item | null },
    ...items.map((i, k) => ({ id: i.id, label: i.concept ? titleOf(i.concept) : `${t("Photo")} ${k + 1}`, src: i.resultUrl, uploadId: i.resultUploadId, item: i })),
  ] : []), [p, items, t]);
  const ready = gallery.filter((g) => g.src && g.uploadId);
  const chosen = ready.filter((g) => selected.has(g.id));
  const toggle = (id: string) => setSelected((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const projectCards = (cards.data ?? []).filter((c) => (p?.cardGroups ?? []).includes(c.groupId));

  const o = options.data;
  if (o && !o.imageAi) return <IntegrationNotice service="imageGeneration" />;

  // ---------------------------------------------------------------- no project: upload + previous projects
  if (!projectId) {
    return (
      <div className="space-y-5" data-testid="scenes">
        <Intro kind={kind} />
        <Card className="space-y-3 p-5" data-testid="mode-picker">
          <h3 className="font-semibold">{t("Image mode")}</h3>
          <ModeCards value={choice.studioMode} onChange={(m) => setChoice({ ...choice, studioMode: m })} />
          <ModeOptions mode={choice.studioMode} platform={choice.platform} onPlatform={(v) => setChoice({ ...choice, platform: v })} tryon={choice.tryon} onTryon={(v) => setChoice({ ...choice, tryon: v })}
            platforms={o?.platforms ?? {}} showTryon={!tryon} />
        </Card>
        <NewProject kind={kind} choice={choice} onCreated={(id, limit) => {
          qc.invalidateQueries({ queryKey: ["scene-projects"] }); qc.invalidateQueries({ queryKey: ["subscription"] }); go({ project: id });
          if (limit) toast("error", `${t("The photos could not start: the plan limit is used up.")}${limit.resetsAt ? ` ${renewsText(limit.resetsAt, sub.data?.usage.timezone)}` : ""}`);
        }} />
        {(projects.data?.length ?? 0) > 0 && (
          <Card className="space-y-3 p-5">
            <h3 className="font-semibold">{t(tryon ? "Previous try-on projects" : "Previous creative projects")}</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {projects.data!.map((x) => (
                <button key={x.id} type="button" onClick={() => go({ project: x.id })} className="overflow-hidden rounded-xl border border-slate-200 text-left transition hover:-translate-y-0.5 hover:shadow-md dark:border-slate-700" data-project={x.id}>
                  <img src={x.originalUrl} alt="" className="aspect-square w-full bg-slate-50 object-contain dark:bg-slate-800" loading="lazy" />
                  <div className="p-2">
                    <p className="truncate text-sm font-semibold">{x.product?.local?.productName || x.name}</p>
                    {x.config.concept && <p className="truncate text-[11px] text-brand-600">{titleOf(x.config.concept)}</p>}
                    <p className="text-[11px] muted">{t("{n} images", { n: x.imageCount })} · {timeAgo(x.updatedAt)}</p>
                  </div>
                </button>
              ))}
            </div>
          </Card>
        )}
      </div>
    );
  }

  if (project.isLoading) return <div className="grid place-items-center py-16"><Loader2 className="h-6 w-6 animate-spin text-brand-600" /></div>;
  if (project.error || !p || !ctl) return <Card className="p-6"><EmptyState icon={<Sparkles className="h-6 w-6" />} title={t("Project not found")} action={<Button onClick={() => go({})}>{t(tryon ? "Try-on projects" : "Creative projects")}</Button>} /></Card>;

  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => go({})}>{t(tryon ? "Try-on projects" : "Creative projects")}</Button>
      <h2 className="min-w-0 flex-1 truncate text-lg font-bold">{p.product?.local?.productName || p.name}</h2>
      <Tabs value={mode} onChange={(v) => go({ project: p.id, ...(v === "cards" ? { mode: "cards" } : {}) })} tabs={[
        { value: "photos", label: t("Product photos") }, { value: "cards", label: t("Product cards") },
      ]} />
      <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setDelProject(true)}>{t("Delete")}</Button>
    </div>
  );
  const confirmDelete = (
    <ConfirmDialog open={delProject} title={t("Delete this project?")} text={t("The project and its generated images will be removed from here. Product cards made from it are kept.")} confirmLabel={t("Delete")}
      loading={removeProject.isPending} onClose={() => setDelProject(false)} onConfirm={() => removeProject.mutate()} />
  );

  if (mode === "cards") {
    return (
      <div className="space-y-5" data-testid="scenes">
        {header}
        {chosen.length === 0 ? (
          <Card className="space-y-3 p-6 text-center" data-testid="scene-cards-empty">
            <LayoutGrid className="mx-auto h-8 w-8 text-brand-500" />
            <p className="font-semibold">{t("Choose the images for the cards first")}</p>
            <p className="text-sm muted">{t("Tick the best photos in Product photos, then press Create product cards.")}</p>
            <div><Button onClick={() => go({ project: p.id })}>{t("Go to Product photos")}</Button></div>
          </Card>
        ) : (
          <CreateCard key={chosen.map((c) => c.id).join(",")} preset={{ photos: chosen.map((c) => ({ src: c.src!, uploadId: c.uploadId! })), name: p.product?.local?.productName || p.name }}
            backLabel={t("Back to photos")} onCancel={() => go({ project: p.id })}
            onDone={async (groupId) => {
              try { await patch(`/scenes/projects/${p.id}`, { cardGroups: [...p.cardGroups, groupId] }); } catch { /* the cards are saved anyway */ }
              refresh();
              qc.invalidateQueries({ queryKey: ["cards"] });
              nav(`/studio?tab=cards&group=${groupId}`);
            }} />
        )}
        {confirmDelete}
      </div>
    );
  }

  const blocked = Boolean(renews);
  const suggestions = o?.suggestions ?? [];
  const addSuggestion = (s: string) => {
    const tx = t(s);
    const cur = ctl.instructions.trim();
    if (cur.toLowerCase().includes(tx.toLowerCase())) return;
    setCtl({ mode: "custom", instructions: (cur ? `${cur.replace(/[.;,]\s*$/, "")}; ${tx}` : tx).slice(0, 400) });
  };
  return (
    <div className="space-y-5" data-testid="scenes">
      {header}
      {p.similar && (
        <Alert tone="info" title={t("You have a concept for a similar product")} action={<Button size="sm" variant="secondary" icon={<Copy className="h-4 w-4" />} loading={reuse.isPending} onClick={() => reuse.mutate(p.similar!.id)} data-testid="scene-reuse">{t("Use its concept")}</Button>}>
          <span className="inline-flex items-center gap-2"><img src={p.similar.originalUrl} alt="" className="h-8 w-8 rounded object-contain" />{p.similar.name} — <b>{p.similar.conceptTitle}</b></span>
        </Alert>
      )}
      <Card className="space-y-3 p-4" data-testid="mode-project">
        <h3 className="font-semibold">{t("Image mode")} <span className="text-xs font-normal muted">— {t("you can switch before generating")}</span></h3>
        <ModeCards compact value={studioMode} busy={setMode.isPending} onChange={(m) => setMode.mutate({ studioMode: m })} />
        <ModeOptions mode={studioMode} platform={p.config.platform ?? "uzum"} onPlatform={(v) => setMode.mutate({ platform: v })} tryon={p.config.tryon ?? "auto"} onTryon={(v) => setMode.mutate({ tryon: v })}
          platforms={o?.platforms ?? {}} showTryon={!tryon} />
      </Card>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[420px_minmax(0,1fr)]">
        <div className="space-y-5">
          <ProductCard p={p} onScene={() => toScene.mutate()} sceneBusy={toScene.isPending} busy={analyse.isPending} onAnalyse={() => analyse.mutate(undefined)} onPhoto={(f) => analyse.mutate(f)} onMain={(id) => id !== p.uploadId && mainPhoto.mutate(id)} />
          <div ref={conceptRef}>
            <ConceptCard p={p} styles={o?.styles ?? {}} busyNew={newConcept.isPending} onNew={() => newConcept.mutate()} onPick={(id) => editConcept.mutate({ conceptId: id })}
              saving={editConcept.isPending} onSave={(c) => editConcept.mutate({ concept: c })} />
          </div>
          <Card className="space-y-4 p-4">
            <h3 className="flex items-center gap-2 font-semibold"><Wand2 className="h-5 w-5 text-brand-600" />{t("4. Creative direction")}</h3>
            {tryon && (
              <div><p className="mb-1.5 text-sm font-semibold">{t("Model")}</p>
                <Chips value={ctl.modelPref ?? "auto"} onChange={(v) => { setCtl({ modelPref: v }); void patch<{ project: Project }>(`/scenes/projects/${p.id}`, { modelPref: v }).then((r) => setProject(r.project)).catch(() => {}); }} options={MODEL_PREF} testId="tryon-model-edit" /></div>
            )}
            {market && (
              <Alert tone="info" title={t("Marketplace mode")}>
                {t("The photos follow the {platform} image rules. Several photos show different angles: front, three-quarter, side and a detail.", { platform: t(o?.platforms?.[p.config.platform ?? "uzum"]?.label ?? "") })}
              </Alert>
            )}
            {!market && <>
            <Tabs value={ctl.mode} onChange={(v) => setCtl({ mode: v })} tabs={[{ value: "auto", label: t("Auto creative") }, { value: "custom", label: t("Custom directions") }]} />
            {ctl.mode === "auto" ? (
              <p className="text-sm muted" data-testid="scene-auto-text">{t("The AI decides the whole scene. Just press Generate.")}</p>
            ) : (
              <div className="space-y-2">
                <textarea className="input min-h-[72px]" value={ctl.instructions} maxLength={400} placeholder={t("e.g. make it more luxurious, use a natural environment")} onChange={(e) => setCtl({ instructions: e.target.value })} data-testid="scene-custom" />
                <div className="flex flex-wrap gap-1.5" data-testid="scene-suggestions">
                  {suggestions.map((s) => (
                    <button key={s} type="button" onClick={() => addSuggestion(s)} className="rounded-full border border-slate-200 px-2.5 py-1 text-[11px] font-semibold hover:border-brand-400 hover:text-brand-700 dark:border-slate-700">+ {t(s)}</button>
                  ))}
                </div>
                <p className="text-[11px] muted">{t("Your directions guide the AI; it still designs the scene itself.")}</p>
                <Button size="sm" variant="secondary" icon={<Lightbulb className="h-4 w-4" />} loading={newConcept.isPending} disabled={!ctl.instructions.trim()} onClick={() => newConcept.mutate()} data-testid="scene-redesign">{t("Show the concept for my directions")}</Button>
              </div>
            )}
            </>}
            <div>
              <p className="mb-1.5 text-sm font-semibold">{t("Number of photos")}</p>
              <div className="flex gap-1.5" data-testid="scene-count">
                {(o?.counts ?? [1, 2, 4]).map((n) => (
                  <button key={n} type="button" onClick={() => setCount(n)} aria-pressed={count === n}
                    className={cx("flex-1 rounded-lg border py-1.5 text-sm font-bold transition", count === n ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 hover:border-brand-300 dark:border-slate-700")}>{n}</button>
                ))}
              </div>
              {!market && (
                <div className="mt-2 grid grid-cols-2 gap-1.5" role="radiogroup" data-testid="scene-variety">
                  {([["concepts", "New look every time", "Each photo is a new campaign: style, setting, light, colours and pose"], ["shots", "Keep this concept", "More shots of the concept above"]] as const).map(([v, label, hint]) => (
                    <button key={v} type="button" role="radio" aria-checked={variety === v} onClick={() => setVariety(v)} data-variety={v}
                      className={cx("rounded-lg border p-2 text-left text-xs", variety === v ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-200 dark:border-slate-700")}>
                      <b className="block">{t(label)}</b><span className="muted">{t(hint)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("Quality")}><Select value={ctl.quality} onChange={(e) => setCtl({ quality: e.target.value as Config["quality"] })} options={Object.entries(QUALITY_LABEL).map(([value, label]) => ({ value, label: t(label) }))} /></Field>
              {market
                ? <Field label={t("Aspect ratio")}><p className="input flex items-center text-sm muted" data-testid="market-ratio">{o?.platforms?.[p.config.platform ?? "uzum"]?.ratio} · {t("set by the marketplace")}</p></Field>
                : <Field label={t("Aspect ratio")}><Select value={ctl.ratio} onChange={(e) => setCtl({ ratio: e.target.value as Config["ratio"] })} options={Object.entries(RATIO_LABEL).map(([value, label]) => ({ value, label: t(label) }))} /></Field>}
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 text-xs dark:bg-slate-800/60" data-testid="scene-cost">
              {t("{n} photos = {n} AI images from your plan.", { n: count })}{textRequest && ` ${t("+1 AI text request for the new concept(s).")}`} {left !== null && <b>{t("Left now: {n}", { n: blocked ? 0 : left })}</b>}
              {renews && <LimitRenew resetsAt={renews} timezone={sub.data?.usage.timezone} className="mt-1 block font-semibold text-amber-700 dark:text-amber-300" />}
            </div>
            <Button size="lg" className="w-full" icon={<Sparkles className="h-5 w-5" />} loading={generate.isPending} disabled={running || blocked || !p.product || p.notWearable} onClick={() => generate.mutate()} data-testid="scene-generate">
              {running ? t("Generating… {done}/{total}", { done, total: items.length }) : t(tryon ? "Generate try-on photos" : "Generate Smart Product Photos")}
            </Button>
            {!p.product && <p className="text-center text-xs muted">{t("The product must be analysed first.")}</p>}
            {generate.error != null && <ErrorAlert error={generate.error} />}
          </Card>
        </div>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{t("5. Results")}</h3>
            <span className="text-xs muted">{t("{n} selected", { n: chosen.length })}</span>
            <button type="button" className="text-xs font-semibold text-brand-600" onClick={() => setSelected(new Set(ready.map((g) => g.id)))}>{t("Select all")}</button>
            <div className="flex-1" />
            <Button icon={<LayoutGrid className="h-4 w-4" />} disabled={chosen.length === 0} onClick={() => go({ project: p.id, mode: "cards" })} data-testid="scene-to-cards">{t("Create product cards")}</Button>
          </div>
          {running && (
            <div className="space-y-1" data-testid="scene-progress">
              <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${items.length ? Math.round((done / items.length) * 100) : 0}%` }} /></div>
              <p className="text-xs muted">{t("The AI photographer is working: {done}/{total}. You can leave this page — the photos are saved.", { done, total: items.length })}</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="scene-gallery">
            {gallery.map((g) => {
              const it = g.item;
              const isReady = Boolean(g.src && g.uploadId);
              const idx = ready.findIndex((x) => x.id === g.id);
              return (
                <div key={g.id} data-item={g.id} className={cx("card overflow-hidden transition", selected.has(g.id) && "ring-2 ring-brand-500")}>
                  <div className="relative aspect-square bg-slate-100 dark:bg-slate-800">
                    {isReady ? (
                      <button type="button" className="block h-full w-full" onClick={() => setViewing(idx)} title={t("Preview")}><img src={g.src!} alt={g.label} className="h-full w-full object-contain" loading="lazy" /></button>
                    ) : it && pending(it) ? (
                      <div className="grid h-full place-items-center text-center text-xs muted"><div><Loader2 className="mx-auto mb-1 h-6 w-6 animate-spin text-brand-600" />{t("Generating…")}</div></div>
                    ) : (
                      <div className="grid h-full place-items-center p-3 text-center text-xs text-rose-600"><div><AlertTriangle className="mx-auto mb-1 h-5 w-5" />{it?.error ? t(it.error) : t("Failed")}</div></div>
                    )}
                    {isReady && (
                      <button type="button" onClick={() => toggle(g.id)} aria-pressed={selected.has(g.id)} aria-label={t("Select")} data-testid="scene-select"
                        className={cx("absolute left-2 top-2 grid h-7 w-7 place-items-center rounded-lg border shadow", selected.has(g.id) ? "border-brand-600 bg-brand-600 text-white" : "border-white bg-white/90 text-slate-500")}>
                        {selected.has(g.id) && <Check className="h-4 w-4" />}
                      </button>
                    )}
                    {g.id === "original" && <span className="absolute right-2 top-2 rounded-md bg-slate-900/80 px-1.5 py-0.5 text-[10px] font-bold text-white">{t("Original")}</span>}
                    {it?.concept?.styleFamily && o?.styles?.[it.concept.styleFamily] && <span className="absolute right-2 top-2 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white" data-testid="scene-style">{t(o.styles[it.concept.styleFamily])}</span>}
                    {it?.instructions && <span className="absolute bottom-2 left-2 max-w-[90%] truncate rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700" title={it.instructions}>✎ {it.instructions}</span>}
                  </div>
                  <p className="truncate px-2 pt-2 text-xs font-semibold" title={g.label}>{g.label}</p>
                  <div className="flex items-center justify-end gap-0.5 px-1.5 pb-1.5">
                    {isReady && <button type="button" onClick={() => setViewing(idx)} title={t("Preview")} aria-label={t("Preview")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]"><Eye className="h-4 w-4" /></button>}
                    {it && !pending(it) && <button type="button" onClick={() => again.mutate({ id: it.id, kind: "regenerate" })} disabled={again.isPending || blocked} title={t("Regenerate")} aria-label={t("Regenerate")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="scene-regenerate"><RefreshCw className="h-4 w-4" /></button>}
                    {it && <button type="button" onClick={() => again.mutate({ id: it.id, kind: "variation" })} disabled={again.isPending || blocked} title={t("Another shot of this concept")} aria-label={t("Another shot of this concept")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="scene-variation"><Plus className="h-4 w-4" /></button>}
                    {it?.concept && <button type="button" onClick={() => useConcept.mutate(it.id)} title={t("Use this concept")} aria-label={t("Use this concept")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="scene-use-concept"><Lightbulb className="h-4 w-4" /></button>}
                    {isReady && <a href={`${g.src}?download=1`} title={t("Download")} aria-label={t("Download")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]"><Download className="h-4 w-4" /></a>}
                    {it && <button type="button" onClick={() => setToDelete(it)} title={t("Delete")} aria-label={t("Delete")} className="rounded-lg p-1.5 muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10" data-testid="scene-delete"><Trash2 className="h-4 w-4" /></button>}
                  </div>
                </div>
              );
            })}
          </div>
          {items.length === 0 && <Alert tone="info">{t("Read the AI's concept on the left, keep it or give directions, and press Generate Smart Product Photos. The photos appear here and are saved in My Projects.")}</Alert>}

          {projectCards.length > 0 && (
            <div className="space-y-2" data-testid="scene-cards">
              <h3 className="font-semibold">{t("Product cards made from these images")}</h3>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-6">
                {projectCards.map((c) => (
                  <button key={c.id} type="button" onClick={() => nav(`/studio?tab=cards&group=${c.groupId}`)} className="overflow-hidden rounded-lg border border-slate-200 text-left hover:shadow-md dark:border-slate-700" title={c.name}>
                    {c.thumb ? <img src={c.thumb} alt={c.name} className="aspect-[3/4] w-full object-contain" loading="lazy" /> : <div className="grid aspect-[3/4] place-items-center"><LayoutGrid className="h-5 w-5 muted" /></div>}
                    <p className="truncate p-1.5 text-[11px] font-semibold">{c.name}</p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {viewing !== null && ready.length > 0 && (
        <SlideViewer start={viewing} onClose={() => setViewing(null)}
          slides={ready.map((g) => ({ key: g.id, title: g.label, render: (w) => <img src={g.src!} alt={g.label} style={{ width: w }} className="max-h-[70vh] bg-white object-contain" />, thumb: () => <img src={g.src!} alt="" className="aspect-square w-full object-cover" /> }))}
          footer={(k) => (
            <>
              <Button variant="secondary" icon={selected.has(ready[k].id) ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />} onClick={() => toggle(ready[k].id)}>{selected.has(ready[k].id) ? t("Selected") : t("Select")}</Button>
              <a href={`${ready[k].src}?download=1`} className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-sm font-semibold text-slate-900"><Download className="h-4 w-4" />{t("Download")}</a>
            </>
          )} />
      )}
      <ConfirmDialog open={Boolean(toDelete)} title={t("Delete image?")} text={t("This generated image will be removed from the project.")} confirmLabel={t("Delete")}
        loading={remove.isPending} onClose={() => setToDelete(null)} onConfirm={() => toDelete && remove.mutate(toDelete.id)} />
      {confirmDelete}
    </div>
  );
}
