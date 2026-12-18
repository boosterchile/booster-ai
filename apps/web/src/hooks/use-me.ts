import type { RolPersonalBooster } from '@booster-ai/shared-schemas';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api, getActiveEmpresaId, setActiveEmpresaId } from '../lib/api-client.js';

/**
 * Forma de la respuesta de GET /me. Cuando el user no está registrado en
 * la DB de Booster (post-Firebase signup pre-onboarding), `needs_onboarding`
 * es true y `user` viene null.
 */
export interface MeNeedsOnboarding {
  needs_onboarding: true;
  firebase: {
    uid: string;
    email: string | undefined;
    name: string | undefined;
    picture: string | undefined;
    email_verified: boolean;
  };
}

export interface MembershipPayload {
  id: string;
  role:
    | 'dueno'
    | 'admin'
    | 'despachador'
    | 'conductor'
    | 'visualizador'
    | 'stakeholder_sostenibilidad';
  status: 'pendiente_invitacion' | 'activa' | 'suspendida' | 'removida';
  joined_at: string | null;
  /** Lo edita el dueño o el admin. Solo cambia algo en un despachador. */
  puede_aceptar_ofertas?: boolean;
  /**
   * Empresa de la membership. NULL cuando la membership es a una
   * organización stakeholder (XOR — ADR-034).
   */
  empresa: {
    id: string;
    legal_name: string;
    rut: string;
    is_generador_carga: boolean;
    is_transportista: boolean;
    /**
     * servicios-por-empresa: `false` = transportista sin ofertas de carga
     * (solo Booster Fleet y viajes propios). Opcional para tolerar un `/me`
     * cacheado de antes; ausente cuenta como `true`.
     */
    recibe_ofertas_carga?: boolean;
    status: 'pendiente_verificacion' | 'activa' | 'suspendida';
  } | null;
  /**
   * ADR-034 — Organización stakeholder de la membership. NULL cuando la
   * membership es a una empresa (XOR). Aparece solo para users con rol
   * `stakeholder_sostenibilidad` en una organización dada de alta por
   * platform-admin.
   *
   * Opcional para tolerar respuestas pre-Wave 3 (clientes cacheados).
   */
  organizacion_stakeholder?: {
    id: string;
    nombre_legal: string;
    tipo: 'regulador' | 'gremio' | 'observatorio_academico' | 'ong' | 'corporativo_esg';
    region_ambito: string | null;
    sector_ambito: string | null;
  } | null;
}

export interface MeUser {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  whatsapp_e164: string | null;
  rut: string | null;
  is_platform_admin: boolean;
  /**
   * Rol del personal de Booster (ADR-102): `null` si la cuenta no entra al
   * panel. Opcional para tolerar la respuesta del API anterior a este campo.
   */
  rol_personal_booster?: RolPersonalBooster | null;
  status: 'pendiente_verificacion' | 'activo' | 'suspendido' | 'eliminado';
  /**
   * ADR-035 Wave 4 PR 3 — true si el usuario ya seteó su clave numérica
   * de 6 dígitos para auth universal. false (legacy) → frontend fuerza
   * modal de "Crea tu clave numérica" post-login con método anterior.
   *
   * Opcional para tolerar respuestas legacy del backend pre-Wave 4 PR 3
   * (las clientes que cacheen /me viejas no se rompen).
   */
  has_clave_numerica?: boolean;
}

export interface MeRegistered {
  needs_onboarding: false;
  user: MeUser;
  memberships: MembershipPayload[];
  active_membership: MembershipPayload | null;
  /**
   * Ficha viva en `conductores` de la empresa activa, con el mismo RUT
   * que la sesión. Opcional: un `/me` cacheado sin el campo se trata como false.
   */
  ficha_conductor_mismo_rut?: boolean;
  /**
   * Alias de `ficha_conductor_mismo_rut` para clientes que todavía leen
   * el nombre de #814. No autoriza aceptar ofertas.
   */
  tiene_ficha_conductor?: boolean;
}

export type MeResponse = MeNeedsOnboarding | MeRegistered;

/**
 * `GET /me`. Responde aunque la empresa guardada no sea de quien pregunta: cae
 * a su primera membresía. El resto del API sí la rechaza (403
 * `empresa_forbidden`), así que la persona veía su menú y ningún dato. Si la
 * empresa guardada no está entre sus membresías activas (era de otro usuario,
 * o la membresía ya no existe), se borra: los pedidos siguientes salen sin
 * `X-Empresa-Id` y el API usa la misma membresía que acaba de devolver
 * (`.specs/cambio-de-cuenta-mismo-navegador` SC4).
 */
export async function fetchMe(): Promise<MeResponse> {
  const me = await api.get<MeResponse>('/me');
  const guardada = getActiveEmpresaId();
  if (guardada !== null && !me.needs_onboarding) {
    const esSuya = me.memberships.some(
      (m) =>
        m.status === 'activa' &&
        (m.empresa?.id === guardada || m.organizacion_stakeholder?.id === guardada),
    );
    if (!esSuya) {
      setActiveEmpresaId(null);
    }
  }
  return me;
}

export function useMe(opts: { enabled: boolean }) {
  return useQuery<MeResponse>({
    queryKey: ['me'],
    queryFn: fetchMe,
    enabled: opts.enabled,
    staleTime: 30_000,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 404)) {
        return false;
      }
      return failureCount < 3;
    },
  });
}
