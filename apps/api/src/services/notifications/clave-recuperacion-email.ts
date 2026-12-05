import type { Logger } from '@booster-ai/logger';
import type { EmailSender } from './email-sender.js';
import { escaparHtml } from './escapar-html.js';

/**
 * El correo con el código para recuperar la clave numérica (ADR-097,
 * `.specs/recuperar-clave-correo`).
 *
 * Lo recibe quien pidió el código en `/restablecer-clave`. El código cambia
 * la clave de la cuenta: nunca entra a un log.
 *
 * **Nunca lanza.** Cuando esto corre el código ya está guardado. La respuesta
 * del endpoint es la misma salga o no el correo; el fallo queda registrado
 * con el id de la cuenta y sin el código.
 */
export async function enviarCorreoRecuperacionClave(opts: {
  sender: EmailSender;
  logger: Logger;
  /** Solo para trazar el envío en los logs. */
  userId: string;
  email: string;
  nombre: string;
  rut: string;
  /** Código en claro. NUNCA debe entrar a un log. */
  codigo: string;
  vigenciaMinutos: number;
  webAppUrl: string;
}): Promise<void> {
  const { sender, logger, userId, email, nombre, rut, codigo, vigenciaMinutos, webAppUrl } = opts;
  const enlace = `${webAppUrl.replace(/\/$/, '')}/restablecer-clave`;

  const text = [
    `Hola ${nombre},`,
    '',
    'Pediste un código para recuperar tu clave de Booster.',
    '',
    'Elige tu clave nueva aquí:',
    enlace,
    '',
    `Tu RUT: ${rut}`,
    `Tu código: ${codigo}`,
    '',
    `El código sirve una sola vez y vence en ${vigenciaMinutos} minutos. Con él eliges una`,
    'clave nueva de 6 dígitos, que solo sabes tú. Tu clave actual sigue',
    'sirviendo hasta que uses el código.',
    '',
    'Si no pediste este código, ignora este correo: tu clave no cambia. Si te',
    'llega más de una vez sin pedirlo, avísanos a soporte@boosterchile.com.',
    '',
    'Booster',
  ].join('\n');

  const html = [
    `<p>Hola ${escaparHtml(nombre)},</p>`,
    '<p>Pediste un código para recuperar tu clave de Booster.</p>',
    `<p><a href="${escaparHtml(enlace)}">Elige tu clave nueva aquí</a></p>`,
    `<p>Tu RUT: <strong>${escaparHtml(rut)}</strong><br>Tu código: <strong>${escaparHtml(codigo)}</strong></p>`,
    `<p>El código sirve una sola vez y vence en ${vigenciaMinutos} minutos. Con él eliges una clave nueva de 6 dígitos, que solo sabes tú. Tu clave actual sigue sirviendo hasta que uses el código.</p>`,
    '<p>Si no pediste este código, ignora este correo: tu clave no cambia. Si te llega más de una vez sin pedirlo, avísanos a soporte@boosterchile.com.</p>',
    '<p>Booster</p>',
  ].join('');

  try {
    const r = await sender.send({
      to: email,
      subject: 'Tu código para recuperar la clave de Booster',
      text,
      html,
    });
    if (!r.enviado) {
      logger.warn(
        { userId, motivo: r.motivo },
        'correo de recuperación de clave no salió — la persona puede pedir otro código o pedirlo a Booster',
      );
    }
  } catch (err) {
    // Solo el tipo del error: el mensaje de un proveedor podría citar el cuerpo.
    logger.error(
      { userId, error: err instanceof Error ? err.name : 'desconocido' },
      'fallo inesperado enviando el correo de recuperación de clave',
    );
  }
}
