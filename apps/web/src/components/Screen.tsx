import {
  ArrowLeftIcon,
  CompassIcon,
  HouseIcon,
  PlusIcon,
  PulseIcon,
  SuitcaseRollingIcon,
  UserCircleIcon,
  type Icon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, useNavigate } from "react-router";
import { cn } from "../lib/format";
import { LanguageToggle } from "./LanguageToggle";
import { LogoMark } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";

const TABS: { to: string; key: "home" | "trips" | "explore" | "account"; icon: Icon }[] = [
  { to: "/", key: "home", icon: HouseIcon },
  { to: "/trips", key: "trips", icon: SuitcaseRollingIcon },
  { to: "/explore", key: "explore", icon: CompassIcon },
  { to: "/account", key: "account", icon: UserCircleIcon },
];

export function Screen({
  children,
  back,
  tabs = false,
  addExpenseFor,
  action,
}: {
  children: ReactNode;
  back?: string;
  tabs?: boolean;
  addExpenseFor?: string | true;
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line/80 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-lg items-center gap-2.5 px-4">
          {back ? (
            <button
              type="button"
              onClick={() => (history.length > 1 ? navigate(-1) : navigate(back))}
              aria-label={t("nav.back")}
              className="-ml-2 inline-flex size-9 items-center justify-center rounded-md text-ink transition hover:bg-surface"
            >
              <ArrowLeftIcon size={20} weight="bold" />
            </button>
          ) : (
            <LogoMark size={30} />
          )}
          <p className="flex-1 text-base font-extrabold tracking-tight text-ink">{t("app.name")}</p>
          {tabs && (
            <Link
              to="/activity"
              aria-label={t("nav.activity")}
              title={t("nav.activity")}
              className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-surface text-ink transition hover:border-ink/40"
            >
              <PulseIcon size={17} weight="bold" />
            </Link>
          )}
          <ThemeToggle />
          <LanguageToggle />
        </div>
      </header>

      <main className={cn("mx-auto max-w-lg px-4 pt-4", tabs ? "pb-44" : action ? "pb-28" : "pb-10")}>
        {children}
      </main>

      {addExpenseFor && (
        <div className={cn("pointer-events-none fixed inset-x-0 z-20", tabs ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]" : "bottom-6")}>
          <div className="mx-auto flex max-w-lg justify-end px-4">
            <Link
              to={addExpenseFor === true ? "/expense/new" : `/trips/${addExpenseFor}/expenses/new`}
              className="pointer-events-auto inline-flex h-11 items-center gap-2 rounded-md border border-ink bg-ink pl-2 pr-4 text-sm font-bold text-canvas shadow-float transition hover:opacity-95 active:scale-[0.98]"
            >
              <span className="inline-flex size-7 items-center justify-center rounded bg-saffron-400 text-zinc-950">
                <PlusIcon size={15} weight="bold" />
              </span>
              {t("expense.title")}
            </Link>
          </div>
        </div>
      )}

      {action && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-canvas/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
          <div className="mx-auto max-w-lg px-4 py-3">{action}</div>
        </div>
      )}

      {tabs && (
        <nav aria-label={t("nav.main")} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
          <ul className="mx-auto grid h-16 max-w-lg grid-cols-4">
            {TABS.map(({ to, key, icon: Glyph }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={to === "/"}
                  className={({ isActive }) =>
                    cn(
                      "relative flex h-full flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors",
                      isActive ? "text-ink" : "text-muted hover:text-ink",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && <span aria-hidden="true" className="absolute top-0 h-0.5 w-7 rounded-b bg-ink" />}
                      <Glyph size={22} weight={isActive ? "fill" : "regular"} />
                      <span className={cn(isActive && "font-bold")}>{t(`nav.${key}`)}</span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}

export function PrimaryButton({
  children,
  disabled,
  onClick,
  type = "button",
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-ink px-5 py-2.5 text-center text-sm font-bold text-canvas transition hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-line disabled:text-muted"
    >
      {children}
    </button>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2.5 mt-7 flex items-baseline justify-between px-1">
      <h2 className="text-xs font-bold uppercase tracking-wider text-muted">{children}</h2>
      {aside}
    </div>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("rounded-card border border-line bg-surface shadow-card", className)}>{children}</div>;
}
