import { useI18n } from "~/i18n";
import { cn } from "~/lib/format";

/**
 * Leaderboard tiers. A tier is only a title for a place in the ranking:
 * it comes from the rank the server computed, never from extra data.
 */
export const TIERS = ["wolf", "lion", "eagle", "fox", "cub"] as const;
export type Tier = (typeof TIERS)[number];

export const TIER_EMBLEM: Record<Tier, string> = {
  wolf: "🐺",
  lion: "🦁",
  eagle: "🦅",
  fox: "🦊",
  cub: "🐾",
};

export function tierOf(rank: number | null): Tier {
  if (rank === 1) return "wolf";
  if (rank === 2) return "lion";
  if (rank === 3) return "eagle";
  if (rank === 4 || rank === 5) return "fox";
  return "cub";
}

/** Small pill shown next to a name. */
export function TierBadge({ rank, className }: { rank: number | null; className?: string }) {
  const { t } = useI18n();
  const tier = tierOf(rank);
  return (
    <span className={cn("tier-badge", `tier-${tier}`, className)} title={t(`crm.tier.hint.${tier}`)}>
      <span aria-hidden>{TIER_EMBLEM[tier]}</span>
      <span className="tier-name">{t(`crm.tier.name.${tier}`)}</span>
    </span>
  );
}

/** One line under the podium that explains the tiers. */
export function TierLegend() {
  const { t } = useI18n();
  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs muted">
      {TIERS.map((tier) => (
        <span key={tier} className="inline-flex items-center gap-1.5">
          <span aria-hidden>{TIER_EMBLEM[tier]}</span>
          <span className="font-semibold text-[var(--ink)]">{t(`crm.tier.name.${tier}`)}</span>
          <span>{t(`crm.tier.hint.${tier}`)}</span>
        </span>
      ))}
    </p>
  );
}

/** Decorative sparkles for the #1 card. */
export function Sparkles() {
  const spots = [
    { top: "12%", left: "14%", delay: "0s", size: 10 },
    { top: "22%", left: "82%", delay: "0.7s", size: 8 },
    { top: "68%", left: "8%", delay: "1.3s", size: 7 },
    { top: "74%", left: "88%", delay: "0.35s", size: 11 },
    { top: "42%", left: "92%", delay: "1.9s", size: 6 },
    { top: "8%", left: "56%", delay: "2.4s", size: 6 },
  ];
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 -z-0">
      {spots.map((s, i) => (
        <svg
          key={i}
          className="tier-sparkle"
          style={{ top: s.top, left: s.left, width: s.size, height: s.size, animationDelay: s.delay }}
          viewBox="0 0 10 10"
        >
          <path d="M5 0 L6 4 L10 5 L6 6 L5 10 L4 6 L0 5 L4 4 Z" fill="currentColor" />
        </svg>
      ))}
    </span>
  );
}
