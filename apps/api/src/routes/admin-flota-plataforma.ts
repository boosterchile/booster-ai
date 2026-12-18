import { type Presentacion, presentacionNivel } from '@booster-ai/certificate-generator';
import type { Logger } from '@booster-ai/logger';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { asignacionDelViaje, viajeDeLaAsignacion } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import { asignacionConVehiculo } from '../db/configuracion-de-asignacion.js';
import {
  analisisCombustible,
  assignments,
  descargasInformeRecorrido,
  empresas,
  telemetryPoints,
  tripMetrics,
  trips,
  users,
  vehicles,
} from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { requirePlatformAdmin } from '../middleware/require-platform-admin.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { leerResultado } from '../services/analisis-combustible.js';
import {
  generarInformeRecorrido,
  informeRecorridoQuerySchema,
  rangoInformeRecorrido,
  respuestaInformeRecorrido,
  respuestaRangoRechazado,
} from '../services/informe-recorrido-de-vehiculo.js';
import { ultimasPosicionesDeVehiculos } from '../services/ultimas-posiciones-vehiculos.js';

/**
 * La flota de todas las empresas, para el panel de plataforma
 * (`.specs/flota-plataforma`). Solo lectura, salvo el registro de descargas.
 *
 *   GET /admin/plataforma/flota       todos los vehículos con su última posición
 *   GET /admin/plataforma/flota/:id   la ficha: vehículo, lectura de CAN, viajes y certificados
 *   GET /admin/plataforma/flota/:id/informe-recorrido    el recorrido de un rango en PDF
 *   GET /admin/plataforma/flota/:id/descargas-recorrido  las últimas descargas de ese informe
 *
 * El informe de recorrido (`.specs/informe-recorrido-descargable`, entrega 3)
 * lo descarga solo el personal con el permiso `descargar_informe_recorrido`
 * (ADR-102), y cada descarga deja una fila en `descargas_informe_recorrido`:
 * es lo único que estas rutas escriben.
 *
 * La posición de los vehículos de un cliente es un dato sensible: cada
 * consulta queda en el log con el correo de quien la hizo.
 */

/** Tope de la lista. Si se alcanza, la respuesta lo dice con `truncada`. */
const MAX_VEHICULOS = 2000;
/** Ventana sobre la que se cuenta lo que el equipo envía por CAN. */
const VENTANA_CAN_DIAS = 3;
/** Viajes del vehículo que se leen para contar; la ficha muestra los más recientes. */
const MAX_VIAJES = 1000;
const VIAJES_EN_FICHA = 10;

const idSchema = z.string().uuid();
const consultas = getBusinessCounter('flota_plataforma_consultas_total');
const informesRecorrido = getBusinessCounter('informes_recorrido_descargados_total');
/** Descargas del informe que muestra la ficha de un camión. */
const DESCARGAS_EN_FICHA = 10;

const NIVELES = ['primario_verificable', 'secundario_modeled', 'secundario_default'] as const;
const PRESENTACIONES = [
  'primario',
  'medido_teltonika',
  'estimado',
] as const satisfies readonly Presentacion[];

export function createAdminFlotaPlataformaRoutes(opts: { db: Db; logger: Logger }): Hono {
  const app = new Hono();

  app.get('/', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    return withBusinessSpan({ name: 'flota_plataforma.lista' }, async (span) => {
      // rls-allowlist: consulta de plataforma sobre todas las empresas — protegida por requirePlatformAdmin.
      const filas = await opts.db
        .select({
          id: vehicles.id,
          plate: vehicles.plate,
          empresaId: vehicles.empresaId,
          empresaNombre: empresas.legalName,
          vehicleType: vehicles.vehicleType,
          capacityKg: vehicles.capacityKg,
          vehicleStatus: vehicles.vehicleStatus,
          teltonika_imei: vehicles.teltonikaImei,
          teltonika_imei_espejo: vehicles.teltonikaImeiEspejo,
          analisis: analisisCombustible.resultado,
        })
        .from(vehicles)
        .innerJoin(empresas, eq(empresas.id, vehicles.empresaId))
        .leftJoin(analisisCombustible, eq(analisisCombustible.vehiculoId, vehicles.id))
        .orderBy(asc(empresas.legalName), asc(vehicles.plate))
        .limit(MAX_VEHICULOS + 1);
      const truncada = filas.length > MAX_VEHICULOS;
      const visibles = truncada ? filas.slice(0, MAX_VEHICULOS) : filas;
      const posiciones = await ultimasPosicionesDeVehiculos(opts.db, visibles);

      const vehiculos = visibles.map((v) => {
        const punto = posiciones.get(v.id);
        const conCoordenada = punto && punto.latitude != null && punto.longitude != null;
        return {
          id: v.id,
          patente: v.plate,
          empresa: { id: v.empresaId, nombre: v.empresaNombre },
          tipo: v.vehicleType,
          capacidad_kg: v.capacityKg,
          estado: v.vehicleStatus,
          teltonika_imei: v.teltonika_imei ?? v.teltonika_imei_espejo,
          // Lo que manda el equipo (`.specs/fuente-combustible-por-datos`); null sin análisis.
          fuente_detectada: v.analisis
            ? (leerResultado(v.analisis)?.fuente_detectada.fuente ?? null)
            : null,
          posicion: conCoordenada
            ? {
                latitud: Number.parseFloat(punto.latitude ?? ''),
                longitud: Number.parseFloat(punto.longitude ?? ''),
                velocidad_kmh: punto.speed_kmh,
                registrada_en: punto.timestamp_device.toISOString(),
                fuente: v.teltonika_imei
                  ? 'teltonika'
                  : v.teltonika_imei_espejo
                    ? 'espejo'
                    : 'movil',
              }
            : null,
        };
      });

      setResultAttributes(span, { 'booster.flota.vehiculos': vehiculos.length });
      consultas.add(1, { vista: 'lista' });
      opts.logger.info(
        { adminEmail: admin.adminEmail, vehiculos: vehiculos.length, truncada },
        'panel de plataforma: consulta de la flota de todas las empresas',
      );
      return c.json({ vehiculos, ...(truncada ? { truncada: true } : {}) });
    });
  });

  app.get('/:id', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    const noExiste = () => c.json({ error: 'vehiculo_not_found', code: 'vehiculo_not_found' }, 404);
    const id = idSchema.safeParse(c.req.param('id'));
    if (!id.success) {
      return noExiste();
    }
    const vehiculoId = id.data;

    return withBusinessSpan(
      { name: 'flota_plataforma.ficha', attributes: { 'booster.vehicle_id': vehiculoId } },
      async () => {
        // rls-allowlist: consulta de plataforma sobre cualquier empresa — protegida por requirePlatformAdmin.
        const [v] = await opts.db
          .select({
            id: vehicles.id,
            plate: vehicles.plate,
            empresaId: vehicles.empresaId,
            empresaNombre: empresas.legalName,
            empresaRut: empresas.rut,
            vehicleType: vehicles.vehicleType,
            brand: vehicles.brand,
            model: vehicles.model,
            year: vehicles.year,
            fuelType: vehicles.fuelType,
            capacityKg: vehicles.capacityKg,
            curbWeightKg: vehicles.curbWeightKg,
            consumptionLPer100kmBaseline: vehicles.consumptionLPer100kmBaseline,
            capacidadEstanqueL: vehicles.capacidadEstanqueL,
            vehicleStatus: vehicles.vehicleStatus,
            teltonika_imei: vehicles.teltonikaImei,
            teltonika_imei_espejo: vehicles.teltonikaImeiEspejo,
            analisis: analisisCombustible.resultado,
          })
          .from(vehicles)
          .innerJoin(empresas, eq(empresas.id, vehicles.empresaId))
          .leftJoin(analisisCombustible, eq(analisisCombustible.vehiculoId, vehicles.id))
          .where(eq(vehicles.id, vehiculoId))
          .limit(1);
        if (!v) {
          return noExiste();
        }

        // Lo que el equipo envió de verdad en la ventana, contra lo configurado.
        let can: Record<string, unknown> | null = null;
        if (v.teltonika_imei) {
          const desde = new Date(Date.now() - VENTANA_CAN_DIAS * 24 * 60 * 60 * 1000);
          const con = (elemento: string) =>
            sql<number>`count(*) filter (where ${telemetryPoints.ioData} ? ${elemento})::int`;
          // rls-allowlist: telemetría del vehículo tomado por id — protegida por requirePlatformAdmin.
          const [lecturas] = await opts.db
            .select({
              puntos: sql<number>`count(*)::int`,
              con83: con('83'),
              con84: con('84'),
              con89: con('89'),
              ultima: sql<Date | null>`max(${telemetryPoints.timestampDevice})`,
            })
            .from(telemetryPoints)
            .where(
              and(
                eq(telemetryPoints.vehicleId, vehiculoId),
                gt(telemetryPoints.timestampDevice, desde),
              ),
            )
            .limit(1);
          const con83 = lecturas?.con83 ?? 0;
          const deteccion = v.analisis
            ? (leerResultado(v.analisis)?.fuente_detectada ?? null)
            : null;
          const ultima = lecturas?.ultima ? new Date(lecturas.ultima) : null;
          can = {
            fuente_detectada: deteccion?.fuente ?? null,
            ventana_dias: VENTANA_CAN_DIAS,
            puntos: lecturas?.puntos ?? 0,
            con_combustible_83: con83,
            con_nivel_84: lecturas?.con84 ?? 0,
            con_nivel_89: lecturas?.con89 ?? 0,
            ultima_lectura_en: ultima ? ultima.toISOString() : null,
            // Mandaba combustible en los 30 días del análisis y ya no
            // (`.specs/combustible-claro`, entrega 1).
            aviso: deteccion?.dejo_de_enviar_en ? 'dejo_de_enviar_combustible' : null,
            dejo_de_enviar_en: deteccion?.dejo_de_enviar_en ?? null,
          };
        }

        const delVehiculo = await opts.db
          // rls-allowlist: viajes del vehículo tomado por id — protegida por requirePlatformAdmin.
          .select({
            trackingCode: trips.trackingCode,
            status: assignments.status,
            deliveredAt: assignments.deliveredAt,
            certificationLevel: tripMetrics.certificationLevel,
            routeDataSource: tripMetrics.routeDataSource,
            coveragePct: tripMetrics.coveragePct,
            certificateIssuedAt: tripMetrics.certificateIssuedAt,
          })
          .from(assignments)
          .innerJoin(trips, asignacionDelViaje())
          .leftJoin(tripMetrics, viajeDeLaAsignacion(tripMetrics.tripId))
          .where(asignacionConVehiculo(vehiculoId))
          .orderBy(desc(assignments.acceptedAt))
          .limit(MAX_VIAJES);
        const entregados = delVehiculo.filter((a) => a.status === 'entregado');
        const certificados = Object.fromEntries(
          NIVELES.map((nivel) => [
            nivel,
            entregados.filter((a) => a.certificateIssuedAt && a.certificationLevel === nivel)
              .length,
          ]),
        );

        // ADR-091: la presentación sale de la misma función que usa el PDF.
        const presentacionDe = (a: (typeof delVehiculo)[number]): Presentacion | null =>
          a.certificateIssuedAt
            ? presentacionNivel({
                ...(a.certificationLevel ? { certificationLevel: a.certificationLevel } : {}),
                ...(a.routeDataSource ? { routeDataSource: a.routeDataSource } : {}),
                ...(a.coveragePct == null ? {} : { coveragePct: Number(a.coveragePct) }),
              }).presentacion
            : null;
        const porPresentacion = Object.fromEntries(
          PRESENTACIONES.map((p) => [p, entregados.filter((a) => presentacionDe(a) === p).length]),
        );

        consultas.add(1, { vista: 'ficha' });
        opts.logger.info(
          { adminEmail: admin.adminEmail, vehiculoId, empresaId: v.empresaId },
          'panel de plataforma: consulta de la ficha de un vehículo',
        );
        return c.json({
          vehiculo: {
            id: v.id,
            patente: v.plate,
            empresa: { id: v.empresaId, nombre: v.empresaNombre, rut: v.empresaRut },
            tipo: v.vehicleType,
            marca: v.brand,
            modelo: v.model,
            anio: v.year,
            combustible: v.fuelType,
            capacidad_kg: v.capacityKg,
            peso_vacio_kg: v.curbWeightKg,
            consumo_l_por_100km_base:
              v.consumptionLPer100kmBaseline == null
                ? null
                : Number(v.consumptionLPer100kmBaseline),
            capacidad_estanque_l: v.capacidadEstanqueL,
            estado: v.vehicleStatus,
            teltonika_imei: v.teltonika_imei,
            teltonika_imei_espejo: v.teltonika_imei_espejo,
          },
          can,
          viajes: {
            entregados: entregados.length,
            en_curso: delVehiculo.filter((a) => a.status === 'asignado' || a.status === 'recogido')
              .length,
            certificados: {
              ...certificados,
              sin_certificado: entregados.filter((a) => !a.certificateIssuedAt).length,
              por_presentacion: porPresentacion,
            },
            ultimos: delVehiculo.slice(0, VIAJES_EN_FICHA).map((a) => ({
              codigo_seguimiento: a.trackingCode,
              estado: a.status,
              entregado_en: a.deliveredAt ? a.deliveredAt.toISOString() : null,
              nivel_certificacion: a.certificationLevel,
              certificado_emitido: a.certificateIssuedAt != null,
              presentacion_certificado: presentacionDe(a),
            })),
          },
        });
      },
    );
  });

  // El acceso se decide antes de validar la query: quien no tiene el permiso
  // recibe su 401 o 403 también con las fechas mal escritas.
  const exigirPermisoDeDescarga: MiddlewareHandler = async (c, next) => {
    const admin = requirePlatformAdmin(c, { permiso: 'descargar_informe_recorrido' });
    if (!admin.ok) {
      return admin.response;
    }
    return next();
  };

  app.get(
    '/:id/informe-recorrido',
    exigirPermisoDeDescarga,
    zValidator('query', informeRecorridoQuerySchema),
    async (c) => {
      const admin = requirePlatformAdmin(c, { permiso: 'descargar_informe_recorrido' });
      if (!admin.ok) {
        return admin.response;
      }
      return entregarInforme(c, admin, c.req.valid('query'));
    },
  );

  async function entregarInforme(
    c: Context,
    admin: Extract<ReturnType<typeof requirePlatformAdmin>, { ok: true }>,
    query: z.infer<typeof informeRecorridoQuerySchema>,
  ): Promise<Response> {
    const rango = rangoInformeRecorrido(query);
    if (!rango.ok) {
      informesRecorrido.add(1, { resultado: rango.codigo, origen: 'plataforma' });
      return respuestaRangoRechazado(c, rango.codigo);
    }
    const noExiste = () => {
      informesRecorrido.add(1, { resultado: 'no_encontrado', origen: 'plataforma' });
      return c.json({ error: 'vehiculo_not_found', code: 'vehiculo_not_found' }, 404);
    };
    const id = idSchema.safeParse(c.req.param('id'));
    if (!id.success) {
      return noExiste();
    }
    // rls-allowlist: consulta de plataforma sobre cualquier empresa — protegida por requirePlatformAdmin.
    const [vehiculo] = await opts.db
      .select({
        id: vehicles.id,
        patente: vehicles.plate,
        empresaId: vehicles.empresaId,
        empresaNombre: empresas.legalName,
      })
      .from(vehicles)
      .innerJoin(empresas, eq(empresas.id, vehicles.empresaId))
      .where(eq(vehicles.id, id.data))
      .limit(1);
    if (!vehiculo) {
      return noExiste();
    }

    return withBusinessSpan(
      {
        name: 'flota_plataforma.informe_recorrido',
        attributes: { 'booster.vehicle_id': vehiculo.id },
      },
      async (span) => {
        const informe = await generarInformeRecorrido({
          db: opts.db,
          vehiculo,
          empresa: vehiculo.empresaNombre,
          desde: rango.desde,
          hasta: rango.hasta,
        });
        // La descarga se guarda antes de entregar el PDF: si falla, no hay descarga.
        // rls-allowlist: registro de plataforma de la descarga — protegida por requirePlatformAdmin.
        await opts.db.insert(descargasInformeRecorrido).values({
          usuarioId: admin.userContext.user.id,
          vehiculoId: vehiculo.id,
          empresaId: vehiculo.empresaId,
          desde: rango.desde,
          hasta: rango.hasta,
          puntos: informe.puntos,
        });
        informesRecorrido.add(1, {
          resultado: informe.puntos > 0 ? 'descargado' : 'sin_reportes',
          origen: 'plataforma',
        });
        setResultAttributes(span, {
          'booster.informe_recorrido.puntos': informe.puntos,
          'booster.informe_recorrido.bytes': informe.pdf.byteLength,
        });
        opts.logger.info(
          {
            adminEmail: admin.adminEmail,
            vehiculoId: vehiculo.id,
            empresaId: vehiculo.empresaId,
            desde: query.desde,
            hasta: query.hasta,
            puntos: informe.puntos,
            bytes: informe.pdf.byteLength,
          },
          'panel de plataforma: informe de recorrido generado',
        );
        return respuestaInformeRecorrido(c, informe);
      },
    );
  }

  app.get('/:id/descargas-recorrido', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    const id = idSchema.safeParse(c.req.param('id'));
    if (!id.success) {
      return c.json({ error: 'vehiculo_not_found', code: 'vehiculo_not_found' }, 404);
    }
    const vehiculoId = id.data;
    return withBusinessSpan(
      {
        name: 'flota_plataforma.descargas_recorrido',
        attributes: { 'booster.vehicle_id': vehiculoId },
      },
      async (span) => {
        const filas = await listarDescargas(vehiculoId);
        setResultAttributes(span, { 'booster.descargas_recorrido.filas': filas.length });
        consultas.add(1, { vista: 'descargas_recorrido' });
        opts.logger.info(
          { adminEmail: admin.adminEmail, vehiculoId, filas: filas.length },
          'panel de plataforma: descargas del informe de recorrido consultadas',
        );
        return c.json({
          descargas: filas.map((f) => ({
            id: f.id,
            usuario_nombre: f.usuarioNombre,
            usuario_email: f.usuarioEmail,
            desde: f.desde.toISOString(),
            hasta: f.hasta.toISOString(),
            puntos: f.puntos,
            creado_en: f.creadoEn.toISOString(),
          })),
        });
      },
    );
  });

  function listarDescargas(vehiculoId: string) {
    return (
      opts.db
        .select({
          id: descargasInformeRecorrido.id,
          usuarioNombre: users.fullName,
          usuarioEmail: users.email,
          desde: descargasInformeRecorrido.desde,
          hasta: descargasInformeRecorrido.hasta,
          puntos: descargasInformeRecorrido.puntos,
          creadoEn: descargasInformeRecorrido.creadoEn,
        })
        // rls-allowlist: registro de plataforma de las descargas — protegida por requirePlatformAdmin.
        .from(descargasInformeRecorrido)
        .innerJoin(users, eq(users.id, descargasInformeRecorrido.usuarioId))
        .where(eq(descargasInformeRecorrido.vehiculoId, vehiculoId))
        .orderBy(desc(descargasInformeRecorrido.creadoEn))
        .limit(DESCARGAS_EN_FICHA)
    );
  }

  return app;
}
