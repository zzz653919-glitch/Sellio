/**
 * Product information in the universal studio: what the AI identified from the photo, what the seller entered,
 * and what is unknown — each marked with its source. The seller can correct everything (name, prices, material,
 * description, specifications) and remove wrong AI facts; the corrected data is used by the next images and cards.
 */
import { BadgeInfo, Check, CircleHelp, Pencil, Plus, Tag, Trash2, Undo2, X } from "lucide-react";
import { useState } from "react";
import { Button, Card, Field, Input, Select, cx } from "../components/ui";
import { useI18n } from "../lib/i18n";
import { formatPrice, productInfo, type Currency, type Details, type ProjectLike, type Source } from "./pipeline";

export const CURRENCIES: Currency[] = ["UZS", "USD", "RUB", "KZT", "EUR"];
const SOURCE: Record<Source, { label: string; className: string }> = {
  seller: { label: "From you", className: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200" },
  image: { label: "From the photo", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200" },
  guess: { label: "Not verified", className: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200" },
};

export function SourceTag({ source }: { source: Source }) {
  const { t } = useI18n();
  return <span className={cx("shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold", SOURCE[source].className)} data-source={source}>{t(SOURCE[source].label)}</span>;
}

const num = (v: string) => { const n = Number(v.replace(/[\s,]/g, "").replace(/[^\d.]/g, "")); return Number.isFinite(n) && n > 0 ? n : undefined; };

/** Price, previous price and currency inputs (shared by the upload step and the editor). */
export function PriceFields({ d, set }: { d: Details; set: (x: Partial<Details>) => void }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-[1fr_1fr_90px] gap-2">
      <Field label={t("Price")}><Input inputMode="decimal" value={d.price ?? ""} placeholder="250000" onChange={(e) => set({ price: num(e.target.value) })} data-testid="info-price" /></Field>
      <Field label={t("Previous price")}><Input inputMode="decimal" value={d.oldPrice ?? ""} placeholder={t("optional")} onChange={(e) => set({ oldPrice: num(e.target.value) })} data-testid="info-old-price" /></Field>
      <Field label={t("Currency")}><Select value={d.currency ?? "UZS"} onChange={(e) => set({ currency: e.target.value as Currency })} options={CURRENCIES.map((c) => ({ value: c, label: c }))} data-testid="info-currency" /></Field>
    </div>
  );
}

export function ProductInfoCard({ p, onSave, saving }: { p: ProjectLike; onSave: (d: Details) => void; saving: boolean }) {
  const { t, lang } = useI18n();
  const [edit, setEdit] = useState<Details | null>(null);
  const info = productInfo(p);
  const aiFacts = p.product?.info?.facts ?? [];
  const L = lang;

  if (edit) {
    const set = (x: Partial<Details>) => setEdit({ ...edit, ...x });
    const specs = edit.specs ?? [];
    const hidden = new Set(edit.hidden ?? []);
    const discount = edit.price && edit.oldPrice && edit.oldPrice > edit.price ? Math.round(((edit.oldPrice - edit.price) / edit.oldPrice) * 100) : null;
    return (
      <Card className="space-y-3 p-4" data-testid="product-info-form">
        <h3 className="flex items-center gap-2 font-semibold"><Tag className="h-5 w-5 text-brand-600" />{t("Product information")}</h3>
        <p className="text-xs muted">{t("What you enter here is treated as true and used for the next images and cards. Leave a field empty if you do not know it — nothing is invented.")}</p>
        <Field label={t("Product name")}><Input value={edit.name ?? ""} maxLength={120} placeholder={info.name} onChange={(e) => set({ name: e.target.value })} data-testid="info-name" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("Brand")}><Input value={edit.brand ?? ""} maxLength={60} placeholder={p.product?.info?.brand || t("optional")} onChange={(e) => set({ brand: e.target.value })} /></Field>
          <Field label={t("Material / composition")}><Input value={edit.material ?? ""} maxLength={120} placeholder={t("e.g. 100% cotton")} onChange={(e) => set({ material: e.target.value })} data-testid="info-material" /></Field>
        </div>
        <Field label={t("Size / dimensions / volume")}><Input value={edit.size ?? ""} maxLength={120} placeholder={t("e.g. S–XL, 120×60 cm, 50 ml")} onChange={(e) => set({ size: e.target.value })} /></Field>
        <PriceFields d={edit} set={set} />
        {edit.oldPrice !== undefined && edit.price !== undefined && (discount ? <p className="text-xs font-semibold text-rose-600">{t("Discount: {n}%", { n: discount })}</p> : <p className="text-xs text-amber-700">{t("The previous price must be higher than the price to show a discount.")}</p>)}
        <Field label={t("Description")}>
          <textarea className="input min-h-28" value={edit.description ?? ""} maxLength={1500} placeholder={p.product?.info?.description || ""} onChange={(e) => set({ description: e.target.value })} data-testid="info-description" />
        </Field>
        <div className="space-y-1.5">
          <p className="text-sm font-semibold">{t("Specifications")}</p>
          {specs.map((x, i) => (
            <div key={i} className="grid grid-cols-[1fr_1.4fr_auto] gap-1.5">
              <Input value={x.label} maxLength={40} placeholder={t("Name")} onChange={(e) => set({ specs: specs.map((y, k) => (k === i ? { ...y, label: e.target.value } : y)) })} aria-label={t("Name")} data-testid="info-spec-label" />
              <Input value={x.value} maxLength={80} placeholder={t("Value")} onChange={(e) => set({ specs: specs.map((y, k) => (k === i ? { ...y, value: e.target.value } : y)) })} aria-label={t("Value")} data-testid="info-spec-value" />
              <button type="button" onClick={() => set({ specs: specs.filter((_, k) => k !== i) })} className="rounded-lg p-2 muted hover:bg-rose-50 hover:text-rose-600" aria-label={t("Delete")}><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
          {specs.length < 12 && <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => set({ specs: [...specs, { label: "", value: "" }] })} data-testid="info-add-spec">{t("Add a specification")}</Button>}
        </div>
        {aiFacts.length > 0 && (
          <div className="space-y-1">
            <p className="text-sm font-semibold">{t("What the AI identified")}</p>
            {aiFacts.map((f) => {
              const off = hidden.has(f.label);
              return (
                <div key={f.label} className={cx("flex items-center gap-2 rounded-lg px-2 py-1 text-xs", off ? "bg-slate-100 line-through opacity-60 dark:bg-slate-800" : "bg-slate-50 dark:bg-slate-800/50")}>
                  <span className="min-w-0 flex-1"><b>{f.label}:</b> {f.value}</span><SourceTag source={f.sure ? "image" : "guess"} />
                  <button type="button" onClick={() => set({ hidden: off ? [...hidden].filter((h) => h !== f.label) : [...hidden, f.label] })} className="rounded p-1 muted hover:text-rose-600" aria-label={t(off ? "Restore" : "Remove as wrong")} title={t(off ? "Restore" : "Remove as wrong")} data-testid="info-hide-fact">
                    {off ? <Undo2 className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setEdit(null)}>{t("Cancel")}</Button>
          <Button loading={saving} icon={<Check className="h-4 w-4" />} onClick={() => { onSave({ ...edit, specs: specs.filter((x) => x.label.trim() && x.value.trim()) }); setEdit(null); }} data-testid="info-save">{t("Save")}</Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="space-y-3 p-4" data-testid="product-info">
      <div className="flex items-center gap-2">
        <h3 className="flex flex-1 items-center gap-2 font-semibold"><Tag className="h-5 w-5 text-brand-600" />{t("Product information")}</h3>
        <Button size="sm" variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => setEdit({ ...(p.config.details ?? {}) })} data-testid="info-edit">{t("Edit")}</Button>
      </div>
      <div>
        <p className="flex items-center gap-2 text-base font-bold">{info.brand && <span className="text-brand-600">{info.brand}</span>}<span className="min-w-0 flex-1">{info.name}</span><SourceTag source={info.nameSource} /></p>
        {info.price ? (
          <p className="mt-1 flex flex-wrap items-baseline gap-2" data-testid="info-price-view">
            <b className="text-lg">{formatPrice(info.price, info.currency, L)}</b>
            {info.oldPrice && <s className="text-sm muted">{formatPrice(info.oldPrice, info.currency, L)}</s>}
            {info.discount && <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white">−{info.discount}%</span>}
            <SourceTag source="seller" />
          </p>
        ) : (
          <button type="button" onClick={() => setEdit({ ...(p.config.details ?? {}) })} className="mt-1 text-xs font-semibold text-brand-600 hover:underline" data-testid="info-add-price">{t("+ Add the price (it is never guessed from the photo)")}</button>
        )}
      </div>
      {info.description && (
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide muted">{t("Description")}<SourceTag source={info.descriptionSource} /></p>
          <p className="whitespace-pre-line text-sm" data-testid="info-description-view">{info.description}</p>
        </div>
      )}
      {info.facts.length > 0 && (
        <dl className="divide-y divide-[var(--v-line-soft)] rounded-xl border border-[var(--v-line)] text-sm" data-testid="info-facts">
          {info.facts.map((f) => (
            <div key={`${f.source}-${f.label}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 px-3 py-1.5">
              {/* label and source on top, the value below: readable in the narrow side column and on phones */}
              <dt className="min-w-0 text-xs muted">{f.label}</dt>
              <span className="justify-self-end"><SourceTag source={f.source} /></span>
              <dd className={cx("col-span-2 min-w-0", f.source === "guess" && "italic")}>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {info.benefits.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {info.benefits.map((b) => <li key={b.text} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800"><BadgeInfo className="h-3 w-3 text-brand-600" />{b.text}</li>)}
        </ul>
      )}
      {info.unknown.length > 0 && (
        <p className="flex gap-1.5 text-xs muted" data-testid="info-unknown"><CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span><b>{t("Unknown from the photo")}:</b> {info.unknown.join(", ")}. {t("You can add it with Edit.")}</span></p>
      )}
      {!p.product?.info && <p className="text-xs muted">{t("Press Analyse again to get the AI's description and characteristics for this product.")}</p>}
    </Card>
  );
}
