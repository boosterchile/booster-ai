import { informeRecorridoPdf } from '@booster-ai/fuel-report';
import type { Context } from 'hono';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { disposicionAdjunto } from './almacen-documentos-flota.js';
import { cargarTrazaPoints, construirResumen } from './obtener-traza-vehiculo.js';

/**
 * El informe de recorrido de un camión en un rango de fechas
 * (`.specs/informe-recorrido-descargable`): la validación del rango, la
 * lectura de la telemetría y el PDF. Lo usan la ruta de la empresa
 * (`GET /vehiculos/:id/informe-recorrido`) y la del panel de plataforma
 * (`GET /admin/plataforma/flota/:id/informe-recorrido`). Cada ruta decide
 * quién puede pedirlo y con qué empresa se busca el camión.
 */

/** Rango máximo de un informe de recorrido (D2). */
export const MAX_DIAS_INFORME_RECORRIDO = 7;
/** La hora de más cubre los 7 días calendario en que Chile atrasa el reloj. */
const MAX_RANGO_INFORME_RECORRIDO_MS = (MAX_DIAS_INFORME_RECORRIDO * 24 + 1) * 60 * 60 * 1000;

/** Query de las dos rutas: la ventana ISO que la pantalla tiene elegida. */
export const informeRecorridoQuerySchema = z.object({
  desde: z.string().datetime({ offset: true }),
  hasta: z.string().datetime({ offset: true }),
});

export type RangoInformeRecorrido =
  | { ok: true; desde: Date; hasta: Date }
  | { ok: false; codigo: 'rango_invalido' | 'rango_muy_amplio' };

export function rangoInformeRecorrido(
  query: z.infer<typeof informeRecorridoQuerySchema>,
): RangoInformeRecorrido {
  const desde = new Date(query.desde);
  const hasta = new Date(query.hasta);
  if (hasta.getTime() <= desde.getTime()) {
    return { ok: false, codigo: 'rango_invalido' };
  }
  if (hasta.getTime() - desde.getTime() > MAX_RANGO_INFORME_RECORRIDO_MS) {
    return { ok: false, codigo: 'rango_muy_amplio' };
  }
  return { ok: true, desde, hasta };
}

/** El 400 de un rango rechazado, igual en las dos rutas. */
export function respuestaRangoRechazado(
  c: Context,
  codigo: 'rango_invalido' | 'rango_muy_amplio',
): Response {
  if (codigo === 'rango_muy_amplio') {
    return c.json(
      { error: 'rango_muy_amplio', code: 'rango_muy_amplio', max_dias: MAX_DIAS_INFORME_RECORRIDO },
      400,
    );
  }
  return c.json({ error: 'rango_invalido', code: 'rango_invalido' }, 400);
}

export interface InformeRecorridoGenerado {
  pdf: Uint8Array;
  /** Puntos de telemetría con posición válida que entraron al informe. */
  puntos: number;
  nombreArchivo: string;
}

/** Lee los puntos del rango y arma el PDF. No decide acceso ni guarda nada. */
export async function generarInformeRecorrido(opts: {
  db: Db;
  vehiculo: { id: string; patente: string };
  /** Razón social de la empresa dueña del camión. */
  empresa: string;
  desde: Date;
  hasta: Date;
}): Promise<InformeRecorridoGenerado> {
  const puntos = await cargarTrazaPoints({
    db: opts.db,
    vehicleId: opts.vehiculo.id,
    desde: opts.desde,
    hasta: opts.hasta,
  });
  const resumen = construirResumen(puntos);
  const pdf = await informeRecorridoPdf({
    patente: opts.vehiculo.patente,
    empresa: opts.empresa,
    desde: opts.desde,
    hasta: opts.hasta,
    emitidoEn: new Date(),
    puntos,
    distanciaKm: resumen.distanciaKm,
    movimientoMin: resumen.duracionMin,
  });
  const dia = opts.desde.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  return {
    pdf,
    puntos: puntos.length,
    nombreArchivo: `informe-recorrido-${opts.vehiculo.patente}-${dia}.pdf`,
  };
}

/** La respuesta con el PDF adjunto, sin caché. */
export function respuestaInformeRecorrido(c: Context, informe: InformeRecorridoGenerado): Response {
  return c.body(new Uint8Array(informe.pdf), 200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': disposicionAdjunto(informe.nombreArchivo),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
}
