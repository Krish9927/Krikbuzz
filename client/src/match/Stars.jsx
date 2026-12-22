/** 0-5 stars, read out as "4 out of 5" by screen readers. */
export function Stars({ value, label }) {
  const n = Math.max(0, Math.min(5, Math.round(value ?? 0)));
  return (
    <span
      className="stars"
      role="img"
      aria-label={`${label}: ${n} out of 5`}
      title={`${label} ${n}/5`}
    >
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < n ? 'star star-on' : 'star'} aria-hidden="true">
          ★
        </span>
      ))}
    </span>
  );
}
