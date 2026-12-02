"use client";
import { useState, type FormEvent } from "react";
import {
  ActionForm,
  Feedback,
  Shell,
  send,
  styles,
  useResource,
} from "./community/shared";
import type { User } from "@/lib/api";
const names = {
  ADMIN: "Administrador",
  ORGANIZER: "Organizador",
  PARTICIPANT: "Participante",
};
export default function Users() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const result = useResource<{ items: User[]; pages: number }>(
    `/admin/users?q=${encodeURIComponent(query)}&page=${page}`,
  );
  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setQuery(String(new FormData(e.currentTarget).get("q") ?? ""));
    setPage(1);
  }
  return (
    <Shell
      title="Cada persona, con los permisos correctos."
      eyebrow="Usuarios y roles"
    >
      <p>
        Los participantes crean planes gratuitos. Los organizadores también
        pueden ofrecer planes de pago. Un administrador tiene acceso a todos los
        planes, reportes y roles.
      </p>
      <form className={styles.filters} onSubmit={search}>
        <label>
          Nombre o correo
          <input name="q" maxLength={100} placeholder="Buscar una cuenta" />
        </label>
        <button>Buscar</button>
      </form>
      <Feedback {...result} />
      {result.data?.items.map((u) => (
        <section className={styles.card} key={`${u.id}-${u.role}`}>
          <span className={styles.badge}>{names[u.role]}</span>
          <h2>{u.fullName}</h2>
          <p>{u.email}</p>
          <ActionForm
            label="Guardar rol"
            onSave={async (data) => {
              const role = String(data.get("role"));
              if (
                role === "ADMIN" &&
                !window.confirm(
                  `¿Dar acceso completo de administrador a ${u.fullName}? Podrá modificar planes y roles de otras personas.`,
                )
              )
                throw new Error("Cambio cancelado. El rol se conserva.");
              await send(`/admin/users/${u.id}/role`, { role }, "PATCH");
              result.refresh();
            }}
          >
            <label>
              Rol de la cuenta
              <select name="role" defaultValue={u.role}>
                {Object.entries(names).map(([role, name]) => (
                  <option key={role} value={role}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </ActionForm>
        </section>
      ))}
      {result.data?.items.length === 0 && <p>No se encontraron cuentas.</p>}
      <div className={styles.actions}>
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          Anterior
        </button>
        <span>Página {page}</span>
        <button
          disabled={!result.data || page >= result.data.pages}
          onClick={() => setPage(page + 1)}
        >
          Siguiente
        </button>
      </div>
    </Shell>
  );
}
