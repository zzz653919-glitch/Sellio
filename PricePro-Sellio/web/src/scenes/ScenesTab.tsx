/**
 * The universal AI Product Studio — one workflow: upload a product photo, choose the marketplace, press Generate.
 * OpenAI (vision) analyses the product and decides everything itself — whether a person wears, holds, uses or
 * presents it or it is shown alone, the scene, and the marketplace card (headline and feature highlights) —
 * then the image model makes the photos from the original image and that plan. Results open as cards in the
 * card editor. Projects remember the analysis, every plan and the photos; earlier Premium/Creative/try-on
 * projects still open here.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Brain, Camera, Copy, Download, Eye, ImagePlus, LayoutGrid, Lightbulb, Loader2, Palette, Pencil, PencilLine, Plus, RefreshCw, Shirt, Sparkles, Star, Trash2, UploadCloud, Users, Wand2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ErrorAlert, IntegrationNotice, LimitRenew } from "../components/shared";
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Select, Toggle, cx, useToast } from "../components/ui";
import { del, errorMessage, get, patch, post, upload } from "../lib/api";
import { timeAgo } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { imageResetsAt, renewsText } from "../lib/limit";
import type { Usage } from "../lib/types";
import { cardDoc, downloadCard, hasCard, openInEditor, PipelineSteps, type CardBlock, type Details, type DetailsView, type ProductInfo } from "./pipeline";
import { PriceFields, ProductInfoCard } from "./ProductInfoCard";
import { ProductDetails } from "./ProductDetails";
import { InfographicPanel } from "./InfographicPanel";
import { pendingImage, type InfographicSet } from "./infographic";
import { SlideViewer } from "../cards/SlideViewer";
import { DocPreview, useCards } from "../cards/common";
import { MarketplacePicker, type MarketSpec, type StudioMode } from "./ModeCards";

type Concept = {
  id: string; createdAt: string; forInstructions: string; edited?: boolean;
  title: string; summary: string; why: string; environment: string; atmosphere: string; accessories: string[];
  model: { use: boolean; age: "adult" | "child" | "none"; description: string; pose: string; styling: string; interaction?: "wearing" | "holding" | "using" | "presenting" | "none" };
  lighting: string; camera: string; composition: string; style: string; effects: string; scenePrompt: string;
  styleFamily?: string; palette?: string; mode?: StudioMode; platform?: string;
  colors?: string[]; productPosition?: string; listingRole?: "main" | "lifestyle" | "detail" | "feature"; cardInfo?: CardBlock[];
  typography?: { headline: string; font: string; placement: "top" | "bottom" | "left" | "right" | "none"; color: string; features?: string[] };
  local: Partial<Record<"title" | "summary" | "why" | "environment" | "accessories" | "model" | "photography", string>>;
};
type Product = {
  productName: string; category: string; subcategory: string; productType: string; colors: string[]; materials: string[]; style: string;
  visibleDetails: string[]; intendedUse: string; audience: string; season: string; seasonConfidence: "high" | "medium" | "low"; notVisible: string;
  local: Partial<Record<"productName" | "category" | "style" | "intendedUse" | "notVisible", string>>;
  tryon?: { wearable: boolean; slot: string; placement: string; outfit: string; reason: string; local: { placement?: string; reason?: string } };
  info?: ProductInfo;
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
  studioMode?: StudioMode; platform?: string; tryon?: "auto" | "off"; details?: Details;
};
type Item = { id: string; generationId: string; favorite?: boolean; concept: Concept | null; instructions: string; status: string; resultUrl: string | null; resultUploadId: string | null; error: string | null; createdAt: string };
type Project = {
  id: string; kind: Kind; notWearable: boolean; name: string; uploadId: string; originalUrl: string; product: Product | null; concepts?: Concept[]; config: Config; analysisError: string | null;
  /** The detailed product information the server merged (seller data, verified data, AI findings, unknowns). */
  details?: DetailsView;
  /** The detailed infographic card set (plan, pictures, located labels). */
  infographic?: InfographicSet | null;
  photos: { uploadId: string; url: string }[]; cardGroups: string[]; imageCount: number; createdAt: string; updatedAt: string; items?: Item[];
  similar?: { id: string; name: string; originalUrl: string; conceptTitle: string } | null;
};
type Options = { imageAi: boolean; visionAi: boolean; counts: number[]; suggestions: string[]; styles?: Record<string, string>; platforms?: Record<string, MarketSpec> };

const AUDIENCE: Record<string, string> = { women: "Women", men: "Men", unisex: "Unisex", kids: "Kids", baby: "Baby", pets: "Pets", general: "Everyone" };
const SEASON: Record<string, string> = { winter: "Winter", spring: "Spring", summer: "Summer", autumn: "Autumn", all: "All-season", uncertain: "Not clear" };
const SURE: Record<string, string> = { high: "sure", medium: "fairly sure", low: "not sure" };
const RATIO_LABEL: Record<string, string> = { "1:1": "Square 1:1", "2:3": "Portrait 2:3", "3:2": "Landscape 3:2" };
const QUALITY_LABEL: Record<string, string> = { low: "Fast (low)", medium: "Standard", high: "High quality" };
const INTERACTION: Record<string, string> = { wearing: "wears the product", holding: "holds the product", using: "uses the product", presenting: "presents the product" };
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

const isListing = (m?: StudioMode) => m === "marketplace" || m === "auto";
const PLATFORM_KEY = "pp_studio_platform";
const savedPlatform = () => { try { return localStorage.getItem(PLATFORM_KEY) || "uzum"; } catch { return "uzum"; } };

/**
 * The one workflow: 1. upload the product photo, 2. choose the marketplace, 3. Generate. The AI decides the
 * rest (people, scenes, cards); 4 different images by default.
 */
function NewProject({ onCreated, platforms }: { onCreated: (id: string, limit?: { message: string; resetsAt: string | null }) => void; platforms: Record<string, MarketSpec> }) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  const send = useUploadPhoto();
  const [photo, setPhoto] = useState<{ id: string; url: string } | null>(null);
  const [platform, setPlatformState] = useState(savedPlatform);
  const setPlatform = (v: string) => { setPlatformState(v); try { localStorage.setItem(PLATFORM_KEY, v); } catch { /* storage unavailable */ } };
  const [stage, setStage] = useState<"idle" | "upload" | "generate">("idle");
  const [error, setError] = useState<unknown>(null);
  const [drag, setDrag] = useState(false);
  // optional product data (never guessed by the AI): name, price, material, size
  const [showDetails, setShowDetails] = useState(false);
  const [details, setDetailsState] = useState<Details>({});
  const setDetails = (x: Partial<Details>) => setDetailsState((d) => ({ ...d, ...x }));
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  const pick = async (file?: File) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setError(new Error(t("Use a PNG, JPG or WEBP image."))); return; }
    if (file.size > 10 * 1024 * 1024) { setError(new Error(t("The image is larger than 10 MB."))); return; }
    setStage("upload"); setError(null);
    try { const id = await send(file); setPhoto({ id, url: URL.createObjectURL(file) }); }
    catch (e) { setError(e); } finally { setStage("idle"); if (ref.current) ref.current.value = ""; }
  };
  const generate = async () => {
    if (!photo) return;
    setStage("generate"); setError(null);
    try {
      const r = await post<{ project: Project; limitMessage: string | null; limitResetsAt: string | null }>("/scenes/projects",
        { uploadId: photo.id, kind: "scene", studioMode: "auto", platform: platforms[platform] ? platform : "uzum", generate: 4,
          ...(Object.values(details).some((v) => v !== undefined && v !== "") ? { details } : {}) });
      onCreated(r.project.id, r.limitMessage ? { message: r.limitMessage, resetsAt: r.limitResetsAt } : undefined);
    } catch (e) { setError(e); setStage("idle"); }
  };
  const busy = stage !== "idle";
  return (
    <Card className="space-y-4 p-5" data-testid="studio-new">
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} data-testid="scene-input" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_280px]">
        <div>
          <p className="mb-1.5 text-sm font-semibold">{t("1. Product photo")}</p>
          <div role="button" tabIndex={0} aria-disabled={busy} onClick={() => !busy && ref.current?.click()} onKeyDown={(e) => !busy && (e.key === "Enter" || e.key === " ") && ref.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy) void pick(e.dataTransfer.files?.[0]); }}
            className={cx("relative flex min-h-56 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border-2 border-dashed p-4 text-center transition", drag ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-300 hover:border-brand-400 dark:border-slate-700")}>
            {photo ? (
              <>
                <img src={photo.url} alt="" className="max-h-56 rounded-lg object-contain" data-testid="studio-photo" />
                <span className="text-xs font-semibold text-brand-600">{t("Change photo")}</span>
              </>
            ) : (
              <>
                {stage === "upload" ? <Loader2 className="h-8 w-8 animate-spin text-brand-600" /> : <UploadCloud className="h-9 w-9 text-brand-500" />}
                <p className="font-medium" data-testid="scene-stage">{t(stage === "upload" ? "Uploading securely…" : "Drag & drop a product photo")}</p>
                <p className="max-w-md text-xs muted">{t("Any product: clothing, shoes, bags, perfume, electronics, furniture, food… A clear photo of the whole product works best.")}</p>
              </>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <p className="-mb-1 text-sm font-semibold">{t("2. Where will you sell it?")}</p>
          <MarketplacePicker platform={platforms[platform] ? platform : "uzum"} onPlatform={setPlatform} platforms={platforms} busy={stage === "generate"} label="Marketplace" />
          <div className="mt-auto space-y-2">
            <Button size="lg" className="w-full" icon={<Sparkles className="h-5 w-5" />} disabled={!photo || busy} loading={stage === "generate"} onClick={() => void generate()} data-testid="studio-generate">
              {t("3. Generate")}
            </Button>
            <p className="text-[11px] muted">{t("4 images: the AI decides how to show the product — on a model, in hands or on its own — and designs the scenes and the cards. 4 AI images + 1 AI text request from your plan.")}</p>
          </div>
        </div>
      </div>
      {/* the price is the information sellers need most on a card, so its fields are always open */}
      <div className="space-y-1.5 rounded-xl border border-[var(--v-line)] p-3" data-testid="new-price">
        <p className="text-sm font-semibold">{t("Price (optional, shown on the cards)")}</p>
        <PriceFields d={details} set={setDetails} />
        <p className="text-[11px] muted">{t("The AI never guesses a price from a photo: without it the cards show the product information only.")}</p>
      </div>
      <div className="rounded-xl border border-[var(--v-line)]">
        <button type="button" onClick={() => setShowDetails(!showDetails)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold" aria-expanded={showDetails} data-testid="new-details-toggle">
          <Plus className={cx("h-4 w-4 transition", showDetails && "rotate-45")} />{t("More details (optional): name, material, size")}
        </button>
        {showDetails && (
          <div className="space-y-2 border-t border-[var(--v-line)] p-3" data-testid="new-details">
            <p className="text-xs muted">{t("The AI never guesses prices, materials or sizes from a photo. Add what you know and it appears on the cards; you can change it later.")}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label={t("Product name")}><Input value={details.name ?? ""} maxLength={120} placeholder={t("the AI suggests one")} onChange={(e) => setDetails({ name: e.target.value || undefined })} data-testid="new-name" /></Field>
              <Field label={t("Material / composition")}><Input value={details.material ?? ""} maxLength={120} placeholder={t("e.g. 100% cotton")} onChange={(e) => setDetails({ material: e.target.value || undefined })} data-testid="new-material" /></Field>
            </div>
            <Field label={t("Size / dimensions / volume")}><Input value={details.size ?? ""} maxLength={120} placeholder={t("e.g. S–XL, 120×60 cm, 50 ml")} onChange={(e) => setDetails({ size: e.target.value || undefined })} /></Field>
          </div>
        )}
      </div>
      {stage === "generate" && <div data-testid="new-pipeline"><PipelineSteps active={[0, 1, 2]} done={[]} /></div>}
      {error != null && <ErrorAlert error={error} />}
    </Card>
  );
}

/** No price yet: a short form right above the results — the cards show the price as soon as it is saved. */
function PriceBar({ details, onSave, saving }: { details: Details; onSave: (d: Details) => void; saving: boolean }) {
  const { t } = useI18n();
  const [d, setD] = useState<Details>({ currency: details.currency ?? "UZS", price: details.price, oldPrice: details.oldPrice });
  return (
    <div className="space-y-2 rounded-xl border border-amber-300/60 bg-amber-50 p-3 dark:border-amber-500/30 dark:bg-amber-500/10" data-testid="price-bar">
      <p className="text-sm font-semibold">{t("The cards have no price")}</p>
      <p className="text-xs muted">{t("The AI never guesses a price from a photo. Enter it here and every card shows it at once (previous price optional, for a discount).")}</p>
      <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_auto]">
        <PriceFields d={d} set={(x) => setD((v) => ({ ...v, ...x }))} />
        <Button loading={saving} disabled={!d.price} onClick={() => onSave({ ...details, ...d })} data-testid="price-bar-save">{t("Show on the cards")}</Button>
      </div>
    </div>
  );
}

/** A generated image as the finished card (drawn live from the AI's plan). */
function CardView({ it, p, platforms }: { it: Item; p: Project; platforms: Record<string, MarketSpec> }) {
  const doc = cardDoc(it, p, platforms);
  return <div className="h-full max-w-full" style={{ aspectRatio: `${doc.w} / ${doc.h}` }}><DocPreview doc={doc} width={360} /></div>;
}

function Intro({ kind, onClassic }: { kind: Kind; onClassic?: () => void }) {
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
  return (
    <Card className="space-y-1.5 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex flex-1 items-center gap-2 text-lg font-bold"><Sparkles className="h-5 w-5 text-brand-600" />{t("AI Product Studio")}</h2>
        {onClassic && <button type="button" onClick={onClassic} className="text-xs font-semibold text-brand-600 hover:underline" data-testid="open-classic">{t("Classic AI advertisement and history →")}</button>}
      </div>
      <p className="text-sm muted">{t("Upload a product photo, choose the marketplace and press Generate. OpenAI studies the product and decides everything itself: whether a model wears, holds or uses it or it is shown on its own, the scene, light and composition, and the marketplace card with its headline and highlights. You can edit every result in the card editor.")}</p>
    </Card>
  );
}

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
  const how = c.model.use && c.model.interaction && c.model.interaction !== "none" ? ` (${t(INTERACTION[c.model.interaction])})` : "";
  const modelText = (c.local.model || (!c.model.use ? t("No person — the product alone tells the story.") : `${t(c.model.age === "child" ? "Child model" : "Adult model")}${c.model.description ? ` — ${c.model.description}` : ""}`)) + how;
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
        {c.typography && (c.typography.headline || (c.typography.features?.length ?? 0) > 0) && c.typography.placement !== "none" && row(<LayoutGrid className="h-4 w-4" />, t("Card text"), [c.typography.headline && `«${c.typography.headline}»`, ...(c.typography.features ?? [])].filter(Boolean).join(" · "))}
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
  const go = (p: Record<string, string>) => setParams({ tab: tryon ? "tryon" : "scene", ...p });
  const sendPhoto = useUploadPhoto();

  const options = useQuery({ queryKey: ["scene-options"], queryFn: () => get<Options>("/scenes/options"), staleTime: 300_000 });
  const projects = useQuery({ queryKey: ["scene-projects", kind], queryFn: () => get<{ items: Project[] }>(`/scenes/projects?kind=${tryon ? "tryon" : "all"}`).then((r) => r.items), enabled: !projectId });
  const project = useQuery({
    queryKey: ["scene-project", projectId], enabled: Boolean(projectId),
    queryFn: () => get<{ project: Project }>(`/scenes/projects/${projectId}`).then((r) => r.project),
    refetchInterval: (q) => ((q.state.data?.items ?? []).some(pending) || (q.state.data?.infographic?.cards ?? []).some(pendingImage) ? 2500 : false),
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
  // the universal studio and Marketplace mode: 4 different designs by default
  useEffect(() => { if (isListing(p?.config.studioMode)) setCount(4); }, [p?.id, p?.config.studioMode]);
  // results shown as the finished cards or as the plain photos
  const [show, setShowState] = useState<"cards" | "photos">(() => { try { return localStorage.getItem("pp_studio_show") === "photos" ? "photos" : "cards"; } catch { return "cards"; } });
  const setShow = (v: "cards" | "photos") => { setShowState(v); try { localStorage.setItem("pp_studio_show", v); } catch { /* ignore */ } };
  const [variety, setVariety] = useState<"concepts" | "shots">("concepts");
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
  const market = isListing(studioMode);
  // a concept made for other directions or another mode is redesigned before generating (marketplace: no AI text request)
  const redesign = !market && Boolean(p?.config.concept && !p.config.concept.edited && (p.config.concept.forInstructions !== wanted || (p.config.concept.mode ?? "creative") !== studioMode));
  // the concept on screen is used first if no photo was made with it yet; every other photo gets a fresh concept
  const currentUsed = Boolean(p?.config.concept && (p.items ?? []).some((i) => i.concept?.id === p.config.concept!.id));
  const textRequest = market ? false : variety === "concepts" ? (redesign || currentUsed || count > 1) : redesign;

  const generate = useMutation({
    mutationFn: () => post<{ items: Item[]; concepts: Concept[]; limitMessage: string | null; limitResetsAt: string | null }>(`/scenes/projects/${projectId}/generate`, { count, variety: market ? "concepts" : variety, ...(ctl ?? {}) }),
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
  const saveDetails = useMutation({
    mutationFn: (details: Details) => patch<{ project: Project }>(`/scenes/projects/${projectId}`, { details }).then((r) => r.project),
    onSuccess: (np) => { setProject(np); toast("success", t("Saved. The cards show it now; new images use it too.")); },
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
  const favorite = useMutation({
    mutationFn: ({ id, favorite: fav }: { id: string; favorite: boolean }) => patch(`/scenes/items/${id}`, { favorite: fav }),
    onSuccess: () => refresh(),
    onError: (e) => toast("error", errorMessage(e)),
  });
  /** Open a generated image in the card editor (with the AI's headline and typography); kept in My Projects. */
  const editCard = useMutation({
    mutationFn: async (it: Item) => {
      const groupId = await openInEditor(it, p!, o?.platforms ?? {}, t);
      try { await patch(`/scenes/projects/${p!.id}`, { cardGroups: [...p!.cardGroups, groupId.group] }); } catch { /* the card is saved anyway */ }
      return groupId;
    },
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["cards"] }); qc.invalidateQueries({ queryKey: ["projects"] }); nav(`/studio?tab=cards&card=${r.card}&from=${p!.id}`); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/scenes/items/${id}`),
    onSuccess: () => { setToDelete(null); refresh(); },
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
    mutationFn: (body: { platform: string }) => patch<{ project: Project }>(`/scenes/projects/${projectId}`, body).then((r) => r.project),
    onSuccess: (np) => { setProject(np); try { localStorage.setItem(PLATFORM_KEY, np.config.platform ?? "uzum"); } catch { /* ignore */ } },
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
  const favCount = items.filter((i) => i.favorite).length;
  const projectCards = (cards.data ?? []).filter((c) => (p?.cardGroups ?? []).includes(c.groupId));
  const anyCard = items.some((i) => hasCard(i));
  /** Shown as the finished card (photo + the AI's headline and highlights). */
  const asCard = (it: Item | null | undefined) => show === "cards" && Boolean(it && hasCard(it));
  const saveCard = (it: Item) => { void downloadCard(it, p!, options.data?.platforms ?? {}).catch((e) => toast("error", errorMessage(e))); };

  const o = options.data;
  if (o && !o.imageAi) return <IntegrationNotice service="imageGeneration" />;

  // ---------------------------------------------------------------- no project: upload + previous projects
  if (!projectId) {
    return (
      <div className="space-y-5" data-testid="scenes">
        <Intro kind="scene" onClassic={() => setParams({ tab: "ads" })} />
        <NewProject platforms={o?.platforms ?? {}} onCreated={(id, limit) => {
          qc.invalidateQueries({ queryKey: ["scene-projects"] }); qc.invalidateQueries({ queryKey: ["subscription"] }); setParams({ tab: "scene", project: id });
          if (limit) toast("error", `${t("The photos could not start: the plan limit is used up.")}${limit.resetsAt ? ` ${renewsText(limit.resetsAt, sub.data?.usage.timezone)}` : ""}`);
        }} />
        {(projects.data?.length ?? 0) > 0 && (
          <Card className="space-y-3 p-5">
            <h3 className="font-semibold">{t("Previous projects")}</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {projects.data!.map((x) => (
                <button key={x.id} type="button" onClick={() => (x.kind === kind ? go({ project: x.id }) : setParams({ tab: x.kind === "tryon" ? "tryon" : "scene", project: x.id }))} className="overflow-hidden rounded-xl border border-slate-200 text-left transition hover:-translate-y-0.5 hover:shadow-md dark:border-slate-700" data-project={x.id}>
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
      <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => go({})}>{t(tryon ? "Try-on projects" : "Previous projects")}</Button>
      <Button size="sm" variant="ghost" className="ml-auto sm:order-last" icon={<Trash2 className="h-4 w-4" />} onClick={() => setDelProject(true)}>{t("Delete")}</Button>
      {/* phones: the name gets its own full-width line instead of being cut to "A…" */}
      <h2 className="w-full min-w-0 text-lg font-bold sm:w-auto sm:flex-1 sm:truncate">{p.config.details?.name || p.product?.local?.productName || p.name}</h2>
    </div>
  );
  const confirmDelete = (
    <ConfirmDialog open={delProject} title={t("Delete this project?")} text={t("The project and its generated images will be removed from here. Product cards made from it are kept.")} confirmLabel={t("Delete")}
      loading={removeProject.isPending} onClose={() => setDelProject(false)} onConfirm={() => removeProject.mutate()} />
  );

  const blocked = Boolean(renews);
  return (
    <div className="space-y-5" data-testid="scenes">
      {header}
      {p.similar && (
        <Alert tone="info" title={t("You have a concept for a similar product")} action={<Button size="sm" variant="secondary" icon={<Copy className="h-4 w-4" />} loading={reuse.isPending} onClick={() => reuse.mutate(p.similar!.id)} data-testid="scene-reuse">{t("Use its concept")}</Button>}>
          <span className="inline-flex items-center gap-2"><img src={p.similar.originalUrl} alt="" className="h-8 w-8 rounded object-contain" />{p.similar.name} — <b>{p.similar.conceptTitle}</b></span>
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]">
        <div className="space-y-5">
          <ProductInfoCard p={p} saving={saveDetails.isPending} onSave={(d) => saveDetails.mutate(d)} />
          <ProductCard p={p} onScene={() => toScene.mutate()} sceneBusy={toScene.isPending} busy={analyse.isPending} onAnalyse={() => analyse.mutate(undefined)} onPhoto={(f) => analyse.mutate(f)} onMain={(id) => id !== p.uploadId && mainPhoto.mutate(id)} />
          <div ref={conceptRef}>
            <ConceptCard p={p} styles={o?.styles ?? {}} busyNew={newConcept.isPending} onNew={() => newConcept.mutate()} onPick={(id) => editConcept.mutate({ conceptId: id })}
              saving={editConcept.isPending} onSave={(c) => editConcept.mutate({ concept: c })} />
          </div>
          <Card className="space-y-4 p-4">
            <h3 className="flex items-center gap-2 font-semibold"><Wand2 className="h-5 w-5 text-brand-600" />{t(market ? "More images" : "4. Creative direction")}</h3>
            {tryon && (
              <div><p className="mb-1.5 text-sm font-semibold">{t("Model")}</p>
                <Chips value={ctl.modelPref ?? "auto"} onChange={(v) => { setCtl({ modelPref: v }); void patch<{ project: Project }>(`/scenes/projects/${p.id}`, { modelPref: v }).then((r) => setProject(r.project)).catch(() => {}); }} options={MODEL_PREF} testId="tryon-model-edit" /></div>
            )}
            {market && (
              <>
                <MarketplacePicker platform={p.config.platform ?? "uzum"} onPlatform={(v) => setMode.mutate({ platform: v })} platforms={o?.platforms ?? {}} busy={setMode.isPending} />
                <p className="text-xs muted" data-testid="studio-auto-note">{t("Every new image is a new design by the AI: it decides the presentation, the scene and the card. The first image of a set is the main card image.")}</p>
              </>
            )}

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
              {running ? t("Generating… {done}/{total}", { done, total: items.length }) : t(tryon ? "Generate try-on photos" : market ? "Generate" : "Generate Smart Product Photos")}
            </Button>
            {!p.product && <p className="text-center text-xs muted">{t("The product must be analysed first.")}</p>}
            {generate.error != null && <ErrorAlert error={generate.error} />}
          </Card>
        </div>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{t(market ? "Results" : "5. Results")}</h3>
            {favCount > 0 && <span className="inline-flex items-center gap-1 text-xs muted"><Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />{t("{n} favourites", { n: favCount })}</span>}
            {anyCard && (
              <div className="ml-auto inline-flex rounded-lg border border-[var(--v-line)] p-0.5 text-xs font-semibold" role="radiogroup" aria-label={t("Show")} data-testid="studio-show">
                {([["cards", "Cards"], ["photos", "Photos"]] as const).map(([v, label]) => (
                  <button key={v} type="button" role="radio" aria-checked={show === v} onClick={() => setShow(v)} data-show={v}
                    className={cx("rounded-md px-2.5 py-1 transition", show === v ? "bg-brand-600 text-white" : "muted hover:text-[var(--v-text)]")}>{t(label)}</button>
                ))}
              </div>
            )}
          </div>
          {market && !p.config.details?.price && <PriceBar details={p.config.details ?? {}} saving={saveDetails.isPending} onSave={(d) => saveDetails.mutate(d)} />}
          {(generate.isPending || running) && (
            <div className="space-y-2 rounded-xl border border-[var(--v-line)] p-3" data-testid="scene-progress">
              <PipelineSteps active={generate.isPending ? [1, 2] : [3]} done={generate.isPending ? [0] : [0, 1, 2]} note={running ? `${done}/${items.length}` : undefined} />
              {running && <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${items.length ? Math.round((done / items.length) * 100) : 0}%` }} /></div>}
              <p className="text-xs muted">{t("You can leave this page — the photos are saved.")}</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="scene-gallery">
            {gallery.map((g) => {
              const it = g.item;
              const isReady = Boolean(g.src && g.uploadId);
              const idx = ready.findIndex((x) => x.id === g.id);
              return (
                <div key={g.id} data-item={g.id} className={cx("card overflow-hidden transition", it?.favorite && "ring-2 ring-amber-400")}>
                  <div className="relative aspect-square bg-slate-100 dark:bg-slate-800">
                    {isReady && asCard(it) ? (
                      <button type="button" className="flex h-full w-full items-center justify-center" onClick={() => setViewing(idx)} title={t("Preview")} data-testid="scene-card">
                        <CardView it={it!} p={p} platforms={o?.platforms ?? {}} />
                      </button>
                    ) : isReady ? (
                      <button type="button" className="block h-full w-full" onClick={() => setViewing(idx)} title={t("Preview")}><img src={g.src!} alt={g.label} className="h-full w-full object-contain" loading="lazy" /></button>
                    ) : it && pending(it) ? (
                      <div className="grid h-full place-items-center text-center text-xs muted"><div><Loader2 className="mx-auto mb-1 h-6 w-6 animate-spin text-brand-600" />{t("Generating…")}</div></div>
                    ) : (
                      <div className="grid h-full place-items-center p-3 text-center text-xs text-rose-600"><div><AlertTriangle className="mx-auto mb-1 h-5 w-5" />{it?.error ? t(it.error) : t("Failed")}</div></div>
                    )}
                    {isReady && it && (
                      <button type="button" onClick={() => favorite.mutate({ id: it.id, favorite: !it.favorite })} aria-pressed={Boolean(it.favorite)} aria-label={t("Favourite")} title={t("Favourite")} data-testid="scene-favorite"
                        className={cx("absolute left-2 top-2 grid h-7 w-7 place-items-center rounded-lg border shadow", it.favorite ? "border-amber-400 bg-amber-400 text-white" : "border-white bg-white/90 text-slate-500")}>
                        <Star className={cx("h-4 w-4", it.favorite && "fill-white")} />
                      </button>
                    )}
                    {it?.concept?.listingRole === "main" && <span className="absolute bottom-2 right-2 rounded-md bg-sky-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white">{t("Main image")}</span>}
                    {g.id === "original" && <span className="absolute right-2 top-2 rounded-md bg-slate-900/80 px-1.5 py-0.5 text-[10px] font-bold text-white">{t("Original")}</span>}
                    {!asCard(it) && it?.concept?.styleFamily && o?.styles?.[it.concept.styleFamily] && <span className="absolute right-2 top-2 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white" data-testid="scene-style">{t(o.styles[it.concept.styleFamily])}</span>}
                    {it?.instructions && <span className="absolute bottom-2 left-2 max-w-[90%] truncate rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700" title={it.instructions}>✎ {it.instructions}</span>}
                  </div>
                  <p className="truncate px-2 pt-2 text-xs font-semibold" title={g.label}>{g.label}</p>
                  <div className="flex flex-wrap items-center justify-end gap-0.5 px-1.5 pb-1.5">
                    {isReady && <button type="button" onClick={() => setViewing(idx)} title={t("Preview")} aria-label={t("Preview")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]"><Eye className="h-4 w-4" /></button>}
                    {it && !pending(it) && <button type="button" onClick={() => again.mutate({ id: it.id, kind: "regenerate" })} disabled={again.isPending || blocked} title={t("Regenerate")} aria-label={t("Regenerate")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="scene-regenerate"><RefreshCw className="h-4 w-4" /></button>}
                    {it && <button type="button" onClick={() => again.mutate({ id: it.id, kind: "variation" })} disabled={again.isPending || blocked} title={t("Another shot of this concept")} aria-label={t("Another shot of this concept")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="scene-variation"><Plus className="h-4 w-4" /></button>}
                    {it?.concept && <button type="button" onClick={() => useConcept.mutate(it.id)} title={t("Use this concept")} aria-label={t("Use this concept")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="scene-use-concept"><Lightbulb className="h-4 w-4" /></button>}
                    {isReady && it && <button type="button" onClick={() => editCard.mutate(it)} disabled={editCard.isPending} title={t("Edit the card")} aria-label={t("Edit the card")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="scene-edit-card">{editCard.isPending && editCard.variables?.id === it.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <PencilLine className="h-4 w-4" />}</button>}
                    {isReady && (asCard(it)
                      ? <button type="button" onClick={() => saveCard(it!)} title={t("Download the card")} aria-label={t("Download the card")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="scene-download-card"><Download className="h-4 w-4" /></button>
                      : <a href={`${g.src}?download=1`} title={t("Download")} aria-label={t("Download")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]"><Download className="h-4 w-4" /></a>)}
                    {it && <button type="button" onClick={() => setToDelete(it)} title={t("Delete")} aria-label={t("Delete")} className="rounded-lg p-1.5 muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10" data-testid="scene-delete"><Trash2 className="h-4 w-4" /></button>}
                  </div>
                </div>
              );
            })}
          </div>
          {items.length === 0 && <Alert tone="info">{t("Read the AI's concept on the left, keep it or give directions, and press Generate Smart Product Photos. The photos appear here and are saved in My Projects.")}</Alert>}
          {!tryon && <InfographicPanel p={p} onProject={(np) => setProject(np as Project)} blocked={blocked} imagesLeft={left} />}
          <ProductDetails p={p} saving={saveDetails.isPending} onSave={(d) => saveDetails.mutate(d)}
            onRegenerate={() => generate.mutate()} regenerating={generate.isPending} canRegenerate={!blocked && !running && Boolean(p.product)} />

          {projectCards.length > 0 && (
            <div className="space-y-2" data-testid="scene-cards">
              <h3 className="font-semibold">{t("Product cards made from these images")}</h3>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-6">
                {projectCards.map((c) => (
                  <button key={c.id} type="button" onClick={() => nav(`/studio?tab=cards&card=${c.id}&from=${projectId}`)} className="overflow-hidden rounded-lg border border-slate-200 text-left hover:shadow-md dark:border-slate-700" title={c.name}>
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
          slides={ready.map((g) => ({ key: g.id, title: g.label,
            render: (w) => (asCard(g.item) ? <div style={{ width: w }} className="max-h-[70vh]"><DocPreview doc={cardDoc(g.item!, p, o?.platforms ?? {})} width={Math.round(w * 2)} className="mx-auto max-h-[70vh] w-auto max-w-full" /></div>
              : <img src={g.src!} alt={g.label} style={{ width: w }} className="max-h-[70vh] bg-white object-contain" />),
            thumb: () => <img src={g.src!} alt="" className="aspect-square w-full object-cover" /> }))}
          footer={(k) => (
            <>
              {ready[k].item && <Button variant="secondary" icon={<Star className={cx("h-4 w-4", ready[k].item!.favorite && "fill-amber-400 text-amber-400")} />} onClick={() => favorite.mutate({ id: ready[k].item!.id, favorite: !ready[k].item!.favorite })}>{t(ready[k].item!.favorite ? "Favourite" : "Mark as favourite")}</Button>}
              {ready[k].item && <Button variant="secondary" icon={<PencilLine className="h-4 w-4" />} loading={editCard.isPending} onClick={() => editCard.mutate(ready[k].item!)}>{t("Edit the card")}</Button>}
              {asCard(ready[k].item) && <button type="button" onClick={() => saveCard(ready[k].item!)} className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-sm font-semibold text-[#0f172a]"><Download className="h-4 w-4" />{t("Download the card")}</button>}
              <a href={`${ready[k].src}?download=1`} className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-sm font-semibold text-[#0f172a]"><Download className="h-4 w-4" />{t(asCard(ready[k].item) ? "Download the photo" : "Download")}</a>
            </>
          )} />
      )}
      <ConfirmDialog open={Boolean(toDelete)} title={t("Delete image?")} text={t("This generated image will be removed from the project.")} confirmLabel={t("Delete")}
        loading={remove.isPending} onClose={() => setToDelete(null)} onConfirm={() => toDelete && remove.mutate(toDelete.id)} />
      {confirmDelete}
    </div>
  );
}
