/**
 * Endpoints sobre certificados de huella de carbono ya emitidos.
 *
 *   - GET /                       (auth shipper) — lista paginada de los
 *                                  certificados emitidos a la empresa
 *                                  shipper activa.
 *   - GET /:tracking_code/verify  (PÚBLICO, SIN AUTH) — devuelve el
 *                                  contenido del sidecar .sig + datos
 *                                  para validación externa con OpenSSL.
 *                                  No requiere ser el dueño del trip;
 *                                  cualquier auditor que tenga el código
 *                                  de tracking puede validar la firma.
 *
 * El endpoint /verify es público a propósito — el modelo de confianza es
 * "publicar lo necesario para que un tercero pueda matemáticamente
 * verificar la firma sin involucrar a Booster". Esto es la garantía ESG
 * típica: el certificado es self-contained.
 *
 * El download del PDF (signed URL) vive en trip-requests-v2.ts porque
 * naturalmente pertenece al namespace shipper-owned.
 */

import { descargarSidecar, versionDePdf } from '@booster-ai/certificate-generator';
import type { Logger } from '@booster-ai/logger';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { asignacionDelViaje } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import { assignments, certificadosViaje, tripMetrics, trips } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { obtenerVigente } from '../services/certificados-versionados.js';
import type { EmitirCertificadoConfig } from '../services/emitir-certificado-viaje.js';
import { lineaMetodoDesdeMetricas } from '../services/linea-metodo-metricas.js';
import { medicionDesdeMetricas } from '../services/medicion-huella-metricas.js';
import { presentacionDesdeMetricas } from '../services/presentacion-huella.js';
import { resumenCertificados } from '../services/resumen-certificados.js';
import { titularCertificado } from '../services/titular-certificado.js';

export function createCertificatesRoutes(opts: {
  db: Db;
  logger: Logger;
  certConfig?: Partial<EmitirCertificadoConfig>;
}) {
  const app = new Hono();

  function requireShipperAuth(c: Context) {
    const userContext = c.get('userContext');
    if (!userContext) {
      return { ok: false as const, response: c.json({ error: 'unauthorized' }, 401) };
    }
    const active = userContext.activeMembership;
    if (!active) {
      return {
        ok: false as const,
        response: c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403),
      };
    }
    if (!active.empresa.isGeneradorCarga) {
      return {
        ok: false as const,
        response: c.json({ error: 'not_a_shipper', code: 'not_a_shipper' }, 403),
      };
    }
    return { ok: true as const, userContext, activeMembership: active };
  }

  // ---------------------------------------------------------------------
  // GET / — listado de certificados emitidos a la empresa shipper activa.
  //
  // Filtros: por defecto solo certificados ya emitidos (issued_at notNull).
  // Orden: descendente por fecha de emisión (los más recientes primero).
  // Paginación simple via limit + offset (cap 100).
  //
  // Por qué no incluir aquí los datos del PDF (download URL): cada signed
  // URL tiene TTL 5 min. Si el listado tiene 100 entries, no tiene sentido
  // generar 100 URLs upfront — la mayoría expirarían sin uso. El frontend
  // pide la URL con GET /trip-requests-v2/:id/certificate/download cuando
  // el usuario realmente click "descargar".
  // ---------------------------------------------------------------------
  app.get('/', async (c) => {
    const auth = requireShipperAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const empresaId = auth.activeMembership.empresa.id;

    const limitRaw = Number(c.req.query('limit') ?? '50');
    const offsetRaw = Number(c.req.query('offset') ?? '0');
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;

    const rows = await opts.db
      .select({
        tripId: trips.id,
        trackingCode: trips.trackingCode,
        originAddress: trips.originAddressRaw,
        destinationAddress: trips.destinationAddressRaw,
        cargoType: trips.cargoType,
        cargoWeightKg: trips.cargoWeightKg,
        kgco2eEstimated: tripMetrics.carbonEmissionsKgco2eEstimated,
        kgco2eActual: tripMetrics.carbonEmissionsKgco2eActual,
        distanceKmEstimated: tripMetrics.distanceKmEstimated,
        distanceKmActual: tripMetrics.distanceKmActual,
        precisionMethod: tripMetrics.precisionMethod,
        glecVersion: tripMetrics.glecVersion,
        // ADR-077 §4 — las tres dimensiones de la línea de método.
        routeDataSource: tripMetrics.routeDataSource,
        coveragePct: tripMetrics.coveragePct,
        certificationLevel: tripMetrics.certificationLevel,
        certificateSha256: tripMetrics.certificateSha256,
        certificateKmsKeyVersion: tripMetrics.certificateKmsKeyVersion,
        certificateIssuedAt: tripMetrics.certificateIssuedAt,
        // ADR-021 §6.4 — empty backhaul.
        factorMatchingAplicado: tripMetrics.factorMatchingAplicado,
        ahorroCo2eVsSinMatchingKgco2e: tripMetrics.ahorroCo2eVsSinMatchingKgco2e,
      })
      .from(tripMetrics)
      .innerJoin(trips, eq(trips.id, tripMetrics.tripId))
      .where(
        and(
          eq(trips.generadorCargaEmpresaId, empresaId),
          isNotNull(tripMetrics.certificateIssuedAt),
        ),
      )
      .orderBy(desc(tripMetrics.certificateIssuedAt))
      .limit(limit)
      .offset(offset);

    // Totales sobre todos los certificados de la empresa, no solo los de
    // esta página (`.specs/una-sola-verdad-por-dato`).
    const resumen = await resumenCertificados({ db: opts.db, empresaId });

    return c.json({
      resumen,
      certificates: rows.map((r) => ({
        trip_id: r.tripId,
        tracking_code: r.trackingCode,
        origin_address: r.originAddress,
        destination_address: r.destinationAddress,
        cargo_type: r.cargoType,
        // El "real" sobreescribe al "estimado" si existe — es lo que el
        // frontend muestra como kg CO2e canónico.
        kg_co2e: r.kgco2eActual ?? r.kgco2eEstimated,
        distance_km: r.distanceKmActual ?? r.distanceKmEstimated,
        precision_method: r.precisionMethod,
        glec_version: r.glecVersion,
        route_data_source: r.routeDataSource,
        coverage_pct: r.coveragePct,
        certification_level: r.certificationLevel,
        // ADR-077 §4 — derivada acá (misma función que el PDF); la UI no la
        // reconstruye. null en certs legacy.
        linea_metodo: lineaMetodoDesdeMetricas(r),
        // ADR-091 — el sello de la cifra en la web (`.specs/sello-huella-toda-la-web`).
        presentacion: presentacionDesdeMetricas(r),
        // `.specs/frente2-cierre` §3.1 — qué se midió y qué le falta al nivel.
        medicion: medicionDesdeMetricas(r, r.cargoWeightKg),
        certificate_sha256: r.certificateSha256,
        certificate_kms_key_version: r.certificateKmsKeyVersion,
        certificate_issued_at: r.certificateIssuedAt,
        // ADR-021 §6.4 — null si el cert es legacy pre-empty-backhaul o
        // si el vehículo no tiene perfil energético. La UI esconde el badge
        // cuando es null.
        factor_matching_aplicado: r.factorMatchingAplicado,
        ahorro_co2e_vs_sin_matching_kgco2e: r.ahorroCo2eVsSinMatchingKgco2e,
      })),
      pagination: { limit, offset, returned: rows.length },
    });
  });

  // ---------------------------------------------------------------------
  // GET /:tracking_code/verify — endpoint PÚBLICO de validación.
  //
  // Sin auth — cualquier auditor con el código BOO-XXXXXX puede validar
  // la firma sin necesidad de credenciales. Devuelve el sidecar JSON
  // que generamos al firmar (incluye sha256 del PDF, firma raw en
  // base64, public key PEM, key version, signed time).
  //
  // El validador externo verifica con:
  //   openssl dgst -sha256 -verify pubkey.pem \
  //     -signature signature.bin certificado.pdf
  //
  // Se publica sin rate-limiting agresivo porque el cost por request es
  // bajo (1 GCS download de un JSON ~3KB) y el caso de uso es
  // legítimo (auditores ESG, reguladores, clientes finales).
  //
  // 404 si el tracking_code no existe o el cert todavía no fue emitido.
  //
  // HC-001 p3a, `?sha256=` (hex de 64 en minúscula; si no, 400): vigente o
  // sin parámetro, igual; reemplazada/revertida: `valid: false`,
  // `firma_autentica: true` y la vigente; otro: `sha256_no_corresponde`.
  // ---------------------------------------------------------------------
  const verifyQuery = z.object({
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/, 'Debe ser un sha256 hexadecimal de 64 caracteres en minúscula.')
      .optional(),
  });
  app.get('/:tracking_code/verify', zValidator('query', verifyQuery), async (c) => {
    const trackingCode = c.req.param('tracking_code');

    if (!opts.certConfig?.certificatesBucket) {
      return c.json({ error: 'certificates_disabled', code: 'certificates_disabled' }, 503);
    }

    // Lookup por tracking_code → trip + empresa_id (necesitamos el path
    // de GCS que está bajo certificates/{empresa_id}/{tracking}.pdf.sig).
    const tripRows = await opts.db
      .select({
        tripId: trips.id,
        generadorEmpresaId: trips.generadorCargaEmpresaId,
        origenAlta: trips.origenAlta,
        transportistaEmpresaId: assignments.empresaId,
        certificateIssuedAt: tripMetrics.certificateIssuedAt,
        certificateSha256: tripMetrics.certificateSha256,
        certificatePdfUrl: tripMetrics.certificatePdfUrl,
      })
      .from(trips)
      .leftJoin(tripMetrics, eq(tripMetrics.tripId, trips.id))
      .leftJoin(assignments, asignacionDelViaje())
      .where(eq(trips.trackingCode, trackingCode))
      .limit(1);
    const trip = tripRows[0];
    if (!trip) {
      return c.json({ error: 'tracking_code_not_found', code: 'tracking_code_not_found' }, 404);
    }
    if (!trip.certificateIssuedAt) {
      return c.json(
        {
          error: 'certificate_not_issued',
          code: 'certificate_not_issued',
        },
        404,
      );
    }
    const { sha256 } = c.req.valid('query');
    if (sha256 && sha256 !== trip.certificateSha256) {
      const [version] = await opts.db
        .select()
        .from(certificadosViaje)
        .where(and(eq(certificadosViaje.tripId, trip.tripId), eq(certificadosViaje.sha256, sha256)))
        .limit(1);
      if (!version || version.estado === 'vigente') {
        return c.json({
          valid: false,
          tracking_code: trackingCode,
          motivo: 'sha256_no_corresponde',
        });
      }
      const vigente = await obtenerVigente(opts.db, trip.tripId);
      return c.json({
        valid: false,
        firma_autentica: true,
        vigente: false,
        tracking_code: trackingCode,
        estado: version.estado,
        version: version.version,
        pdf_sha256: version.sha256,
        emitido_en: version.emitidoEn.toISOString(),
        reemplazado_en: version.reemplazadoEn?.toISOString() ?? null,
        mensaje: vigente
          ? `${version.estado === 'reemplazado' ? 'reemplazado por' : 'revertido; vigente'} v${vigente.version}`
          : version.estado,
        version_vigente: vigente && {
          version: vigente.version,
          pdf_sha256: vigente.sha256,
          emitido_en: vigente.emitidoEn.toISOString(),
        },
      });
    }
    // La carpeta del PDF es la de la titular: el generador o, en un viaje
    // propio con cliente externo, la transportista (`.specs/frente2-cierre` D2).
    const titularId = titularCertificado(
      { generadorCargaEmpresaId: trip.generadorEmpresaId, origenAlta: trip.origenAlta },
      trip.transportistaEmpresaId,
    );
    if (!titularId) {
      // Edge: trip sin titular (anonymous WhatsApp). No debería tener
      // cert (el servicio skipea), pero defensivo.
      return c.json({ error: 'certificate_not_issued', code: 'certificate_not_issued' }, 404);
    }

    // Descargar sidecar JSON desde GCS.
    const sidecar = await descargarSidecar({
      bucket: opts.certConfig.certificatesBucket,
      empresaId: titularId,
      trackingCode,
      // La firma de la versión vigente (reemision-certificado).
      version: versionDePdf(trip.certificatePdfUrl),
    });
    if (!sidecar) {
      // Inconsistencia: DB dice emitido pero el archivo no está en GCS.
      // Loggeamos para que un humano investigue (¿bucket mal seteado?
      // ¿borrado manual?).
      opts.logger.error(
        { trackingCode, empresaId: titularId },
        '/certificates/:tracking/verify: sidecar no encontrado en GCS pese a issued_at notNull',
      );
      return c.json(
        { error: 'certificate_artifacts_missing', code: 'certificate_artifacts_missing' },
        500,
      );
    }

    return c.json({
      valid: true,
      tracking_code: sidecar.trackingCode,
      signed_at: sidecar.signedAt,
      algorithm: sidecar.algorithm,
      kms_key_id: sidecar.kmsKeyId,
      kms_key_version: sidecar.kmsKeyVersion,
      pdf_sha256: sidecar.pdfSha256,
      signature_b64: sidecar.signatureB64,
      cert_pem: sidecar.certPem,
      verify_url: sidecar.verifyUrl,
      // Hint para auditores manuales: cómo validar offline con OpenSSL.
      verification_hint:
        'openssl dgst -sha256 -verify <(echo "$cert_pem" | openssl x509 -pubkey -noout) -signature <(echo "$signature_b64" | base64 -d) certificate.pdf',
    });
  });

  return app;
}
