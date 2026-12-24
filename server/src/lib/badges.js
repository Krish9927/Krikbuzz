// Prediction badges. The top three fans of each finished match win one: 1st Master, 2nd Pro,
// 3rd Specialist. A fan's name shows the badge they have won most often (ties go to the higher
// badge), with how many times.

export const BADGES = {
  master: { label: 'Master', emoji: '👑', rank: 1 },
  pro: { label: 'Pro', emoji: '🥈', rank: 2 },
  specialist: { label: 'Specialist', emoji: '🎯', rank: 3 },
};
export const BADGE_ORDER = ['master', 'pro', 'specialist'];

/** The badge to show next to a name: { type, label, emoji, count, total }, or null. */
export function badgeOf(badges) {
  if (!badges) return null;
  const counts = BADGE_ORDER.map((type) => [type, Number(badges[type] ?? 0)]);
  const total = counts.reduce((sum, [, n]) => sum + n, 0);
  if (total === 0) return null;
  const [type, count] = counts.reduce((best, cur) => (cur[1] > best[1] ? cur : best));
  return { type, ...BADGES[type], rank: undefined, count, total };
}
