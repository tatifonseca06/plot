"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, errorMessage, type User } from "@/lib/api";
import WorkspaceFrame from "./studio/frame";
import { Icon } from "./studio/icons";
import s from "./studio/studio.module.css";

const profiles = [
  {
    role: "PARTICIPANT" as const,
    title: "Participar y hacer planes",
    description: "Para descubrir experiencias y reunirte con tu gente.",
    items: [
      "Explorar, reservar y asistir a planes gratuitos o de pago",
      "Crear tus propios planes gratuitos",
      "Invitar, proponer y votar con amigos",
      "Reportar contenido inadecuado",
    ],
  },
  {
    role: "ORGANIZER" as const,
    title: "Organizar experiencias",
    description: "Para ofrecer experiencias y gestionar tu grupo.",
    items: [
      "Todo lo que puede hacer un participante",
      "Crear planes gratuitos o de pago",
      "Definir precio, fecha, lugar y cupos",
      "Gestionar tus participantes, asistencia y misiones",
    ],
  },
];
export default function Profile({
  user,
  onboarding = false,
  returnTo = "/experiencias",
}: {
  user: User;
  onboarding?: boolean;
  returnTo?: string;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<"PARTICIPANT" | "ORGANIZER">(
    user.role === "ORGANIZER" ? "ORGANIZER" : "PARTICIPANT",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState(user);
  async function save(role: "PARTICIPANT" | "ORGANIZER") {
    setPending(true);
    setError("");
    try {
      const updated = await api<User>("/auth/profile", {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
      setCurrent(updated);
      if (onboarding) router.replace(returnTo);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <WorkspaceFrame
      user={current}
      breadcrumb={onboarding ? "Bienvenido a PLOT" : "Mi cuenta y permisos"}
    >
      <div className={s.heading}>
        <div>
          <p className={s.eyebrow}>
            {onboarding ? "TU PRIMER PASO" : "TU PERFIL"}
          </p>
          <h1>
            {onboarding
              ? "¿Cómo quieres empezar en PLOT?"
              : `Hola, ${current.fullName}`}
          </h1>
          <p>
            {onboarding
              ? "Elige lo que mejor encaja contigo. Puedes empezar participando y activar el perfil de organizador después."
              : `Tu perfil: ${current.role === "ADMIN" ? "Administrador" : current.role === "ORGANIZER" ? "Organizador" : "Participante"}.`}
          </p>
        </div>
      </div>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {current.role === "ADMIN" ? (
        <section className={s.panel}>
          <h2>Administración de PLOT</h2>
          <p>
            Puedes crear y gestionar cualquier plan, revisar reportes, eliminar
            eventos y administrar los roles de las cuentas.
          </p>
          <div className={s.actions}>
            <Link className={s.primary} href="/admin">
              Gestionar planes
            </Link>
            <Link className={s.secondary} href="/admin/usuarios">
              Usuarios y roles
            </Link>
          </div>
        </section>
      ) : (
        <>
          <fieldset className={s.profileChoices} disabled={pending}>
            <legend className={s.muted}>
              {onboarding
                ? "Selecciona tu perfil"
                : "Lo que puedes hacer en PLOT"}
            </legend>
            <div className={s.choiceGrid}>
              {profiles.map((profile) => (
                <label
                  key={profile.role}
                  className={s.choice}
                  data-selected={
                    (onboarding ? selected : current.role) === profile.role
                  }
                >
                  {onboarding && (
                    <input
                      type="radio"
                      name="profile"
                      value={profile.role}
                      checked={selected === profile.role}
                      onChange={() => setSelected(profile.role)}
                    />
                  )}
                  <Icon
                    name={profile.role === "ORGANIZER" ? "spark" : "users"}
                    size={28}
                  />
                  <strong>{profile.title}</strong>
                  <small>{profile.description}</small>
                  <ul className={s.profileList}>
                    {profile.items.map((item) => (
                      <li key={item}>
                        <Icon name="check" size={16} />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </label>
              ))}
            </div>
          </fieldset>
          {onboarding ? (
            <div className={s.formFooter}>
              <small>
                El perfil de administrador solo lo asigna otro administrador.
              </small>
              <button
                className={s.primary}
                disabled={pending}
                onClick={() => save(selected)}
              >
                {pending ? "Guardando…" : "Continuar a PLOT"}
                <Icon name="arrow" size={16} />
              </button>
            </div>
          ) : current.role === "PARTICIPANT" ? (
            <section className={s.panel}>
              <h2>¿Quieres ofrecer planes de pago?</h2>
              <p>
                Activa tu perfil de organizador. Conservas tus planes, reservas
                y todas las opciones de participación.
              </p>
              <button
                className={s.primary}
                disabled={pending}
                onClick={() => save("ORGANIZER")}
              >
                {pending ? "Activando…" : "Activar perfil de organizador"}
              </button>
            </section>
          ) : (
            <p className={s.notice} role="status">
              Tu perfil de organizador está activo. También puedes participar en
              cualquier plan sin cambiar de cuenta.
            </p>
          )}
        </>
      )}
    </WorkspaceFrame>
  );
}
