import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { cn } from "../../lib/format";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Smooth hairline scroll progress indicator across the entire single-page site. */
export function ScrollProgressBar() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      setProgress(Math.min(1, Math.max(0, window.scrollY / max)));
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 bg-transparent">
      <div
        className="h-full origin-left bg-gradient-to-r from-saffron-400 via-owed-300 to-saffron-400 transition-transform duration-75"
        style={{ transform: `scaleX(${progress})` }}
      />
    </div>
  );
}

/** Viewport intersection reveal with gentle upward glide + opacity settle. */
export function RevealOnScroll({
  children,
  className,
  delayMs = 0,
  direction = "up",
}: {
  children: ReactNode;
  className?: string;
  delayMs?: number;
  direction?: "up" | "left" | "right" | "scale";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => prefersReducedMotion());

  useEffect(() => {
    if (visible) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -30px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  const hiddenTransform =
    direction === "left"
      ? "translate-x-5 opacity-0"
      : direction === "right"
        ? "-translate-x-5 opacity-0"
        : direction === "scale"
          ? "scale-[0.97] translate-y-3 opacity-0"
          : "translate-y-5 opacity-0";

  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${delayMs}ms` }}
      className={cn(
        "transition-all duration-700 ease-out will-change-transform",
        visible ? "translate-x-0 translate-y-0 scale-100 opacity-100" : hiddenTransform,
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Realistic typewriter cycle for dynamic expense use-case highlights. */
export function TypewriterCycle({ phrases, className }: { phrases: readonly string[]; className?: string }) {
  const [idx, setIdx] = useState(0);
  const [subLen, setSubLen] = useState(() => (prefersReducedMotion() ? (phrases[0]?.length ?? 0) : 0));
  const [deleting, setDeleting] = useState(false);

  const current = phrases[idx % phrases.length] ?? "";

  useEffect(() => {
    if (prefersReducedMotion()) {
      setSubLen(current.length);
      return;
    }
    if (!deleting && subLen < current.length) {
      const id = window.setTimeout(() => setSubLen((s) => s + 1), 36);
      return () => window.clearTimeout(id);
    }
    if (!deleting && subLen === current.length) {
      const id = window.setTimeout(() => setDeleting(true), 1750);
      return () => window.clearTimeout(id);
    }
    if (deleting && subLen > 0) {
      const id = window.setTimeout(() => setSubLen((s) => s - 1), 19);
      return () => window.clearTimeout(id);
    }
    setDeleting(false);
    setIdx((i) => (i + 1) % phrases.length);
  }, [current, deleting, phrases.length, subLen]);

  return (
    <span className={cn("inline-flex items-baseline", className)}>
      <span>{current.slice(0, subLen)}</span>
      <span
        aria-hidden="true"
        className="animate-caret ml-0.5 inline-block h-[0.9em] w-[3px] translate-y-0.5 rounded-full bg-saffron-400"
      />
    </span>
  );
}

/** Counts smoothly up to `target` when scrolled into view. */
export function AnimatedCounter({
  target,
  prefix = "",
  suffix = "",
  durationMs = 950,
}: {
  target: number;
  prefix?: string;
  suffix?: string;
  durationMs?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [value, setValue] = useState(() => (prefersReducedMotion() ? target : 0));
  const startedRef = useRef(false);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setValue(target);
      return;
    }
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setValue(target);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) || startedRef.current) return;
        startedRef.current = true;
        io.disconnect();
        const start = performance.now();
        const step = (now: number) => {
          const p = Math.min(1, (now - start) / durationMs);
          const eased = 1 - Math.pow(1 - p, 3);
          setValue(Math.round(target * eased));
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [durationMs, target]);

  return (
    <span ref={ref} className="num">
      {prefix}
      {value.toLocaleString("en-IN")}
      {suffix}
    </span>
  );
}

/** Tactile pointer-reactive border & subtle 3D architectural card surface. */
export function TiltSurface({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50, active: false });

  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    if (prefersReducedMotion()) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / Math.max(1, rect.width);
    const py = (e.clientY - rect.top) / Math.max(1, rect.height);
    setTilt({
      rx: Number(((0.5 - py) * 5).toFixed(2)),
      ry: Number(((px - 0.5) * 5).toFixed(2)),
      gx: Math.round(px * 100),
      gy: Math.round(py * 100),
      active: true,
    });
  };

  return (
    <div
      onMouseMove={onMove}
      onMouseLeave={() => setTilt({ rx: 0, ry: 0, gx: 50, gy: 50, active: false })}
      style={{
        transform: tilt.active
          ? `perspective(900px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateY(-2px)`
          : "perspective(900px) rotateX(0deg) rotateY(0deg) translateY(0px)",
      }}
      className={cn("relative overflow-hidden transition-transform duration-200 ease-out", className)}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: tilt.active ? 1 : 0,
          background: `radial-gradient(280px circle at ${tilt.gx}% ${tilt.gy}%, rgba(244, 169, 59, 0.12), transparent 65%)`,
        }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}

/** Architectural skeleton shimmer pulse shown briefly during simulated parsing / mode switches. */
export function ShimmerLoader({ label }: { label: string }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-canvas/70 px-3 py-2.5 text-xs font-semibold text-muted">
      <div className="animate-shimmer pointer-events-none absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-saffron-400/20 to-transparent" />
      <span className="relative z-10 inline-flex items-center gap-2">
        <span className="inline-block size-2 animate-ping rounded-full bg-saffron-400" />
        {label}
      </span>
    </div>
  );
}
