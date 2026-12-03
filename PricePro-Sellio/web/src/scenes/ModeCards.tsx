/**
 * The marketplace choice of the universal AI Product Studio. There are no mode cards any more: the AI decides
 * the presentation (people, scenes, the card) by itself; the seller only picks where the images will be used.
 */
import { Store } from "lucide-react";
import { Field, Select } from "../components/ui";
import { useI18n } from "../lib/i18n";

/** "auto" is the universal studio; the others are kept for earlier projects. */
export type StudioMode = "auto" | "premium" | "creative" | "marketplace";
export type MarketSpec = { label: string; ratio: string; background: string; fill: number; shadow: "none" | "soft"; modelPhotos: boolean; size: string; plainMain?: boolean };

/** Where the images will be used: sets the format and the platform's image rules. */
export function MarketplacePicker({ platform, onPlatform, platforms, busy, label = "Marketplace" }: {
  platform: string; onPlatform: (p: string) => void; platforms: Record<string, MarketSpec>; busy?: boolean; label?: string;
}) {
  const { t } = useI18n();
  const spec = platforms[platform];
  return (
    <div className="space-y-1.5">
      <Field label={t(label)}>
        <Select value={platform} disabled={busy} onChange={(e) => onPlatform(e.target.value)} options={Object.entries(platforms).map(([k, s]) => ({ value: k, label: t(s.label) }))} data-testid="mode-platform" />
      </Field>
      {spec && (
        <p className="flex items-center gap-1.5 text-[11px] muted" data-testid="mode-spec">
          <Store className="h-3.5 w-3.5 shrink-0" />
          {t("Format {ratio} ({size})", { ratio: spec.ratio, size: spec.size })} · {t(spec.plainMain ? "the main image on a plain {bg} background, as the platform requires" : "backgrounds designed by the AI for your product", { bg: spec.background })}
        </p>
      )}
    </div>
  );
}
