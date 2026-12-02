export type EventEmail = {
  kind: "PLAN_JOINED" | "RSVP_CONFIRMED";
  fullName: string;
  title: string;
  location?: string;
  startsAt?: Date;
  endsAt?: Date;
  url: string;
  timeZone: string;
};
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
export function eventEmail(input: EventEmail) {
  const confirmed = input.kind === "RSVP_CONFIRMED";
  const heading = confirmed
    ? "¡Tu cupo está confirmado!"
    : "Ya estás en el grupo del evento";
  const subject =
    `${confirmed ? "Asistencia confirmada" : "Te registraste"}: ${input.title}`
      .replace(/[\r\n]/g, " ")
      .slice(0, 200);
  const description = confirmed
    ? "Confirmaste que asistirás y tu cupo quedó reservado. Puedes consultar o cancelar tu asistencia desde Plot antes del inicio."
    : "Te uniste al grupo para organizar este encuentro. Esto todavía no reserva un cupo: cuando el plan esté definido, pulsa «Me apunto» para confirmar que asistirás.";
  const format = (date: Date) =>
    new Intl.DateTimeFormat("es-EC", {
      dateStyle: "full",
      timeStyle: "short",
      timeZone: input.timeZone,
    }).format(date);
  const rows = [
    ["Evento", input.title],
    ["Lugar", input.location || "Por decidir con el grupo"],
    [
      "Inicio",
      input.startsAt ? format(input.startsAt) : "Por decidir con el grupo",
    ],
    ...(input.endsAt ? [["Fin", format(input.endsAt)]] : []),
  ];
  const text = `Hola, ${input.fullName}.\n\n${heading}\n${description}\n\n${rows.map(([label, value]) => `${label}: ${value}`).join("\n")}\nZona horaria: ${input.timeZone}\n\nVer mi plan: ${input.url}\n\nRecibes este correo por tu participación en este evento de Plot.`;
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f7f5fb;font-family:Arial,sans-serif;color:#33283f"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="100%" style="max-width:560px;background:#fff;border:1px solid #e7dfef;border-radius:16px"><tr><td style="padding:32px"><p style="font-size:28px;font-weight:bold;color:#7352d6;margin:0 0 28px">plot.</p><p>Hola, ${escapeHtml(input.fullName)}.</p><h1 style="font-size:24px;line-height:1.3">${heading}</h1><p style="line-height:1.7;color:#655773">${escapeHtml(description)}</p><table role="presentation" width="100%" style="background:#f8f6fc;border-radius:10px;margin:24px 0"><tbody>${rows.map(([label, value]) => `<tr><td style="padding:12px 16px;font-size:12px;color:#766486;vertical-align:top">${label}</td><td style="padding:12px 16px;line-height:1.5;overflow-wrap:anywhere">${escapeHtml(value)}</td></tr>`).join("")}</tbody></table><p style="font-size:12px;color:#766486">Zona horaria: ${escapeHtml(input.timeZone)}</p><p style="margin:28px 0"><a href="${escapeHtml(input.url)}" style="display:inline-block;background:#7352d6;color:white;text-decoration:none;border-radius:8px;padding:14px 22px;font-weight:bold">Ver mi plan</a></p><p style="font-size:12px;line-height:1.6;color:#766486">Recibes este correo por tu participación en este evento de Plot.</p></td></tr></table></td></tr></table></body></html>`;
  return { subject, html, text };
}
