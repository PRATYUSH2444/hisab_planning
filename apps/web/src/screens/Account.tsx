import { useSignOut, useUpdateMe, useUser } from "@hisab/api-client";
import { CaretRightIcon, CheckIcon, PencilSimpleIcon, PulseIcon, SignOutIcon, XIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Avatar } from "../components/Avatar";
import { AvatarPicker } from "../components/AvatarPicker";
import { Field, Segmented, Switch, inputClass } from "../components/controls";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { ErrorNote } from "../components/feedback";
import { Card, Screen, SectionTitle } from "../components/Screen";
import { useTheme } from "../lib/theme";

const NOTIFICATIONS = [
  { key: "group", field: "notifyGroup" },
  { key: "expense", field: "notifyExpense" },
  { key: "payment", field: "notifyPayment" },
] as const;

export function Account() {
  const { t } = useTranslation();
  const me = useUser();
  const { preference, setTheme } = useTheme();
  const update = useUpdateMe();
  const signOut = useSignOut();
  const [isEditingName, setIsEditingName] = useState(false);
  const [name, setName] = useState(me.name);
  const [upiId, setUpiId] = useState(me.upiId ?? "");
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);

  const saveName = () => {
    const next = name.trim();
    if (next && next !== me.name) update.mutate({ name: next }, { onSuccess: () => setIsEditingName(false) });
    else setIsEditingName(false);
  };

  return (
    <Screen tabs>
      <h1 className="mb-4 px-1 text-2xl font-extrabold tracking-tight">{t("account.title")}</h1>

      <Card className="flex items-center gap-4 p-4">
        <button type="button" onClick={() => setAvatarPickerOpen(true)} className="group relative shrink-0 rounded-full" title={t("avatar.change")}>
          <Avatar id={me.id} name={me.name} avatar={me.avatar} size="lg" />
          <span className="absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded-full border-2 border-surface bg-brand-800 text-white">
            <PencilSimpleIcon size={10} weight="bold" />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          {isEditingName ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveName();
              }}
              className="flex items-center gap-1.5"
            >
              <input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 rounded-xl border border-brand-500 bg-surface px-3 py-1.5 text-base font-bold" autoFocus />
              <button type="submit" className="inline-flex size-8 items-center justify-center rounded-full bg-brand-800 text-white">
                <CheckIcon size={16} weight="bold" />
              </button>
              <button type="button" onClick={() => setIsEditingName(false)} className="inline-flex size-8 items-center justify-center rounded-full text-muted">
                <XIcon size={16} weight="bold" />
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-2">
              <p className="truncate text-lg font-bold">{me.name}</p>
              <button type="button" onClick={() => setIsEditingName(true)} className="inline-flex size-7 items-center justify-center rounded-full text-muted hover:text-ink">
                <PencilSimpleIcon size={14} />
              </button>
            </div>
          )}
          <p className="truncate text-xs text-muted">{me.email}</p>
        </div>
      </Card>
      <div className="mt-3 empty:hidden">
        <ErrorNote error={update.error ?? signOut.error} />
      </div>

      <Card className="mt-4 overflow-hidden">
        <Link to="/activity" className="flex items-center justify-between px-4 py-3.5 hover:bg-canvas/60">
          <span className="flex items-center gap-2.5 font-semibold">
            <PulseIcon size={20} weight="duotone" className="text-brand-800" />
            {t("activity.title")}
          </span>
          <CaretRightIcon size={16} className="text-muted" />
        </Link>
      </Card>

      <SectionTitle>{t("account.upiId")}</SectionTitle>
      <Card className="p-4">
        <Field label={t("account.upiId")} htmlFor="upi">
          <div className="flex gap-2">
            <input id="upi" value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder={t("account.upiPlaceholder")} className={inputClass} />
            <button
              type="button"
              onClick={() => update.mutate({ upiId: upiId.trim() || null })}
              className="shrink-0 rounded-xl bg-brand-800 px-4 font-bold text-white hover:bg-brand-700"
            >
              {t("common.save")}
            </button>
          </div>
        </Field>
      </Card>

      <SectionTitle>{t("account.currency")}</SectionTitle>
      <Card className="overflow-hidden">
        <CurrencyPicker value={me.currency} onChange={(currency) => update.mutate({ currency })} variant="row" label={t("account.currency")} />
      </Card>

      <SectionTitle>{t("account.theme")}</SectionTitle>
      <Card className="p-2">
        <Segmented
          label={t("account.theme")}
          value={preference}
          onChange={setTheme}
          options={[
            { value: "light", label: t("theme.light") },
            { value: "dark", label: t("theme.dark") },
            { value: "system", label: t("theme.system") },
          ]}
        />
      </Card>

      <SectionTitle>{t("account.notifications")}</SectionTitle>
      <Card className="divide-y divide-line">
        {NOTIFICATIONS.map(({ key, field }) => (
          <div key={key} className="flex items-center justify-between gap-4 px-4 py-3.5">
            <span className="font-medium">{t(`account.notif.${key}`)}</span>
            <Switch checked={me[field]} onChange={(v) => update.mutate({ [field]: v })} label={t(`account.notif.${key}`)} />
          </div>
        ))}
      </Card>

      <button
        type="button"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate()}
        className="mt-7 flex w-full items-center justify-center gap-2 rounded-2xl border border-line bg-surface py-3.5 font-bold text-owe-600 hover:bg-owe-50"
      >
        <SignOutIcon size={20} weight="bold" />
        {t("account.signOut")}
      </button>

      <AvatarPicker
        open={avatarPickerOpen}
        currentAvatar={me.avatar}
        userName={me.name}
        onClose={() => setAvatarPickerOpen(false)}
        onSave={(avatar) => update.mutate({ avatar }, { onSuccess: () => setAvatarPickerOpen(false) })}
        isPending={update.isPending}
      />
    </Screen>
  );
}
