/**
 * Font choice shown in the fonts themselves: every option is drawn in its own typeface, the chosen one is
 * highlighted. "grid" shows sample tiles (card creator); "list" is a compact drop-down (editor).
 */
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ensureFonts } from "../studio/fonts";
import { useI18n } from "../lib/i18n";
import { cx } from "./ui";

export type FontOption = { value: string; label: string; head: string; body?: string; note?: string };

/** Loads the faces so the previews really use them. */
function useFaces(options: FontOption[]) {
  const [, setReady] = useState(0);
  useEffect(() => {
    let alive = true;
    const specs = options.flatMap((o) => [{ font: o.head, weight: 700 }, ...(o.body ? [{ font: o.body, weight: 400 }] : [])]);
    void ensureFonts(specs).then(() => { if (alive) setReady((n) => n + 1); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.map((o) => o.head + o.body).join("|")]);
}

export function FontPicker({ options, value, onChange, sample, variant = "grid", testId }: {
  options: FontOption[]; value: string; onChange: (v: string) => void; sample?: string; variant?: "grid" | "list"; testId?: string;
}) {
  const { t } = useI18n();
  useFaces(options);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const current = options.find((o) => o.value === value) ?? options[0];

  if (variant === "list") {
    return (
      <div ref={box} className="relative" data-testid={testId}>
        <button type="button" onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open} aria-label={t("Font")}
          className="input flex w-full items-center gap-2 text-left" style={{ fontFamily: `"${current?.head}"` }}>
          <span className="min-w-0 flex-1 truncate text-[15px]">{current?.label}</span><ChevronDown className="h-4 w-4 shrink-0 opacity-60" />
        </button>
        {open && (
          <ul role="listbox" className="absolute z-30 mt-1 max-h-72 w-full min-w-[200px] overflow-auto rounded-xl border border-[var(--v-line)] bg-[var(--v-card,#fff)] p-1 shadow-xl dark:bg-slate-900">
            {options.map((o) => (
              <li key={o.value}>
                <button type="button" role="option" aria-selected={o.value === value} data-font={o.value} onClick={() => { onChange(o.value); setOpen(false); }}
                  className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[16px] hover:bg-[var(--v-th)]", o.value === value && "bg-[var(--v-sky-soft)]")}
                  style={{ fontFamily: `"${o.head}"` }}>
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>{o.value === value && <Check className="h-4 w-4 shrink-0 text-[var(--v-sky)]" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={t("Font style")} data-testid={testId}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} data-font={o.value} onClick={() => onChange(o.value)} title={o.note ?? o.label}
            className={cx("relative flex min-h-[92px] flex-col items-start justify-between overflow-hidden rounded-xl border-2 p-2.5 text-left transition",
              on ? "border-brand-500 bg-brand-50 shadow-md dark:bg-brand-500/10" : "border-slate-200 hover:border-brand-300 dark:border-slate-700")}>
            {on && <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-brand-600 text-white"><Check className="h-3 w-3" /></span>}
            <span className="text-[26px] leading-none" style={{ fontFamily: `"${o.head}"`, fontWeight: 700 }}>Aa</span>
            <span className="w-full truncate text-[15px] leading-tight" style={{ fontFamily: `"${o.head}"`, fontWeight: 700 }}>{sample ?? o.label}</span>
            <span className="w-full truncate text-[11px] opacity-70" style={{ fontFamily: `"${o.body ?? o.head}"` }}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
