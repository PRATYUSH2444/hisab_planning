import { cn, initials } from "../lib/format";

const TONES = [
  "border border-line bg-canvas text-ink",
  "border border-line bg-surface text-ink",
  "bg-ink text-canvas",
  "border border-line bg-brand-100 text-ink",
  "border border-saffron-400/30 bg-saffron-100 text-saffron-700",
  "border border-owed-300/30 bg-owed-50 text-owed-700",
];

function tone(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length]!;
}

const SIZES = {
  xs: "size-6 text-[10px]",
  sm: "size-8 text-[11px]",
  md: "size-10 text-sm",
  avatar48: "size-12 text-base",
  lg: "size-14 text-lg",
  xl: "size-20 text-2xl",
};

const EMOJI_SIZES = {
  xs: "text-xs",
  sm: "text-base",
  md: "text-xl",
  avatar48: "text-2xl",
  lg: "text-3xl",
  xl: "text-4xl",
};

export function Avatar({
  id,
  name,
  avatar,
  size = "md",
  shape = "square",
  className,
}: {
  id: string;
  name: string;
  avatar?: string | null;
  size?: keyof typeof SIZES;
  shape?: "square" | "circle";
  className?: string;
}) {
  const radiusClass = shape === "circle" ? "rounded-full" : "rounded-md";
  if (avatar && avatar.includes(":")) {
    const idx = avatar.indexOf(":");
    const emoji = avatar.slice(0, idx);
    const bg = avatar.slice(idx + 1);
    return (
      <span
        aria-hidden="true"
        style={{ backgroundColor: bg }}
        className={cn(
          "inline-flex shrink-0 select-none items-center justify-center border border-line/40 shadow-inner",
          radiusClass,
          SIZES[size],
          className,
        )}
      >
        <span className={cn("leading-none select-none", EMOJI_SIZES[size])}>{emoji}</span>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center font-bold",
        radiusClass,
        tone(id),
        SIZES[size],
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ people, max = 4 }: { people: { id: string; name: string; avatar?: string | null }[]; max?: number }) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <span className="flex -space-x-1.5">
      {shown.map((p) => (
        <Avatar key={p.id} id={p.id} name={p.name} avatar={p.avatar} size="sm" className="ring-2 ring-surface" />
      ))}
      {extra > 0 && (
        <span className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-canvas text-[11px] font-bold text-muted ring-2 ring-surface">
          +{extra}
        </span>
      )}
    </span>
  );
}
