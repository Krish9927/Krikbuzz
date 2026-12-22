/**
 * A fan's prediction badge next to their name: the badge they won most often, with the count
 * when more than one. badge: { type, label, emoji, count, total } or null.
 */
export function Badge({ badge }) {
  if (!badge) return null;
  const times = badge.count > 1 ? ` ×${badge.count}` : '';
  const title = `${badge.label} badge, won ${badge.count} time${badge.count === 1 ? '' : 's'}${
    badge.total > badge.count ? ` (${badge.total} badges in all)` : ''
  }`;
  return (
    <span className={`badge-chip badge-${badge.type}`} title={title}>
      <span aria-hidden="true">{badge.emoji}</span>
      <span className="visually-hidden">{title}</span>
      <span aria-hidden="true">
        {badge.label}
        {times}
      </span>
    </span>
  );
}
