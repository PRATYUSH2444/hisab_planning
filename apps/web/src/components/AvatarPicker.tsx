import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Avatar } from "./Avatar";
import { Sheet } from "./feedback";
import { PrimaryButton } from "./Screen";

export const AVATAR_CATEGORIES = {
  animals: ["🦊", "🐼", "🐨", "🦁", "🐯", "🐸", "🐙", "🦄", "🐢", "🦉", "🐧", "🐬"],
  food: ["🍕", "🍔", "🌮", "🍣", "🍩", "🍦", "🥑", "🍓", "☕", "🧋", "🧁", "🍜"],
  sports: ["✈️", "⛺", "🏄", "🚴", "⚽", "🎸", "🎮", "🎨", "🎧", "🧗", "🏖️", "🏔️"],
  space: ["🚀", "🪐", "🌟", "🌙", "🛸", "🔥", "💎", "⚡", "🌈", "👑", "🍀", "🌻"],
} as const;

export type AvatarCategory = keyof typeof AVATAR_CATEGORIES;
export const AVATAR_COLORS = ["#4c1d95", "#065f46", "#881337", "#1e3a8a", "#78350f", "#334155", "#9a3412", "#0f766e"];

export function AvatarPicker({
  open,
  currentAvatar,
  userName,
  onClose,
  onSave,
  isPending,
}: {
  open: boolean;
  currentAvatar?: string | null;
  userName: string;
  onClose: () => void;
  onSave: (avatar: string) => void;
  isPending?: boolean;
}) {
  const { t } = useTranslation();
  const [initEmoji, initColor] = currentAvatar && currentAvatar.includes(":") ? currentAvatar.split(":") : ["🦊", AVATAR_COLORS[0]!];
  const [selectedEmoji, setSelectedEmoji] = useState(initEmoji || "🦊");
  const [selectedColor, setSelectedColor] = useState(initColor || AVATAR_COLORS[0]!);
  const [category, setCategory] = useState<AvatarCategory>("animals");
  const previewAvatar = `${selectedEmoji}:${selectedColor}`;

  return (
    <Sheet open={open} onClose={onClose} label={t("avatar.chooseTitle")}>
      <div className="space-y-5">
        <div className="flex items-center gap-4 border-b border-line pb-4">
          <Avatar id="preview" name={userName} avatar={previewAvatar} size="xl" className="shadow-md" />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-extrabold tracking-tight text-ink">{t("avatar.chooseTitle")}</h2>
            <p className="text-xs text-muted">{t("avatar.chooseSubtitle")}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {(Object.keys(AVATAR_CATEGORIES) as AvatarCategory[]).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                category === cat ? "bg-brand-800 text-white" : "border border-line bg-surface text-muted hover:text-ink"
              }`}
            >
              {t(`avatar.${cat}`)}
            </button>
          ))}
        </div>
        <div className="grid max-h-52 grid-cols-6 gap-2 overflow-y-auto rounded-2xl border border-line bg-canvas/40 p-3">
          {AVATAR_CATEGORIES[category].map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => setSelectedEmoji(emoji)}
              className={`flex aspect-square items-center justify-center rounded-xl text-2xl transition hover:scale-110 ${
                selectedEmoji === emoji ? "bg-brand-100 ring-2 ring-brand-600" : "hover:bg-surface/80"
              }`}
            >
              {emoji}
            </button>
          ))}
        </div>
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted">{t("avatar.background")}</p>
          <div className="grid grid-cols-8 place-items-center gap-2 py-2">
            {AVATAR_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setSelectedColor(color)}
                style={{ backgroundColor: color }}
                className={`size-8 rounded-full transition ${selectedColor === color ? "scale-110 ring-2 ring-brand-700 ring-offset-2 ring-offset-canvas" : ""}`}
                aria-label={color}
              />
            ))}
          </div>
        </div>
        <PrimaryButton onClick={() => onSave(previewAvatar)} disabled={isPending}>
          {t("avatar.save")}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}
