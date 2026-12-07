import {
  CameraIcon,
  CoffeeIcon,
  CompassIcon,
  DiceFiveIcon,
  FileTextIcon,
  HandCoinsIcon,
  LightningIcon,
  PiggyBankIcon,
  ReceiptIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { QuickTabSheet } from "./QuickTabSheet";
import { BillRouletteSheet, OneLineEntrySheet } from "./FinalSpecModals";
import { Sheet } from "./feedback";

export function QuickAddSheet({
  open,
  onClose,
  tripId,
}: {
  open: boolean;
  onClose: () => void;
  tripId?: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [chaiOpen, setChaiOpen] = useState(false);
  const [oneLineOpen, setOneLineOpen] = useState(false);
  const [rouletteOpen, setRouletteOpen] = useState(false);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  const tripBase = tripId ? `${pathname.startsWith("/direct/") ? "/direct" : "/trips"}/${tripId}/expenses/new` : "/expense/new?tab=friend";
  const expenseTarget = tripBase;
  const scanTarget = tripId ? `${tripBase}?scan=1` : "/expense/new?tab=friend&scan=1";
  const pasteTarget = tripId ? `${tripBase}?paste=1` : "/expense/new?tab=friend&paste=1";

  const primaryActions = [
    {
      key: "chaiTab",
      icon: CoffeeIcon,
      title: t("quickAdd.chaiTab"),
      sub: t("quickAdd.chaiTabSub"),
      onClick: () => {
        onClose();
        setChaiOpen(true);
      },
      accent: true,
    },
    {
      key: "expense",
      icon: ReceiptIcon,
      title: t("quickAdd.expense"),
      sub: t("quickAdd.expenseSub"),
      onClick: () => go(expenseTarget),
      accent: false,
    },
    {
      key: "scan",
      icon: CameraIcon,
      title: t("quickAdd.scan"),
      sub: t("quickAdd.scanSub"),
      onClick: () => go(scanTarget),
      accent: false,
    },
    {
      key: "udhaar",
      icon: HandCoinsIcon,
      title: t("quickAdd.udhaar"),
      sub: t("quickAdd.udhaarSub"),
      onClick: () => go("/loans/new"),
      accent: false,
    },
  ];

  const utilityActions = [
    {
      key: "oneLine",
      icon: LightningIcon,
      title: t("finalSpec.quickAdd.oneLineLabel"),
      onClick: () => {
        onClose();
        setOneLineOpen(true);
      },
    },
    {
      key: "paste",
      icon: FileTextIcon,
      title: t("quickAdd.paste"),
      onClick: () => go(pasteTarget),
    },
    {
      key: "collection",
      icon: PiggyBankIcon,
      title: t("finalSpec.collections.title"),
      onClick: () => go("/collections"),
    },
    {
      key: "roulette",
      icon: DiceFiveIcon,
      title: t("finalSpec.quickAdd.rouletteTitle"),
      onClick: () => {
        onClose();
        setRouletteOpen(true);
      },
    },
  ];

  return (
    <>
      <Sheet open={open} onClose={onClose} label={t("quickAdd.title")}>
        <h2 className="mb-3 px-1 text-lg font-extrabold tracking-tight text-ink">{t("quickAdd.title")}</h2>

        <div className="grid grid-cols-2 gap-2.5">
          {primaryActions.map(({ key, icon: Glyph, title, sub, onClick, accent }) => (
            <button
              key={key}
              type="button"
              onClick={onClick}
              className="flex flex-col items-start gap-2 rounded-card border border-line bg-canvas p-3.5 text-left transition hover:border-ink/50 active:scale-[0.98]"
            >
              <span
                className={
                  accent
                    ? "inline-flex size-9 items-center justify-center rounded-md bg-saffron-400 text-zinc-950"
                    : "inline-flex size-9 items-center justify-center rounded-md border border-line bg-surface text-ink"
                }
              >
                <Glyph size={18} weight="bold" />
              </span>
              <span className="min-w-0 w-full">
                <span className="block truncate text-sm font-bold text-ink">{title}</span>
                <span className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted">{sub}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3">
          {utilityActions.map(({ key, icon: Glyph, title, onClick }) => (
            <button
              key={key}
              type="button"
              onClick={onClick}
              className="flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2.5 text-left text-xs font-bold text-ink transition hover:border-ink/40"
            >
              <Glyph size={15} weight="duotone" className="shrink-0 text-saffron-400" />
              <span className="truncate">{title}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => go("/explore")}
          className="mt-2.5 flex w-full items-center justify-between rounded-md border border-line bg-canvas px-3.5 py-2.5 text-left transition hover:border-ink/40"
        >
          <span className="flex items-center gap-2 text-xs font-bold text-ink">
            <CompassIcon size={16} weight="duotone" className="text-saffron-400" />
            {t("quickAdd.explore")}
          </span>
          <span className="truncate pl-2 text-[11px] text-muted">{t("quickAdd.exploreSub")}</span>
        </button>
      </Sheet>

      <QuickTabSheet open={chaiOpen} onClose={() => setChaiOpen(false)} source="sheet" />
      <OneLineEntrySheet open={oneLineOpen} onClose={() => setOneLineOpen(false)} tripId={tripId} />
      <BillRouletteSheet open={rouletteOpen} onClose={() => setRouletteOpen(false)} tripId={tripId} />
    </>
  );
}
