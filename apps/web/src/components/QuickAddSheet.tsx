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
import { useNavigate } from "react-router";
import { ChaiTabSheet } from "./ChaiTabSheet";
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
  const [chaiOpen, setChaiOpen] = useState(false);
  const [oneLineOpen, setOneLineOpen] = useState(false);
  const [rouletteOpen, setRouletteOpen] = useState(false);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  const expenseTarget = tripId ? `/trips/${tripId}/expenses/new` : "/expense/new";
  const scanTarget = tripId ? `/trips/${tripId}/expenses/new?scan=1` : "/expense/new?scan=1";
  const pasteTarget = tripId ? `/trips/${tripId}/expenses/new?paste=1` : "/expense/new?paste=1";

  const actions = [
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
      key: "oneLine",
      icon: LightningIcon,
      title: t("finalSpec.quickAdd.oneLineLabel"),
      sub: t("finalSpec.quickAdd.oneLineHint"),
      onClick: () => {
        onClose();
        setOneLineOpen(true);
      },
      accent: false,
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
      key: "udhaar",
      icon: HandCoinsIcon,
      title: t("quickAdd.udhaar"),
      sub: t("quickAdd.udhaarSub"),
      onClick: () => go("/loans/new"),
      accent: false,
    },
    {
      key: "collection",
      icon: PiggyBankIcon,
      title: t("finalSpec.collections.title"),
      sub: t("finalSpec.collections.subtitle"),
      onClick: () => go("/collections"),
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
      key: "paste",
      icon: FileTextIcon,
      title: t("quickAdd.paste"),
      sub: t("quickAdd.pasteSub"),
      onClick: () => go(pasteTarget),
      accent: false,
    },
    {
      key: "roulette",
      icon: DiceFiveIcon,
      title: t("finalSpec.quickAdd.rouletteTitle"),
      sub: t("finalSpec.quickAdd.rouletteSub"),
      onClick: () => {
        onClose();
        setRouletteOpen(true);
      },
      accent: false,
    },
    {
      key: "explore",
      icon: CompassIcon,
      title: t("quickAdd.explore"),
      sub: t("quickAdd.exploreSub"),
      onClick: () => go("/explore"),
      accent: false,
    },
  ];

  return (
    <>
      <Sheet open={open} onClose={onClose} label={t("quickAdd.title")}>
        <h2 className="mb-3 px-1 text-lg font-extrabold tracking-tight text-ink">{t("quickAdd.title")}</h2>
        <div className="space-y-2">
          {actions.map(({ key, icon: Glyph, title, sub, onClick, accent }) => (
            <button
              key={key}
              type="button"
              onClick={onClick}
              className="flex w-full items-center gap-3.5 rounded-card border border-line bg-canvas p-3.5 text-left transition hover:border-ink/50 active:scale-[0.99]"
            >
              <span
                className={
                  accent
                    ? "inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-saffron-400 text-zinc-950"
                    : "inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-ink"
                }
              >
                <Glyph size={20} weight="bold" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-ink">{title}</span>
                <span className="block truncate text-xs text-muted">{sub}</span>
              </span>
            </button>
          ))}
        </div>
      </Sheet>

      <ChaiTabSheet open={chaiOpen} onClose={() => setChaiOpen(false)} />
      <OneLineEntrySheet open={oneLineOpen} onClose={() => setOneLineOpen(false)} tripId={tripId} />
      <BillRouletteSheet open={rouletteOpen} onClose={() => setRouletteOpen(false)} />
    </>
  );
}
