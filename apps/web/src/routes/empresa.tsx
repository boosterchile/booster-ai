import { Badge, Card, CardBody, CardHeader } from '@booster-ai/ui-components';
import { Link } from '@tanstack/react-router';
import { Leaf } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Layout } from '../components/Layout.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import {
  InvitacionRetornos,
  RetornosConCarga,
  useRetornosDelMes,
} from '../components/retornos/RetornosDelMes.js';
import type { MeResponse } from '../hooks/use-me.js';
import { ApiError, api } from '../lib/api-client.js';
import { flagsDe } from '../lib/capacidades.js';
import { SeccionEquipo } from './equipo.js';
import { TarjetaZonas } from './zonas.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

interface EmpresaHuella {
  id: string;
  legal_name: string;
  carbon_measurement_enabled: boolean;
}

/**
 * `/app/empresa` — la empresa activa en una sola pantalla
 * (`.specs/frente5-fusion-pantallas` §4): servicios contratados, zonas de
 * Booster Spot, huella y equipo. Quien no administra la ve en solo lectura.
 *
 * Primer control: opt-in de medición de huella
 * (`empresas.carbon_measurement_enabled`). Sin esta pantalla el cómputo
 * post-entrega (T11–T13) queda siempre OFF en prod salvo SQL.
 */
export function EmpresaRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => {
        if (ctx.kind !== 'onboarded') {
          return null;
        }
        return <EmpresaPage me={ctx.me} />;
      }}
    </ProtectedRoute>
  );
}

function EmpresaPage({ me }: { me: MeOnboarded }) {
  const empresa = me.active_membership?.empresa;
  // CHEQUEOS_REEMPLAZADOS empresa: antes role === dueno || role === admin.
  const canManage = Boolean(empresa) && flagsDe(me).administrar;

  const [huella, setHuella] = useState<EmpresaHuella | null>(null);
  const [loading, setLoading] = useState(canManage);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<EmpresaHuella>('/me/empresa');
      setHuella({
        id: res.id,
        legal_name: res.legal_name,
        carbon_measurement_enabled: res.carbon_measurement_enabled,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canManage) {
      void cargar();
    }
  }, [canManage, cargar]);

  // `/app/zonas` y `/app/equipo` llegan con `#zonas` y `#equipo`. Las
  // secciones se montan después de que el navegador resolvió el ancla, así
  // que el desplazamiento se hace aquí, y otra vez cuando la página termina
  // de cargar y cambia de alto.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loading` vuelve a posicionar tras la carga
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) {
      document.getElementById(id)?.scrollIntoView({ block: 'start' });
    }
  }, [loading]);

  async function guardar(enabled: boolean) {
    if (saving || !huella || huella.carbon_measurement_enabled === enabled) {
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await api.patch<{
        carbon_measurement_enabled: boolean;
      }>('/me/empresa', { carbon_measurement_enabled: enabled });
      setHuella((prev) =>
        prev ? { ...prev, carbon_measurement_enabled: res.carbon_measurement_enabled } : prev,
      );
      setSuccess(
        res.carbon_measurement_enabled
          ? 'Listo. Vamos a medir la huella en tus próximos viajes.'
          : 'Listo. Dejamos de medir la huella en viajes nuevos.',
      );
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? 'No se pudo guardar. Prueba de nuevo.'
          : err instanceof Error
            ? err.message
            : String(err);
      setError(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Layout me={me} title="Empresa">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-start gap-3">
          <Leaf className="mt-1 h-6 w-6 shrink-0 text-primary-700" aria-hidden />
          <div>
            <h1 className="font-bold text-2xl text-neutral-900 tracking-tight">Empresa</h1>
            <p className="mt-1 text-neutral-600 text-sm">
              {empresa?.legal_name
                ? `Configuración de ${empresa.legal_name}.`
                : 'Configuración de la empresa activa.'}
            </p>
          </div>
        </div>

        {empresa ? <ServiciosContratados empresa={empresa} administra={canManage} /> : null}

        <TarjetaZonas me={me} />

        {!canManage && (
          <p className="mt-8 rounded-md border border-neutral-200 bg-white p-4 text-neutral-700 text-sm">
            Solo el dueño o un administrador puede cambiar esta opción.
          </p>
        )}

        {canManage && empresa?.is_transportista ? <DesviacionesCombustible /> : null}

        {canManage && (
          <Card className="mt-8">
            <CardHeader>Huella de carbono</CardHeader>
            <CardBody>
              {loading && <p className="text-neutral-500 text-sm">Cargando configuración…</p>}

              {!loading && huella && (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="max-w-xl">
                    <label htmlFor="carbon-opt-in" className="font-medium text-neutral-900 text-sm">
                      Mide la huella de carbono en mis viajes
                    </label>
                    <p id="carbon-opt-in-help" className="mt-1 text-neutral-600 text-sm">
                      Si lo activas, medimos las emisiones de cada viaje entregado sobre el
                      recorrido real (GLEC v3.0). Sin peso declarado no inventamos un 0: el
                      certificado queda degradado. Los viajes ya medidos no se borran si lo
                      desactivas.
                    </p>
                  </div>
                  <input
                    id="carbon-opt-in"
                    type="checkbox"
                    role="switch"
                    className="mt-1 h-5 w-9 shrink-0 accent-primary-600"
                    checked={huella.carbon_measurement_enabled}
                    aria-checked={huella.carbon_measurement_enabled}
                    disabled={saving}
                    aria-busy={saving || undefined}
                    aria-describedby="carbon-opt-in-help"
                    data-testid="carbon-opt-in"
                    onChange={(e) => void guardar(e.target.checked)}
                  />
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mt-4 rounded-md border border-danger-200 bg-danger-50 p-3 text-danger-700 text-sm"
                >
                  {error}
                </div>
              )}
              {success && (
                <output className="mt-4 block rounded-md border border-success-200 bg-success-50 p-3 text-sm text-success-700">
                  {success}
                </output>
              )}
            </CardBody>
          </Card>
        )}

        {empresa ? <SeccionEquipo me={me} /> : null}
      </div>
    </Layout>
  );
}

/**
 * Cómo detecta Booster las desviaciones de combustible
 * (`.specs/desviacion-combustible-confiable`, plan 3b). Reemplaza al formulario
 * de umbrales de golpe y hormiga: esa regla ya no avisa, así que no hay nada
 * que configurar. Lo que sí mejora la detección es registrar las cargas.
 */
function DesviacionesCombustible() {
  return (
    <section aria-labelledby="desviaciones-combustible" className="mt-8">
      <Card>
        <CardHeader>
          <span id="desviaciones-combustible">Desviaciones de combustible</span>
        </CardHeader>
        <CardBody>
          <p className="text-neutral-700 text-sm">
            Booster Fleet muestra una desviación solo cuando el balance lo confirma: el estanque
            bajó más de lo que quemó el motor. Las bajas que el motor explica, o que son ruido del
            sensor, no aparecen. No hay umbrales que configurar.
          </p>
          <p className="mt-3 text-neutral-700 text-sm">
            Registra las cargas de combustible de cada camión, con sus litros y su fecha. Con eso
            Booster compara lo cargado con lo que quemó el motor en el mes, y así se ven las
            pérdidas chicas que el sensor de nivel no alcanza a ver.
          </p>
          <Link
            to="/app/vehiculos"
            className="mt-3 inline-block font-medium text-primary-700 text-sm underline"
          >
            Ir a los vehículos
          </Link>
        </CardBody>
      </Card>
    </section>
  );
}

type EmpresaActiva = NonNullable<NonNullable<MeOnboarded['active_membership']>['empresa']>;

/**
 * Qué servicios de Booster tiene la empresa (`.specs/frente5-dos-servicios`
 * §3). Lo no contratado aparece aquí como invitación; el menú no lo muestra.
 */
function ServiciosContratados({
  empresa,
  administra,
}: { empresa: EmpresaActiva; administra: boolean }) {
  const servicios: { nombre: string; descripcion: string; contratado: boolean }[] = [];
  if (empresa.is_transportista) {
    servicios.push({
      nombre: 'Booster Fleet',
      descripcion: 'Gestión de flota: combustible, documentos, mantenciones y viajes propios.',
      contratado: true,
    });
  }
  const tieneSpot = empresa.is_generador_carga || empresa.recibe_ofertas_carga !== false;
  // `.specs/retornos-vacios`: el dato propio de la empresa en Booster Spot.
  const retornos = useRetornosDelMes({ enabled: empresa.is_transportista });
  servicios.push({
    nombre: 'Booster Spot',
    descripcion: empresa.is_transportista
      ? 'Ofertas de carga para tu flota: un retorno con carga transporta más y evita kilómetros vacíos.'
      : 'Publica tus cargas y recibe transportistas con la huella de cada viaje.',
    contratado: tieneSpot,
  });

  return (
    <section aria-labelledby="servicios-contratados" className="mt-8">
      <Card>
        <CardHeader>
          <span id="servicios-contratados">Servicios contratados</span>
        </CardHeader>
        <CardBody>
          <ul className="flex flex-col divide-y divide-neutral-100">
            {servicios.map((s) => (
              <li
                key={s.nombre}
                data-testid={`servicio-${s.nombre === 'Booster Fleet' ? 'fleet' : 'spot'}`}
                data-contratado={s.contratado}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="max-w-xl">
                  <p className="font-medium text-neutral-900 text-sm">{s.nombre}</p>
                  <p className="mt-1 text-neutral-600 text-sm">{s.descripcion}</p>
                  {/* El equipo Teltonika se gestiona en la ficha de cada camión
                      (`.specs/frente7-flota-diaria` §5); desde aquí se llega a la lista. */}
                  {s.nombre === 'Booster Fleet' && administra && (
                    <p className="mt-1 text-sm">
                      <Link
                        to="/app/vehiculos"
                        data-testid="empresa-dispositivos"
                        className="font-medium text-primary-700 underline"
                      >
                        Equipos instalados en tus camiones
                      </Link>
                    </p>
                  )}
                  {s.nombre === 'Booster Spot' && empresa.is_transportista && (
                    <div className="mt-2 empty:hidden">
                      {s.contratado ? (
                        <RetornosConCarga datos={retornos} />
                      ) : (
                        <InvitacionRetornos datos={retornos} />
                      )}
                    </div>
                  )}
                  {!s.contratado && (
                    <p className="mt-1 text-neutral-700 text-sm">
                      Tu empresa no lo tiene contratado.{' '}
                      <a
                        href="mailto:ventas@boosterchile.com"
                        className="font-medium text-primary-700 underline"
                      >
                        Escríbenos para sumarlo
                      </a>
                      .
                    </p>
                  )}
                </div>
                <Badge variant={s.contratado ? 'success' : 'neutral'}>
                  {s.contratado ? 'Contratado' : 'No contratado'}
                </Badge>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </section>
  );
}
