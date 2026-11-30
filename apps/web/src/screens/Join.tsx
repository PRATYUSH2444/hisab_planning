import { ApiError, useInvite, useJoinTrip, useUser } from "@hisab/api-client";
import { CaretRightIcon } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";
import { Avatar } from "../components/Avatar";
import { ErrorNote, LoadError, Loading } from "../components/feedback";
import { GroupIcon } from "../components/icons";
import { Card, PrimaryButton, Screen } from "../components/Screen";

export function Join() {
  const { token = "" } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useUser();
  const invite = useInvite(token);
  const join = useJoinTrip(token);

  const go = (memberId?: string) =>
    join.mutate(memberId, {
      onSuccess: ({ tripId }) => navigate(`/trips/${tripId}`, { replace: true }),
      onError: () => void invite.refetch(),
    });

  if (invite.data?.alreadyMember) return <Navigate to={`/trips/${invite.data.tripId}`} replace />;

  return (
    <Screen back="/">
      {invite.isPending ? (
        <Loading />
      ) : invite.isError ? (
        invite.error instanceof ApiError && invite.error.status === 404 ? (
          <p className="px-6 py-16 text-center text-muted">{t("join.notFound")}</p>
        ) : (
          <LoadError error={invite.error} onRetry={() => void invite.refetch()} />
        )
      ) : (
        <>
          <div className="flex flex-col items-center px-4 pt-6 text-center">
            <GroupIcon type={invite.data.tripType} size="lg" />
            <h1 className="mt-4 text-2xl font-extrabold tracking-tight">{t("join.title", { group: invite.data.tripName })}</h1>
          </div>

          {invite.data.openSeats.length > 0 && (
            <>
              <h2 className="mt-8 px-1 font-bold">{t("join.question")}</h2>
              <p className="mb-3 mt-1 px-1 text-sm text-muted">{t("join.help")}</p>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-line">
                  {invite.data.openSeats.map((seat) => (
                    <li key={seat.id}>
                      <button
                        type="button"
                        disabled={join.isPending}
                        onClick={() => go(seat.id)}
                        className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-canvas/60"
                      >
                        <Avatar id={seat.id} name={seat.name} />
                        <span className="min-w-0 flex-1 truncate font-semibold">{seat.name}</span>
                        <CaretRightIcon size={16} className="text-muted" />
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          )}

          <div className="mt-6 space-y-3">
            <ErrorNote error={join.error} />
            <PrimaryButton disabled={join.isPending} onClick={() => go()}>
              {t(invite.data.openSeats.length > 0 ? "join.newHere" : "join.joinAs", { name: me.name })}
            </PrimaryButton>
          </div>
        </>
      )}
    </Screen>
  );
}
