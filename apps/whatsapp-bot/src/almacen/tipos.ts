/**
 * Lo que el bot guarda fuera del proceso: sesiones de conversación
 * (`bot:session:*`) y el dedupe de webhooks de Twilio (`bot:dedup:*`).
 *
 * Es el subconjunto de ioredis que el bot usa, con la misma forma, para que
 * un cliente `ioredis` y `AlmacenBotViaApi` sean intercambiables según
 * `ALMACEN_EFIMERO` (.specs/retiro-memorystore).
 */
export interface AlmacenBot {
  get(clave: string): Promise<string | null>;
  set(clave: string, valor: string, modo: 'EX', segundos: number): Promise<unknown>;
  set(
    clave: string,
    valor: string,
    modo: 'EX',
    segundos: number,
    condicion: 'NX',
  ): Promise<'OK' | null>;
  del(clave: string): Promise<number>;
}
