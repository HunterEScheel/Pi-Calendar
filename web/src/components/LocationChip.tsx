import type { DayWhere } from "@/lib/locations";

/** "⌂ Home" (muted) or "✈ Lake cabin" (highlighted in the location's color). */
export default function LocationChip({
  where,
  compact = false,
  onClick,
}: {
  where: DayWhere;
  compact?: boolean;
  onClick?: () => void;
}) {
  const loc = where.location;
  if (where.mixed) {
    const cls = `inline-flex items-center gap-1 rounded-full border border-dashed border-line ${compact ? "px-1.5 text-[10px] leading-4" : "px-2 py-0.5 text-[11px]"} font-medium ${onClick ? "cursor-pointer hover:bg-line" : "cursor-default"}`;
    const body = <><span aria-hidden>↔</span><span>Split</span></>;
    return onClick
      ? <button type="button" className={cls} onClick={onClick} title="People are in different places; see each column">{body}</button>
      : <span className={cls} title="People are in different places">{body}</span>;
  }
  if (!loc && !onClick) return null;
  const away = Boolean(loc && !where.isDefault);
  const label = loc ? loc.name : "Set location";
  const tip = (away ? `Away: ${label}` : label) + (loc?.address ? `\n${loc.address}` : "");
  const cls = `inline-flex max-w-full items-center gap-1 truncate rounded-full ${compact ? "px-1.5 text-[10px] leading-4" : "px-2 py-0.5 text-[11px]"} ${
    away ? "font-medium" : "text-muted"
  } ${onClick ? "cursor-pointer hover:brightness-110" : "cursor-default"}`;
  const style = away && loc ? { background: `${loc.color}26`, color: loc.color } : undefined;
  const content = (
    <>
      <span aria-hidden>{away ? "✈" : "⌂"}</span>
      <span className="truncate">{label}</span>
    </>
  );
  return onClick ? (
    <button type="button" className={cls} style={style} onClick={onClick} title={tip}>
      {content}
    </button>
  ) : (
    <span className={cls} style={style} title={tip}>{content}</span>
  );
}
