import type { Category, GroupType } from "@hisab/contracts";
import {
  AirplaneTiltIcon,
  BedIcon,
  FilmSlateIcon,
  ForkKnifeIcon,
  GasPumpIcon,
  HeartIcon,
  HouseIcon,
  LightningIcon,
  ReceiptIcon,
  ShoppingBagIcon,
  ShoppingCartIcon,
  UsersThreeIcon,
  type Icon,
} from "@phosphor-icons/react";
import { cn } from "../lib/format";

export const GROUP_ICONS: Record<GroupType, Icon> = {
  trip: AirplaneTiltIcon,
  home: HouseIcon,
  couple: HeartIcon,
  other: UsersThreeIcon,
};

const GROUP_TONES: Record<GroupType, string> = {
  trip: "bg-brand-100 text-brand-700",
  home: "bg-saffron-100 text-saffron-700",
  couple: "bg-owe-50 text-owe-600",
  other: "bg-owed-50 text-owed-700",
};

export const CATEGORY_ICONS: Record<Category, Icon> = {
  general: ReceiptIcon,
  food: ForkKnifeIcon,
  groceries: ShoppingCartIcon,
  travel: AirplaneTiltIcon,
  stay: BedIcon,
  rent: HouseIcon,
  utilities: LightningIcon,
  shopping: ShoppingBagIcon,
  entertainment: FilmSlateIcon,
  fuel: GasPumpIcon,
};

export function GroupIcon({ type, size = "md" }: { type: GroupType; size?: "md" | "lg" }) {
  const Glyph = GROUP_ICONS[type];
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center", GROUP_TONES[type], size === "lg" ? "size-14 rounded-2xl" : "size-11 rounded-xl")}>
      <Glyph size={size === "lg" ? 28 : 22} weight="duotone" />
    </span>
  );
}

export function CategoryIcon({ category, size = "md" }: { category: Category; size?: "md" | "lg" }) {
  const Glyph = CATEGORY_ICONS[category];
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-brand-700 dark:bg-surface dark:text-brand-300", size === "lg" ? "size-14 rounded-2xl" : "size-10 rounded-xl")}>
      <Glyph size={size === "lg" ? 28 : 20} weight="duotone" />
    </span>
  );
}
