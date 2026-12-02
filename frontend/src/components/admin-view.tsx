"use client";
import Link from "next/link";
import { useState } from "react";
import {
  Shell,
  Feedback,
  useResource,
  ActionButton,
  send,
  styles,
} from "./community/shared";
import { labels, type Experience } from "./community/types";

export default function AdminView() {
  const result = useResource<{ items: Experience[] }>("/admin/experiences");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const items =
    result.data?.items.filter((e) =>
      `${e.title} ${e.owner?.fullName ?? ""}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    ) ?? [];
  return (
    <Shell title="Todos los planes, en un solo lugar." eyebrow="Administración">
      <p>
        Crea planes y gestiona los de la comunidad. Los permisos de
        administrador te permiten editar, gestionar participantes y eliminar
        eventos.
      </p>
      <div className={styles.actions}>
        <Link className={styles.link} href="/experiencias/nueva">
          Crear plan
        </Link>
        <Link className={styles.navigationButton} href="/admin/usuarios">
          Usuarios y roles
        </Link>
        <Link className={styles.navigationButton} href="/moderacion">
          Reportes y moderación
        </Link>
      </div>
      <label className={styles.form}>
        Buscar por plan o creador
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={100}
          placeholder="Nombre del plan o de quien lo organiza"
        />
      </label>
      {notice && (
        <p role="status" className={styles.success}>
          {notice}
        </p>
      )}
      <Feedback {...result} />
      <div className={styles.grid}>
        {items.map((e) => (
          <article key={e.id} className={styles.card}>
            <span className={styles.badge}>{labels[e.status] ?? e.status}</span>
            <h2>{e.title}</h2>
            <p>{e.description}</p>
            <p className={styles.meta}>
              Organiza {e.owner?.fullName} ·{" "}
              {e.visibility === "PRIVATE" ? "Por invitación" : "Público"}
            </p>
            <p>
              <strong>
                {(e.price ?? 0) > 0
                  ? `$${e.price!.toFixed(2)} por persona`
                  : "Gratuito"}
              </strong>
            </p>
            <div className={styles.actions}>
              <Link className={styles.link} href={`/gestionar/${e.id}`}>
                Gestionar
              </Link>
              <Link
                className={styles.navigationButton}
                href={`/experiencias/${e.id}/editar`}
              >
                Editar plan
              </Link>
              <ActionButton
                confirm={`¿Eliminar «${e.title}»? Se cancelan sus próximas fechas y reservas. El historial se conserva y los reembolsos se revisan por separado.`}
                onAction={async () => {
                  await send(`/admin/experiences/${e.id}`, undefined, "DELETE");
                  setNotice(
                    "Evento eliminado. Revisa en Moderación si existen pagos cancelados.",
                  );
                  result.refresh();
                }}
              >
                Eliminar
              </ActionButton>
            </div>
          </article>
        ))}
      </div>
      {result.data && items.length === 0 && (
        <p className={styles.empty}>No hay planes para esta búsqueda.</p>
      )}
    </Shell>
  );
}
