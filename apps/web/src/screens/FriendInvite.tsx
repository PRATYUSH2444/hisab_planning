import { ApiError, usePublicFriendInvite, useRespondFriendInvite } from "@hisab/api-client";
import { buildWhatsAppUrl } from "@hisab/core";
import { CheckCircleIcon, CheckIcon, CopyIcon, UserPlusIcon, WhatsappLogoIcon, XIcon } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { Avatar } from "../components/Avatar";
import { Button } from "../components/controls";
import { ErrorNote, LoadError, Loading, showSnackbar } from "../components/feedback";
import { Card, PrimaryButton, Screen } from "../components/Screen";

export function FriendInvite() {
  const { token = "" } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const invite = usePublicFriendInvite(token);
  const respond = useRespondFriendInvite(token);

  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/friend-invite/${token}` : `/friend-invite/${token}`;

  const handleRespond = (action: "accept" | "decline") => {
    respond.mutate(
      { action },
      {
        onSuccess: (res) => {
          if (res.status === "accepted") {
            showSnackbar({
              message: t("finalSpec.friendsExtra.connectedToast", {
                name: invite.data?.senderName ?? "",
              }),
            });
            navigate(`/friends/${encodeURIComponent(res.friendKey)}`, { replace: true });
          } else {
            showSnackbar({ message: t("finalSpec.friendsExtra.declinedToast") });
            navigate("/friends", { replace: true });
          }
        },
      },
    );
  };

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl);
      showSnackbar({ message: t("finalSpec.friendsExtra.copiedInviteToast") });
    }
  };

  return (
    <Screen back="/friends" detailTitle={t("finalSpec.friendsExtra.requestsTitle")}>
      {invite.isPending ? (
        <Loading className="py-16" />
      ) : invite.isError ? (
        invite.error instanceof ApiError && invite.error.status === 404 ? (
          <Card className="mx-auto mt-6 max-w-md p-6 text-center">
            <p className="text-sm font-bold text-ink">{t("finalSpec.friendsExtra.inviteNotFound")}</p>
            <div className="mt-5">
              <PrimaryButton onClick={() => navigate("/friends", { replace: true })}>
                {t("finalSpec.friendsExtra.backToFriends")}
              </PrimaryButton>
            </div>
          </Card>
        ) : (
          <LoadError error={invite.error} onRetry={() => void invite.refetch()} />
        )
      ) : (
        <div className="mx-auto mt-4 max-w-md space-y-4">
          <Card className="overflow-hidden border-line bg-surface p-6 text-center shadow-card">
            <div className="mx-auto flex w-fit flex-col items-center">
              <Avatar
                id={invite.data.senderFriendKey ?? invite.data.requestId}
                name={invite.data.senderName}
                avatar={invite.data.senderAvatar}
                size="lg"
              />
            </div>

            {invite.data.status === "accepted" ? (
              <>
                <div className="mx-auto mt-4 inline-flex items-center gap-1.5 rounded-full border border-owed-300/60 bg-owed-50 px-3 py-1 text-xs font-extrabold text-owed-700">
                  <CheckCircleIcon size={15} weight="fill" />
                  <span>{t("finalSpec.friendsExtra.connectedBadge")}</span>
                </div>
                <h2 className="mt-3 text-xl font-extrabold tracking-tight text-ink">
                  {t("finalSpec.friendsExtra.inviteAlreadyConnected", { name: invite.data.senderName })}
                </h2>
                <div className="mt-6 flex flex-col gap-2">
                  {invite.data.senderFriendKey ? (
                    <PrimaryButton
                      onClick={() =>
                        navigate(`/friends/${encodeURIComponent(invite.data.senderFriendKey!)}`, { replace: true })
                      }
                    >
                      {t("finalSpec.friendsExtra.openFriendBtn")}
                    </PrimaryButton>
                  ) : (
                    <PrimaryButton onClick={() => navigate("/friends", { replace: true })}>
                      {t("finalSpec.friendsExtra.backToFriends")}
                    </PrimaryButton>
                  )}
                </div>
              </>
            ) : invite.data.isSelf ? (
              <>
                <div className="mx-auto mt-4 inline-flex items-center gap-1.5 rounded-full border border-saffron-400/50 bg-saffron-100 px-3 py-1 text-xs font-extrabold text-saffron-700">
                  <UserPlusIcon size={14} weight="bold" />
                  <span>{t("finalSpec.friendsExtra.pendingBadge")}</span>
                </div>
                <h2 className="mt-3 text-lg font-extrabold text-ink">
                  {t("finalSpec.friendsExtra.waitingApproveHint", { name: invite.data.recipientName })}
                </h2>
                <p className="mt-1.5 text-sm text-muted">
                  {t("finalSpec.friendsExtra.inviteSelfNote", { name: invite.data.recipientName })}
                </p>
                <div className="mt-5 grid grid-cols-2 gap-2.5">
                  <Button variant="secondary" icon={<CopyIcon size={16} weight="bold" />} onClick={handleCopy}>
                    {t("finalSpec.friendsExtra.copyInviteBtn")}
                  </Button>
                  <a
                    href={buildWhatsAppUrl(
                      t("finalSpec.friendsExtra.whatsappInviteText", {
                        name: invite.data.recipientName,
                        url: shareUrl,
                      }),
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[14px] bg-[#25D366] px-4 text-sm font-bold text-white transition hover:opacity-95"
                  >
                    <WhatsappLogoIcon size={17} weight="fill" />
                    <span className="truncate">{t("finalSpec.friendsExtra.shareWhatsappInvite")}</span>
                  </a>
                </div>
                <Link
                  to="/friends"
                  className="mt-4 inline-block text-xs font-bold text-muted underline hover:text-ink"
                >
                  {t("finalSpec.friendsExtra.backToFriends")}
                </Link>
              </>
            ) : invite.data.status === "declined" ? (
              <>
                <h2 className="mt-4 text-lg font-extrabold text-ink">
                  {t("finalSpec.friendsExtra.inviteDeclinedState")}
                </h2>
                <div className="mt-5">
                  <PrimaryButton onClick={() => navigate("/friends", { replace: true })}>
                    {t("finalSpec.friendsExtra.backToFriends")}
                  </PrimaryButton>
                </div>
              </>
            ) : (
              <>
                <h2 className="mt-4 text-xl font-extrabold tracking-tight text-ink">
                  {t("finalSpec.friendsExtra.invitePageTitle", { name: invite.data.senderName })}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  {t("finalSpec.friendsExtra.invitePageBody")}
                </p>

                {invite.data.message && (
                  <div className="mt-4 rounded-card border border-line bg-canvas px-4 py-3 text-sm italic text-ink">
                    “{invite.data.message}”
                  </div>
                )}

                {invite.data.recipientEmailHint && (
                  <p className="mt-3 text-xs font-medium text-muted">{invite.data.recipientEmailHint}</p>
                )}

                <div className="mt-4">
                  <ErrorNote error={respond.error} />
                </div>

                {invite.data.canRespond ? (
                  <div className="mt-5 grid grid-cols-2 gap-2.5">
                    <Button
                      variant="secondary"
                      disabled={respond.isPending}
                      onClick={() => handleRespond("decline")}
                      icon={<XIcon size={16} weight="bold" />}
                    >
                      {t("finalSpec.friendsExtra.declineBtn")}
                    </Button>
                    <Button
                      variant="primary"
                      disabled={respond.isPending}
                      onClick={() => handleRespond("accept")}
                      icon={<CheckIcon size={16} weight="bold" />}
                    >
                      {t("finalSpec.friendsExtra.acceptBtn")}
                    </Button>
                  </div>
                ) : (
                  <div className="mt-5">
                    <PrimaryButton onClick={() => navigate("/friends", { replace: true })}>
                      {t("finalSpec.friendsExtra.backToFriends")}
                    </PrimaryButton>
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
      )}
    </Screen>
  );
}
