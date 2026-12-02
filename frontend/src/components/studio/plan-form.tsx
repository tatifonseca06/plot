"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { api, errorMessage } from "@/lib/api";
import { useResource } from "../community/shared";
import { date, type Experience } from "../community/types";
import CategoryFields from "../category-fields";
import StudioShell, { s, useActor } from "./shell";
import { Cover, Icon } from "./icons";

const steps = [
  "La experiencia",
  "Acceso y precio",
  "Fecha y cupos",
  "Revisar y publicar",
];
function Form({ experience }: { experience?: Experience }) {
  const actor = useActor();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState(experience?.title ?? "");
  const [description, setDescription] = useState(experience?.description ?? "");
  const [visibility, setVisibility] = useState(
    experience?.visibility ?? "PRIVATE",
  );
  const [paid, setPaid] = useState((experience?.price ?? 0) > 0);
  const [price, setPrice] = useState(experience?.price?.toString() ?? "");
  const [schedule, setSchedule] = useState<"FIXED" | "TOGETHER">("TOGETHER");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [canCharge, setCanCharge] = useState(actor.role !== "PARTICIPANT");
  const [profileActivated, setProfileActivated] = useState(false);
  const editing = !!experience;
  function focusStep(target: number) {
    setStep(target);
    requestAnimationFrame(() => heading.current?.focus());
  }
  function valid(all = false) {
    const controls = form.current!.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >(
      all
        ? "input,select,textarea"
        : `[data-stage="${step}"] input,[data-stage="${step}"] select,[data-stage="${step}"] textarea`,
    );
    const invalid = [...controls].find((input) => !input.checkValidity());
    if (invalid) {
      const details = invalid.closest("details");
      if (details) details.open = true;
      setStep(
        Number(
          invalid.closest<HTMLElement>("[data-stage]")?.dataset.stage ?? 0,
        ),
      );
      requestAnimationFrame(() => invalid.reportValidity());
      return false;
    }
    const data = Object.fromEntries(new FormData(form.current!)) as Record<
      string,
      string
    >;
    if (
      !editing &&
      schedule === "FIXED" &&
      (all || step === 2) &&
      (!(new Date(data.startsAt) > new Date()) ||
        !(new Date(data.endsAt) > new Date(data.startsAt)))
    ) {
      setError("Elige una fecha futura y una hora de fin posterior al inicio.");
      focusStep(2);
      return false;
    }
    setSnapshot(data);
    setError("");
    return true;
  }
  function go(target: number) {
    if (!editing && target > step && !valid()) return;
    setError("");
    focusStep(target);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!editing && step < 3) {
      if (valid()) focusStep(step + 1);
      return;
    }
    if (!valid(true)) return;
    const data = new FormData(form.current!);
    const body = {
      title,
      description,
      visibility,
      price: paid ? Number(price) : null,
      category: data.get("category"),
      subcategoryId: data.get("subcategoryId"),
      city: data.get("city"),
      itinerary: data.get("itinerary"),
      included: data.get("included"),
      requirements: data.get("requirements"),
      coverTheme: data.get("coverTheme"),
      ...(!editing
        ? {
            schedule,
            ...(schedule === "FIXED"
              ? {
                  firstOccurrence: {
                    startsAt: new Date(
                      String(data.get("startsAt")),
                    ).toISOString(),
                    endsAt: new Date(String(data.get("endsAt"))).toISOString(),
                    location: data.get("location"),
                    capacity: Number(data.get("capacity")),
                  },
                }
              : {}),
          }
        : {}),
    };
    setPending(true);
    setError("");
    try {
      const result = await api<{ id: string; roomId?: string }>(
        editing ? `/experiences/${experience.id}` : "/plans",
        { method: editing ? "PUT" : "POST", body: JSON.stringify(body) },
      );
      router.push(
        editing
          ? `/gestionar/${result.id}`
          : `/salas/${result.roomId}?creado=1`,
      );
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }
  return (
    <>
      <Link
        className={s.back}
        href={
          editing
            ? `/gestionar/${experience.id}`
            : actor.role === "ADMIN"
              ? "/admin"
              : "/experiencias"
        }
      >
        <Icon name="arrow" size={16} />
        {editing ? "Volver al plan" : "Mis planes"}
      </Link>
      <div className={s.heading}>
        <div>
          <p className={s.eyebrow}>
            {editing ? "CADA DETALLE CUENTA" : "DE LA IDEA AL ENCUENTRO"}
          </p>
          <h1>{editing ? "Edita tu plan" : "Crea el próximo buen plan"}</h1>
          <p>
            {editing
              ? "Abre la sección que quieras cambiar y guarda directamente."
              : "Define quién puede entrar, si tiene costo y cómo se van a organizar."}
          </p>
        </div>
      </div>
      <ol
        className={s.stepper}
        aria-label={editing ? "Secciones del plan" : "Pasos de creación"}
      >
        {steps.map((label, i) => (
          <li key={label}>
            <button
              type="button"
              disabled={pending || (!editing && i > step)}
              aria-current={step === i ? "step" : undefined}
              onClick={() => go(i)}
            >
              <span>{i + 1}</span>
              <strong>{editing && i === 3 ? "Resumen" : label}</strong>
            </button>
          </li>
        ))}
      </ol>
      <div className={s.editorLayout}>
        <form ref={form} noValidate onSubmit={save}>
          <section className={s.panel}>
            <div className={s.panelHead}>
              <span>
                <Icon
                  name={
                    step === 0
                      ? "spark"
                      : step === 1
                        ? "ticket"
                        : step === 2
                          ? "calendar"
                          : "check"
                  }
                />
              </span>
              <div>
                <h2 ref={heading} tabIndex={-1}>
                  {editing && step === 3 ? "Resumen del plan" : steps[step]}
                </h2>
                <p>
                  {
                    [
                      "Cuenta qué van a vivir.",
                      "El acceso y el precio se eligen por separado.",
                      editing
                        ? "Gestiona las fechas y participantes de forma segura."
                        : "Elige una fecha o decídanla con el grupo.",
                      "Comprueba los detalles antes de compartir.",
                    ][step]
                  }
                </p>
              </div>
            </div>
            {error && (
              <p className={s.error} role="alert">
                {error}
              </p>
            )}
            <fieldset disabled={pending} className={s.profileChoices}>
              <section data-stage="0" hidden={step !== 0}>
                <div className={s.formFields}>
                  <label>
                    Nombre del plan
                    <input
                      name="title"
                      required
                      maxLength={100}
                      pattern=".*\S.*"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Una tarde entre cafés y buenas historias"
                    />
                  </label>
                  <label>
                    ¿Cuál es la idea?
                    <textarea
                      name="description"
                      required={paid}
                      maxLength={500}
                      rows={4}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Cuenta qué harán y qué incluye la experiencia."
                    />
                    <small>
                      {paid
                        ? "Explica qué recibe cada persona al pagar."
                        : "Puedes completar los detalles después."}
                    </small>
                  </label>
                  <div className={s.categoryFields}>
                    <CategoryFields
                      prefix="plan"
                      initialCategory={experience?.category ?? "Entre amigos"}
                      initialSubcategoryId={
                        experience?.subcategoryId ??
                        "10000000-0000-4000-8000-000000000010"
                      }
                    />
                  </div>
                  <details className={s.planOptional}>
                    <summary>Más detalles y portada (opcional)</summary>
                    <div className={s.formFields}>
                      <label>
                        Ciudad
                        <input
                          name="city"
                          maxLength={100}
                          defaultValue={experience?.city ?? ""}
                        />
                      </label>
                      <label>
                        Así será el plan
                        <textarea
                          name="itinerary"
                          rows={3}
                          maxLength={2000}
                          defaultValue={experience?.itinerary ?? ""}
                        />
                      </label>
                      <label>
                        Qué incluye
                        <textarea
                          name="included"
                          rows={2}
                          maxLength={1000}
                          defaultValue={experience?.included ?? ""}
                        />
                      </label>
                      <label>
                        Qué deben llevar o saber
                        <textarea
                          name="requirements"
                          rows={2}
                          maxLength={1000}
                          defaultValue={experience?.requirements ?? ""}
                        />
                      </label>
                      <label>
                        Estilo de portada
                        <select
                          name="coverTheme"
                          defaultValue={experience?.coverTheme ?? "LAVENDER"}
                        >
                          <option value="LAVENDER">Lavanda</option>
                          <option value="SAGE">Salvia</option>
                          <option value="PEACH">Durazno</option>
                          <option value="NIGHT">Noche</option>
                        </select>
                      </label>
                    </div>
                  </details>
                </div>
              </section>
              <section data-stage="1" hidden={step !== 1}>
                <div className={s.formFields}>
                  <div>
                    <h3>¿Quién puede entrar?</h3>
                    <div className={s.choiceGrid}>
                      {[
                        {
                          value: "PRIVATE",
                          title: "Por invitación",
                          description:
                            "No aparece en Explorar. Se accede con el enlace o código del grupo.",
                        },
                        {
                          value: "PUBLIC",
                          title: "Abierto a la comunidad",
                          description:
                            "Aparece en Explorar para que otras personas puedan sumarse.",
                        },
                      ].map((choice) => (
                        <label
                          className={s.choice}
                          data-selected={visibility === choice.value}
                          key={choice.value}
                        >
                          <input
                            name="visibility"
                            type="radio"
                            checked={visibility === choice.value}
                            onChange={() =>
                              setVisibility(
                                choice.value as "PRIVATE" | "PUBLIC",
                              )
                            }
                          />
                          <strong>{choice.title}</strong>
                          <small>{choice.description}</small>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h3>¿Tiene costo?</h3>
                    <div className={s.choiceGrid}>
                      <label className={s.choice} data-selected={!paid}>
                        <input
                          name="cost"
                          type="radio"
                          checked={!paid}
                          onChange={() => setPaid(false)}
                        />
                        <strong>Gratuito</strong>
                        <small>Se confirma el cupo sin realizar un pago.</small>
                      </label>
                      <label
                        className={s.choice}
                        data-selected={paid}
                        aria-disabled={!canCharge}
                      >
                        <input
                          name="cost"
                          type="radio"
                          checked={paid}
                          disabled={!canCharge}
                          onChange={() => {
                            setPaid(true);
                            setSchedule("FIXED");
                          }}
                        />
                        <strong>De pago</strong>
                        <small>
                          {canCharge
                            ? "El cupo se confirma después del pago."
                            : "Disponible con el perfil de organizador."}
                        </small>
                      </label>
                    </div>
                    {!canCharge && (
                      <div className={s.notice}>
                        <p>
                          Como participante puedes crear planes gratuitos.
                          Activa el perfil de organizador para ofrecer planes de
                          pago; conservarás lo que ya escribiste.
                        </p>
                        <button
                          type="button"
                          className={s.secondary}
                          disabled={pending}
                          onClick={async () => {
                            setPending(true);
                            setError("");
                            try {
                              await api("/auth/profile", {
                                method: "PATCH",
                                body: JSON.stringify({ role: "ORGANIZER" }),
                              });
                              setCanCharge(true);
                              setProfileActivated(true);
                            } catch (e) {
                              setError(errorMessage(e));
                            } finally {
                              setPending(false);
                            }
                          }}
                        >
                          Activar perfil de organizador
                        </button>
                      </div>
                    )}
                  </div>
                  {profileActivated && (
                    <p className={s.notice} role="status">
                      Perfil de organizador activado. Ya puedes elegir un plan
                      de pago.
                    </p>
                  )}
                  {paid && (
                    <label>
                      Precio por persona (USD)
                      <input
                        name="price"
                        type="number"
                        min="0.50"
                        max="99999"
                        step="0.01"
                        required
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                        placeholder="Ej. 12.00"
                      />
                      <small>
                        El mismo precio se mostrará antes de confirmar la
                        reserva. Ser privado no implica tener costo.
                      </small>
                    </label>
                  )}
                  {editing && (
                    <p className={s.muted}>
                      El precio no se puede cambiar mientras haya reservas
                      confirmadas o pagos en curso.
                    </p>
                  )}
                </div>
              </section>
              <section data-stage="2" hidden={step !== 2}>
                <div className={s.formFields}>
                  {editing ? (
                    <>
                      <p className={s.notice}>
                        Las fechas existentes y sus reservas se conservan. Desde
                        la gestión puedes proponer fechas, confirmar asistencia
                        y administrar misiones.
                      </p>
                      {experience.occurrences.map((o) => (
                        <div key={o.id} className={s.notice}>
                          <strong>{date(o.startsAt)}</strong>
                          <p>
                            {o.location} · {o.capacity} cupos
                          </p>
                        </div>
                      ))}
                      <Link
                        className={s.secondary}
                        href={`/gestionar/${experience.id}`}
                      >
                        Gestionar fechas, participantes y misiones{" "}
                        <Icon name="arrow" size={16} />
                      </Link>
                      <small>
                        Guarda tus cambios antes de salir a la gestión del plan.
                      </small>
                    </>
                  ) : (
                    <>
                      {paid ? (
                        <p className={s.notice}>
                          Para un plan de pago, define la fecha, el lugar y los
                          cupos antes de publicarlo.
                        </p>
                      ) : (
                        <div className={s.choiceGrid}>
                          {[
                            {
                              value: "TOGETHER" as const,
                              title: "Lo decidimos juntos",
                              description:
                                "Primero invitas. Después proponen y votan dentro del grupo.",
                            },
                            {
                              value: "FIXED" as const,
                              title: "Ya tengo los detalles",
                              description:
                                "Define el encuentro para que cada persona confirme si va.",
                            },
                          ].map((choice) => (
                            <label
                              key={choice.value}
                              className={s.choice}
                              data-selected={schedule === choice.value}
                            >
                              <input
                                type="radio"
                                name="schedule"
                                checked={schedule === choice.value}
                                onChange={() => setSchedule(choice.value)}
                              />
                              <strong>{choice.title}</strong>
                              <small>{choice.description}</small>
                            </label>
                          ))}
                        </div>
                      )}
                      {schedule === "FIXED" && (
                        <>
                          <div className={s.twoFields}>
                            <label>
                              Inicio
                              <input
                                type="datetime-local"
                                name="startsAt"
                                required
                              />
                            </label>
                            <label>
                              Fin aproximado
                              <input
                                type="datetime-local"
                                name="endsAt"
                                required
                              />
                            </label>
                          </div>
                          <label>
                            Lugar y punto de encuentro
                            <input
                              name="location"
                              required
                              minLength={3}
                              maxLength={200}
                              placeholder="Nombre del lugar, dirección y referencia"
                            />
                          </label>
                          <label>
                            Cupos
                            <input
                              type="number"
                              name="capacity"
                              min={1}
                              max={500}
                              required
                              defaultValue={12}
                            />
                            <small>
                              Una reserva equivale a una persona. Entrar al
                              grupo no ocupa un cupo.
                            </small>
                          </label>
                        </>
                      )}
                    </>
                  )}
                </div>
              </section>
              <section data-stage="3" hidden={step !== 3}>
                <div className={s.formFields}>
                  <h3>{title || "Tu próximo plan"}</h3>
                  <p>{description}</p>
                  <dl className={s.reviewList}>
                    <div>
                      <dt>Acceso</dt>
                      <dd>
                        {visibility === "PRIVATE"
                          ? "Por invitación"
                          : "Abierto a la comunidad"}
                      </dd>
                    </div>
                    <div>
                      <dt>Precio</dt>
                      <dd>
                        {paid
                          ? `$${Number(price || 0).toFixed(2)} por persona`
                          : "Gratuito"}
                      </dd>
                    </div>
                    <div>
                      <dt>Fecha y lugar</dt>
                      <dd>
                        {editing
                          ? "Se conservan los encuentros existentes"
                          : schedule === "TOGETHER"
                            ? "Por decidir con el grupo"
                            : `${snapshot.startsAt ? date(snapshot.startsAt) : ""} · ${snapshot.location ?? ""}`}
                      </dd>
                    </div>
                    {!editing && schedule === "FIXED" && (
                      <div>
                        <dt>Cupos</dt>
                        <dd>{snapshot.capacity} personas</dd>
                      </div>
                    )}
                  </dl>
                  <p className={s.notice}>
                    {editing
                      ? "Guardar actualiza los detalles del plan. Las reservas y misiones se conservan."
                      : visibility === "PUBLIC"
                        ? "Al publicar, el plan aparecerá en Explorar. Después podrás compartir la invitación."
                        : "Al crear el plan, obtendrás el enlace y código de invitación. No aparecerá en Explorar."}
                  </p>
                  <p className={s.muted}>
                    {paid
                      ? "Cada persona confirma su cupo mediante el pago."
                      : "Cada persona confirma su cupo con “Me apunto”."}{" "}
                    Las misiones son opcionales y se agregan desde la gestión
                    del plan.
                  </p>
                </div>
              </section>
            </fieldset>
          </section>
          <div className={s.formFooter}>
            <small>
              {editing
                ? "Puedes guardar desde cualquier sección"
                : `Paso ${step + 1} de 4`}
            </small>
            <div className={s.actions}>
              {step > 0 && (
                <button
                  type="button"
                  disabled={pending}
                  className={s.secondary}
                  onClick={() => go(step - 1)}
                >
                  Atrás
                </button>
              )}
              <button type="submit" disabled={pending} className={s.primary}>
                {pending
                  ? "Guardando…"
                  : editing
                    ? "Guardar cambios"
                    : step === 3
                      ? visibility === "PUBLIC"
                        ? "Publicar plan"
                        : "Crear plan y obtener invitación"
                      : "Continuar"}
                <Icon
                  name={editing || step === 3 ? "check" : "arrow"}
                  size={16}
                />
              </button>
            </div>
          </div>
        </form>
        <aside className={s.preview}>
          <h3>Así se verá tu plan</h3>
          <article className={s.experienceCard}>
            <Cover
              category={experience?.category ?? "Tu próximo plan"}
              theme={experience?.coverTheme}
            />
            <div className={s.cardContent}>
              <span className={s.badge}>
                {visibility === "PRIVATE" ? "Por invitación" : "Público"}
              </span>
              <h2>{title || "El próximo buen recuerdo"}</h2>
              <p className={s.cardDescription}>
                {description || "Cuenta la idea e invita a vivirla."}
              </p>
              <strong>
                {paid
                  ? `$${Number(price || 0).toFixed(2)} por persona`
                  : "Gratuito"}
              </strong>
              <p className={s.previewHint}>
                {editing
                  ? "Tus fechas y reservas se conservan"
                  : schedule === "TOGETHER"
                    ? "Fecha y lugar por decidir"
                    : "Encuentro con fecha definida"}
              </p>
            </div>
          </article>
        </aside>
      </div>
    </>
  );
}
function Edit({ id }: { id: string }) {
  const result = useResource<Experience>(`/manage/${id}`);
  if (result.loading) return <p role="status">Cargando plan…</p>;
  if (result.error)
    return (
      <p className={s.error} role="alert">
        {result.error}
        <button onClick={result.refresh}>Reintentar</button>
      </p>
    );
  return result.data ? <Form experience={result.data} /> : null;
}
export default function PlanForm({ id }: { id?: string }) {
  return (
    <StudioShell breadcrumb={id ? "Editar plan" : "Crear plan"}>
      {id ? <Edit id={id} /> : <Form />}
    </StudioShell>
  );
}
