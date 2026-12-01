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
  trip: "border border-line bg-canvas text-ink",
  home: "border border-line bg-canvas text-saffron-700",
  couple: "border border-line bg-canvas text-owe-600",
  other: "border border-line bg-canvas text-owed-700",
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
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center rounded-md", GROUP_TONES[type], size === "lg" ? "size-14" : "size-11")}>
      <Glyph size={size === "lg" ? 26 : 20} weight="duotone" />
    </span>
  );
}

export function CategoryIcon({ category, size = "md" }: { category: Category; size?: "md" | "lg" }) {
  const Glyph = CATEGORY_ICONS[category];
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink", size === "lg" ? "size-14" : "size-10")}>
      <Glyph size={size === "lg" ? 26 : 19} weight="duotone" />
    </span>
  );
}
