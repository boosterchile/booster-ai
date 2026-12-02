import type { Logger } from '@booster-ai/logger';
import type { TipoSolicitante } from '@booster-ai/shared-schemas';
import type { EmailSender } from './email-sender.js';
import { escaparHtml } from './escapar-html.js';

/**
 * Avisos por correo del flujo de solicitud de acceso → aprobación
 * (`.specs/frente4-alta-primer-viaje` §2 y §3).
 *
 * Hasta el frente 4 este archivo solo escribía logs: la solicitud no avisaba a
 * nadie y el enlace de alta lo copiaba a mano quien aprobaba. Ahora:
 *
 *   - cada solicitud nueva avisa por correo a las personas con acceso al panel;
 *   - quien es aprobado recibe su enlace de alta en su correo.
 *
 * **Nunca lanza.** Cuando esto corre, la solicitud o la aprobación ya están
 * guardadas: un proveedor caído no puede deshacerlas. El resultado dice si el
 * correo salió y el fallo queda en el log, sin el cuerpo (lleva el token).
 */

export type { TipoSolicitante };

/** Lo que la persona escribió al pedir acceso. */
export interface DatosSolicitud {
  nombreCompleto: string;
  email: string;
  empresa?: string | null;
  tipoSolicitante?: TipoSolicitante | null;
  telefono?: string | null;
}

export interface SignupRequestNotifier {
  /** Avisa a las personas con acceso al panel que llegó una solicitud nueva. */
  notifyAdminsOfNewRequest(opts: {
    requestId: string;
    solicitud: DatosSolicitud;
    /** Correos de destino, ya sin repetir. */
    destinatarios: readonly string[];
    correlationId: string;
  }): Promise<{ enviados: number }>;

  /** Envía al aprobado su enlace de alta. */
  notifyUserOfApproval(opts: {
    requestId: string;
    userEmail: string;
    nombre: string;
    loginLinkUrl: string;
    correlationId: string;
    /**
     * Token de un solo uso del alta. NUNCA debe loguearse en claro. Sin token
     * (modo viejo, sin alta por enlace) no hay enlace que enviar.
     */
    onboardingToken?: string;
  }): Promise<{ enviado: boolean }>;

  /** Rechazo: solo queda en el log (fuera de alcance del frente 4). */
  notifyUserOfRejection(opts: {
    requestId: string;
    userEmail: string;
    reason?: string;
    correlationId: string;
  }): Promise<void>;
}

const TIPO_EN_PALABRAS: Record<TipoSolicitante, string> = {
  envia_carga: 'Envía carga',
  transporta_carga: 'Transporta carga',
};

/** «72 horas» → «3 días»; «12 horas» queda en horas. */
export function plazoEnPalabras(horas: number): string {
  if (horas >= 24 && horas % 24 === 0) {
    const dias = horas / 24;
    return dias === 1 ? '1 día' : `${dias} días`;
  }
  return horas === 1 ? '1 hora' : `${horas} horas`;
}

/** Enlace de alta: `<web>/onboarding-admin?token=…`, armado con la URL del servidor. */
export function enlaceDeAlta(webAppUrl: string, token: string): string {
  const url = new URL('/onboarding-admin', webAppUrl);
  url.searchParams.set('token', token);
  return url.toString();
}

export class EmailSignupRequestNotifier implements SignupRequestNotifier {
  private readonly sender: EmailSender;
  private readonly logger: Logger;
  private readonly webAppUrl: string;
  private readonly ttlHoras: number;

  constructor(opts: {
    sender: EmailSender;
    logger: Logger;
    /** `WEB_APP_URL`: base de los enlaces de los correos. */
    webAppUrl: string;
    /** `ONBOARDING_TOKEN_TTL_HOURS`: vigencia del enlace de alta. */
    ttlHoras: number;
  }) {
    this.sender = opts.sender;
    this.logger = opts.logger;
    this.webAppUrl = opts.webAppUrl;
    this.ttlHoras = opts.ttlHoras;
  }

  async notifyAdminsOfNewRequest(opts: {
    requestId: string;
    solicitud: DatosSolicitud;
    destinatarios: readonly string[];
    correlationId: string;
  }): Promise<{ enviados: number }> {
    const { solicitud } = opts;
    const panel = new URL('/app/platform-admin/signup-requests', this.webAppUrl).toString();
    const filas: Array<[string, string]> = [
      ['Nombre', solicitud.nombreCompleto],
      ['Empresa', solicitud.empresa ?? 'No la indicó'],
      [
        'Qué hace',
        solicitud.tipoSolicitante ? TIPO_EN_PALABRAS[solicitud.tipoSolicitante] : 'No lo indicó',
      ],
      ['Correo', solicitud.email],
      ['Teléfono', solicitud.telefono ?? 'No lo indicó'],
    ];
    const quien = solicitud.empresa
      ? `${solicitud.nombreCompleto} (${solicitud.empresa})`
      : solicitud.nombreCompleto;
    const subject = `Nueva solicitud de acceso: ${quien}`;
    const text = [
      'Llegó una solicitud de acceso a Booster.',
      '',
      ...filas.map(([k, v]) => `${k}: ${v}`),
      '',
      'Para aprobarla o rechazarla, entra al panel:',
      panel,
      '',
      'Booster',
    ].join('\n');
    const html = [
      '<p>Llegó una solicitud de acceso a Booster.</p>',
      `<p>${filas.map(([k, v]) => `${escaparHtml(k)}: <strong>${escaparHtml(v)}</strong>`).join('<br>')}</p>`,
      `<p><a href="${escaparHtml(panel)}">Aprobar o rechazar en el panel</a></p>`,
      '<p>Booster</p>',
    ].join('');

    let enviados = 0;
    for (const to of opts.destinatarios) {
      if (await this.enviarSinLanzar({ to, subject, text, html }, opts)) {
        enviados += 1;
      }
    }
    this.logger.info(
      {
        event: 'signup-request.notify.admin',
        correlationId: opts.correlationId,
        requestId: opts.requestId,
        destinatarios: opts.destinatarios.length,
        enviados,
      },
      'signup-request: aviso de solicitud nueva a los administradores',
    );
    return { enviados };
  }

  async notifyUserOfApproval(opts: {
    requestId: string;
    userEmail: string;
    nombre: string;
    loginLinkUrl: string;
    correlationId: string;
    onboardingToken?: string;
  }): Promise<{ enviado: boolean }> {
    if (!opts.onboardingToken) {
      this.logger.info(
        {
          event: 'signup-request.notify.user.approved',
          correlationId: opts.correlationId,
          requestId: opts.requestId,
          onboardingTokenIssued: false,
        },
        'signup-request: aprobada sin enlace de alta; no hay correo que enviar',
      );
      return { enviado: false };
    }
    const enlace = enlaceDeAlta(this.webAppUrl, opts.onboardingToken);
    const plazo = plazoEnPalabras(this.ttlHoras);
    const text = [
      `Hola ${opts.nombre},`,
      '',
      'Aprobamos tu solicitud de acceso a Booster.',
      '',
      'Para crear tu empresa y entrar, abre este enlace:',
      enlace,
      '',
      `El enlace sirve una sola vez y vence en ${plazo}. En él vas a registrar tu`,
      'empresa, tu RUT y tu clave de 6 dígitos, que solo sabes tú. De ahí en',
      'adelante entras con tu RUT y esa clave.',
      '',
      'Si no pediste acceso, ignora este correo y avísanos a soporte@boosterchile.com.',
      '',
      'Booster',
    ].join('\n');
    const html = [
      `<p>Hola ${escaparHtml(opts.nombre)},</p>`,
      '<p>Aprobamos tu solicitud de acceso a Booster.</p>',
      `<p><a href="${escaparHtml(enlace)}">Crea tu empresa y entra</a></p>`,
      `<p>El enlace sirve una sola vez y vence en ${plazo}. En él vas a registrar tu empresa, tu RUT y <strong>tu clave</strong> de 6 dígitos, que solo sabes tú. De ahí en adelante entras con tu RUT y esa clave.</p>`,
      '<p>Si no pediste acceso, ignora este correo y avísanos a soporte@boosterchile.com.</p>',
      '<p>Booster</p>',
    ].join('');
    const enviado = await this.enviarSinLanzar(
      { to: opts.userEmail, subject: 'Tu acceso a Booster', text, html },
      opts,
    );
    this.logger.info(
      {
        event: 'signup-request.notify.user.approved',
        correlationId: opts.correlationId,
        requestId: opts.requestId,
        // REDACTADO: el token y el enlace nunca entran al log.
        onboardingTokenIssued: true,
        enviado,
      },
      'signup-request: enlace de alta para el aprobado',
    );
    return { enviado };
  }

  async notifyUserOfRejection(opts: {
    requestId: string;
    userEmail: string;
    reason?: string;
    correlationId: string;
  }): Promise<void> {
    this.logger.info(
      {
        event: 'signup-request.notify.user.rejected',
        correlationId: opts.correlationId,
        requestId: opts.requestId,
        ...(opts.reason ? { reason: opts.reason } : {}),
      },
      'signup-request: solicitud rechazada (sin correo)',
    );
  }

  /** `send` no lanza por contrato; esto cubre un sender que sí lo haga. */
  private async enviarSinLanzar(
    msg: { to: string; subject: string; text: string; html: string },
    ctx: { requestId: string; correlationId: string },
  ): Promise<boolean> {
    try {
      const r = await this.sender.send(msg);
      if (!r.enviado) {
        this.logger.warn(
          { correlationId: ctx.correlationId, requestId: ctx.requestId, motivo: r.motivo },
          'signup-request: correo no salió',
        );
      }
      return r.enviado;
    } catch (err) {
      this.logger.error(
        {
          correlationId: ctx.correlationId,
          requestId: ctx.requestId,
          error: err instanceof Error ? err.name : 'desconocido',
        },
        'signup-request: fallo inesperado enviando el correo',
      );
      return false;
    }
  }
}
