/**
 * The three image modes of the AI Product Studio — Premium, Creative and Marketplace — as selectable cards with a
 * preview, plus the Marketplace platform choice and the virtual try-on switch.
 */
import { CheckCircle2, Crown, Shirt, ShoppingBag, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Field, Select, cx } from "../components/ui";
import { useI18n } from "../lib/i18n";

export type StudioMode = "premium" | "creative" | "marketplace";
export type MarketSpec = { label: string; ratio: string; background: string; fill: number; shadow: "none" | "soft"; modelPhotos: boolean; size: string };

/** Illustrated previews of what each mode produces. */
function PremiumArt() {
  return (
    <svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id="pm-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1b1814" /><stop offset="1" stopColor="#050505" /></linearGradient>
        <linearGradient id="pm-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f6e3a1" /><stop offset=".5" stopColor="#c99a3b" /><stop offset="1" stopColor="#8a6420" /></linearGradient>
        <radialGradient id="pm-glow" cx=".5" cy=".35" r=".5"><stop offset="0" stopColor="#c99a3b" stopOpacity=".45" /><stop offset="1" stopColor="#c99a3b" stopOpacity="0" /></radialGradient>
        <linearGradient id="pm-marble" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#efe9df" /><stop offset=".5" stopColor="#fffaf2" /><stop offset="1" stopColor="#d8cfc1" /></linearGradient>
      </defs>
      <rect width="160" height="100" fill="url(#pm-bg)" />
      <circle cx="80" cy="38" r="42" fill="url(#pm-glow)" />
      <path d="M52 92 V40 a28 28 0 0 1 56 0 V92" fill="none" stroke="url(#pm-gold)" strokeWidth="1.2" opacity=".8" />
      <rect x="50" y="74" width="60" height="9" rx="1.5" fill="url(#pm-marble)" />
      <rect x="46" y="83" width="68" height="9" rx="1.5" fill="#d9d0c2" />
      <rect x="70" y="44" width="20" height="30" rx="4" fill="#111" stroke="url(#pm-gold)" strokeWidth="1" />
      <rect x="75" y="36" width="10" height="8" rx="1.5" fill="url(#pm-gold)" />
      <rect x="73" y="52" width="14" height="8" rx="1" fill="url(#pm-gold)" opacity=".85" />
      <path d="M70 92 h20 l-3 6 h-14z" fill="#c99a3b" opacity=".18" />
      <path d="M18 18 l3 0 M19.5 16.5 v3 M138 26 l3 0 M139.5 24.5 v3" stroke="#f6e3a1" strokeWidth=".8" />
    </svg>
  );
}
function CreativeArt() {
  return (
    <svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id="cr-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7c3aed" /><stop offset=".55" stopColor="#ec4899" /><stop offset="1" stopColor="#f59e0b" /></linearGradient>
      </defs>
      <rect width="160" height="100" fill="url(#cr-bg)" />
      <circle cx="30" cy="24" r="14" fill="#fde047" opacity=".9" />
      <circle cx="134" cy="74" r="20" fill="#22d3ee" opacity=".55" />
      <path d="M0 78 C30 62 50 92 82 76 S130 58 160 68 V100 H0z" fill="#1e1b4b" opacity=".35" />
      <rect x="64" y="30" width="34" height="40" rx="6" fill="#fff" transform="rotate(-12 81 50)" />
      <rect x="70" y="40" width="22" height="6" rx="2" fill="#ec4899" transform="rotate(-12 81 50)" />
      <path d="M108 26 l10 -8 M112 34 l13 -3 M104 18 l2 -11" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      <circle cx="46" cy="66" r="5" fill="#fff" opacity=".8" /><circle cx="124" cy="40" r="3" fill="#fff" />
      <path d="M40 40 q6 -10 12 0 t12 0" stroke="#fde047" strokeWidth="2" fill="none" />
    </svg>
  );
}
function MarketplaceArt() {
  return (
    <svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice" className="h-full w-full" aria-hidden>
      <rect width="160" height="100" fill="#ffffff" />
      <rect x="45" y="6" width="70" height="88" fill="#fff" stroke="#cbd5e1" strokeDasharray="3 2" />
      <path d="M45 6 h6 M45 6 v6 M115 6 h-6 M115 6 v6 M45 94 h6 M45 94 v-6 M115 94 h-6 M115 94 v-6" stroke="#0ea5e9" strokeWidth="1.2" />
      <ellipse cx="80" cy="80" rx="22" ry="3" fill="#0f172a" opacity=".08" />
      <path d="M58 66 q4 -20 14 -24 h10 q4 8 12 10 q10 3 10 14 v4 h-46z" fill="#334155" />
      <path d="M58 70 h46 v6 h-46z" fill="#e2e8f0" />
      <path d="M74 46 l10 8 M71 52 l9 6" stroke="#f8fafc" strokeWidth="1.2" />
      <text x="119" y="20" fontSize="7" fill="#64748b" fontFamily="sans-serif">3:4</text>
      <text x="8" y="52" fontSize="7" fill="#64748b" fontFamily="sans-serif">#FFF</text>
    </svg>
  );
}

const MODES: { key: StudioMode; icon: ReactNode; title: string; text: string; points: string[]; art: ReactNode; tone: string }[] = [
  {
    key: "premium", icon: <Crown className="h-4 w-4" />, title: "Premium mode", art: <PremiumArt />,
    text: "Luxury, high-end commercial advertising images.",
    points: ["Black, white, gold and beige palettes", "Studio light, cinematic shadows and reflections"],
    tone: "from-amber-50 to-stone-100 dark:from-amber-500/10 dark:to-stone-500/10 border-amber-300 dark:border-amber-500/40",
  },
  {
    key: "creative", icon: <Sparkles className="h-4 w-4" />, title: "Creative mode", art: <CreativeArt />,
    text: "The AI is your creative director: a unique concept for every image.",
    points: ["Unexpected but relevant scenes and angles", "Never repeats recent designs"],
    tone: "from-violet-50 to-pink-50 dark:from-violet-500/10 dark:to-pink-500/10 border-violet-300 dark:border-violet-500/40",
  },
  {
    key: "marketplace", icon: <ShoppingBag className="h-4 w-4" />, title: "Marketplace mode", art: <MarketplaceArt />,
    text: "Clean listing photos that follow the platform's image rules.",
    points: ["Uzum Market, Amazon, Shopify and others", "Clean background, accurate proportions"],
    tone: "from-sky-50 to-slate-50 dark:from-sky-500/10 dark:to-slate-500/10 border-sky-300 dark:border-sky-500/40",
  },
];

export function ModeCards({ value, onChange, busy, compact }: { value: StudioMode; onChange: (m: StudioMode) => void; busy?: boolean; compact?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t("Image mode")} data-testid="mode-cards">
      {MODES.map((m) => {
        const on = value === m.key;
        return (
          <div key={m.key} data-mode={m.key} aria-checked={on} role="radio"
            className={cx("relative flex flex-col overflow-hidden rounded-2xl border-2 bg-gradient-to-br transition", m.tone, on ? "shadow-lg ring-2 ring-brand-500/40" : "border-transparent opacity-90 hover:opacity-100")}>
            {on && <span className="absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-bold text-white shadow" data-testid="mode-active"><CheckCircle2 className="h-3 w-3" />{t("Selected")}</span>}
            {!compact && <div className="aspect-[16/7] w-full overflow-hidden [&>svg]:h-full [&>svg]:w-full [&>svg]:object-cover">{m.art}</div>}
            <div className="flex flex-1 flex-col gap-1.5 p-3">
              <p className="flex items-center gap-1.5 font-bold">{m.icon}{t(m.title)}</p>
              <p className="text-xs muted">{t(m.text)}</p>
              {!compact && <ul className="space-y-0.5 text-[11px]">{m.points.map((x) => <li key={x}>• {t(x)}</li>)}</ul>}
              <button type="button" disabled={busy || on} onClick={() => onChange(m.key)} data-testid={`mode-select-${m.key}`}
                className={cx("mt-auto rounded-lg px-3 py-1.5 text-xs font-bold transition", on ? "bg-brand-600 text-white" : "border border-slate-300 bg-white/80 hover:border-brand-400 hover:text-brand-700 dark:border-slate-600 dark:bg-slate-900/60")}>
                {on ? t("Active mode") : t("Select mode")}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Marketplace platform and its image rules; the virtual try-on switch. */
export function ModeOptions({ mode, platform, onPlatform, tryon, onTryon, platforms, showTryon }: {
  mode: StudioMode; platform: string; onPlatform: (p: string) => void; tryon: "auto" | "off"; onTryon: (v: "auto" | "off") => void;
  platforms: Record<string, MarketSpec>; showTryon: boolean;
}) {
  const { t } = useI18n();
  const spec = platforms[platform];
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {mode === "marketplace" && (
        <div className="space-y-1.5">
          <Field label={t("Marketplace")}>
            <Select value={platform} onChange={(e) => onPlatform(e.target.value)} options={Object.entries(platforms).map(([k, s]) => ({ value: k, label: t(s.label) }))} data-testid="mode-platform" />
          </Field>
          {spec && (
            <p className="text-[11px] muted" data-testid="mode-spec">
              {t("Format {ratio} ({size}) · background {bg} · product fills ~{fill}% · {shadow}", { ratio: spec.ratio, size: spec.size, bg: spec.background, fill: spec.fill, shadow: t(spec.shadow === "soft" ? "soft shadow" : "no shadow") })}
            </p>
          )}
        </div>
      )}
      {showTryon && (
        <div>
          <p className="mb-1.5 text-sm font-semibold">{t("Virtual try-on")}</p>
          <div className="flex gap-1.5" data-testid="mode-tryon">
            {([["auto", "AI decides"], ["off", "Product only"]] as const).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={tryon === v} onClick={() => onTryon(v)} data-value={v}
                className={cx("inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold", tryon === v ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 hover:border-brand-300 dark:border-slate-700")}>
                {v === "auto" && <Shirt className="h-3.5 w-3.5" />}{t(label)}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] muted">{t("Clothing, shoes, watches, glasses, jewellery, bags and hats are shown on a model when it suits the mode.")}</p>
        </div>
      )}
    </div>
  );
}
