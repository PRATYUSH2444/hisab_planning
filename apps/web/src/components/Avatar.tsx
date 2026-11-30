import { cn, initials } from "../lib/format";

const TONES = [
  "bg-brand-100 text-brand-800",
  "bg-saffron-100 text-saffron-700",
  "bg-owed-50 text-owed-700",
  "bg-owe-50 text-owe-600",
  "bg-[#ece6f6] text-[#553585] dark:bg-[#34244a] dark:text-[#c4a9eb]",
  "bg-[#e4edf4] text-[#2a5170] dark:bg-[#1a3449] dark:text-[#9bc2e3]",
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
  lg: "size-14 text-lg",
  xl: "size-20 text-2xl",
};

const EMOJI_SIZES = {
  xs: "text-xs",
  sm: "text-base",
  md: "text-xl",
  lg: "text-3xl",
  xl: "text-4xl",
};

export function Avatar({
  id,
  name,
  avatar,
  size = "md",
  className,
}: {
  id: string;
  name: string;
  avatar?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  if (avatar && avatar.includes(":")) {
    const idx = avatar.indexOf(":");
    const emoji = avatar.slice(0, idx);
    const bg = avatar.slice(idx + 1);
    return (
      <span
        aria-hidden="true"
        style={{ backgroundColor: bg }}
        className={cn("inline-flex shrink-0 select-none items-center justify-center rounded-full shadow-inner", SIZES[size], className)}
      >
        <span className={cn("leading-none select-none", EMOJI_SIZES[size])}>{emoji}</span>
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold", tone(id), SIZES[size], className)}>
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
        <span className="inline-flex size-8 items-center justify-center rounded-full bg-line text-[11px] font-bold text-muted ring-2 ring-surface">
          +{extra}
        </span>
      )}
    </span>
  );
}
