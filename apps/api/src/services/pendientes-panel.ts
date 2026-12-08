import {
  DIAS_INVITACION_POR_VENCER,
  type OrigenInvitacionPanel,
  type PendientePanel,
  type PendientesPanel,
  TIPOS_PENDIENTE_PANEL,
  type TipoPendientePanel,
} from '@booster-ai/shared-schemas';
import { and, eq, gt, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  analisisCombustible,
  desistimientosTransportista,
  desviacionesCombustible,
  invitacionesCorreoCuenta,
  pendingDevices,
  solicitudesBooster,
  solicitudesRegistro,
  users,
  vehicles,
} from '../db/schema.js';
import { leerResultado } from './analisis-combustible.js';

/**
 * Lo que espera a alguien de Booster, con su antigüedad, para el Inicio del
 * panel de administración (`.specs/frente10-panel-pendientes`). Solo lectura
 * y de toda la plataforma: quien llama ya pasó `requirePlatformAdmin`.
 *
 * Cada tipo cuenta lo mismo que lista la pantalla donde se atiende. `desde` es
 * cuándo empezó a esperar el más antiguo; en las invitaciones no hay espera
 * sino plazo, y va `vence_en` con el vencimiento más próximo.
 */

const DIA_MS = 24 * 3_600_000;

type Db_ = Pick<Db, 'select'>;

interface Cuenta {
  cantidad: number;
  desde: Date | null;
}

function leerCuenta(fila: { n: string | number; desde: Date | string | null } | undefined): Cuenta {
  const cantidad = Number(fila?.n ?? 0);
  const desde = fila?.desde ? new Date(fila.desde) : null;
  return { cantidad, desde: cantidad > 0 ? desde : null };
}

async function solicitudesAcceso(db: Db_): Promise<Cuenta> {
  // rls-allowlist: solicitudes de acceso de la plataforma, previas a toda empresa; panel de administración (requirePlatformAdmin).
  const filas = await db
    .select({
      n: sql<string>`count(*)`,
      desde: sql<Date | null>`min(${solicitudesRegistro.solicitadoEn})`,
    })
    .from(solicitudesRegistro)
    .where(eq(solicitudesRegistro.estado, 'pendiente_aprobacion'));
  return leerCuenta(filas[0]);
}

interface InvitacionPorVencer {
  origen: OrigenInvitacionPanel;
  venceEn: Date;
}

async function invitacionesPorVencer(db: Db_, ahora: Date): Promise<InvitacionPorVencer[]> {
  const limite = new Date(ahora.getTime() + DIAS_INVITACION_POR_VENCER * DIA_MS);

  // rls-allowlist: enlaces de alta de solicitudes aprobadas, previos a toda empresa; panel de administración (requirePlatformAdmin).
  const enlaces = await db
    .select({ venceEn: solicitudesRegistro.expiraEn })
    .from(solicitudesRegistro)
    .where(
      and(
        eq(solicitudesRegistro.estado, 'aprobado'),
        isNotNull(solicitudesRegistro.tokenHash),
        isNull(solicitudesRegistro.consumidoEn),
        gt(solicitudesRegistro.expiraEn, ahora),
        lte(solicitudesRegistro.expiraEn, limite),
      ),
    );

  const codigos = await db
    .select({ venceEn: users.activacionVenceEn, esPersonal: users.isPlatformAdmin })
    .from(users)
    .where(
      and(
        isNotNull(users.activationPinHash),
        gt(users.activacionVenceEn, ahora),
        lte(users.activacionVenceEn, limite),
      ),
    );

  // rls-allowlist: invitaciones por correo a personal de Booster y a stakeholders, sin empresa; panel de administración (requirePlatformAdmin).
  const correos = await db
    .select({ venceEn: invitacionesCorreoCuenta.expiraEn, tipo: invitacionesCorreoCuenta.tipo })
    .from(invitacionesCorreoCuenta)
    .where(
      and(
        isNull(invitacionesCorreoCuenta.consumidoEn),
        gt(invitacionesCorreoCuenta.expiraEn, ahora),
        lte(invitacionesCorreoCuenta.expiraEn, limite),
      ),
    );

  const lista: InvitacionPorVencer[] = [];
  for (const e of enlaces) {
    if (e.venceEn) {
      lista.push({ origen: 'enlace_alta', venceEn: e.venceEn });
    }
  }
  for (const c of codigos) {
    if (c.venceEn) {
      lista.push({
        origen: c.esPersonal ? 'codigo_personal' : 'codigo_empresa',
        venceEn: c.venceEn,
      });
    }
  }
  for (const c of correos) {
    lista.push({
      origen: c.tipo === 'stakeholder' ? 'correo_stakeholder' : 'correo_personal',
      venceEn: c.venceEn,
    });
  }
  return lista.sort((a, b) => a.venceEn.getTime() - b.venceEn.getTime());
}

/**
 * Camiones no retirados con equipo Teltonika que no entregan combustible: su
 * análisis no detecta ninguna fuente, o todavía no tienen análisis legible.
 * Esperan desde que dejaron de enviar; si nunca enviaron, desde que se asoció
 * el equipo; y si eso no quedó registrado, desde que se creó el camión.
 */
async function camionesSinLectura(db: Db_): Promise<Cuenta> {
  // rls-allowlist: camiones con equipo de toda la plataforma; panel de administración (requirePlatformAdmin).
  const filas = await db
    .select({
      id: vehicles.id,
      creadoEn: vehicles.createdAt,
      resultado: analisisCombustible.resultado,
    })
    .from(vehicles)
    .leftJoin(analisisCombustible, eq(analisisCombustible.vehiculoId, vehicles.id))
    .where(and(isNotNull(vehicles.teltonikaImei), ne(vehicles.vehicleStatus, 'retirado')));

  const sinLectura: Array<{ id: string; creadoEn: Date; dejoDeEnviarEn: string | null }> = [];
  for (const fila of filas) {
    const analisis = fila.resultado ? leerResultado(fila.resultado) : null;
    if (analisis && analisis.fuente_detectada.fuente !== 'ninguna') {
      continue;
    }
    sinLectura.push({
      id: fila.id,
      creadoEn: fila.creadoEn,
      dejoDeEnviarEn: analisis?.fuente_detectada.dejo_de_enviar_en ?? null,
    });
  }
  if (sinLectura.length === 0) {
    return { cantidad: 0, desde: null };
  }

  const asociaciones = await db
    .select({
      vehiculoId: pendingDevices.assignedToVehicleId,
      asignadoEn: pendingDevices.assignedAt,
    })
    .from(pendingDevices)
    .where(and(eq(pendingDevices.status, 'aprobado'), isNotNull(pendingDevices.assignedAt)));
  const asociadoEn = new Map<string, Date>();
  for (const a of asociaciones) {
    if (a.vehiculoId && a.asignadoEn) {
      const previa = asociadoEn.get(a.vehiculoId);
      if (!previa || a.asignadoEn > previa) {
        asociadoEn.set(a.vehiculoId, a.asignadoEn);
      }
    }
  }

  let desde: Date | null = null;
  for (const camion of sinLectura) {
    const espera = camion.dejoDeEnviarEn
      ? new Date(camion.dejoDeEnviarEn)
      : (asociadoEn.get(camion.id) ?? camion.creadoEn);
    if (!desde || espera < desde) {
      desde = espera;
    }
  }
  return { cantidad: sinLectura.length, desde };
}

async function equiposSinVehiculo(db: Db_): Promise<Cuenta> {
  const filas = await db
    .select({
      n: sql<string>`count(*)`,
      desde: sql<Date | null>`min(${pendingDevices.firstConnectionAt})`,
    })
    .from(pendingDevices)
    .where(eq(pendingDevices.status, 'pendiente'));
  return leerCuenta(filas[0]);
}

async function solicitudesABooster(db: Db_): Promise<Cuenta> {
  // rls-allowlist: solicitudes «Pedir a Booster» abiertas de todas las empresas; panel de administración (requirePlatformAdmin).
  const filas = await db
    .select({
      n: sql<string>`count(*)`,
      desde: sql<Date | null>`min(${solicitudesBooster.creadaEn})`,
    })
    .from(solicitudesBooster)
    .where(eq(solicitudesBooster.estado, 'abierta'));
  return leerCuenta(filas[0]);
}

async function desistimientosPorResolver(db: Db_): Promise<Cuenta> {
  // rls-allowlist: desistimientos con causa por acreditar de todas las empresas; panel de administración (requirePlatformAdmin).
  const filas = await db
    .select({
      n: sql<string>`count(*)`,
      desde: sql<Date | null>`min(${desistimientosTransportista.desistidoEn})`,
    })
    .from(desistimientosTransportista)
    .where(eq(desistimientosTransportista.resolucion, 'pendiente'));
  return leerCuenta(filas[0]);
}

async function desviacionesPorRevisar(db: Db_): Promise<Cuenta> {
  // rls-allowlist: desviaciones de combustible sin resolver de todas las empresas; panel de administración (requirePlatformAdmin).
  const filas = await db
    .select({
      n: sql<string>`count(*)`,
      desde: sql<Date | null>`min(${desviacionesCombustible.inicio})`,
    })
    .from(desviacionesCombustible)
    .where(
      and(
        ne(desviacionesCombustible.estado, 'descartada'),
        isNull(desviacionesCombustible.resolucion),
        // La que el método retiró ya no espera a nadie (`.specs/desviaciones-fuera-del-metodo`, D1).
        sql`coalesce(${desviacionesCombustible.datos}->'marca'->>'tipo', '') <> 'retirada_por_metodo'`,
      ),
    );
  return leerCuenta(filas[0]);
}

export async function pendientesPanel(opts: {
  db: Db_;
  ahora?: Date | undefined;
}): Promise<PendientesPanel> {
  const { db } = opts;
  const ahora = opts.ahora ?? new Date();

  const invitaciones = await invitacionesPorVencer(db, ahora);
  const cuentas: Record<Exclude<TipoPendientePanel, 'invitaciones_por_vencer'>, Cuenta> = {
    solicitudes_acceso: await solicitudesAcceso(db),
    camiones_sin_lectura: await camionesSinLectura(db),
    equipos_sin_vehiculo: await equiposSinVehiculo(db),
    solicitudes_booster: await solicitudesABooster(db),
    desistimientos_por_resolver: await desistimientosPorResolver(db),
    desviaciones_por_revisar: await desviacionesPorRevisar(db),
  };

  const pendientes: PendientePanel[] = TIPOS_PENDIENTE_PANEL.map((tipo) => {
    if (tipo === 'invitaciones_por_vencer') {
      const proxima = invitaciones[0];
      return {
        tipo,
        cantidad: invitaciones.length,
        desde: null,
        vence_en: proxima ? proxima.venceEn.toISOString() : null,
        origen_proximo: proxima ? proxima.origen : null,
      };
    }
    const cuenta = cuentas[tipo];
    return {
      tipo,
      cantidad: cuenta.cantidad,
      desde: cuenta.desde ? cuenta.desde.toISOString() : null,
      vence_en: null,
      origen_proximo: null,
    };
  });

  return { calculado_en: ahora.toISOString(), pendientes };
}
