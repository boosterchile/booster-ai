import type { Logger } from '@booster-ai/logger';
import type { Db } from '../db/client.js';
import { runMatching } from './matching.js';
import type { NotifyOfferDeps } from './notify-offer.js';

/**
 * Vuelve a ofertar una carga que quedó sin transportista porque el suyo
 * desistió o no se presentó (ADR-095 §4: «Booster busca reemplazo de
 * inmediato»). Corre después del commit del desistimiento. Si el matching
 * falla, el desistimiento ya quedó registrado: se deja constancia y la carga
 * sigue en `esperando_match`.
 */
export async function buscarReemplazo(opts: {
  db: Db;
  logger: Logger;
  tripId: string;
  notify?: NotifyOfferDeps | undefined;
}): Promise<{ ofertas: number } | null> {
  try {
    const r = await runMatching({
      db: opts.db,
      logger: opts.logger,
      tripId: opts.tripId,
      ...(opts.notify ? { notify: opts.notify } : {}),
    });
    return { ofertas: r.offersCreated };
  } catch (err) {
    opts.logger.error({ err, tripId: opts.tripId }, 'matching tras un desistimiento falló');
    return null;
  }
}
