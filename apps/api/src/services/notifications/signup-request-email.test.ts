import type { Logger } from '@booster-ai/logger';
import { describe, expect, it, vi } from 'vitest';
import type { EmailMessage, EmailSendResult, EmailSender } from './email-sender.js';
import {
  EmailSignupRequestNotifier,
  enlaceDeAlta,
  plazoEnPalabras,
} from './signup-request-email.js';

// `.specs/frente4-alta-primer-viaje` §2 y §3: aviso por correo de cada
// solicitud nueva a los administradores y enlace de alta al aprobado.

function makeLogger() {
  const info = vi.fn();
  const warn = vi.fn();
  const error = vi.fn();
  const noop = () => undefined;
  const logger = {
    trace: noop,
    debug: noop,
    info,
    warn,
    error,
    fatal: noop,
    child: () => logger,
  } as unknown as Logger;
  return { logger, info, warn, error };
}

function makeSender(resultado: EmailSendResult | Error = { enviado: true, id: 'x' }) {
  const enviados: EmailMessage[] = [];
  const sender: EmailSender = {
    send: vi.fn(async (msg: EmailMessage) => {
      enviados.push(msg);
      if (resultado instanceof Error) {
        throw resultado;
      }
      return resultado;
    }),
  };
  return { sender, enviados };
}

const WEB = 'https://app.boosterchile.com';
const TOKEN = 'tok.secreto.123';

function notifier(sender: EmailSender, logger: Logger) {
  return new EmailSignupRequestNotifier({ sender, logger, webAppUrl: WEB, ttlHoras: 72 });
}

describe('plazoEnPalabras y enlaceDeAlta', () => {
  it('días exactos en días, el resto en horas', () => {
    expect(plazoEnPalabras(72)).toBe('3 días');
    expect(plazoEnPalabras(24)).toBe('1 día');
    expect(plazoEnPalabras(12)).toBe('12 horas');
    expect(plazoEnPalabras(1)).toBe('1 hora');
  });

  it('arma el enlace con la URL del servidor y el token codificado', () => {
    expect(enlaceDeAlta(`${WEB}/`, 'a b+c')).toBe(`${WEB}/onboarding-admin?token=a+b%2Bc`);
  });
});

describe('EmailSignupRequestNotifier.notifyAdminsOfNewRequest', () => {
  it('envía un correo a cada destinatario con los datos y el enlace al panel', async () => {
    const { sender, enviados } = makeSender();
    const { logger } = makeLogger();
    const r = await notifier(sender, logger).notifyAdminsOfNewRequest({
      requestId: 'req-1',
      solicitud: {
        nombreCompleto: 'Ana Pérez',
        email: 'ana@transportes.cl',
        empresa: 'Transportes del Sur',
        tipoSolicitante: 'transporta_carga',
        telefono: '+56912345678',
      },
      destinatarios: ['a@boosterchile.com', 'b@boosterchile.com'],
      correlationId: 'c-1',
    });

    expect(r).toEqual({ enviados: 2 });
    expect(enviados.map((m) => m.to)).toEqual(['a@boosterchile.com', 'b@boosterchile.com']);
    const msg = enviados[0];
    expect(msg?.subject).toBe('Nueva solicitud de acceso: Ana Pérez (Transportes del Sur)');
    expect(msg?.text).toContain('Empresa: Transportes del Sur');
    expect(msg?.text).toContain('Qué hace: Transporta carga');
    expect(msg?.text).toContain('Teléfono: +56912345678');
    expect(msg?.text).toContain(`${WEB}/app/platform-admin/signup-requests`);
  });

  it('sin los datos opcionales dice que no los indicó y escapa el HTML', async () => {
    const { sender, enviados } = makeSender();
    const { logger } = makeLogger();
    await notifier(sender, logger).notifyAdminsOfNewRequest({
      requestId: 'req-2',
      solicitud: { nombreCompleto: '<img src=x onerror=alert(1)>', email: 'x@y.cl' },
      destinatarios: ['a@boosterchile.com'],
      correlationId: 'c-2',
    });
    const msg = enviados[0];
    expect(msg?.text).toContain('Empresa: No la indicó');
    expect(msg?.text).toContain('Qué hace: No lo indicó');
    expect(msg?.html).not.toContain('<img');
    expect(msg?.html).toContain('&lt;img');
  });

  it('cuenta solo los que salieron; un sender que lanza no corta el resto', async () => {
    const { logger, warn, error } = makeLogger();
    const fallido = makeSender({ enviado: false, motivo: 'error_proveedor' });
    const r1 = await notifier(fallido.sender, logger).notifyAdminsOfNewRequest({
      requestId: 'req-3',
      solicitud: { nombreCompleto: 'Ana', email: 'a@b.cl' },
      destinatarios: ['a@boosterchile.com', 'b@boosterchile.com'],
      correlationId: 'c-3',
    });
    expect(r1).toEqual({ enviados: 0 });
    expect(warn).toHaveBeenCalledTimes(2);

    const lanza = makeSender(new Error('boom'));
    const r2 = await notifier(lanza.sender, logger).notifyAdminsOfNewRequest({
      requestId: 'req-4',
      solicitud: { nombreCompleto: 'Ana', email: 'a@b.cl' },
      destinatarios: ['a@boosterchile.com', 'b@boosterchile.com'],
      correlationId: 'c-4',
    });
    expect(r2).toEqual({ enviados: 0 });
    expect(lanza.enviados).toHaveLength(2);
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe('EmailSignupRequestNotifier.notifyUserOfApproval', () => {
  it('envía el enlace de alta al correo de la solicitud, sin el token en el log', async () => {
    const { sender, enviados } = makeSender();
    const { logger, info } = makeLogger();
    const r = await notifier(sender, logger).notifyUserOfApproval({
      requestId: 'req-1',
      userEmail: 'ana@transportes.cl',
      nombre: 'Ana Pérez',
      loginLinkUrl: `${WEB}/login`,
      correlationId: 'c-1',
      onboardingToken: TOKEN,
    });

    expect(r).toEqual({ enviado: true });
    expect(enviados).toHaveLength(1);
    const msg = enviados[0];
    expect(msg?.to).toBe('ana@transportes.cl');
    expect(msg?.subject).toBe('Tu acceso a Booster');
    expect(msg?.text).toContain(enlaceDeAlta(WEB, TOKEN));
    expect(msg?.text).toContain('vence en 3 días');
    expect(msg?.html).toContain(enlaceDeAlta(WEB, TOKEN));
    expect(JSON.stringify(info.mock.calls)).not.toContain(TOKEN);
  });

  it('sin token no envía nada', async () => {
    const { sender, enviados } = makeSender();
    const { logger } = makeLogger();
    const r = await notifier(sender, logger).notifyUserOfApproval({
      requestId: 'req-2',
      userEmail: 'ana@transportes.cl',
      nombre: 'Ana',
      loginLinkUrl: `${WEB}/login`,
      correlationId: 'c-2',
    });
    expect(r).toEqual({ enviado: false });
    expect(enviados).toHaveLength(0);
  });

  it('un proveedor caído devuelve enviado=false sin lanzar', async () => {
    const { sender } = makeSender(new Error('red'));
    const { logger, error } = makeLogger();
    const r = await notifier(sender, logger).notifyUserOfApproval({
      requestId: 'req-3',
      userEmail: 'ana@transportes.cl',
      nombre: 'Ana',
      loginLinkUrl: `${WEB}/login`,
      correlationId: 'c-3',
      onboardingToken: TOKEN,
    });
    expect(r).toEqual({ enviado: false });
    expect(JSON.stringify(error.mock.calls)).not.toContain(TOKEN);
  });
});

describe('EmailSignupRequestNotifier.notifyUserOfRejection', () => {
  it('solo registra en el log', async () => {
    const { sender, enviados } = makeSender();
    const { logger, info } = makeLogger();
    await notifier(sender, logger).notifyUserOfRejection({
      requestId: 'req-1',
      userEmail: 'ana@transportes.cl',
      reason: 'duplicada',
      correlationId: 'c-1',
    });
    expect(enviados).toHaveLength(0);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'signup-request.notify.user.rejected',
        reason: 'duplicada',
      }),
      expect.any(String),
    );
  });
});
