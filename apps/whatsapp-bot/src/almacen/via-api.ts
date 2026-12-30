import type { Logger } from '@booster-ai/logger';
import { GoogleAuth } from 'google-auth-library';
import type { AlmacenBot } from './tipos.js';

/**
 * `AlmacenBot` sobre `POST /internal/almacen-bot` del api, que guarda en la
 * tabla `almacen_efimero` de Cloud SQL (.specs/retiro-memorystore). El bot no
 * tiene acceso a la base; el api sí, y ya lo llama con OIDC para
 * `/trip-requests`. Mismo SA, mismo audience, mismo token cacheado por
 * google-auth-library.
 *
 * Errores: cualquier respuesta que no sea 200 lanza. El webhook ya trata el
 * fallo del dedupe como "procesar igual" y el de la sesión como error del
 * mensaje, igual que cuando fallaba Redis.
 */

interface Peticion {
  url: string;
  method: 'POST';
  data: unknown;
  headers: Record<string, string>;
  timeout: number;
}

/** Lo mínimo del cliente de google-auth-library; el test pasa uno falso. */
export interface ClienteOidc {
  request<T>(p: Peticion): Promise<{ status: number; data: T }>;
}

const TIMEOUT_MS = 3000;

export class AlmacenBotViaApi implements AlmacenBot {
  private readonly obtenerCliente: () => Promise<ClienteOidc>;

  constructor(
    private readonly opts: {
      apiUrl: string;
      audience: string;
      logger: Logger;
      /** Inyectable para tests; por defecto, GoogleAuth con el SA del servicio. */
      obtenerCliente?: () => Promise<ClienteOidc>;
    },
  ) {
    const auth = new GoogleAuth();
    this.obtenerCliente =
      opts.obtenerCliente ?? (() => auth.getIdTokenClient(opts.audience) as Promise<ClienteOidc>);
  }

  async get(clave: string): Promise<string | null> {
    const r = await this.llamar<{ valor: string | null }>({ op: 'get', clave });
    return r.valor ?? null;
  }

  set(clave: string, valor: string, modo: 'EX', segundos: number): Promise<unknown>;
  set(
    clave: string,
    valor: string,
    modo: 'EX',
    segundos: number,
    condicion: 'NX',
  ): Promise<'OK' | null>;
  async set(
    clave: string,
    valor: string,
    _modo: 'EX',
    segundos: number,
    condicion?: 'NX',
  ): Promise<'OK' | null> {
    const r = await this.llamar<{ resultado: 'OK' | null }>({
      op: 'set',
      clave,
      valor,
      ttlSegundos: segundos,
      ...(condicion === 'NX' ? { soloSiNoExiste: true } : {}),
    });
    return r.resultado === 'OK' ? 'OK' : null;
  }

  async del(clave: string): Promise<number> {
    const r = await this.llamar<{ borradas: number }>({ op: 'del', clave });
    return r.borradas;
  }

  private async llamar<T>(cuerpo: Record<string, unknown>): Promise<T> {
    const cliente = await this.obtenerCliente();
    const res = await cliente.request<T>({
      url: `${this.opts.apiUrl}/internal/almacen-bot`,
      method: 'POST',
      data: cuerpo,
      headers: { 'content-type': 'application/json' },
      timeout: TIMEOUT_MS,
    });
    if (res.status !== 200) {
      this.opts.logger.warn(
        { status: res.status, op: cuerpo.op },
        'almacen-bot: respuesta inesperada del api',
      );
      throw new Error(`almacen-bot: el api respondió ${res.status}`);
    }
    return res.data;
  }
}
