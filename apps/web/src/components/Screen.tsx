import {
  ArrowLeftIcon,
  CompassIcon,
  HouseIcon,
  PlusIcon,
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
      <header className="sticky top-0 z-20 border-b border-line/70 bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-md items-center gap-3 px-4">
          {back ? (
            <button
              type="button"
              onClick={() => (history.length > 1 ? navigate(-1) : navigate(back))}
              aria-label={t("nav.back")}
              className="-ml-2 inline-flex size-10 items-center justify-center rounded-full text-ink hover:bg-line/60"
            >
              <ArrowLeftIcon size={22} weight="bold" />
            </button>
          ) : (
            <LogoMark size={32} />
          )}
          <p className="flex-1 text-lg font-extrabold tracking-tight text-brand-900">{t("app.name")}</p>
          <ThemeToggle />
          <LanguageToggle />
        </div>
      </header>

      <main className={cn("mx-auto max-w-md px-4 pt-4", tabs ? "pb-44" : action ? "pb-28" : "pb-10")}>
        {children}
      </main>

      {addExpenseFor && (
        <div className={cn("pointer-events-none fixed inset-x-0 z-20", tabs ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]" : "bottom-6")}>
          <div className="mx-auto flex max-w-md justify-end px-4">
            <Link
              to={addExpenseFor === true ? "/expense/new" : `/trips/${addExpenseFor}/expenses/new`}
              className="pointer-events-auto inline-flex h-14 items-center gap-2 rounded-full bg-brand-800 pl-5 pr-6 font-bold text-white shadow-float transition-transform hover:bg-brand-700 active:scale-[0.97]"
            >
              <PlusIcon size={20} weight="bold" />
              {t("expense.title")}
            </Link>
          </div>
        </div>
      )}

      {action && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-canvas/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
          <div className="mx-auto max-w-md px-4 py-3">{action}</div>
        </div>
      )}

      {tabs && (
        <nav aria-label={t("nav.main")} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
          <ul className="mx-auto grid h-16 max-w-md grid-cols-4">
            {TABS.map(({ to, key, icon: Glyph }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={to === "/"}
                  className={({ isActive }) =>
                    cn(
                      "flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors",
                      isActive ? "text-brand-800" : "text-muted hover:text-ink",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Glyph size={24} weight={isActive ? "fill" : "regular"} />
                      {t(`nav.${key}`)}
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
      className="inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-brand-800 px-5 py-2 text-center font-bold text-white transition hover:bg-brand-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-brand-200 disabled:text-white"
    >
      {children}
    </button>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 mt-7 flex items-baseline justify-between px-1">
      <h2 className="text-sm font-bold uppercase tracking-wide text-muted">{children}</h2>
      {aside}
    </div>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("rounded-card border border-line bg-surface shadow-card", className)}>{children}</div>;
}
