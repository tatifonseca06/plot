"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "@/lib/api";
import { styles } from "./shared";

export const reportReasons: Record<string, string> = {
  INAPPROPRIATE: "Contenido inadecuado",
  SAFETY: "Riesgo para la seguridad",
  FRAUD: "Posible estafa",
  SPAM: "Spam o publicidad engañosa",
  OTHER: "Otro motivo",
};

export default function ReportEvent({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setError("");
    try {
      await api(`/experiences/${id}/reports`, {
        method: "POST",
        body: JSON.stringify({
          reason: data.get("reason"),
          details: data.get("details"),
        }),
      });
      setSent(true);
      dialog.current?.close();
      form.reset();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className={styles.reportArea}>
      {sent ? (
        <p role="status" className={styles.meta}>
          Reporte recibido. El equipo de moderación lo revisará.
        </p>
      ) : (
        <button
          type="button"
          className={styles.reportButton}
          onClick={() => dialog.current?.showModal()}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <path d="M5 21V4m0 0c5-4 9 4 15 0v10c-6 4-10-4-15 0" />
          </svg>
          Reportar evento
        </button>
      )}
      <dialog
        ref={dialog}
        className={styles.reportDialog}
        aria-labelledby={titleId}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
      >
        <h2 id={titleId}>Reportar este evento</h2>
        <p>
          Cuéntanos qué ocurre. Solo el equipo administrador verá tu reporte;
          enviarlo no elimina el evento automáticamente.
        </p>
        <form onSubmit={submit} className={styles.form}>
          <fieldset disabled={pending}>
            <label>
              Motivo
              <select name="reason" required defaultValue="">
                <option value="" disabled>
                  Selecciona un motivo
                </option>
                {Object.entries(reportReasons).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              ¿Qué debemos revisar?
              <textarea
                name="details"
                required
                minLength={10}
                maxLength={1000}
                rows={4}
                placeholder="Describe el problema para ayudarnos a revisarlo."
              />
            </label>
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.reportButton}
                onClick={() => dialog.current?.close()}
              >
                Cancelar
              </button>
              <button type="submit">
                {pending ? "Enviando…" : "Enviar reporte"}
              </button>
            </div>
          </fieldset>
        </form>
      </dialog>
    </div>
  );
}
