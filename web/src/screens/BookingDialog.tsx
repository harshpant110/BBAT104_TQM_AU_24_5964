import { Check, Phone, Users, X } from "lucide-react";
import { useState } from "react";
import { BrandMark } from "../brand";
import { useLive } from "../live";
import { say, sayWhy } from "../toast";
import { asButton, Button, clock, Dialog, dayName, Loading, Mark } from "../ui";
import { dateOf, t } from "../words";
import { type Booking, BookingForm, guestName, STATES, tableOf, useStatus, Way } from "./Bookings";
import { DepositPart } from "./Deposit";

const heading = "text-xs font-medium tracking-wide text-muted-foreground uppercase";

/** One booking: who comes, how to reach them, their deposit, and the answer. */
export function BookingDialog({ bookingId, onClose }: { bookingId: number; onClose: () => void }) {
  const { data: booking, error } = useLive<Booking>(`bookings/${bookingId}`);
  const [changing, setChanging] = useState(false);
  const move = useStatus(onClose);
  if (booking && changing) return <BookingForm booking={booking} onClose={(saved) => (saved ? onClose() : setChanging(false))} />;
  const asked = booking?.status === "asked";
  const open = asked || booking?.status === "confirmed";
  const set = (status: "confirmed" | "cancelled", done: string) => move.mutate({ id: bookingId, status }, { onSuccess: () => say(done), onError: sayWhy });
  return (
    <Dialog
      key="booking"
      title={
        <span className="flex items-center gap-2">
          {t("Table booking")} {booking && <Way booking={booking} />}
        </span>
      }
      onClose={onClose}
    >
      {!booking ? (
        <Loading error={error} />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Mark>{asked ? t("Awaiting acceptance") : STATES[booking.status].name}</Mark>
            <span className="flex items-center gap-1">
              <Users aria-hidden className="size-3" /> {t("{guestCount} guests", { guestCount: booking.guests })}
            </span>
            {booking.table && <span>· {tableOf(booking.table)}</span>}
          </div>
          <div className="rounded-lg bg-secondary/40 px-3 py-2">
            <p className="font-medium">
              {dayName(dateOf(booking.starts_at), { weekday: "short", day: "numeric", month: "short" })}, {clock(booking.starts_at)}
            </p>
            {booking.note && <p className="mt-1 text-xs text-muted-foreground">{t("Request: {specialRequests}", { specialRequests: booking.note })}</p>}
            {booking.end_reason && <p className="mt-1 text-xs text-muted-foreground">{t("Reason: {end_reason}", { end_reason: booking.end_reason })}</p>}
            {booking.ended_by_guest && <p className="mt-1 text-xs text-muted-foreground">{t("Cancelled by the guest.")}</p>}
          </div>
          <section className="flex flex-col gap-2">
            <h3 className={heading}>{t("Customer")}</h3>
            <p className="font-medium">{guestName(booking)}</p>
            {booking.phone ? (
              <>
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Phone aria-hidden className="size-4" /> {booking.phone}
                </p>
                <div className="flex gap-2 *:flex-1">
                  <a href={`tel:${booking.phone.replace(/[^+\d]/g, "")}`} className={asButton("main", "small")}>
                    <Phone aria-hidden className="mr-1.5 size-4" /> {t("Call")}
                  </a>
                  <a href={booking.whatsapp} target="_blank" rel="noreferrer" className={asButton("plain", "small")}>
                    <BrandMark of="whatsapp" className="size-4" /> {t("WhatsApp")}
                  </a>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">{t("No phone number on file.")}</p>
            )}
          </section>
          <DepositPart booking={booking} heading={heading} />
          {open && <Button onClick={() => setChanging(true)}>{t("Change booking")}</Button>}
          {asked && (
            <div className="flex gap-2 *:flex-1">
              <Button kind="main" disabled={move.isPending} onClick={() => set("confirmed", t("Booking accepted"))}>
                <Check aria-hidden /> {t("Accept booking")}
              </Button>
              <Button kind="danger" disabled={move.isPending} onClick={() => set("cancelled", t("Booking rejected"))}>
                <X aria-hidden /> {t("Reject")}
              </Button>
            </div>
          )}
          {open && !asked && (
            <Button kind="danger" disabled={move.isPending} onClick={() => set("cancelled", t("Booking cancelled"))}>
              <X aria-hidden /> {t("Cancel booking")}
            </Button>
          )}
        </div>
      )}
    </Dialog>
  );
}
