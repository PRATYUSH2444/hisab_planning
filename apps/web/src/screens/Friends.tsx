import {
  useAcceptFriendRequest,
  useCancelFriendRequest,
  useContacts,
  useCreateContact,
  useDeclineFriendRequest,
  useDeleteContact,
  useFriendLedgers,
  useFriendRequests,
  useLoans,
  useResendFriendRequest,
  useUpdateContact,
} from "@hisab/api-client";
import { buildWhatsAppUrl, formatMoney } from "@hisab/core";
import {
  CaretRightIcon,
  CheckCircleIcon,
  CheckIcon,
  CoffeeIcon,
  CopyIcon,
  DotsThreeIcon,
  HandCoinsIcon,
  LinkSimpleIcon,
  MagnifyingGlassIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  UserPlusIcon,
  WhatsappLogoIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { Avatar } from "../components/Avatar";
import { Button, Field, IconButton, inputClass } from "../components/controls";
import { EmptyState, ErrorNote, LoadError, Loading, OverflowMenu, Sheet, showSnackbar } from "../components/feedback";
import { QuickTabSheet } from "../components/QuickTabSheet";
import { Card, PrimaryButton, Screen, SectionTitle } from "../components/Screen";
import { cn, firstName } from "../lib/format";

type FilterKind = "all" | "owed" | "owe" | "udhaar";

interface InviteOutcome {
  name: string;
  email: string | null;
  phone: string | null;
  inviteUrl: string;
  emailSent: boolean;
  connectionStatus?: string;
}

export function Friends() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const friends = useFriendLedgers();
  const friendRequests = useFriendRequests();
  const loans = useLoans();
  const contacts = useContacts();
  const createContact = useCreateContact();
  const updateContact = useUpdateContact();
  const deleteContact = useDeleteContact();
  const acceptRequest = useAcceptFriendRequest();
  const declineRequest = useDeclineFriendRequest();
  const cancelRequest = useCancelFriendRequest();
  const resendRequest = useResendFriendRequest();

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [chaiOpen, setChaiOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [addFriendOpen, setAddFriendOpen] = useState(false);
  const [showAllLoans, setShowAllLoans] = useState(false);
  const [editContactId, setEditContactId] = useState<string | null>(null);
  const [fName, setFName] = useState("");
  const [fEmail, setFEmail] = useState("");
  const [fPhone, setFPhone] = useState("");
  const [fMessage, setFMessage] = useState("");
  const [inviteOutcome, setInviteOutcome] = useState<InviteOutcome | null>(null);

  useEffect(() => {
    if (searchParams.get("add") === "1") {
      setAddFriendOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const incomingPending = useMemo(
    () => (friendRequests.data?.incoming ?? []).filter((r) => r.status === "pending"),
    [friendRequests.data],
  );

  const filteredLoans = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = loans.data ?? [];
    if (!q) return list;
    return list.filter((l) => {
      const other = l.viewerRole === "lender" ? l.borrowerName : l.lenderName;
      return other.toLowerCase().includes(q) || (l.note ?? "").toLowerCase().includes(q);
    });
  }, [loans.data, query]);

  const filtered = useMemo(() => {
    const list = friends.data ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((f) => {
      if (q && !f.name.toLowerCase().includes(q) && !(f.email ?? "").toLowerCase().includes(q)) {
        return false;
      }
      const vals = Object.values(f.nets);
      if (filter === "owed") return vals.some((v) => v > 0);
      if (filter === "owe") return vals.some((v) => v < 0);
      if (filter === "udhaar") return f.confirmedLoanCount > 0 || f.unconfirmedLoanCount > 0;
      return true;
    });
  }, [friends.data, query, filter]);

  const unconfirmedLoans = useMemo(
    () => (loans.data ?? []).filter((l) => !l.confirmedByCounterparty && l.status === "pending_confirm"),
    [loans.data],
  );

  const toFullUrl = (pathOrUrl: string) =>
    pathOrUrl.startsWith("http")
      ? pathOrUrl
      : typeof window !== "undefined"
        ? `${window.location.origin}${pathOrUrl}`
        : pathOrUrl;

  const copyInviteUrl = (pathOrUrl: string) => {
    const full = toFullUrl(pathOrUrl);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(full);
      showSnackbar({ message: t("finalSpec.friendsExtra.copiedInviteToast") });
    }
  };

  const resetAddFriendSheet = () => {
    setAddFriendOpen(false);
    setEditContactId(null);
    setInviteOutcome(null);
    setFName("");
    setFEmail("");
    setFPhone("");
    setFMessage("");
  };

  return (
    <Screen tabs addExpenseFor>
      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">{t("friends.title")}</h1>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setInviteOutcome(null);
              setEditContactId(null);
              setAddFriendOpen(true);
            }}
            className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-[14px] border border-line bg-surface px-3 text-xs font-bold text-ink transition hover:border-ink/40"
          >
            <UserPlusIcon size={16} weight="bold" className="text-saffron-700" />
            <span className="hidden sm:inline">{t("finalSpec.friendsExtra.addFriend")}</span>
            <span className="sm:hidden">{t("finalSpec.quickAdd.addBtn")}</span>
          </button>
          <Link
            to="/loans/new"
            className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-[14px] bg-ink px-3.5 text-xs font-bold text-canvas transition hover:opacity-90"
          >
            <PlusIcon size={16} weight="bold" />
            <span>{t("friends.newUdhaar")}</span>
          </Link>
          <IconButton
            ariaLabel={t("friendsDetail.moreActions")}
            variant="secondary"
            onClick={() => setMoreOpen(true)}
          >
            <DotsThreeIcon size={20} weight="bold" />
          </IconButton>
        </div>
      </div>

      {/* Incoming Friend Requests ("Ping & Pong" Mutual Approval) */}
      {incomingPending.length > 0 && (
        <div className="mb-4 space-y-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-saffron-700">
              <span className="size-2 rounded-full bg-saffron-400" />
              {t("finalSpec.friendsExtra.requestsTitle")} ({incomingPending.length})
            </h2>
          </div>
          <Card className="divide-y divide-line overflow-hidden border-saffron-400/50">
            {incomingPending.map((req) => (
              <div key={req.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
                <Avatar id={req.otherUserId ?? req.id} name={req.otherName} avatar={req.otherAvatar} size="md" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-ink">{req.otherName}</p>
                  <p className="truncate text-xs text-muted">
                    {req.message ? `“${req.message}”` : req.otherEmail || t("finalSpec.friendsExtra.incomingRequestHint", { name: req.otherName })}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={declineRequest.isPending}
                    onClick={() =>
                      declineRequest.mutate(req.id, {
                        onSuccess: () => showSnackbar({ message: t("finalSpec.friendsExtra.declinedToast") }),
                      })
                    }
                    className="rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-muted transition hover:text-owe-600"
                  >
                    {t("finalSpec.friendsExtra.declineBtn")}
                  </button>
                  <button
                    type="button"
                    disabled={acceptRequest.isPending}
                    onClick={() =>
                      acceptRequest.mutate(req.id, {
                        onSuccess: () =>
                          showSnackbar({
                            message: t("finalSpec.friendsExtra.connectedToast", { name: req.otherName }),
                          }),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-ink px-3.5 py-1.5 text-xs font-bold text-canvas transition hover:opacity-90"
                  >
                    <CheckIcon size={13} weight="bold" />
                    {t("finalSpec.friendsExtra.acceptBtn")}
                  </button>
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* Search & Filter */}
      <div className="space-y-2.5">
        <div className="relative">
          <MagnifyingGlassIcon size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("friends.search")}
            className={cn(inputClass, "pl-9")}
          />
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {(["all", "owed", "owe", "udhaar"] as FilterKind[]).map((fk) => (
            <button
              key={fk}
              type="button"
              onClick={() => setFilter(fk)}
              className={cn(
                "shrink-0 rounded-md px-3 py-1.5 text-xs font-bold transition",
                filter === fk ? "bg-ink text-canvas" : "border border-line bg-surface text-muted hover:text-ink",
              )}
            >
              {t(`friends.filters.${fk}`)}
            </button>
          ))}
        </div>
      </div>

      {friends.isPending && !friends.data && <Loading />}
      {friends.isError && !friends.data && <LoadError error={friends.error} onRetry={() => void friends.refetch()} />}

      {friends.data && filtered.length === 0 && incomingPending.length === 0 && (
        <EmptyState
          title={t("friends.title")}
          text={t("friends.empty")}
          action={
            <button
              type="button"
              onClick={() => setAddFriendOpen(true)}
              className="inline-flex h-11 items-center gap-2 rounded-md bg-ink px-5 text-sm font-bold text-canvas"
            >
              <UserPlusIcon size={17} weight="bold" />
              {t("finalSpec.friendsExtra.addFriend")}
            </button>
          }
        />
      )}

      {filtered.length > 0 && (
        <Card className="mt-4 divide-y divide-line overflow-hidden">
          {filtered.map((f) => {
            const entries = Object.entries(f.nets);
            return (
              <Link
                key={f.friendKey}
                to={`/friends/${encodeURIComponent(f.friendKey)}`}
                className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-canvas/70"
              >
                <Avatar id={f.userId || f.friendKey} name={f.name} avatar={f.avatar} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate font-bold text-ink">{f.name}</p>
                    {f.connectionStatus === "pending_outgoing" && (
                      <span className="shrink-0 rounded border border-saffron-400/50 bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold text-saffron-700">
                        {t("finalSpec.friendsExtra.pendingBadge")}
                      </span>
                    )}
                    {f.pendingClaimsCount > 0 && (
                      <span className="shrink-0 rounded bg-saffron-400 px-1.5 py-0.5 text-[10px] font-extrabold text-zinc-950">
                        {f.pendingClaimsCount} claim
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    {f.connectionStatus === "pending_outgoing" && (
                      <span>{t("finalSpec.friendsExtra.waitingApproveHint", { name: firstName(f.name) })}</span>
                    )}
                    {f.groupCount > 0 && <span>{f.groupCount} {t("friends.groupLabel")}</span>}
                    {f.confirmedLoanCount > 0 && <span>· {f.confirmedLoanCount} {t("friends.udhaarLabel")}</span>}
                    {f.unconfirmedLoanCount > 0 && (
                      <span className="rounded border border-saffron-400/50 bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold text-saffron-700">
                        {t("friends.unconfirmedTag", { count: f.unconfirmedLoanCount })}
                      </span>
                    )}
                    {f.connectionStatus === "connected" && f.groupCount === 0 && f.confirmedLoanCount === 0 && f.unconfirmedLoanCount === 0 && (
                      <span className="text-owed-700">{t("finalSpec.friendsExtra.connectedBadge")}</span>
                    )}
                  </p>
                </div>
                <div className="text-right">
                  {entries.length === 0 ? (
                    <span className="text-xs font-semibold text-muted">{t("friends.settled")}</span>
                  ) : (
                    entries.map(([cur, val]) => (
                      <div key={cur}>
                        <span className={cn("block text-[10px] font-bold uppercase", val > 0 ? "text-owed-700" : "text-owe-600")}>
                          {val > 0 ? t("friends.owesYou") : t("friends.youOwe")}
                        </span>
                        <span className={cn("num text-sm font-extrabold", val > 0 ? "text-owed-700" : "text-owe-600")}>
                          {formatMoney(Math.abs(val), cur, i18n.language)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
                <CaretRightIcon size={16} className="shrink-0 text-muted" />
              </Link>
            );
          })}
        </Card>
      )}

      {/* Quick Udhaar Book section */}
      {filteredLoans.length > 0 && (
        <section>
          <SectionTitle aside={<Link to="/loans/new" className="text-xs font-bold text-ink underline">{t("friends.newUdhaar")}</Link>}>
            {t("udhaar.title")}
          </SectionTitle>
          <Card className="divide-y divide-line overflow-hidden">
            {(showAllLoans ? filteredLoans : filteredLoans.slice(0, 6)).map((l) => {
              const other = l.viewerRole === "lender" ? l.borrowerName : l.lenderName;
              const isLent = l.viewerRole === "lender";
              return (
                <Link key={l.id} to={`/loans/${l.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-canvas/70">
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
                    <HandCoinsIcon size={18} weight="duotone" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-sm font-bold text-ink">{other}</p>
                      {!l.confirmedByCounterparty && (
                        <span className="shrink-0 rounded border border-saffron-400/50 bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold text-saffron-700">
                          {t("udhaar.notConfirmed")}
                        </span>
                      )}
                      {l.deleteRequestedBy && (
                        <span className="shrink-0 rounded border border-owe-600/40 bg-owe-50 px-1.5 py-0.5 text-[10px] font-bold text-owe-600">
                          {t("udhaar.requestDelete")}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted">{l.note || l.date}</p>
                  </div>
                  <div className="text-right">
                    <span className={cn("block text-[10px] font-bold uppercase", isLent ? "text-owed-700" : "text-owe-600")}>
                      {isLent ? t("udhaar.iLent") : t("udhaar.iBorrowed")}
                    </span>
                    <span className={cn("num text-sm font-extrabold", isLent ? "text-owed-700" : "text-owe-600")}>
                      {formatMoney(l.remainingMinor > 0 ? l.remainingMinor : l.principal, l.currency, i18n.language)}
                    </span>
                  </div>
                  <CaretRightIcon size={15} className="shrink-0 text-muted" />
                </Link>
              );
            })}
          </Card>
          {filteredLoans.length > 6 && !showAllLoans && (
            <button
              type="button"
              onClick={() => setShowAllLoans(true)}
              className="mt-2 w-full rounded-md border border-line bg-surface py-2 text-xs font-bold text-ink hover:bg-canvas"
            >
              Show all ({filteredLoans.length})
            </button>
          )}
          {unconfirmedLoans.length > 0 && (
            <p className="mt-2 px-1 text-[11px] text-muted">{t("udhaar.confirmHint")}</p>
          )}
        </section>
      )}

      <QuickTabSheet open={chaiOpen} onClose={() => setChaiOpen(false)} source="people" />

      <OverflowMenu
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title={t("friends.title")}
        actions={[
          {
            id: "quick_tab",
            label: t("quickTab.title"),
            icon: <CoffeeIcon size={20} weight="regular" className="text-saffron-400" />,
            onSelect: () => setChaiOpen(true),
          },
          {
            id: "add_friend",
            label: t("finalSpec.friendsExtra.addFriend"),
            icon: <UserPlusIcon size={20} weight="regular" />,
            onSelect: () => {
              setInviteOutcome(null);
              setAddFriendOpen(true);
            },
          },
        ]}
      />

      <Sheet open={addFriendOpen} onClose={resetAddFriendSheet} label={t("finalSpec.friendsExtra.addFriend")}>
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-ink">{t("finalSpec.friendsExtra.addFriend")}</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                {t("finalSpec.friendsExtra.addFriendSubtitle")}
              </p>
            </div>
            <button
              type="button"
              onClick={resetAddFriendSheet}
              aria-label={t("common.close")}
              className="rounded-md p-1 text-muted hover:text-ink"
            >
              <XIcon size={18} weight="bold" />
            </button>
          </div>

          {inviteOutcome ? (
            <div className="space-y-4 rounded-card border border-saffron-400/50 bg-canvas p-4">
              <div className="flex items-start gap-3">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-saffron-400 text-zinc-950">
                  <CheckCircleIcon size={22} weight="bold" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-extrabold text-ink">
                    {inviteOutcome.connectionStatus === "connected"
                      ? t("finalSpec.friendsExtra.connectedToast", { name: inviteOutcome.name })
                      : inviteOutcome.emailSent && inviteOutcome.email
                        ? t("finalSpec.friendsExtra.inviteEmailSentTitle", { name: inviteOutcome.name })
                        : t("finalSpec.friendsExtra.inviteLinkReadyTitle", { name: inviteOutcome.name })}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    {inviteOutcome.connectionStatus === "connected"
                      ? t("finalSpec.friendsExtra.inviteAlreadyConnected", { name: inviteOutcome.name })
                      : inviteOutcome.emailSent && inviteOutcome.email
                        ? t("finalSpec.friendsExtra.inviteEmailSentBody", { email: inviteOutcome.email })
                        : t("finalSpec.friendsExtra.inviteLinkReadyBody", { name: inviteOutcome.name })}
                  </p>
                </div>
              </div>

              {inviteOutcome.connectionStatus !== "connected" && (
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    icon={<CopyIcon size={15} weight="bold" />}
                    onClick={() => copyInviteUrl(inviteOutcome.inviteUrl)}
                  >
                    {t("finalSpec.friendsExtra.copyInviteBtn")}
                  </Button>
                  <a
                    href={buildWhatsAppUrl(
                      t("finalSpec.friendsExtra.whatsappInviteText", {
                        name: inviteOutcome.name,
                        url: toFullUrl(inviteOutcome.inviteUrl),
                      }),
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[14px] bg-[#25D366] px-3 text-sm font-bold text-white transition hover:opacity-95"
                  >
                    <WhatsappLogoIcon size={17} weight="fill" />
                    <span className="truncate">{t("finalSpec.friendsExtra.shareWhatsappInvite")}</span>
                  </a>
                </div>
              )}

              <PrimaryButton onClick={resetAddFriendSheet}>{t("common.done")}</PrimaryButton>
            </div>
          ) : (
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (!fName.trim()) return;
                const payload = {
                  name: fName.trim(),
                  email: fEmail.trim() || null,
                  phone: fPhone.trim() || null,
                  message: fMessage.trim() || null,
                };
                if (editContactId) {
                  updateContact.mutate(
                    { id: editContactId, patch: payload },
                    {
                      onSuccess: () => {
                        setEditContactId(null);
                        setFName("");
                        setFEmail("");
                        setFPhone("");
                        setFMessage("");
                        showSnackbar({ message: t("account.saved") });
                      },
                    },
                  );
                } else {
                  createContact.mutate(payload, {
                    onSuccess: (created) => {
                      setFName("");
                      setFEmail("");
                      setFPhone("");
                      setFMessage("");
                      if (created.inviteUrl) {
                        setInviteOutcome({
                          name: created.name,
                          email: created.email,
                          phone: created.phone,
                          inviteUrl: created.inviteUrl,
                          emailSent: Boolean(created.emailSent),
                          connectionStatus: created.connectionStatus,
                        });
                      } else {
                        setAddFriendOpen(false);
                      }
                    },
                  });
                }
              }}
              className="space-y-3.5"
            >
              <Field label={t("finalSpec.friendsExtra.friendName")} htmlFor="add-f-name">
                <input
                  id="add-f-name"
                  required
                  value={fName}
                  onChange={(e) => setFName(e.target.value)}
                  placeholder={t("finalSpec.friendsExtra.friendNamePlaceholder")}
                  className={inputClass}
                />
              </Field>
              <Field label={t("finalSpec.friendsExtra.friendEmail")} htmlFor="add-f-email">
                <input
                  id="add-f-email"
                  type="email"
                  value={fEmail}
                  onChange={(e) => setFEmail(e.target.value)}
                  placeholder={t("finalSpec.friendsExtra.friendEmailPlaceholder")}
                  className={inputClass}
                />
              </Field>
              <Field label={t("finalSpec.friendsExtra.friendPhone")} htmlFor="add-f-phone">
                <input
                  id="add-f-phone"
                  type="tel"
                  value={fPhone}
                  onChange={(e) => setFPhone(e.target.value)}
                  placeholder={t("finalSpec.friendsExtra.friendPhonePlaceholder")}
                  className={inputClass}
                />
              </Field>
              {!editContactId && (
                <Field label={t("finalSpec.friendsExtra.friendMessage")} htmlFor="add-f-msg">
                  <input
                    id="add-f-msg"
                    maxLength={240}
                    value={fMessage}
                    onChange={(e) => setFMessage(e.target.value)}
                    placeholder={t("finalSpec.friendsExtra.friendMessagePlaceholder")}
                    className={inputClass}
                  />
                </Field>
              )}
              <ErrorNote error={createContact.error ?? updateContact.error ?? deleteContact.error ?? resendRequest.error} />
              <PrimaryButton type="submit" disabled={!fName.trim() || createContact.isPending || updateContact.isPending}>
                <UserPlusIcon size={16} weight="bold" />
                {editContactId ? t("common.save") : t("finalSpec.friendsExtra.addFriend")}
              </PrimaryButton>
            </form>
          )}
        </div>

        {(contacts.data ?? []).length > 0 && (
          <div className="mt-5 border-t border-line pt-4">
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">
              Saved contacts ({contacts.data!.length})
            </p>
            <div className="max-h-56 divide-y divide-line overflow-y-auto rounded-md border border-line bg-canvas">
              {(contacts.data ?? []).map((ct) => (
                <div key={ct.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-sm font-bold text-ink">{ct.name}</p>
                      {ct.connectionStatus === "connected" ? (
                        <span className="shrink-0 rounded bg-owed-50 px-1.5 py-0.5 text-[10px] font-bold text-owed-700">
                          {t("finalSpec.friendsExtra.connectedBadge")}
                        </span>
                      ) : ct.connectionStatus === "pending_outgoing" ? (
                        <span className="shrink-0 rounded bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold text-saffron-700">
                          {t("finalSpec.friendsExtra.pendingBadge")}
                        </span>
                      ) : null}
                    </div>
                    {(ct.email || ct.phone) && (
                      <p className="truncate text-xs text-muted">{[ct.email, ct.phone].filter(Boolean).join(" · ")}</p>
                    )}
                  </div>
                  {ct.connectionStatus === "pending_outgoing" && ct.inviteUrl && (
                    <button
                      type="button"
                      onClick={() => copyInviteUrl(ct.inviteUrl!)}
                      className="rounded p-1.5 text-muted hover:text-ink"
                      aria-label={t("finalSpec.friendsExtra.copyInviteBtn")}
                      title={t("finalSpec.friendsExtra.copyInviteBtn")}
                    >
                      <LinkSimpleIcon size={14} weight="bold" />
                    </button>
                  )}
                  {ct.connectionStatus === "pending_outgoing" && ct.requestId && ct.email && (
                    <button
                      type="button"
                      disabled={resendRequest.isPending}
                      onClick={() =>
                        resendRequest.mutate(ct.requestId!, {
                          onSuccess: () => showSnackbar({ message: t("finalSpec.friendsExtra.resentToast") }),
                        })
                      }
                      className="rounded p-1.5 text-muted hover:text-saffron-700"
                      aria-label={t("finalSpec.friendsExtra.resendBtn")}
                      title={t("finalSpec.friendsExtra.resendBtn")}
                    >
                      <PaperPlaneTiltIcon size={14} weight="bold" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setInviteOutcome(null);
                      setEditContactId(ct.id);
                      setFName(ct.name);
                      setFEmail(ct.email ?? "");
                      setFPhone(ct.phone ?? "");
                    }}
                    className="rounded p-1.5 text-muted hover:text-ink"
                    aria-label={t("common.save")}
                  >
                    <PencilSimpleIcon size={14} weight="bold" />
                  </button>
                  <button
                    type="button"
                    disabled={deleteContact.isPending || cancelRequest.isPending}
                    onClick={() => {
                      if (ct.requestId && ct.connectionStatus === "pending_outgoing") {
                        cancelRequest.mutate(ct.requestId);
                      }
                      deleteContact.mutate(ct.id);
                    }}
                    className="rounded p-1.5 text-muted hover:text-owe-600"
                    aria-label={t("common.delete")}
                  >
                    <TrashIcon size={14} weight="bold" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Sheet>
    </Screen>
  );
}
