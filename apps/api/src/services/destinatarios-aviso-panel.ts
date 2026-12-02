import { esEmailDeRelleno } from '@booster-ai/shared-schemas';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';

/**
 * Correos de las personas con acceso al panel de Booster, para avisarles de
 * una solicitud de acceso nueva (`.specs/frente4-alta-primer-viaje` §2).
 *
 * Misma regla que `tieneAccesoPlataforma`: la cuenta marcada como personal
 * (`es_admin_plataforma`) y en estado `activo`, más la lista de respaldo
 * `BOOSTER_PLATFORM_ADMIN_EMAILS`. Un correo de relleno (`esEmailDeRelleno`:
 * el sintético de Firebase `…@boosterchile.invalid` o `pending-rut-…`) no
 * tiene buzón y se omite.
 *
 * Sin repetir y en minúsculas: una persona marcada que además está en la lista
 * recibe un solo correo.
 */
export async function destinatariosAvisoPanel(opts: {
  db: Db;
  lista: readonly string[];
}): Promise<string[]> {
  const marcadas = await opts.db
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.isPlatformAdmin, true), eq(users.status, 'activo')));

  const correos = new Set<string>();
  for (const { email } of marcadas) {
    agregar(correos, email);
  }
  for (const email of opts.lista) {
    agregar(correos, email);
  }
  return [...correos].sort();
}

function agregar(correos: Set<string>, email: string): void {
  const normalizado = email.trim().toLowerCase();
  if (normalizado.length === 0 || !normalizado.includes('@') || esEmailDeRelleno(normalizado)) {
    return;
  }
  correos.add(normalizado);
}
