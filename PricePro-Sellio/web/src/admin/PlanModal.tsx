/**
 * Give a user the Free, Pro or Max plan (no payment is created). A paid plan can be given without an end,
 * or for 1 / 3 / 6 / 12 months, or until a chosen day; then the user returns to Free automatically.
 */
import { useMutation } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Field, Input, Select, cx, useToast } from "../components/ui";
import { post } from "../lib/api";
import { fmtDate } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { ConfirmWithPassword } from "./ui";

type Duration = "forever" | "1m" | "3m" | "6m" | "12m" | "until";
const PLANS = [
  { value: "free", name: "Free", hint: "Basic limits" },
  { value: "pro", name: "Pro", hint: "Higher limits" },
  { value: "max", name: "Max", hint: "The highest limits" },
] as const;

const tomorrow = () => { const d = new Date(Date.now() + 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function AssignPlanModal({ user, open, onClose, onDone }: {
  user: { id: string; name: string; email: string; plan: string; periodEnd?: string | null } | null;
  open: boolean; onClose: () => void; onDone: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [plan, setPlan] = useState("pro");
  const [duration, setDuration] = useState<Duration>("forever");
  const [date, setDate] = useState(tomorrow());
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!open || !user) return;
    setPlan(user.plan === "free" ? "pro" : user.plan); setDuration("forever"); setDate(tomorrow()); setNote("");
  }, [open, user]);
  const m = useMutation({
    mutationFn: (password: string) => post<{ periodEnd: string | null }>(`/admin/users/${user!.id}/plan`, {
      plan, password, note: note.trim() || undefined,
      ...(plan === "free" ? {} : { duration, ...(duration === "until" ? { until: new Date(`${date}T23:59:59`).toISOString() } : {}) }),
    }),
    onSuccess: (r) => {
      toast("success", r.periodEnd ? t("{plan} is given until {date}.", { plan: PLANS.find((p) => p.value === plan)!.name, date: fmtDate(r.periodEnd) }) : t("The plan is changed."));
      m.reset(); onDone();
    },
  });
  if (!user) return null;
  return (
    <ConfirmWithPassword open={open} title={t("Give a plan")} confirmLabel={t("Save")} error={m.error} loading={m.isPending}
      text={t("No payment is created. The change is marked as assigned by an administrator, the user gets a notification, and it is written to the audit log.")}
      onConfirm={(password) => m.mutate(password)} onClose={() => { m.reset(); onClose(); }}>
      <p className="text-sm"><b>{user.name}</b> <span className="muted">· {user.email}</span></p>
      <p className="text-xs muted" data-testid="plan-current">
        {t("Now")}: <b className="uppercase">{user.plan}</b>{user.periodEnd ? ` · ${t("until {date}", { date: fmtDate(user.periodEnd) })}` : ""}
      </p>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("New plan")} data-testid="plan-choice">
        {PLANS.map((p) => (
          <button key={p.value} type="button" role="radio" aria-checked={plan === p.value} onClick={() => setPlan(p.value)} data-plan={p.value}
            className={cx("rounded-xl border-2 p-2.5 text-left transition", plan === p.value ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-200 hover:border-brand-300 dark:border-slate-700")}>
            <span className="flex items-center justify-between font-bold">{p.name}{plan === p.value && <Check className="h-4 w-4 text-brand-600" />}</span>
            <span className="block text-[11px] muted">{t(p.hint)}</span>
          </button>
        ))}
      </div>
      {plan !== "free" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t("For how long")}>
            <Select value={duration} onChange={(e) => setDuration(e.target.value as Duration)} data-testid="plan-duration" options={[
              { value: "forever", label: t("No end date") }, { value: "1m", label: t("1 month") }, { value: "3m", label: t("3 months") },
              { value: "6m", label: t("6 months") }, { value: "12m", label: t("12 months") }, { value: "until", label: t("Until a date") },
            ]} />
          </Field>
          {duration === "until" && <Field label={t("Last day")}><Input type="date" value={date} min={tomorrow()} onChange={(e) => setDate(e.target.value)} required data-testid="plan-until" /></Field>}
        </div>
      )}
      {plan !== "free" && duration !== "forever" && <p className="text-xs muted">{t("When the time is over the user returns to the Free plan automatically and is notified.")}</p>}
      <Field label={t("Note (optional, for the audit log)")}><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={t("e.g. partner, gift, test account")} /></Field>
    </ConfirmWithPassword>
  );
}
