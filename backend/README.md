# API Express de Plot

MVC sencillo: rutas → controladores → Prisma/PostgreSQL. Las vistas están en Next.js.

```sh
npm run dev
npm run build
npm test
```

`npm test` requiere la base aislada `plot_test` y `.env.test`. Consultar el [README principal](../README.md) para preparar el entorno.

- `POST /api/auth/register`: fullName, email, password, confirmPassword y role (PARTICIPANT u ORGANIZER).
- `POST /api/auth/login`: email y password.
- `GET /api/auth/me`: usuario autenticado.
- `POST /api/auth/logout`: cierra la sesión.
- `GET/POST /api/experiences`: listar planes propios y del grupo / crear un borrador del editor anterior.
- `GET/PUT/DELETE /api/experiences/:id`: consultar, actualizar o eliminar una experiencia propia.
- `GET /api/health`: estado del proceso HTTP, sin consultar la base.

Para las escrituras se debe enviar `Origin: http://localhost:3000` (o el FRONTEND_URL configurado). El navegador lo envía al usar el frontend. Las operaciones protegidas requieren también la cookie de sesión.

Contrato de respuestas, MVC y pruebas: [README principal](../README.md).

Los módulos finales incorporan catálogo, fechas, reservas, salas, votaciones, misiones, asistencia y reseñas. Los servicios de reservas y salas encapsulan sus transacciones. Consulta [ENTREGA_FINAL.md](../ENTREGA_FINAL.md) para las rutas nuevas y reglas.

- `POST /api/plans`: crea inmediatamente un plan activo y su grupo; privado por defecto, sin aprobación.
- `POST /api/rooms/:id/options`: permite a miembros proponer fecha y lugar dentro de su plan.
- Los planes privados no aparecen en el catálogo y su detalle requiere pertenecer al grupo.


## Correos de eventos

- Al unirse al grupo de un plan se prepara `PLAN_JOINED`: inscripción al grupo, sin cupo reservado. Las salas antiguas sin experiencia asociada no generan este correo.
- Al confirmar «Me apunto», o al verificar un pago de Stripe que crea la reserva, se prepara `RSVP_CONFIRMED`: cupo confirmado. No significa que el organizador ya haya registrado la asistencia efectiva.
- El destinatario se obtiene de la cuenta autenticada, no del cuerpo de la petición. Las plantillas HTML y texto incluyen nombre del evento, lugar, inicio/fin, zona horaria y enlace al plan. Si no hay fecha elegida, el primer mensaje indica que se decide en grupo.

Configurar en `backend/.env` y en Vercel (producción):

```dotenv
RESEND_API_KEY=re_clave_del_proveedor
EMAIL_FROM=notificaciones@tu-dominio-verificado.com
EMAIL_TIME_ZONE=America/Guayaquil
```

El ejemplo no es una clave ni un remitente operativo. Resend requiere verificar el dominio para enviar a destinatarios arbitrarios; su dirección de pruebas solo permite envíos restringidos. Nunca guardar credenciales reales en Git. Tras cambiar variables en Vercel, volver a desplegar.

La tabla `EmailNotification` guarda el mensaje junto a la inscripción/reserva en la misma transacción. Un fallo de correo no revierte la inscripción. Sin configuración, los mensajes quedan `PENDING`; no se simula un envío exitoso. `SENT` significa aceptado por el servidor de correo, no garantiza entrega a la bandeja de entrada.

Cada inscripción y cada nueva confirmación tienen una clave única. Repetir la petición o un doble clic no genera otro mensaje. Si se cancela y vuelve a confirmar, se genera una confirmación nueva. Antes de enviar se omiten confirmaciones canceladas, antiguas o de encuentros que ya comenzaron. No se generan correos retroactivos para todas las reservas existentes.

Se intenta enviar antes de responder a la acción, con un timeout de seis segundos por correo y un máximo de cinco por lote. Los reintentos conservan el mismo contenido, remitente y clave de idempotencia de Resend. Tras cinco intentos fallidos, o 23 horas desde el primer intento incierto, el mensaje queda `FAILED` para revisión y no se reenvía automáticamente, evitando superar la ventana de idempotencia de 24 horas del proveedor.

Las siguientes acciones del usuario vuelven a procesar sus correos pendientes cuando vence la espera. Para procesar un lote global manualmente:

```sh
npm --prefix backend run email:retry
```

También existe `POST /api/admin/notifications/retry`, protegido por sesión ADMIN y origen válido. No se ha contratado ni configurado un cron externo: si se necesitan reintentos periódicos sin actividad de usuarios, programar ese procesamiento en el entorno de despliegue. Consultar `status`, `attempts` y `lastError` en Prisma Studio; los errores almacenados no incluyen claves ni respuestas del proveedor.

Documentación del proveedor: [Enviar correo](https://resend.com/docs/api-reference/emails/send-email) y [claves de idempotencia](https://resend.com/docs/dashboard/emails/idempotency-keys).

Prisma CLI usa `DATABASE_URL_UNPOOLED` cuando está disponible (Neon/Vercel) para conservar la sesión y los bloqueos de migración. La API sigue usando `DATABASE_URL` con pooling. En local, Prisma usa `DATABASE_URL` como alternativa.

### Gmail sin dominio propio

Configura `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER` con el Gmail remitente y `SMTP_PASS` con una contraseña de aplicación (verificación en dos pasos requerida). SMTP tiene prioridad sobre Resend y usa el propio `SMTP_USER` como remitente. Guarda las variables también en Vercel y vuelve a desplegar. No publiques la contraseña en Git.

La conexión usa TLS, verificación de certificado y tiempos de espera limitados. Gmail tiene cuotas y restricciones antispam; aceptación SMTP no garantiza entrega en bandeja de entrada. Los errores SMTP quedan `FAILED` para revisión: no se reintenta automáticamente una entrega incierta, ya que SMTP no ofrece la idempotencia de Resend. Tampoco se repite una entrega cuyo proceso murió con una concesión de envío vencida. El Message-ID estable ayuda a rastrear el correo, pero no garantiza deduplicación del proveedor. Las pruebas no pueden usar credenciales reales: se requiere transporte simulado cuando `NODE_ENV=test`.

Las 50 pruebas incluyen aceptación SMTP, petición repetida, error incierto y recuperación de un proceso interrumpido sin reenviar.

## Moderación, reportes y pagos (diciembre 2026)

- `DELETE /api/admin/experiences/:id` requiere ADMIN y realiza eliminación lógica (`deletedAt`): oculta el evento y su grupo, cancela próximas fechas/reservas y resuelve reportes abiertos. Conserva referencias de pagos y asistencia pasada; no depende de borrar claves foráneas. La eliminación es idempotente y no permite republicar el evento. Los propietarios conservan la restricción de eliminación física cuando hay reservas/propuestas.
- `POST /api/experiences/:id/reports` exige sesión y acceso al evento. Motivos permitidos, descripción de 10–1000 caracteres, límite de solicitudes y un reporte por usuario/evento. La identidad del denunciante solo se expone a ADMIN. Moderación permite revisar, resolver con motivo o eliminar el evento.
- Stripe: la API gratuita rechaza eventos de pago. Checkout valida privacidad, publicación, fecha elegida y capacidad con transacciones serializables. Un `CheckoutAttempt` retiene el cupo hasta la caducidad (31 minutos), fija el importe del servidor y reutiliza la sesión con idempotencia. Tarjetas únicamente. Los reintentos de transacción aplican espera progresiva.
- `POST /api/checkout/webhook` usa cuerpo crudo y firma `STRIPE_WEBHOOK_SECRET`, antes de los middlewares de JSON y Origin. Registrar `checkout.session.completed`, `checkout.session.expired` y `checkout.session.async_payment_succeeded`. La página de retorno y el webhook comparten confirmación idempotente y validan importe, moneda, usuario, fecha y sesión. Se crean grupo/reserva/correos en la misma transacción.
- No se reactivan reservas canceladas al repetir un webhook antiguo. Se puede iniciar un pago nuevo después de cancelar. Los pagos tardíos sin cupo y los eventos eliminados durante el pago quedan `REFUND_REQUIRED`: no sobrevende ni presenta un cupo falso. El administrador los encuentra en Moderación → Pagos que requieren revisión.
- **Los reembolsos se gestionan manualmente en Stripe.** Cancelar o eliminar no devuelve dinero automáticamente. El panel conserva las referencias de pagos cancelados, incluso después de su gestión externa. Las sesiones antiguas creadas antes de esta integración sin `attemptId` requieren revisión manual. La clave actualmente configurada es de prueba: no está habilitado el cobro real.
- Pruebas: `npm test`, `npm run test:pages` (tras build del frontend). `node --env-file=.env.test --import tsx scripts/stripe-smoke.ts` exige `plot_test` y `sk_test_`, crea/reutiliza/expira Checkout real sin completar pagos ni enviar correos. La confirmación pagada se prueba mediante transporte simulado y webhooks firmados localmente.

## Perfiles y formulario unificado

- PARTICIPANT puede participar en cualquier plan y crear planes gratuitos. ORGANIZER añade la creación de planes de pago; ADMIN gestiona todos los planes y los roles. Los controles de precio se aplican en los endpoints de creación y edición, no solo en los botones.
- Las cuentas nuevas completan una bienvenida después del primer login. `PATCH /api/auth/profile` acepta PARTICIPANT u ORGANIZER y guarda `onboardingCompletedAt`; nunca permite autoasignar ADMIN. Activar organizador conserva la cuenta, planes y reservas. Un organizador sigue pudiendo participar sin alternar roles.
- `/cuenta` explica los permisos y permite activar organizador. El formulario también ofrece la activación sin perder lo escrito. `/admin/usuarios` permite buscar cuentas y asignar roles; no admite quitar el acceso administrativo propio ni dejar el sistema sin administradores. No permite convertir a participante a quien conserva planes de pago activos.
- La migración conserva las cuentas existentes sin forzar otra bienvenida. Los participantes que ya tenían planes de pago se convierten en organizadores para preservar su funcionamiento.
- Crear y editar usan el mismo formulario: experiencia, acceso/precio, fecha/cupos y resumen. En edición se puede abrir cualquier sección y guardar directamente. Las fechas con participantes y las misiones se gestionan desde la gestión del plan, sin sobrescribirlas al editar detalles.
- Público/por invitación es independiente de gratuito/de pago. Los planes gratuitos pueden decidir fecha/lugar en grupo. Los planes de pago requieren fecha definida al crearse o publicarse. El precio no cambia con reservas confirmadas o pagos en curso. No se introdujo revisión previa para publicar ni se modificó la integración de Stripe.
