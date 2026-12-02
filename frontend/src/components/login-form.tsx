"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, errorMessage, type User } from "@/lib/api";
import { safeReturnTo } from "@/lib/return-to";
import styles from "@/app/page.module.css";

export default function LoginForm({
  registered = false,
  returnTo,
}: {
  registered?: boolean;
  returnTo?: string;
}) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    setPending(true);
    setMessage("");
    try {
      const user = await api<User>("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: data.get("email"),
          password: data.get("password"),
        }),
      });
      const destination = returnTo
        ? safeReturnTo(returnTo)
        : user.role === "ADMIN"
          ? "/admin"
          : "/experiencias";
      router.replace(
        user.role !== "ADMIN" && !user.onboardingCompletedAt
          ? `/bienvenida?next=${encodeURIComponent(destination)}`
          : destination,
      );
      router.refresh();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {registered && (
        <p className={styles.notice} role="status">
          Cuenta creada correctamente. Ya puedes iniciar sesión.
        </p>
      )}
      <form className={styles.form} onSubmit={handleSubmit}>
        <div className={styles.field}>
          <label htmlFor="email">Correo electrónico</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="tu@email.com"
            required
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="password">Contraseña</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            placeholder="Mínimo 8 caracteres"
            minLength={8}
            required
          />
        </div>
        <button className={styles.submit} type="submit" disabled={pending}>
          {pending ? "Ingresando…" : "Iniciar sesión"}
        </button>
      </form>
      <p className={styles.registration}>
        <Link href="/catalogo">Explorar sin cuenta</Link>
        <br />
        ¿No tienes cuenta?{" "}
        <Link
          href={
            returnTo
              ? `/registro?next=${encodeURIComponent(safeReturnTo(returnTo))}`
              : "/registro"
          }
        >
          Regístrate
        </Link>
      </p>
      <p className={styles.feedback} role="status">
        {message}
      </p>
    </>
  );
}
