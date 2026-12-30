/**
 * Chat shipper↔transportista por assignment (P3.a — endpoints REST).
 *
 * Endpoints:
 *   - POST   /assignments/:id/messages                       — enviar mensaje
 *   - GET    /assignments/:id/messages                       — listar (cursor pagination)
 *   - PATCH  /assignments/:id/messages/read                  — marcar como leído
 *   - POST   /assignments/:id/messages/photo-upload-url      — signed URL GCS PUT
 *   - POST   /assignments/:id/messages/:msgId/photo-url      — signed URL GCS GET (privadas)
 *
 * Permisos:
 *   - SHIPPER: el user pertenece a la empresa que es generador_carga del trip
 *     que tiene este assignment.
 *   - CARRIER: el user pertenece a la empresa que es dueña del assignment
 *     (assignment.empresa_id).
 *   - Cualquier otro user → 403 forbidden.
 *
 * Estados que permiten escritura:
 *   - assignment.status ∈ {asignado, recogido}: ambos lados pueden escribir.
 *     (Viaje T2 `asignado` / `en_proceso`. `estado_asignacion` NO tiene
 *     `en_proceso` — ese valor es del viaje.)
 *   - assignment.status ∈ {entregado, cancelado}: read-only (los GET y PATCH
 *     read funcionan, pero POST nuevo mensaje devuelve 409 chat_closed).
 *
 * Pub/Sub publish (P3.b): el wire fire-and-forget post-INSERT vive en este
 * file pero arranca null hasta que P3.b configure el topic. Misma idea de
 * config-optional que usamos para certificados.
 */

import type { Logger } from '@booster-ai/logger';
import { Storage } from '@google-cloud/storage';
import { and, desc, eq, isNull, lt, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { ctxDeUserContext, esSoloLectura, veSoloSuViaje } from '../auth/capacidades.js';
import { asignacionDelViaje } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import { conductorDeAsignacion } from '../db/configuracion-de-asignacion.js';
import { assignments, chatMessages, trips, users as usersTable } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import type { ClienteKv } from '../services/almacen-efimero/tipos.js';
import { createEphemeralChatSubscription, publishChatMessage } from '../services/chat-pubsub.js';
import { mintStreamTicket } from '../services/sse-ticket.js';
import { notifyChatMessageViaPush } from '../services/web-push.js';

let cachedStorage: Storage | null = null;

function getStorage(): Storage {
  if (!cachedStorage) {
    cachedStorage = new Storage();
  }
  return cachedStorage;
}

// =============================================================================
// Schemas (zod)
// =============================================================================

const sendMessageBodySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('texto'),
    text: z.string().min(1).max(4000),
  }),
  z.object({
    type: z.literal('foto'),
    /**
     * URI gs:// devuelta por POST /photo-upload-url. Validamos que empiece
     * con gs://{bucket}/chat/{assignment_id}/ para evitar que un caller
     * malicioso aproveche el endpoint para guardar URIs arbitrarios.
     */
    photo_gcs_uri: z.string().regex(/^gs:\/\/[a-z0-9-]+\/chat\/[0-9a-f-]+\/[0-9a-f-]+\.[a-z]+$/),
  }),
  z.object({
    type: z.literal('ubicacion'),
    location_lat: z.number().min(-90).max(90),
    location_lng: z.number().min(-180).max(180),
  }),
]);

const photoUploadUrlBodySchema = z.object({
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
});

/**
 * Assignment statuses that allow sending. Trip `en_proceso` maps to
 * assignment `recogido` — never check for `en_proceso` here.
 */
const CHAT_WRITABLE_ASSIGNMENT_STATUSES = new Set(['asignado', 'recogido']);

function chatAllowsWrite(assignmentStatus: string): boolean {
  return CHAT_WRITABLE_ASSIGNMENT_STATUSES.has(assignmentStatus);
}

const listQuerySchema = z.object({
  /** Mensaje id desde el cual paginar hacia atrás (más viejos). */
  cursor: z.string().uuid().optional(),
  /** Máximo a devolver. Default 50, max 100. */
  limit: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .refine((n) => n > 0 && n <= 100, 'limit debe ser 1-100')
    .optional(),
});

// =============================================================================
// Factory
// =============================================================================

export function createChatRoutes(opts: {
  db: Db;
  logger: Logger;
  attachmentsBucket?: string;
  /**
   * Pub/Sub topic para realtime (P3.b). Si está ausente, POST igual
   * inserta en DB pero no publica al topic; GET /stream devuelve 503.
   * En dev sin Pub/Sub, GET /stream 503; la UI degrada a polling (~4 s)
   * y no afirma "En vivo".
   */
  pubsubTopic?: string;
  /**
   * URL base del web app. Usado para construir el deep-link en el
   * payload de Web Push (P3.c). Sin esto, no se manda push.
   */
  webAppUrl?: string;
  /**
   * Redis para emitir tickets efímeros del SSE (fix-sse-ticket-auth). Sin
   * esto, POST /:id/messages/stream-ticket responde 503: el cliente no puede
   * abrir el stream (realtime degrada a polling). El SSE valida el ticket
   * con el mismo Redis vía el sseTicketStore inyectado en firebaseAuth.
   */
  redis?: ClienteKv;
}) {
  const app = new Hono();

  // -------------------------------------------------------------------------
  // Helper: valida que el user actual tenga acceso al chat de este assignment
  // y devuelve su rol (shipper/carrier) + empresa para usar al insertar.
  // -------------------------------------------------------------------------
  async function resolveChatAccess(
    c: Context,
    assignmentId: string,
  ): Promise<
    | {
        ok: true;
        role: 'transportista' | 'generador_carga';
        empresaId: string;
        userId: string;
        assignmentStatus: string;
        soloLectura: boolean;
      }
    | { ok: false; response: Response }
  > {
    const userContext = c.get('userContext');
    if (!userContext) {
      opts.logger.error({ path: c.req.path }, '/chat without userContext');
      return { ok: false, response: c.json({ error: 'unauthorized' }, 401) };
    }
    const active = userContext.activeMembership;
    if (!active) {
      return {
        ok: false,
        response: c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403),
      };
    }

    // Cargar assignment + trip en una sola query (necesitamos generador_carga_empresa_id
    // del trip para validar shipper, y empresa_id del assignment para carrier).
    const rows = await opts.db
      .select({
        assignmentId: assignments.id,
        assignmentStatus: assignments.status,
        carrierEmpresaId: assignments.empresaId,
        shipperEmpresaId: trips.generadorCargaEmpresaId,
        driverUserId: conductorDeAsignacion,
      })
      // rls-allowlist: chat valida AMBAS partes (carrier+shipper) explícitamente abajo
      .from(assignments)
      .innerJoin(trips, asignacionDelViaje())
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return {
        ok: false,
        response: c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404),
      };
    }

    const empresaActivaId = active.empresa.id;
    let role: 'transportista' | 'generador_carga' | null = null;
    if (empresaActivaId === row.shipperEmpresaId) {
      role = 'generador_carga';
    } else if (empresaActivaId === row.carrierEmpresaId) {
      role = 'transportista';
    }

    if (!role) {
      return {
        ok: false,
        response: c.json({ error: 'forbidden_not_party', code: 'forbidden_not_party' }, 403),
      };
    }

    const ctx = ctxDeUserContext(userContext);
    // Sin contexto no se salta el filtro del conductor: se niega.
    if (!ctx) {
      return {
        ok: false,
        response: c.json({ error: 'forbidden', code: 'capability_denied' }, 403),
      };
    }
    // El conductor empleado solo entra al chat del viaje que tiene asignado.
    if (veSoloSuViaje(ctx) && row.driverUserId !== userContext.user.id) {
      return {
        ok: false,
        response: c.json({ error: 'forbidden', code: 'solo_su_viaje' }, 403),
      };
    }

    return {
      ok: true,
      role,
      empresaId: empresaActivaId,
      userId: userContext.user.id,
      assignmentStatus: row.assignmentStatus,
      soloLectura: ctx !== null && esSoloLectura(ctx),
    };
  }

  // -------------------------------------------------------------------------
  // POST /:id/messages — enviar
  // -------------------------------------------------------------------------
  app.post('/:id/messages', zValidator('json', sendMessageBodySchema), async (c) => {
    const assignmentId = c.req.param('id');
    const access = await resolveChatAccess(c, assignmentId);
    if (!access.ok) {
      return access.response;
    }
    // CHEQUEOS_REEMPLAZADOS: el visualizador lee el chat y no lo escribe.
    if (access.soloLectura) {
      return c.json({ error: 'forbidden', code: 'read_only' }, 403);
    }

    // Solo se puede escribir mientras el assignment esté activo. Una vez
    // entregado/cancelado el chat queda read-only.
    if (!chatAllowsWrite(access.assignmentStatus)) {
      return c.json(
        {
          error: 'chat_closed',
          code: 'chat_closed',
          assignment_status: access.assignmentStatus,
        },
        409,
      );
    }

    const body = c.req.valid('json');

    // Si es foto, validar que el GCS URI matchea el bucket configurado y el
    // assignment correcto (defensa-en-profundidad sobre el regex zod).
    if (body.type === 'foto') {
      if (!opts.attachmentsBucket) {
        return c.json({ error: 'attachments_disabled', code: 'attachments_disabled' }, 503);
      }
      const expectedPrefix = `gs://${opts.attachmentsBucket}/chat/${assignmentId}/`;
      if (!body.photo_gcs_uri.startsWith(expectedPrefix)) {
        return c.json({ error: 'photo_uri_mismatch', code: 'photo_uri_mismatch' }, 400);
      }
    }

    const insertValues = {
      assignmentId,
      senderEmpresaId: access.empresaId,
      senderUserId: access.userId,
      senderRole: access.role,
      messageType: body.type,
      ...(body.type === 'texto' ? { textContent: body.text } : {}),
      ...(body.type === 'foto' ? { photoGcsUri: body.photo_gcs_uri } : {}),
      ...(body.type === 'ubicacion'
        ? {
            // Drizzle numeric espera string para precision.
            locationLat: String(body.location_lat),
            locationLng: String(body.location_lng),
          }
        : {}),
    };

    const [inserted] = await opts.db.insert(chatMessages).values(insertValues).returning();
    if (!inserted) {
      opts.logger.error({ assignmentId }, 'chat insert returned no row');
      return c.json({ error: 'internal_server_error' }, 500);
    }

    opts.logger.info(
      {
        messageId: inserted.id,
        assignmentId,
        senderRole: access.role,
        type: body.type,
      },
      'chat message sent',
    );

    // P3.b — fire-and-forget publish al topic Pub/Sub para que los SSE
    // viewers de este assignment reciban el mensaje en realtime. Si
    // falla, el mensaje ya está en DB; los viewers se enteran al próximo
    // refetch o cuando otro mensaje publique OK.
    if (opts.pubsubTopic) {
      void publishChatMessage({
        topicName: opts.pubsubTopic,
        logger: opts.logger,
        assignmentId,
        messageId: inserted.id,
      });
    }
    // P3.c — fire-and-forget Web Push al lado contrario del chat. Cubre
    // el caso de que el destinatario tenga el tab cerrado o esté en otra
    // app. Si push está deshabilitado (sin VAPID config) o el user no
    // tiene subscriptions, es no-op.
    if (opts.webAppUrl) {
      void notifyChatMessageViaPush({
        db: opts.db,
        logger: opts.logger,
        messageId: inserted.id,
        webAppUrl: opts.webAppUrl,
      });
    }

    return c.json(
      {
        message: serializeMessage(inserted),
      },
      201,
    );
  });

  // -------------------------------------------------------------------------
  // GET /:id/messages?cursor=&limit= — listar
  // -------------------------------------------------------------------------
  app.get('/:id/messages', zValidator('query', listQuerySchema), async (c) => {
    const assignmentId = c.req.param('id');
    const access = await resolveChatAccess(c, assignmentId);
    if (!access.ok) {
      return access.response;
    }

    const { cursor, limit } = c.req.valid('query');
    const effectiveLimit = limit ?? 50;

    // Cursor pagination: si hay cursor, traer mensajes con created_at <
    // cursor.created_at. Para hacerlo, primero resolvemos el cursor →
    // created_at del mensaje cursor. El cursor tiene que pertenecer a ESTA
    // asignación: un id de otro chat responde igual que uno inexistente
    // (400 invalid_cursor), para no revelar que existe ni usar su created_at
    // como corte de la página propia (aislamiento multi-tenant, plan §2.B).
    let cursorCreatedAt: Date | null = null;
    if (cursor) {
      const [cursorRow] = await opts.db
        .select({ createdAt: chatMessages.createdAt })
        .from(chatMessages)
        .where(and(eq(chatMessages.id, cursor), eq(chatMessages.assignmentId, assignmentId)))
        .limit(1);
      if (!cursorRow) {
        return c.json({ error: 'invalid_cursor', code: 'invalid_cursor' }, 400);
      }
      cursorCreatedAt = cursorRow.createdAt;
    }

    const whereClauses = cursorCreatedAt
      ? and(
          eq(chatMessages.assignmentId, assignmentId),
          lt(chatMessages.createdAt, cursorCreatedAt),
        )
      : eq(chatMessages.assignmentId, assignmentId);

    const rows = await opts.db
      .select({
        id: chatMessages.id,
        senderEmpresaId: chatMessages.senderEmpresaId,
        senderUserId: chatMessages.senderUserId,
        senderRole: chatMessages.senderRole,
        messageType: chatMessages.messageType,
        textContent: chatMessages.textContent,
        photoGcsUri: chatMessages.photoGcsUri,
        locationLat: chatMessages.locationLat,
        locationLng: chatMessages.locationLng,
        readAt: chatMessages.readAt,
        createdAt: chatMessages.createdAt,
        senderName: usersTable.fullName,
      })
      .from(chatMessages)
      .leftJoin(usersTable, eq(usersTable.id, chatMessages.senderUserId))
      .where(whereClauses)
      .orderBy(desc(chatMessages.createdAt))
      .limit(effectiveLimit + 1);

    // Detectar si hay más allá del límite.
    const hasMore = rows.length > effectiveLimit;
    const messages = hasMore ? rows.slice(0, effectiveLimit) : rows;
    const nextCursor = hasMore ? (messages[messages.length - 1]?.id ?? null) : null;

    return c.json({
      messages: messages.map(serializeMessageWithSender),
      // Cliente usa este como cursor para el próximo GET (mensajes más viejos).
      next_cursor: nextCursor,
      // Útil para que el cliente sepa el rol propio sin re-resolverlo.
      viewer_role: access.role,
    });
  });

  // -------------------------------------------------------------------------
  // PATCH /:id/messages/read — marcar como leído
  // -------------------------------------------------------------------------
  app.patch('/:id/messages/read', async (c) => {
    const assignmentId = c.req.param('id');
    const access = await resolveChatAccess(c, assignmentId);
    if (!access.ok) {
      return access.response;
    }

    // Marca como leídos todos los mensajes del OTRO rol que aún están unread.
    // No tocamos read_at de los propios (sería trivial — uno mismo no se
    // marca como leído).
    const result = await opts.db
      .update(chatMessages)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(chatMessages.assignmentId, assignmentId),
          ne(chatMessages.senderRole, access.role),
          isNull(chatMessages.readAt),
        ),
      )
      .returning({ id: chatMessages.id });

    return c.json({
      marked_read: result.length,
    });
  });

  // -------------------------------------------------------------------------
  // POST /:id/messages/stream-ticket — emite un ticket efímero para el SSE
  // -------------------------------------------------------------------------
  // Autenticado por el chain normal (Bearer header → firebaseAuth →
  // userContext) + resolveChatAccess. Devuelve un ticket de un solo uso que
  // el cliente pone en la URL del EventSource (?ticket=) en vez del Firebase
  // ID token — que se filtraba a Cloud Trace/Logging (fix-sse-ticket-auth).
  // -------------------------------------------------------------------------
  app.post('/:id/messages/stream-ticket', async (c) => {
    const assignmentId = c.req.param('id');
    const access = await resolveChatAccess(c, assignmentId);
    if (!access.ok) {
      return access.response;
    }
    if (!opts.redis) {
      return c.json({ error: 'realtime_disabled', code: 'realtime_disabled' }, 503);
    }
    const userContext = c.get('userContext');
    if (!userContext) {
      opts.logger.error({ path: c.req.path }, 'stream-ticket without userContext');
      return c.json({ error: 'Unauthorized' }, 401);
    }
    try {
      const { ticket, expiresInSec } = await mintStreamTicket({
        redis: opts.redis,
        uid: userContext.user.firebaseUid,
        assignmentId,
      });
      return c.json({ ticket, expires_in_sec: expiresInSec });
    } catch (err) {
      // Redis caído al persistir → fail-closed 503 (sin ticket no hay stream;
      // el realtime degrada a polling). Contrato documentado en spec §6.2.
      opts.logger.warn({ err, assignmentId }, 'stream-ticket: Redis error al mintear');
      return c.json({ error: 'realtime_disabled', code: 'realtime_disabled' }, 503);
    }
  });

  // GET /:id/messages/stream — SSE realtime (P3.b)
  // -------------------------------------------------------------------------
  // El cliente abre EventSource a este endpoint. El servidor:
  //   1. Crea una subscription efímera al topic chat-messages con filter
  //      por assignment_id.
  //   2. Envía un evento `connected` con el subscription name (debug).
  //   3. Cada vez que llega un mensaje al topic, lo serializa y envía
  //      como evento SSE 'message' con el payload {message_id, assignment_id}.
  //      El cliente usa eso para invalidar el cache de useQuery o pedir
  //      el GET /messages individual del nuevo id.
  //   4. Heartbeat cada 25s para mantener la conexión viva a través de
  //      proxies (Cloud Armor cierra conexiones idle a ~60s).
  //   5. Cuando el cliente desconecta (window unload, tab close), borra
  //      la subscription y cierra el stream.
  // -------------------------------------------------------------------------
  app.get('/:id/messages/stream', async (c) => {
    const assignmentId = c.req.param('id');
    const access = await resolveChatAccess(c, assignmentId);
    if (!access.ok) {
      return access.response;
    }

    if (!opts.pubsubTopic) {
      return c.json({ error: 'realtime_disabled', code: 'realtime_disabled' }, 503);
    }

    const { subscription, cleanup } = await createEphemeralChatSubscription({
      topicName: opts.pubsubTopic,
      logger: opts.logger,
      assignmentId,
    });

    return streamSSE(c, async (stream) => {
      // Evento inicial — útil para debug client-side y para confirmar al
      // cliente que la conexión está viva (antes del primer mensaje).
      await stream.writeSSE({
        event: 'connected',
        data: JSON.stringify({ assignment_id: assignmentId }),
      });

      // Forward de cada mensaje del topic al cliente SSE.
      const onMessage = async (msg: { data: Buffer; ack: () => void; nack: () => void }) => {
        try {
          const payload = JSON.parse(msg.data.toString('utf-8'));
          await stream.writeSSE({
            event: 'message',
            data: JSON.stringify(payload),
          });
          msg.ack();
        } catch (err) {
          opts.logger.warn(
            { err, assignmentId },
            'SSE forward de mensaje Pub/Sub falló (nack para reintento)',
          );
          msg.nack();
        }
      };

      const onSubError = (err: Error) => {
        opts.logger.error({ err, assignmentId }, 'subscription Pub/Sub error');
      };

      subscription.on('message', onMessage);
      subscription.on('error', onSubError);

      // Heartbeat para evitar que proxies cierren la conexión idle.
      // 25s es seguro para Cloud Run + Cloud Armor (cierran ~60s default).
      const heartbeat = setInterval(() => {
        // No await — si el stream está cerrándose, write puede throw.
        // El catch en el bloque externo lo captura.
        stream
          .writeSSE({
            event: 'heartbeat',
            data: new Date().toISOString(),
          })
          .catch(() => {
            // Cliente probablemente desconectó.
          });
      }, 25_000);

      // Esperar a que el cliente desconecte. onAbort se dispara cuando el
      // browser cierra la conexión (tab close, navegación, network drop).
      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          opts.logger.info({ assignmentId }, 'SSE client disconnected');
          resolve();
        });
      });

      // Cleanup ordenado.
      clearInterval(heartbeat);
      subscription.removeListener('message', onMessage);
      subscription.removeListener('error', onSubError);
      await cleanup();
    });
  });

  // -------------------------------------------------------------------------
  // POST /:id/messages/photo-upload-url — signed URL GCS PUT
  // -------------------------------------------------------------------------
  // El cliente:
  //   1. POST aquí con content_type
  //   2. recibe { upload_url, gcs_uri }
  //   3. PUT directo a upload_url con la imagen (browser → GCS, sin proxy api)
  //   4. POST /messages con type=foto, photo_gcs_uri=<gcs_uri devuelto>
  //
  // Por qué signed URL en vez de proxy:
  //   - Cero CPU del api durante uploads (las fotos pueden ser MB).
  //   - Cero memoria del api (no hay que bufferear el body completo).
  //   - El browser hace upload paralelo al PUT mientras el resto de la UI
  //     sigue respondiendo.
  app.post(
    '/:id/messages/photo-upload-url',
    zValidator('json', photoUploadUrlBodySchema),
    async (c) => {
      const assignmentId = c.req.param('id');
      const access = await resolveChatAccess(c, assignmentId);
      if (!access.ok) {
        return access.response;
      }
      // CHEQUEOS_REEMPLAZADOS: subir foto es escritura.
      if (access.soloLectura) {
        return c.json({ error: 'forbidden', code: 'read_only' }, 403);
      }

      if (!opts.attachmentsBucket) {
        return c.json({ error: 'attachments_disabled', code: 'attachments_disabled' }, 503);
      }

      // Solo permitir mientras el chat esté activo (consistente con POST /messages).
      if (!chatAllowsWrite(access.assignmentStatus)) {
        return c.json(
          {
            error: 'chat_closed',
            code: 'chat_closed',
            assignment_status: access.assignmentStatus,
          },
          409,
        );
      }

      const { content_type } = c.req.valid('json');
      const ext =
        content_type === 'image/jpeg' ? 'jpg' : content_type === 'image/png' ? 'png' : 'webp';

      // El cliente todavía no tiene messageId (lo emite la DB al insertar
      // el mensaje), así que generamos un UUID para el filename. El cliente
      // PUT a esa URI y después POST /messages con el gcs_uri.
      // Si el cliente nunca llega a hacer el POST /messages, el archivo
      // queda huérfano en GCS — el lifecycle de 90 días lo barre.
      const filenameUuid = crypto.randomUUID();
      const gcsPath = `chat/${assignmentId}/${filenameUuid}.${ext}`;
      const gcsUri = `gs://${opts.attachmentsBucket}/${gcsPath}`;

      const file = getStorage().bucket(opts.attachmentsBucket).file(gcsPath);
      const [uploadUrl] = await file.getSignedUrl({
        version: 'v4',
        action: 'write',
        expires: Date.now() + 5 * 60 * 1000, // TTL 5 min
        contentType: content_type,
      });

      return c.json({
        upload_url: uploadUrl,
        gcs_uri: gcsUri,
        expires_in_seconds: 300,
        // El cliente debe usar EXACTAMENTE este Content-Type en el PUT,
        // sino GCS rechaza la firma. Lo devolvemos echo para evitar bugs.
        required_content_type: content_type,
      });
    },
  );

  // -------------------------------------------------------------------------
  // POST /:id/messages/:msgId/photo-url — signed URL GCS GET (download)
  // -------------------------------------------------------------------------
  // Las fotos del chat son privadas en GCS (uniform bucket-level access,
  // sin allUsers). Este endpoint resuelve el gs:// → URL firmada read-only
  // que el browser puede meter en <img src=...>.
  //
  // POST en vez de GET porque:
  //   - Crear una signed URL es un side-effect cobrable (RSA sign con la
  //     SA key) y muchos browsers/proxies cachean GET agresivamente, lo
  //     cual generaría URLs reusadas con TTL caducado.
  //   - Mantenemos consistencia con photo-upload-url (ambos POST).
  //
  // Auth: resolveChatAccess valida que el caller pertenece al chat. Después
  // verificamos que el mensaje sea (a) de este assignment, (b) tipo foto,
  // y (c) tenga photoGcsUri seteado. Si falta cualquiera → 404.
  //
  // TTL 5 min — suficiente para cargar la imagen en el browser, no tan
  // largo que el leak de la URL sea peligroso.
  app.post('/:id/messages/:msgId/photo-url', async (c) => {
    const assignmentId = c.req.param('id');
    const msgId = c.req.param('msgId');
    const access = await resolveChatAccess(c, assignmentId);
    if (!access.ok) {
      return access.response;
    }

    if (!opts.attachmentsBucket) {
      return c.json({ error: 'attachments_disabled', code: 'attachments_disabled' }, 503);
    }

    // Validar que el mensaje exista, sea de este assignment y sea foto.
    const [msg] = await opts.db
      .select({
        id: chatMessages.id,
        assignmentId: chatMessages.assignmentId,
        messageType: chatMessages.messageType,
        photoGcsUri: chatMessages.photoGcsUri,
      })
      .from(chatMessages)
      .where(eq(chatMessages.id, msgId))
      .limit(1);

    if (!msg || msg.assignmentId !== assignmentId) {
      return c.json({ error: 'message_not_found', code: 'message_not_found' }, 404);
    }
    if (msg.messageType !== 'foto' || !msg.photoGcsUri) {
      return c.json({ error: 'not_a_photo', code: 'not_a_photo' }, 400);
    }

    // Defensa-en-profundidad: el URI debe estar en el bucket configurado
    // (el INSERT también lo valida, pero no confiamos en datos viejos).
    const expectedPrefix = `gs://${opts.attachmentsBucket}/`;
    if (!msg.photoGcsUri.startsWith(expectedPrefix)) {
      opts.logger.warn(
        { msgId, photoGcsUri: msg.photoGcsUri, bucket: opts.attachmentsBucket },
        'photo URI mismatch with configured bucket',
      );
      return c.json({ error: 'photo_uri_mismatch', code: 'photo_uri_mismatch' }, 400);
    }
    const gcsPath = msg.photoGcsUri.slice(expectedPrefix.length);

    const file = getStorage().bucket(opts.attachmentsBucket).file(gcsPath);
    const [downloadUrl] = await file.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + 5 * 60 * 1000, // TTL 5 min
    });

    return c.json({
      download_url: downloadUrl,
      expires_in_seconds: 300,
    });
  });

  return app;
}

// =============================================================================
// Serializers — mantienen el shape estable hacia el cliente
// =============================================================================

function serializeMessage(row: {
  id: string;
  senderEmpresaId: string;
  senderUserId: string;
  senderRole: 'transportista' | 'generador_carga';
  messageType: 'texto' | 'foto' | 'ubicacion';
  textContent: string | null;
  photoGcsUri: string | null;
  locationLat: string | null;
  locationLng: string | null;
  readAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    sender_empresa_id: row.senderEmpresaId,
    sender_user_id: row.senderUserId,
    sender_role: row.senderRole,
    type: row.messageType,
    text: row.textContent,
    photo_gcs_uri: row.photoGcsUri,
    location_lat: row.locationLat ? Number(row.locationLat) : null,
    location_lng: row.locationLng ? Number(row.locationLng) : null,
    read_at: row.readAt?.toISOString() ?? null,
    created_at: row.createdAt.toISOString(),
  };
}

function serializeMessageWithSender(row: {
  id: string;
  senderEmpresaId: string;
  senderUserId: string;
  senderRole: 'transportista' | 'generador_carga';
  messageType: 'texto' | 'foto' | 'ubicacion';
  textContent: string | null;
  photoGcsUri: string | null;
  locationLat: string | null;
  locationLng: string | null;
  readAt: Date | null;
  createdAt: Date;
  senderName: string | null;
}) {
  return {
    ...serializeMessage(row),
    sender_name: row.senderName,
  };
}
