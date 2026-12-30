/**
 * Almacén efímero del api: contadores de límites de intentos, tickets del SSE,
 * dedupe de eventos de seguridad, cachés y el estado del bot de WhatsApp.
 *
 * Es el subconjunto de comandos de ioredis que el api usa de verdad, con la
 * misma forma. Así un cliente `ioredis` y `AlmacenEfimeroPostgres` son
 * intercambiables sin tocar la lógica de los middlewares (que es defensa de
 * seguridad y tiene sus tests propios), y el cambio de backend es una variable
 * de entorno (`ALMACEN_EFIMERO`). Spec: `.specs/retiro-memorystore/spec.md`.
 *
 * Semántica que ambos backends cumplen:
 * - `multi().incr(k).expire(k, s, 'NX').exec()`: contador compartido entre
 *   instancias; la ventana parte en el primer incremento y no se renueva.
 * - `set(k, v, 'EX', s, 'NX')`: toma la clave solo si no existe o ya venció
 *   (`'OK'`), si no devuelve `null`. Es atómico frente a llamadas simultáneas.
 * - `getdel(k)`: lee y borra en una sola operación (tickets de un solo uso).
 * - Lo vencido no se ve nunca, aunque la fila siga en la tabla.
 * - Un fallo del backend se propaga como excepción: cada llamador decide si
 *   falla cerrado (límites, tickets) o abierto (cachés, dedupe del bot).
 */
export interface PipelineKv {
  incr(clave: string): PipelineKv;
  expire(clave: string, segundos: number, modo: 'NX'): PipelineKv;
  exec(): Promise<Array<[Error | null, unknown]> | null>;
}

export interface ClienteKv {
  get(clave: string): Promise<string | null>;
  set(clave: string, valor: string, modo: 'EX', segundos: number): Promise<unknown>;
  set(
    clave: string,
    valor: string,
    modo: 'EX',
    segundos: number,
    condicion: 'NX',
  ): Promise<'OK' | null>;
  getdel(clave: string): Promise<string | null>;
  del(clave: string): Promise<number>;
  multi(): PipelineKv;
}
