"use client";
import Link from "next/link";
import {
  ActionButton,
  ActionForm,
  Feedback,
  send,
  styles,
  useResource,
} from "./shared";
import { reportReasons } from "./report-event";

type Report = {
  id: string;
  reason: string;
  details: string;
  createdAt: string;
  experience: { id: string; title: string };
  user: { fullName: string };
};
export default function ReportsPanel({ onChange }: { onChange: () => void }) {
  const reports = useResource<{ items: Report[] }>("/admin/reports");
  const payments = useResource<{
    checkouts: {
      id: string;
      sessionId: string;
      status: string;
      title: string;
      amount: number;
    }[];
    reservations: {
      id: string;
      stripeSessionId: string;
      occurrence: { experience: { title: string } };
    }[];
  }>("/admin/payments/review");
  return (
    <>
      <h2>Reportes de la comunidad</h2>
      <p className={styles.meta}>
        Revisa el motivo antes de decidir. La identidad de quien reporta solo es
        visible para administradores.
      </p>
      <Feedback {...reports} />
      {reports.data?.items.length === 0 && (
        <p className={styles.empty}>No hay reportes pendientes.</p>
      )}
      {reports.data?.items.map((r) => (
        <section className={styles.card} key={r.id}>
          <span className={styles.badge}>{reportReasons[r.reason]}</span>
          <h3>{r.experience.title}</h3>
          <p style={{ whiteSpace: "pre-wrap" }}>{r.details}</p>
          <p className={styles.meta}>
            Reportado por {r.user.fullName} ·{" "}
            {new Date(r.createdAt).toLocaleDateString("es")}
          </p>
          <div className={styles.actions}>
            <Link
              className={styles.link}
              href={`/gestionar/${r.experience.id}`}
            >
              Revisar evento
            </Link>
            <ActionButton
              confirm="¿Eliminar este evento? Se cancelarán sus próximas fechas y reservas. El historial de pagos se conserva; los reembolsos se revisan por separado."
              onAction={async () => {
                await send(
                  `/admin/experiences/${r.experience.id}`,
                  undefined,
                  "DELETE",
                );
                reports.refresh();
                payments.refresh();
                onChange();
              }}
            >
              Eliminar evento
            </ActionButton>
          </div>
          <ActionForm
            label="Resolver reporte"
            onSave={async (data) => {
              await send(
                `/admin/reports/${r.id}`,
                { resolution: data.get("resolution") },
                "PATCH",
              );
              reports.refresh();
            }}
          >
            <label>
              Motivo de la resolución
              <textarea
                name="resolution"
                required
                minLength={3}
                maxLength={500}
                placeholder="Explica la decisión tomada."
              />
            </label>
          </ActionForm>
        </section>
      ))}
      <h2>Pagos que requieren revisión</h2>
      <p className={styles.meta}>
        Un pago sin cupo o una reserva pagada cancelada requiere revisar el
        reembolso en Stripe. Eliminar un evento no devuelve dinero
        automáticamente. Esta lista conserva las referencias, incluso si ya
        gestionaste el reembolso en Stripe.
      </p>
      <Feedback {...payments} />
      {payments.data &&
        !payments.data.checkouts.length &&
        !payments.data.reservations.length && (
          <p className={styles.empty}>No hay pagos señalados para revisión.</p>
        )}
      {payments.data?.checkouts.map((p) => (
        <section className={styles.card} key={p.id}>
          <h3>{p.title}</h3>
          <p>
            {p.status === "CANCELLED"
              ? "Reserva pagada cancelada"
              : "Pago sin cupo confirmado"}{" "}
            · ${(p.amount / 100).toFixed(2)}
          </p>
          <p className={styles.meta}>Referencia Stripe: {p.sessionId}</p>
        </section>
      ))}
      {payments.data?.reservations.map((r) => (
        <section className={styles.card} key={r.id}>
          <h3>{r.occurrence.experience.title}</h3>
          <p>Reserva pagada cancelada</p>
          <p className={styles.meta}>Referencia Stripe: {r.stripeSessionId}</p>
        </section>
      ))}
    </>
  );
}
