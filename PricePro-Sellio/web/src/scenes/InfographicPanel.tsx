/**
 * Detailed infographic card set in the AI Product Studio: the AI decides which cards explain THIS product
 * (main presentation, materials and construction, specifications, components, features, real-life use),
 * designs each one, generates its picture, finds the labelled parts in it, and the cards are assembled here.
 * The seller reviews them (with the source of every fact), reorders, regenerates single cards, saves the set
 * to My Projects, edits any card in the card editor and downloads one card or the whole set.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronDown, Download, Info, LayoutPanelTop, Loader2, PencilLine, RefreshCw, Save, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ErrorAlert } from "../components/shared";
import { Alert, Badge, Button, Card, ConfirmDialog, Select, cx, useToast } from "../components/ui";
import { del, errorMessage, get, patch, post } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { DocPreview, EXT, MP_ORDER, saveBlob, slug, thumbOf, type Full } from "../cards/common";
import { makeZip } from "../cards/zip";
import { ensureFonts } from "../studio/fonts";
import { exportDoc, type ExportType } from "../studio/render";
import { docFonts } from "../studio/thumbs";
import type { Doc } from "../studio/types";
import { CARD_TYPE_LABEL, infographicDoc, pendingImage, readyImage, SOURCE_LABEL, type InfoCard, type InfographicSet, type InfoSource } from "./infographic";
import { productInfo, type ProjectLike } from "./pipeline";
import { SourceBadge } from "./ProductDetails";

type ProjectWithSet = ProjectLike & { infographic?: InfographicSet | null; config: ProjectLike["config"] & { quality?: string } };

const STEPS = ["Product analysis", "Product data", "Card design plan", "Card pictures", "Labels on the parts", "Ready to edit"];

function Steps({ done, active, note }: { done: number; active: number; note?: string }) {
  const { t } = useI18n();
  return (
    <ol className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-3 xl:grid-cols-6" data-testid="infographic-steps">
      {STEPS.map((s, k) => (
        <li key={s} data-state={k < done ? "done" : k === active ? "active" : "wait"} className={cx("flex items-center gap-1.5 rounded-lg px-2 py-1", k === active ? "bg-brand-50 font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-200" : k < done ? "text-emerald-700 dark:text-emerald-300" : "muted")}>
          {k < done ? <Check className="h-3.5 w-3.5 shrink-0" /> : k === active ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <span className="h-3 w-3 shrink-0 rounded-full border border-current" />}
          <span className="min-w-0">{k + 1}. {t(s)}{k === active && note ? ` ${note}` : ""}</span>
        </li>
      ))}
    </ol>
  );
}

export function InfographicPanel({ p, onProject, blocked, imagesLeft }: { p: ProjectWithSet; onProject: (np: ProjectWithSet) => void; blocked: boolean; imagesLeft: number | null }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const set = p.infographic ?? null;
  const [max, setMax] = useState(6);
  const [fileType, setFileType] = useState<ExportType>("image/png");
  const [hiRes, setHiRes] = useState(false);
  const [busyZip, setBusyZip] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [toRemove, setToRemove] = useState<InfoCard | null>(null);
  const [openFacts, setOpenFacts] = useState<string | null>(null);

  const info = productInfo(p);
  const ctx = useMemo(() => ({ t, lang, view: p.details, name: info.name, kind: info.kind }), [t, lang, p.details, info.name, info.kind]);
  const docs = useMemo(() => (set ? set.cards.map((c, i) => infographicDoc(c, set, i, ctx)) : []), [set, ctx]);

  const refresh = () => { qc.invalidateQueries({ queryKey: ["subscription"] }); qc.invalidateQueries({ queryKey: ["projects"] }); };
  const create = useMutation({
    mutationFn: () => post<{ project: ProjectWithSet; limitMessage: string | null }>(`/scenes/projects/${p.id}/infographic`, { max }),
    onSuccess: (r) => { onProject(r.project); refresh(); if (r.limitMessage) toast("error", `${t("Some card pictures could not start: the plan limit is used up.")} ${t(r.limitMessage)}`); },
  });
  const locate = useMutation({
    mutationFn: () => post<{ project: ProjectWithSet }>(`/scenes/projects/${p.id}/infographic/locate`).then((r) => r.project),
    onSuccess: (np) => { onProject(np); refresh(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const regenerate = useMutation({
    mutationFn: (cardId: string) => post<{ project: ProjectWithSet }>(`/scenes/projects/${p.id}/infographic/cards/${cardId}/regenerate`).then((r) => r.project),
    onSuccess: (np) => { onProject(np); refresh(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => patch<{ project: ProjectWithSet }>(`/scenes/projects/${p.id}/infographic`, body).then((r) => r.project),
    onSuccess: onProject,
    onError: (e) => toast("error", errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (cardId: string) => del<{ project: ProjectWithSet }>(`/scenes/projects/${p.id}/infographic/cards/${cardId}`).then((r) => r.project),
    onSuccess: (np) => { setToRemove(null); onProject(np); },
    onError: (e) => toast("error", errorMessage(e)),
  });

  // when every picture is finished, the labelled parts are found in them once (one AI text request)
  const pending = set?.cards.some(pendingImage) ?? false;
  const toLocate = set ? set.cards.filter((c) => readyImage(c) && !c.located) : [];
  const locateKey = toLocate.map((c) => c.generationId).join(",");
  const tried = useRef<string>("");
  useEffect(() => {
    if (!set || pending || !locateKey || set.locateError || locate.isPending || tried.current === locateKey) return;
    tried.current = locateKey;
    locate.mutate();
  }, [set, pending, locateKey, locate]);

  /** Saves the finished cards as editable cards (one set in My Projects); returns the saved card ids by card. */
  const saveSet = useMutation({
    mutationFn: async () => {
      if (!set) return {} as Record<string, string>;
      const market = (MP_ORDER as string[]).includes(set.platform) ? set.platform : "universal";
      const todo = set.cards.map((c, i) => ({ c, doc: docs[i] })).filter(({ c }) => readyImage(c) && !c.savedCardId);
      const ids: Record<string, string> = Object.fromEntries(set.cards.filter((c) => c.savedCardId).map((c) => [c.id, c.savedCardId!]));
      if (!todo.length) return ids;
      let group = set.groupId;
      const payload = await Promise.all(todo.map(async ({ c, doc }) => ({
        name: `${String(set.cards.indexOf(c) + 1).padStart(2, "0")} · ${info.name} · ${t(CARD_TYPE_LABEL[c.type])}`.slice(0, 120), marketplace: market, layout: "infographic", photoUploadId: c.image.resultUploadId,
        input: { name: info.name.slice(0, 120), marketplace: market, language: lang, fromScene: p.id, infographic: { setId: set.id, cardId: c.id, type: c.type } },
        copy: { title: c.title, subtitle: c.subtitle, specs: c.facts.map((f) => ({ label: f.label, value: f.value })), benefits: c.features.map((f) => ({ title: f.title, text: f.text, icon: f.icon })), bullets: c.callouts.map((k) => [k.label, k.detail].filter(Boolean).join(" — ")) },
        doc: { ...doc, els: doc.els.map((e) => ({ ...e, id: Math.random().toString(36).slice(2, 10) })) }, thumb: await thumbOf(doc),
      })));
      const r = await post<{ cards: { id: string; groupId: string }[] }>("/cards", { cards: payload, ...(group ? { groupId: group } : {}) }).catch(async (e) => {
        // the earlier set was deleted in My Projects: start a new one
        if (!group) throw e;
        group = undefined;
        return post<{ cards: { id: string; groupId: string }[] }>("/cards", { cards: payload });
      });
      group = r.cards[0].groupId;
      // the response lists the whole set: the new cards are the last ones
      const fresh = r.cards.slice(-todo.length);
      todo.forEach(({ c }, i) => { ids[c.id] = fresh[i].id; });
      const np = await patch<{ project: ProjectWithSet }>(`/scenes/projects/${p.id}/infographic`, { groupId: group, cards: todo.map(({ c }) => ({ id: c.id, savedCardId: ids[c.id] })) });
      onProject(np.project);
      qc.invalidateQueries({ queryKey: ["cards"] }); qc.invalidateQueries({ queryKey: ["projects"] });
      return ids;
    },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const edit = async (c: InfoCard) => {
    const ids = c.savedCardId ? { [c.id]: c.savedCardId } : await saveSet.mutateAsync();
    if (ids[c.id]) nav(`/studio?tab=cards&card=${ids[c.id]}&from=${p.id}`);
  };
  /** The saved design when the card was edited in the editor, otherwise the assembled one. */
  const finalDoc = async (c: InfoCard, i: number): Promise<Doc> => {
    if (c.savedCardId) { try { return (await get<{ card: Full }>(`/cards/${c.savedCardId}`)).card.doc; } catch { /* deleted: use the assembled card */ } }
    return docs[i];
  };
  const fileName = (c: InfoCard, i: number) => `${String(i + 1).padStart(2, "0")}-${slug(info.name)}-${c.type}.${EXT[fileType]}`;
  const downloadOne = async (c: InfoCard, i: number) => {
    try {
      const doc = await finalDoc(c, i);
      await ensureFonts(docFonts(doc));
      saveBlob(await exportDoc(doc, fileType, hiRes ? 2 : 1), fileName(c, i));
    } catch (e) { toast("error", errorMessage(e)); }
  };
  const downloadAll = async () => {
    if (!set) return;
    const list = set.cards.map((c, i) => ({ c, i })).filter(({ c }) => readyImage(c));
    try {
      const files: { name: string; data: Blob }[] = [];
      for (const [n, { c, i }] of list.entries()) {
        setBusyZip(`${n + 1}/${list.length}`);
        const doc = await finalDoc(c, i);
        await ensureFonts(docFonts(doc));
        files.push({ name: fileName(c, i), data: await exportDoc(doc, fileType, hiRes ? 2 : 1) });
      }
      saveBlob(await makeZip(files), `${slug(info.name)}-infographics.zip`);
    } catch (e) { toast("error", errorMessage(e)); } finally { setBusyZip(null); }
  };
  const move = (i: number, d: -1 | 1) => {
    if (!set) return;
    const order = set.cards.map((c) => c.id);
    [order[i], order[i + d]] = [order[i + d], order[i]];
    update.mutate({ order });
  };

  const total = set?.cards.length ?? 0;
  const finished = set?.cards.filter((c) => !pendingImage(c) && c.image.status !== "not_started").length ?? 0;
  const ready = set?.cards.filter(readyImage) ?? [];
  const allLocated = ready.length > 0 && ready.every((c) => c.located);
  const stage = !set ? (create.isPending ? 2 : -1) : pending ? 3 : locate.isPending || (!allLocated && !set.locateError && ready.length) ? 4 : 6;
  const cost = `${t("Up to {n} AI images (one per card) + 2 AI text requests (design plan, placing the labels).", { n: max })}${imagesLeft !== null ? ` ${t("Left now: {n}", { n: blocked ? 0 : imagesLeft })}` : ""}`;

  return (
    <div data-testid="infographic"><Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <LayoutPanelTop className="h-5 w-5 text-brand-600" />
        <h3 className="flex-1 font-semibold">{t("Detailed infographic cards")}</h3>
        {set && <Badge tone="brand">{t("{n} cards", { n: total })}</Badge>}
      </div>
      <p className="text-sm muted">{t("A complete marketplace presentation that explains the product visually: the main card, materials and construction, specifications with measurements, components with labelled close-ups, features and real-life use. The AI decides which cards this product needs and designs each one; every value on a card comes from your data or what the photo shows.")}</p>

      {!set && (
        <div className="space-y-3" data-testid="infographic-new">
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[200px_minmax(0,1fr)]">
            <label className="text-sm font-semibold">{t("At most")}
              <Select value={String(max)} onChange={(e) => setMax(Number(e.target.value))} options={[3, 4, 5, 6].map((n) => ({ value: String(n), label: t("{n} cards", { n }) }))} data-testid="infographic-max" />
            </label>
            <p className="text-xs muted">{t("The AI may make fewer when the product does not need a card — it says why.")}</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-2.5 text-xs dark:bg-slate-800/60">{cost}</div>
          <Button size="lg" className="w-full" icon={<Sparkles className="h-5 w-5" />} loading={create.isPending} disabled={blocked || !p.product} onClick={() => create.mutate()} data-testid="infographic-create">
            {t("Create the infographic set")}
          </Button>
          {create.isPending && <Steps done={2} active={2} />}
          {create.error != null && <ErrorAlert error={create.error} />}
        </div>
      )}

      {set && (
        <>
          {stage < 6 && <Steps done={stage} active={stage} note={stage === 3 ? `${finished}/${total}` : undefined} />}
          {set.locateError && (
            <Alert tone="warning" title={t("The labels could not be placed on the parts")} action={<Button size="sm" variant="secondary" icon={<RefreshCw className="h-4 w-4" />} loading={locate.isPending} onClick={() => locate.mutate()} data-testid="infographic-locate">{t("Try again")}</Button>}>
              {t("The cards show numbered labels without lines until the parts are found.")}
            </Alert>
          )}
          {(set.skipped.length > 0 || (set.hiddenInternal?.length ?? 0) > 0) && (
            <div className="space-y-1 rounded-xl border border-[var(--v-line)] p-3 text-xs" data-testid="infographic-skipped">
              {set.skipped.map((s) => <p key={s.type} className="flex gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" /><span><b>{t(CARD_TYPE_LABEL[s.type])}</b> — {t("not made")}: {s.reason}</span></p>)}
              {(set.hiddenInternal?.length ?? 0) > 0 && <p className="flex gap-1.5 text-amber-700 dark:text-amber-300"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{t("Internal structure is not verified, so it is not shown")}: {set.hiddenInternal!.join(", ")}. {t("Add it in the detailed product information to show it.")}</span></p>}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3" data-testid="infographic-cards">
            {set.cards.map((c, i) => {
              const facts: { label: string; value: string; source: InfoSource }[] = [
                ...c.facts, ...c.measures.filter((m) => !c.facts.some((f) => f.id === m.id)),
                ...c.callouts.map((k) => ({ label: k.label, value: k.detail || (k.point ? t("points at the part") : t("part not found in the picture")), source: k.source })),
                ...c.features.map((f) => ({ label: f.title, value: f.text, source: f.source })),
              ];
              return (
                <div key={c.id} className="card overflow-hidden" data-card={c.id} data-type={c.type}>
                  <div className="relative bg-slate-100 dark:bg-slate-800" style={{ aspectRatio: `${set.size.w} / ${set.size.h}` }}>
                    {readyImage(c) ? <DocPreview doc={docs[i]} width={520} className="h-full w-full" />
                      : pendingImage(c) ? <div className="grid h-full place-items-center text-center text-xs muted"><div><Loader2 className="mx-auto mb-1 h-6 w-6 animate-spin text-brand-600" />{t("Generating…")}</div></div>
                        : c.image.status === "not_started" ? <div className="grid h-full place-items-center p-3 text-center text-xs muted"><div><Sparkles className="mx-auto mb-1 h-5 w-5" />{t("The picture has not been made yet.")}</div></div>
                          : <div className="grid h-full place-items-center p-3 text-center text-xs text-rose-600"><div><AlertTriangle className="mx-auto mb-1 h-5 w-5" />{c.image.error ? t(c.image.error) : t("Failed")}</div></div>}
                    {c.savedCardId && <span className="absolute right-2 top-2 rounded-md bg-emerald-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white">{t("Saved")}</span>}
                    {readyImage(c) && !c.located && !set.locateError && <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700"><Loader2 className="h-3 w-3 animate-spin" />{t("Placing labels…")}</span>}
                  </div>
                  <div className="space-y-1.5 p-2.5">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-600">{t(CARD_TYPE_LABEL[c.type])}</p>
                        <p className="truncate text-sm font-semibold" title={c.title}>{c.title}</p>
                      </div>
                      {c.conceptual && <Badge tone="amber">{t("Illustration")}</Badge>}
                    </div>
                    {c.why && <p className="text-xs muted">{c.why}</p>}
                    {facts.length > 0 && (
                      <div>
                        <button type="button" className="flex items-center gap-1 text-xs font-semibold text-brand-600" aria-expanded={openFacts === c.id} onClick={() => setOpenFacts(openFacts === c.id ? null : c.id)} data-testid="infographic-facts-toggle">
                          <ChevronDown className={cx("h-3.5 w-3.5 transition", openFacts === c.id && "rotate-180")} />{t("Information on this card ({n})", { n: facts.length })}
                        </button>
                        {openFacts === c.id && (
                          <ul className="mt-1 space-y-1" data-testid="infographic-facts">
                            {facts.map((f, k) => (
                              <li key={k} className="flex items-start gap-1.5 text-xs">
                                <span className="min-w-0 flex-1"><b>{f.label}</b>{f.value ? `: ${f.value}` : ""}</span>
                                <span title={t(SOURCE_LABEL[f.source])}><SourceBadge source={f.source} /></span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-0.5">
                      <button type="button" onClick={() => move(i, -1)} disabled={i === 0 || update.isPending} title={t("Move earlier")} aria-label={t("Move earlier")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)] disabled:opacity-30" data-testid="infographic-up"><ArrowUp className="h-4 w-4" /></button>
                      <button type="button" onClick={() => move(i, 1)} disabled={i === total - 1 || update.isPending} title={t("Move later")} aria-label={t("Move later")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)] disabled:opacity-30" data-testid="infographic-down"><ArrowDown className="h-4 w-4" /></button>
                      {!pendingImage(c) && <button type="button" onClick={() => regenerate.mutate(c.id)} disabled={regenerate.isPending || blocked} title={t(c.image.status === "not_started" ? "Make the picture" : "Regenerate this card")} aria-label={t("Regenerate this card")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="infographic-regenerate">{regenerate.isPending && regenerate.variables === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}</button>}
                      {readyImage(c) && <button type="button" onClick={() => void edit(c)} disabled={saveSet.isPending} title={t("Edit the card")} aria-label={t("Edit the card")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="infographic-edit"><PencilLine className="h-4 w-4" /></button>}
                      {readyImage(c) && <button type="button" onClick={() => void downloadOne(c, i)} title={t("Download the card")} aria-label={t("Download the card")} className="rounded-lg p-1.5 muted hover:bg-[var(--v-th)]" data-testid="infographic-download"><Download className="h-4 w-4" /></button>}
                      <button type="button" onClick={() => setToRemove(c)} title={t("Remove from the set")} aria-label={t("Remove from the set")} className="rounded-lg p-1.5 muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--v-line)] pt-3" data-testid="infographic-actions">
            <Button icon={<Save className="h-4 w-4" />} loading={saveSet.isPending} disabled={!ready.length || ready.every((c) => c.savedCardId)} onClick={() => saveSet.mutate(undefined, { onSuccess: () => toast("success", t("The set is saved in My Projects. Open any card to edit it.")) })} data-testid="infographic-save">
              {ready.length && ready.every((c) => c.savedCardId) ? t("Saved in My Projects") : t("Save the set to My Projects")}
            </Button>
            <span className="ml-auto inline-flex flex-wrap items-center gap-2">
              <Select value={fileType} onChange={(e) => setFileType(e.target.value as ExportType)} aria-label={t("File type")} className="!w-28" options={[{ value: "image/png", label: "PNG" }, { value: "image/jpeg", label: "JPG" }, { value: "image/webp", label: "WEBP" }]} />
              <label className="flex items-center gap-1.5 text-xs font-semibold" title={t("Twice the marketplace size")}><input type="checkbox" checked={hiRes} onChange={(e) => setHiRes(e.target.checked)} data-testid="infographic-hires" />{t("High resolution (2×)")}</label>
              <Button variant="secondary" icon={<Download className="h-4 w-4" />} loading={busyZip !== null} disabled={!ready.length || busyZip !== null} onClick={() => void downloadAll()} data-testid="infographic-zip">
                {busyZip ? `${t("Preparing")} ${busyZip}` : t("Download all (ZIP)")}
              </Button>
            </span>
          </div>
          <p className="text-[11px] muted">{t("{w}×{h} px — the format of the chosen marketplace. In the card editor you can move and resize labels and lines, change texts, fonts and colours, replace pictures and change the size.", { w: set.size.w, h: set.size.h })}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" icon={<Sparkles className="h-4 w-4" />} disabled={blocked || pending} onClick={() => setConfirmNew(true)} data-testid="infographic-new-set">{t("Design a new set")}</Button>
            <span className="text-[11px] muted">{cost}</span>
          </div>
          {create.error != null && <ErrorAlert error={create.error} />}
        </>
      )}
      <ConfirmDialog open={confirmNew} title={t("Design a new infographic set?")} text={t("The AI designs the cards again from the current product data. Cards you saved stay in My Projects.")} confirmLabel={t("Create")}
        loading={create.isPending} onClose={() => setConfirmNew(false)} onConfirm={() => { setConfirmNew(false); create.mutate(); }} />
      <ConfirmDialog open={Boolean(toRemove)} title={t("Remove this card from the set?")} text={t("A copy saved in My Projects is kept.")} confirmLabel={t("Remove")}
        loading={remove.isPending} onClose={() => setToRemove(null)} onConfirm={() => toRemove && remove.mutate(toRemove.id)} />
    </Card></div>
  );
}
