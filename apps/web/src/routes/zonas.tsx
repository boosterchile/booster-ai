import { Button, Card, CardBody, CardHeader, Modal } from '@booster-ai/ui-components';
import { Navigate } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import type { MeResponse } from '../hooks/use-me.js';
import { ApiError, api } from '../lib/api-client.js';
import { flagsDe } from '../lib/capacidades.js';
import { REGIONS_CHILE } from '../lib/regions-chile.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type ZoneType = 'recogida' | 'entrega' | 'ambos';

interface Zona {
  id: string;
  empresa_id: string;
  region_code: string;
  comuna_codes: string[] | null;
  zone_type: ZoneType;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

const TIPO_LABEL: Record<ZoneType, string> = {
  recogida: 'Recogida',
  entrega: 'Entrega',
  ambos: 'Ambos',
};

/**
 * Zonas donde la empresa recibe ofertas de Booster Spot. Matching exige una
 * fila activa en `zonas` con `codigo_region` romano igual al origen del viaje.
 *
 * Desde `.specs/frente5-fusion-pantallas` §4 es una tarjeta de `/app/empresa`:
 * lista las zonas activas y «Cambiar zonas» abre el editor en un diálogo.
 * `/app/zonas` redirige ahí.
 */
export function ZonasRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) =>
        ctx.kind === 'onboarded' ? <Navigate to="/app/empresa" hash="zonas" replace /> : null
      }
    </ProtectedRoute>
  );
}

const regionName = (code: string) => REGIONS_CHILE.find((r) => r.code === code)?.name ?? code;

/** Quién ve la tarjeta: quien administra una transportista con Booster Spot. */
export function puedeGestionarZonas(me: MeOnboarded): boolean {
  const flags = flagsDe(me);
  // CHEQUEOS_REEMPLAZADOS zonas: antes is_transportista && (dueno|admin).
  return (
    me.active_membership?.empresa?.is_transportista === true &&
    flags.ofertasCarga &&
    flags.administrar
  );
}

export function TarjetaZonas({ me }: { me: MeOnboarded }) {
  const visible = puedeGestionarZonas(me);
  const [zonas, setZonas] = useState<Zona[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const res = await api.get<{ zonas: Zona[] }>('/me/zonas');
      setZonas(res.zonas);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (visible) {
      void cargar();
    }
  }, [visible, cargar]);

  if (!visible) {
    return null;
  }
  const activas = (zonas ?? []).filter((z) => z.is_active);

  return (
    <section id="zonas" aria-labelledby="zonas-titulo" className="mt-8 scroll-mt-24">
      <Card data-testid="tarjeta-zonas">
        <CardHeader>
          <span id="zonas-titulo">Zonas donde recibes ofertas</span>
        </CardHeader>
        <CardBody>
          <p className="text-neutral-600 text-sm">
            Booster Spot te ofrece carga cuando el origen del viaje cae en una zona activa.
          </p>
          {error && (
            <div
              role="alert"
              className="mt-3 rounded-md border border-danger-200 bg-danger-50 p-3 text-danger-700 text-sm"
            >
              {error}
            </div>
          )}
          {zonas === null && !error && (
            <p className="mt-3 text-neutral-500 text-sm">Cargando zonas…</p>
          )}
          {zonas !== null && activas.length === 0 && (
            <p className="mt-3 text-neutral-700 text-sm" data-testid="zonas-sin-activas">
              No tienes zonas activas: hoy no te llega ninguna oferta.
            </p>
          )}
          {activas.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2" data-testid="zonas-activas">
              {activas.map((z) => (
                <li
                  key={z.id}
                  className="rounded-md bg-neutral-100 px-2 py-1 font-medium text-neutral-800 text-sm"
                >
                  {regionName(z.region_code)}
                  {z.zone_type === 'ambos' ? '' : ` · ${TIPO_LABEL[z.zone_type].toLowerCase()}`}
                </li>
              ))}
            </ul>
          )}
          <Button
            variant="link"
            className="mt-3"
            onClick={() => setEditando(true)}
            data-testid="zonas-cambiar"
          >
            Cambiar zonas
          </Button>
        </CardBody>
      </Card>
      <Modal
        isOpen={editando}
        onOpenChange={setEditando}
        title="Zonas donde recibes ofertas"
        data-testid="zonas-editor"
      >
        {({ close }) => (
          <div className="flex flex-col gap-4">
            <EditorZonas onCambio={() => void cargar()} />
            <div className="flex justify-end">
              <Button variant="secondary" onClick={close}>
                Listo
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}

/** Alta de una zona y activar o desactivar las existentes. */
function EditorZonas({ onCambio }: { onCambio: () => void }) {
  const [zonas, setZonas] = useState<Zona[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [region, setRegion] = useState('XIII');
  const [tipo, setTipo] = useState<ZoneType>('ambos');
  const [submitting, setSubmitting] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ zonas: Zona[] }>('/me/zonas');
      setZonas(res.zonas);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function handleAlta(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.post('/me/zonas', { region_code: region, zone_type: tipo });
      await cargar();
      onCambio();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'zona_duplicada') {
        setError('Ya tienes una zona de ese tipo en esa región. Actívala o cámbiale el tipo.');
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleActiva(zona: Zona) {
    setPendingId(zona.id);
    setError(null);
    try {
      await api.patch(`/me/zonas/${zona.id}`, { is_active: !zona.is_active });
      await cargar();
      onCambio();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div>
      <form
        onSubmit={handleAlta}
        className="grid grid-cols-1 gap-3 rounded-lg border border-neutral-200 bg-white p-4 sm:grid-cols-[1fr_1fr_auto]"
        data-testid="zona-alta-form"
      >
        <label className="flex flex-col gap-1">
          <span className="font-medium text-neutral-700 text-sm">Región</span>
          <select
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
            data-testid="zona-region"
          >
            {REGIONS_CHILE.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium text-neutral-700 text-sm">Tipo</span>
          <select
            value={tipo}
            onChange={(e) => setTipo(e.target.value as ZoneType)}
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
            data-testid="zona-tipo"
          >
            <option value="ambos">Ambos (recogida y entrega)</option>
            <option value="recogida">Recogida</option>
            <option value="entrega">Entrega</option>
          </select>
        </label>
        <div className="flex items-end">
          <Button
            variant="primary"
            type="submit"
            disabled={submitting}
            className="w-full sm:w-auto"
            data-testid="zona-agregar"
          >
            {submitting ? 'Agregando…' : 'Agregar'}
          </Button>
        </div>
      </form>

      {error && (
        <div
          className="mt-4 rounded-md border border-danger-200 bg-danger-50 p-3 text-danger-700 text-sm"
          data-testid="zona-error"
        >
          {error}
        </div>
      )}

      {loading && <p className="mt-6 text-neutral-500 text-sm">Cargando zonas…</p>}

      {!loading && zonas.length === 0 && (
        <p className="mt-6 text-neutral-500 text-sm" data-testid="zona-empty">
          Todavía no tienes zonas. Agrega al menos la región Metropolitana (XIII) para que te
          lleguen ofertas de Santiago.
        </p>
      )}

      {!loading && zonas.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
          {zonas.map((z) => (
            <li
              key={z.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              data-testid={`zona-row-${z.id}`}
            >
              <div>
                <div className="font-medium text-neutral-900">{regionName(z.region_code)}</div>
                <div className="text-neutral-500 text-xs">
                  {TIPO_LABEL[z.zone_type]}
                  {z.comuna_codes == null ? ' · toda la región' : ''}
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={z.is_active}
                  disabled={pendingId === z.id}
                  onChange={() => void toggleActiva(z)}
                  data-testid={`zona-toggle-${z.id}`}
                />
                <span className={z.is_active ? 'text-success-700' : 'text-neutral-500'}>
                  {z.is_active ? 'Activa' : 'Inactiva'}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
