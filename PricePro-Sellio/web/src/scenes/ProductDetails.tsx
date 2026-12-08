/**
 * "Mahsulot haqida batafsil" — the full product information, in nine expandable sections. It shows the server's
 * merged view (seller data, verified data, what the AI could support from the photo, and what is unknown), every
 * value with its source. Nothing is filled with sample text: an unknown value says so. The seller can correct any
 * value, add characteristics, remove wrong AI findings, enter prices, SKU and availability, and save; the cards
 * update at once and the next images use the saved information.
 */
import {
  BadgePercent, Bot, Boxes, Check, ChevronDown, CircleHelp, ClipboardList, Cpu, Info, Layers, Palette, Pencil, Plus, RefreshCw, Ruler, ShieldCheck, Sparkles, Star, Trash2, Undo2, User, X,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button, Field, Input, Select, cx } from "../components/ui";
import { useI18n } from "../lib/i18n";
import {
  formatPrice, SPEC_SECTIONS, type Availability, type Currency, type Details, type DetailsView, type ProjectLike, type SellerField, type SpecSection, type SpecSource, type ViewField,
} from "./pipeline";

const CURRENCIES: Currency[] = ["UZS", "USD", "RUB", "KZT", "EUR"];
const AVAILABILITY: Availability[] = ["in_stock", "limited", "preorder", "out_of_stock"];
export const AVAILABILITY_LABEL: Record<Availability, string> = { in_stock: "In stock", limited: "Limited stock", preorder: "Pre-order", out_of_stock: "Out of stock" };

export const SECTION: Record<SpecSection, { title: string; icon: ReactNode }> = {
  general: { title: "General information", icon: <Info className="h-4 w-4" /> },
  material: { title: "Material and composition", icon: <Layers className="h-4 w-4" /> },
  internal: { title: "Internal structure", icon: <Boxes className="h-4 w-4" /> },
  exterior: { title: "External design", icon: <Palette className="h-4 w-4" /> },
  technical: { title: "Technical characteristics", icon: <Cpu className="h-4 w-4" /> },
  dimensions: { title: "Dimensions and parameters", icon: <Ruler className="h-4 w-4" /> },
  pricing: { title: "Price and discount", icon: <BadgePercent className="h-4 w-4" /> },
  benefits: { title: "Advantages and use", icon: <Sparkles className="h-4 w-4" /> },
  extra: { title: "Additional information", icon: <ClipboardList className="h-4 w-4" /> },
};
/** Sections whose missing values need data (a label, the seller, a database) — the rest the photo could not show. */
const NEEDS_DATA = new Set<SpecSection>(["internal", "technical", "dimensions", "pricing", "extra"]);
const GROUP: Record<string, string> = {
  clothing: "Clothing", shoes: "Shoes", bags: "Bags", jewelry: "Jewellery", accessories: "Accessories", electronics: "Electronics", appliances: "Appliances",
  furniture: "Furniture", home: "Home goods", beauty: "Cosmetics", perfume: "Perfume", food: "Food", kids_toys: "Kids and toys", sports: "Sports", auto: "Automotive", other: "Other",
};

const BADGE: Record<SpecSource | "guess", { label: string; className: string; icon: ReactNode }> = {
  ai: { label: "AI detected", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200", icon: <Bot className="h-3 w-3" /> },
  guess: { label: "Not verified", className: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200", icon: <CircleHelp className="h-3 w-3" /> },
  seller: { label: "From you", className: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200", icon: <User className="h-3 w-3" /> },
  verified: { label: "Verified", className: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-200", icon: <ShieldCheck className="h-3 w-3" /> },
  unknown: { label: "Unknown", className: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300", icon: <CircleHelp className="h-3 w-3" /> },
};
export function SourceBadge({ source, sure = true }: { source: SpecSource; sure?: boolean }) {
  const { t } = useI18n();
  const b = BADGE[source === "ai" && !sure ? "guess" : source];
  return <span className={cx("inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold", b.className)} data-source={source === "ai" && !sure ? "guess" : source}>{b.icon}{t(b.label)}</span>;
}

const num = (v: string) => { const n = Number(v.replace(/[\s,]/g, "").replace(/[^\d.]/g, "")); return Number.isFinite(n) && n > 0 ? n : undefined; };
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "field";

type Row = { id: string; section: SpecSection; key: string; label: string; value: string; source: SpecSource; sure: boolean; origValue: string; removed: boolean; isNew?: boolean };
type Draft = { name: string; brand: string; description: string; price?: number; oldPrice?: number; currency: Currency; sku: string; availability?: Availability; rows: Row[]; restore: string[] };

function Unknown({ section }: { section: SpecSection }) {
  const { t } = useI18n();
  return <span className="italic muted">{t(NEEDS_DATA.has(section) ? "No information available" : "Not determined")}</span>;
}

function SpecRow({ label, children, badge, onCard }: { label: string; children: ReactNode; badge?: ReactNode; onCard?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 px-3 py-2 sm:grid-cols-[minmax(110px,38%)_minmax(0,1fr)_auto] sm:items-center" data-testid="detail-row">
      <dt className="min-w-0 text-xs font-medium muted sm:text-sm">{label}</dt>
      <span className="flex items-center justify-end gap-1 sm:order-last">
        {onCard && <span title={t("Shown on the advertising card")} aria-label={t("Shown on the advertising card")}><Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /></span>}
        {badge}
      </span>
      <dd className="col-span-2 min-w-0 break-words text-sm sm:col-span-1">{children}</dd>
    </div>
  );
}

export function ProductDetails({ p, onSave, saving, onRegenerate, regenerating, canRegenerate }: {
  p: ProjectLike; onSave: (d: Details) => void; saving: boolean; onRegenerate?: () => void; regenerating?: boolean; canRegenerate?: boolean;
}) {
  const { t, lang } = useI18n();
  const v: DetailsView | undefined = p.details;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedOnce, setSavedOnce] = useState(false);
  const [open, setOpen] = useState<Set<SpecSection>>(new Set(["general", "material", "exterior", "pricing"]));
  const onCard = useMemo(() => new Set((v?.cardFacts ?? []).map((f) => f.id)), [v]);
  if (!v) return null;
  const d = p.config.details ?? {};
  const hiddenIds = (d.hidden ?? []).filter((h) => h.includes(":"));
  const aiSpecs = p.product?.info?.specs ?? [];

  const startEdit = () => {
    const rows: Row[] = v.sections.flatMap((s) => s.fields).map((f) => ({ id: f.id, section: f.section, key: f.key, label: f.label, value: f.value, source: f.source, sure: f.sure, origValue: f.value, removed: false }));
    setDraft({ name: d.name ?? "", brand: d.brand ?? "", description: d.description ?? "", price: d.price, oldPrice: d.oldPrice, currency: d.currency ?? "UZS", sku: d.sku ?? "", availability: d.availability, rows, restore: [] });
    setOpen(new Set(SPEC_SECTIONS));
  };
  const save = () => {
    if (!draft) return;
    const fields: SellerField[] = draft.rows
      .filter((r) => !r.removed && r.value.trim() && r.label.trim() && (r.source === "seller" || r.value.trim() !== r.origValue))
      .map((r) => ({ section: r.section, key: r.isNew ? slug(r.label) : r.key, label: r.label.trim(), value: r.value.trim() }));
    const removedAi = draft.rows.filter((r) => r.removed && r.source !== "seller").map((r) => r.id);
    const hidden = [...new Set([...(d.hidden ?? []).filter((h) => !draft.restore.includes(h)), ...removedAi])];
    // the older single inputs (material, size, specifications) are now part of the fields
    const { material: _m, size: _s, specs: _sp, ...rest } = d;
    onSave({
      ...rest, name: draft.name.trim() || undefined, brand: draft.brand.trim() || undefined, description: draft.description.trim() || undefined,
      price: draft.price, oldPrice: draft.oldPrice, currency: draft.currency, sku: draft.sku.trim() || undefined, availability: draft.availability,
      fields, hidden,
    });
    setDraft(null); setSavedOnce(true);
  };
  const setRow = (id: string, x: Partial<Row>) => draft && setDraft({ ...draft, rows: draft.rows.map((r) => (r.id === id ? { ...r, ...x } : r)) });
  const addRow = (section: SpecSection) => draft && setDraft({ ...draft, rows: [...draft.rows, { id: `new-${Date.now()}`, section, key: "", label: "", value: "", source: "seller", sure: true, origValue: "", removed: false, isNew: true }] });
  const discount = (price?: number, old?: number) => (price && old && old > price ? Math.round(((old - price) / old) * 100) : undefined);

  const sectionBody = (s: SpecSection): ReactNode => {
    const fields = v.sections.find((x) => x.id === s)?.fields ?? [];
    if (draft) {
      const rows = draft.rows.filter((r) => r.section === s);
      return (
        <div className="space-y-2 p-3">
          {s === "general" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label={t("Product name")}><Input value={draft.name} maxLength={120} placeholder={v.name.source === "seller" ? "" : v.name.value} onChange={(e) => setDraft({ ...draft, name: e.target.value })} data-testid="detail-name" /></Field>
              <Field label={t("Brand")}><Input value={draft.brand} maxLength={60} placeholder={v.brand?.source === "ai" ? v.brand.value : t("only if you know it")} onChange={(e) => setDraft({ ...draft, brand: e.target.value })} data-testid="detail-brand" /></Field>
              <div className="sm:col-span-2"><Field label={t("Description")}><textarea className="input min-h-24" maxLength={1500} value={draft.description} placeholder={v.description?.source === "ai" ? v.description.value : ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} data-testid="detail-description" /></Field></div>
            </div>
          )}
          {s === "pricing" && (
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_110px]">
              <Field label={t("Price")}><Input inputMode="decimal" value={draft.price ?? ""} placeholder="250000" onChange={(e) => setDraft({ ...draft, price: num(e.target.value) })} data-testid="detail-price" /></Field>
              <Field label={t("Previous price")}><Input inputMode="decimal" value={draft.oldPrice ?? ""} placeholder={t("optional")} onChange={(e) => setDraft({ ...draft, oldPrice: num(e.target.value) })} data-testid="detail-old-price" /></Field>
              <Field label={t("Currency")}><Select value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value as Currency })} options={CURRENCIES.map((c) => ({ value: c, label: c }))} /></Field>
              <Field label={t("Availability")}><Select value={draft.availability ?? ""} onChange={(e) => setDraft({ ...draft, availability: (e.target.value || undefined) as Availability | undefined })} options={[{ value: "", label: t("Not specified") }, ...AVAILABILITY.map((a) => ({ value: a, label: t(AVAILABILITY_LABEL[a]) }))]} data-testid="detail-availability" /></Field>
              <Field label={t("SKU / product code")}><Input value={draft.sku} maxLength={60} placeholder={t("optional")} onChange={(e) => setDraft({ ...draft, sku: e.target.value })} data-testid="detail-sku" /></Field>
              {draft.oldPrice !== undefined && draft.price !== undefined && (
                <p className={cx("self-end pb-2 text-xs font-semibold", discount(draft.price, draft.oldPrice) ? "text-rose-600" : "text-amber-700")}>
                  {discount(draft.price, draft.oldPrice) ? t("Discount: {n}%", { n: discount(draft.price, draft.oldPrice)! }) : t("The previous price must be higher than the price to show a discount.")}
                </p>
              )}
            </div>
          )}
          {rows.map((r) => (
            <div key={r.id} className={cx("grid grid-cols-[minmax(0,1fr)_auto] gap-1.5 rounded-lg p-1.5 sm:grid-cols-[minmax(120px,34%)_minmax(0,1fr)_auto]", r.removed ? "bg-slate-100 opacity-60 dark:bg-slate-800" : "bg-slate-50 dark:bg-slate-800/40")} data-testid="detail-edit-row">
              {r.isNew
                ? <Input value={r.label} maxLength={60} placeholder={t("Name")} onChange={(e) => setRow(r.id, { label: e.target.value })} aria-label={t("Name")} data-testid="detail-new-label" />
                : <span className={cx("flex min-w-0 items-center gap-1.5 text-xs font-medium sm:text-sm", r.removed && "line-through")}>{r.label}<SourceBadge source={r.value !== r.origValue && r.value.trim() ? "seller" : r.source} sure={r.sure} /></span>}
              <button type="button" onClick={() => (r.isNew ? draft && setDraft({ ...draft, rows: draft.rows.filter((x) => x.id !== r.id) }) : setRow(r.id, { removed: !r.removed }))}
                className="justify-self-end rounded-lg p-2 muted hover:bg-rose-50 hover:text-rose-600 sm:order-last" title={t(r.removed ? "Restore" : r.source === "seller" || r.isNew ? "Delete" : "Remove as wrong")} aria-label={t(r.removed ? "Restore" : r.source === "seller" || r.isNew ? "Delete" : "Remove as wrong")} data-testid="detail-remove">
                {r.removed ? <Undo2 className="h-4 w-4" /> : r.source === "seller" || r.isNew ? <Trash2 className="h-4 w-4" /> : <X className="h-4 w-4" />}
              </button>
              <Input className="col-span-2 sm:col-span-1" value={r.value} disabled={r.removed} maxLength={300} placeholder={t(NEEDS_DATA.has(s) ? "No information available — enter it if you know it" : "Not determined — enter it if you know it")}
                onChange={(e) => setRow(r.id, { value: e.target.value })} aria-label={r.label || t("Value")} data-testid="detail-value" />
            </div>
          ))}
          {s !== "pricing" && <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => addRow(s)} data-testid={`detail-add-${s}`}>{t("Add a characteristic")}</Button>}
        </div>
      );
    }
    if (s === "pricing") {
      const pr = v.pricing;
      return (
        <dl className="divide-y divide-[var(--v-line-soft)]">
          <SpecRow label={t("Price")} badge={pr.price ? <SourceBadge source="seller" /> : undefined}>{pr.price ? <b className="text-base">{formatPrice(pr.price, pr.currency, lang)}</b> : <Unknown section="pricing" />}</SpecRow>
          <SpecRow label={t("Previous price")} badge={pr.oldPrice ? <SourceBadge source="seller" /> : undefined}>{pr.oldPrice ? <s className="muted">{formatPrice(pr.oldPrice, pr.currency, lang)}</s> : <Unknown section="pricing" />}</SpecRow>
          <SpecRow label={t("Discount")}>{pr.discount ? <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">−{pr.discount}%</span> : <Unknown section="pricing" />}</SpecRow>
          <SpecRow label={t("Currency")}>{pr.price ? pr.currency : <Unknown section="pricing" />}</SpecRow>
          <SpecRow label={t("Availability")} badge={pr.availability ? <SourceBadge source="seller" /> : undefined}>{pr.availability ? t(AVAILABILITY_LABEL[pr.availability]) : <Unknown section="pricing" />}</SpecRow>
          <SpecRow label={t("SKU / product code")} badge={pr.sku ? <SourceBadge source="seller" /> : undefined}>{pr.sku || <Unknown section="pricing" />}</SpecRow>
          {!pr.price && <p className="px-3 py-2 text-xs muted">{t("Prices are never taken from the photo. Press Edit to add the price.")}</p>}
        </dl>
      );
    }
    return (
      <dl className="divide-y divide-[var(--v-line-soft)]">
        {s === "general" && (
          <>
            <SpecRow label={t("Product name")} badge={<SourceBadge source={v.name.source} />}><b>{v.name.value || p.name}</b></SpecRow>
            <SpecRow label={t("Brand")} badge={v.brand ? <SourceBadge source={v.brand.source} /> : undefined}>{v.brand?.value || <Unknown section="general" />}</SpecRow>
          </>
        )}
        {fields.map((f: ViewField) => (
          <SpecRow key={f.id} label={f.label} onCard={onCard.has(f.id)} badge={<SourceBadge source={f.source} sure={f.sure} />}>
            {f.value ? <span className={cx(!f.sure && "italic")}>{f.value}</span> : <Unknown section={s} />}
          </SpecRow>
        ))}
        {s === "general" && v.description && (
          <div className="space-y-1 px-3 py-2">
            <p className="flex items-center gap-2 text-xs font-medium muted">{t("Description")}<SourceBadge source={v.description.source} /></p>
            <p className="whitespace-pre-line text-sm" data-testid="detail-description-view">{v.description.value}</p>
          </div>
        )}
        {s === "benefits" && v.benefits.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 px-3 py-2">{v.benefits.map((b) => <li key={b.text} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-800 dark:bg-brand-500/10 dark:text-brand-200"><Check className="h-3 w-3" />{b.text}</li>)}</ul>
        )}
      </dl>
    );
  };

  // only the sections relevant to this product (the AI's checklist for its category), plus price and the general section
  const shown = SPEC_SECTIONS.filter((s) => s === "general" || s === "pricing" || (s === "benefits" && v.benefits.length > 0) || v.sections.some((x) => x.id === s)
    || (draft?.rows.some((r) => r.section === s) ?? false) || (draft !== null));
  const count = (s: SpecSection) => (s === "pricing" ? [v.pricing.price, v.pricing.oldPrice, v.pricing.sku, v.pricing.availability].filter(Boolean).length : (v.sections.find((x) => x.id === s)?.fields ?? []).filter((f) => f.value).length);
  const total = (s: SpecSection) => (s === "pricing" ? 4 : (v.sections.find((x) => x.id === s)?.fields ?? []).length);

  return (
    <section className="card space-y-3 p-4" data-testid="product-details" aria-labelledby="product-details-title">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="product-details-title" className="flex min-w-0 flex-1 items-center gap-2 text-base font-bold"><ClipboardList className="h-5 w-5 shrink-0 text-brand-600" />{t("Detailed product information")}</h3>
        {v.analysed && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold dark:bg-slate-800" data-testid="detail-group">{t(GROUP[v.group] ?? "Other")}</span>}
        {draft ? (
          <span className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>{t("Cancel")}</Button>
            <Button size="sm" loading={saving} icon={<Check className="h-4 w-4" />} onClick={save} data-testid="detail-save">{t("Save")}</Button>
          </span>
        ) : <Button size="sm" variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={startEdit} data-testid="detail-edit">{t("Edit")}</Button>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] muted" aria-label={t("Sources")}>
        <SourceBadge source="ai" /><SourceBadge source="ai" sure={false} /><SourceBadge source="seller" /><SourceBadge source="verified" /><SourceBadge source="unknown" />
        <span className="inline-flex items-center gap-1"><Star className="h-3 w-3 fill-amber-400 text-amber-400" />{t("on the card")}</span>
      </div>
      {!v.analysed && <p className="text-sm muted">{t("The product has not been analysed yet. Press Analyse again.")}</p>}
      {v.analysed && !v.detailed && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">{t("This product was analysed before the detailed analysis existed. Press Analyse again (or make new images) to get every characteristic.")}</p>}
      {draft && <p className="text-xs muted">{t("What you enter is treated as true and used for the cards and the next images. Leave a field empty if you do not know it — nothing is invented.")}</p>}

      <div className="grid items-start gap-3 2xl:grid-cols-2">
        {shown.map((s) => {
          const isOpen = open.has(s);
          return (
            <div key={s} className="overflow-hidden rounded-xl border border-[var(--v-line)]" data-section={s}>
              <button type="button" className="flex w-full items-center gap-2 bg-[var(--v-th)] px-3 py-2.5 text-left text-sm font-semibold" aria-expanded={isOpen}
                onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(s)) n.delete(s); else n.add(s); return n; })} data-testid={`detail-section-${s}`}>
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-200">{SECTION[s].icon}</span>
                <span className="min-w-0 flex-1">{SPEC_SECTIONS.indexOf(s) + 1}. {t(SECTION[s].title)}</span>
                {!draft && total(s) > 0 && <span className="text-xs font-medium muted">{count(s)}/{total(s)}</span>}
                <ChevronDown className={cx("h-4 w-4 shrink-0 transition", isOpen && "rotate-180")} />
              </button>
              {isOpen && sectionBody(s)}
            </div>
          );
        })}
      </div>

      {draft && hiddenIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="muted">{t("Removed AI findings")}:</span>
          {hiddenIds.map((h) => {
            const f = aiSpecs.find((x) => `${x.section}:${x.key}` === h);
            const back = draft.restore.includes(h);
            return (
              <button key={h} type="button" onClick={() => setDraft({ ...draft, restore: back ? draft.restore.filter((x) => x !== h) : [...draft.restore, h] })}
                className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5", back ? "border-emerald-400 text-emerald-700" : "border-[var(--v-line)] line-through muted")} data-testid="detail-restore">
                <Undo2 className="h-3 w-3" />{f ? `${f.label}: ${f.value}` : h}
              </button>
            );
          })}
        </div>
      )}
      {!draft && savedOnce && onRegenerate && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200" data-testid="detail-saved">
          <Check className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1">{t("Saved. The cards already show the new information; new images will use it too.")}</span>
          <Button size="sm" variant="secondary" icon={<RefreshCw className="h-4 w-4" />} loading={regenerating} disabled={!canRegenerate} onClick={onRegenerate} data-testid="detail-regenerate">{t("Generate with the updated information")}</Button>
        </div>
      )}
    </section>
  );
}
