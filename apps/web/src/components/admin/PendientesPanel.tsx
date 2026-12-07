import {
  type OrigenInvitacionPanel,
  type PendientePanel,
  type PendientesPanel as Pendientes,
  type TipoPendientePanel,
  lapsoEnPalabras,
  pendientesPanelSchema,
} from '@booster-ai/shared-schemas';
import { Link } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api-client.js';

/**
 * «Por atender» en el Inicio del panel (`.specs/frente10-panel-pendientes`):
 * un contador por cada tipo de pendiente, con su antigüedad y el enlace a la
 * pantalla donde se atiende. Lee `GET /admin/plataforma/pendientes` y vuelve a
 * leerlo cada minuto, así una solicitud nueva aparece sin recargar la página.
 */
export const INTERVALO_PENDIENTES_MS = 60_000;

type Destino =
  | '/app/platform-admin/signup-requests'
  | '/app/platform-admin/empresas'
  | '/app/platform-admin/personal'
  | '/app/platform-admin/stakeholders'
  | '/app/platform-admin/flota'
  | '/app/platform-admin/teltonika'
  | '/app/platform-admin/solicitudes'
  | '/app/platform-admin/desistimientos'
  | '/app/platform-admin/combustible';

interface Textos {
  /** Nombre del tipo cuando no hay ninguno. */
  nombre: string;
  uno: string;
  varios: (n: number) => string;
  ninguno: 'Ninguna.' | 'Ninguno.';
  /** Antigüedad con un solo pendiente y con varios; reciben el lapso en palabras. */
  esperaUno: (lapso: string) => string;
  esperaVarios: (lapso: string) => string;
  accion: string;
  destino: Destino;
}

const TEXTOS: Record<TipoPendientePanel, Textos> = {
  solicitudes_acceso: {
    nombre: 'Solicitudes de acceso',
    uno: '1 solicitud de acceso',
    varios: (n) => `${n} solicitudes de acceso`,
    ninguno: 'Ninguna.',
    esperaUno: (lapso) => `Espera respuesta hace ${lapso}.`,
    esperaVarios: (lapso) => `La más antigua espera hace ${lapso}.`,
    accion: 'Atender',
    destino: '/app/platform-admin/signup-requests',
  },
  invitaciones_por_vencer: {
    nombre: 'Invitaciones por vencer',
    uno: '1 invitación por vencer',
    varios: (n) => `${n} invitaciones por vencer`,
    ninguno: 'Ninguna.',
    esperaUno: (lapso) => `Vence en ${lapso} sin haberse usado.`,
    esperaVarios: (lapso) => `La próxima vence en ${lapso}.`,
    accion: 'Reenviar',
    destino: '/app/platform-admin/signup-requests',
  },
  camiones_sin_lectura: {
    nombre: 'Camiones sin lectura de combustible',
    uno: '1 camión sin lectura de combustible',
    varios: (n) => `${n} camiones sin lectura de combustible`,
    ninguno: 'Ninguno.',
    esperaUno: (lapso) => `Tiene equipo y no envía combustible hace ${lapso}.`,
    esperaVarios: (lapso) => `Tienen equipo; el más antiguo no envía combustible hace ${lapso}.`,
    accion: 'Abrir Flota',
    destino: '/app/platform-admin/flota',
  },
  equipos_sin_vehiculo: {
    nombre: 'Equipos conectados sin vehículo',
    uno: '1 equipo conectado sin vehículo',
    varios: (n) => `${n} equipos conectados sin vehículo`,
    ninguno: 'Ninguno.',
    esperaUno: (lapso) => `Se conectó por primera vez hace ${lapso}.`,
    esperaVarios: (lapso) => `El más antiguo se conectó hace ${lapso}.`,
    accion: 'Asociar',
    destino: '/app/platform-admin/teltonika',
  },
  solicitudes_booster: {
    nombre: 'Solicitudes a Booster',
    uno: '1 solicitud a Booster',
    varios: (n) => `${n} solicitudes a Booster`,
    ninguno: 'Ninguna.',
    esperaUno: (lapso) => `Espera hace ${lapso}.`,
    esperaVarios: (lapso) => `La más antigua espera hace ${lapso}.`,
    accion: 'Atender',
    destino: '/app/platform-admin/solicitudes',
  },
  desistimientos_por_resolver: {
    nombre: 'Desistimientos por resolver',
    uno: '1 desistimiento por resolver',
    varios: (n) => `${n} desistimientos por resolver`,
    ninguno: 'Ninguno.',
    esperaUno: (lapso) => `Espera resolución hace ${lapso}.`,
    esperaVarios: (lapso) => `El más antiguo espera hace ${lapso}.`,
    accion: 'Resolver',
    destino: '/app/platform-admin/desistimientos',
  },
  desviaciones_por_revisar: {
    nombre: 'Desviaciones de combustible por revisar',
    uno: '1 desviación de combustible por revisar',
    varios: (n) => `${n} desviaciones de combustible por revisar`,
    ninguno: 'Ninguna.',
    esperaUno: (lapso) => `Ocurrió hace ${lapso}.`,
    esperaVarios: (lapso) => `La más antigua ocurrió hace ${lapso}.`,
    accion: 'Revisar',
    destino: '/app/platform-admin/combustible',
  },
};

/** Dónde se reenvía una invitación, según de dónde salió. */
const DESTINO_INVITACION: Record<OrigenInvitacionPanel, Destino> = {
  enlace_alta: '/app/platform-admin/signup-requests',
  codigo_personal: '/app/platform-admin/personal',
  correo_personal: '/app/platform-admin/personal',
  codigo_empresa: '/app/platform-admin/empresas',
  correo_stakeholder: '/app/platform-admin/stakeholders',
};

/** La antigüedad de un pendiente en palabras; null si el API no trae la fecha. */
export function antiguedadDePendiente(p: PendientePanel, ahora: Date): string | null {
  const textos = TEXTOS[p.tipo];
  const frase = p.cantidad === 1 ? textos.esperaUno : textos.esperaVarios;
  if (p.tipo === 'invitaciones_por_vencer') {
    return p.vence_en
      ? frase(lapsoEnPalabras(new Date(p.vence_en).getTime() - ahora.getTime()))
      : null;
  }
  return p.desde ? frase(lapsoEnPalabras(ahora.getTime() - new Date(p.desde).getTime())) : null;
}

function resumen(total: number): string {
  if (total === 0) {
    return 'Nada espera a alguien de Booster.';
  }
  return total === 1
    ? '1 pendiente espera a alguien de Booster.'
    : `${total} pendientes esperan a alguien de Booster.`;
}

type Estado =
  | { tipo: 'cargando' }
  | { tipo: 'error'; mensaje: string }
  | { tipo: 'listo'; datos: Pendientes; desactualizado: boolean };

export function PendientesPanel() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });

  useEffect(() => {
    let vigente = true;
    const fallo = (mensaje: string) => {
      // Con una lectura anterior en pantalla, un fallo no la borra: avisa que quedó vieja.
      setEstado((previo) =>
        previo.tipo === 'listo' ? { ...previo, desactualizado: true } : { tipo: 'error', mensaje },
      );
    };
    const leer = () => {
      api
        .get<unknown>('/admin/plataforma/pendientes')
        .then((crudo) => {
          if (!vigente) {
            return;
          }
          const leido = pendientesPanelSchema.safeParse(crudo);
          if (leido.success) {
            setEstado({ tipo: 'listo', datos: leido.data, desactualizado: false });
          } else {
            fallo('La respuesta de los pendientes no es válida.');
          }
        })
        .catch((err: unknown) => {
          if (vigente) {
            fallo(err instanceof Error ? err.message : 'No se pudieron leer los pendientes.');
          }
        });
    };
    leer();
    const intervalo = setInterval(leer, INTERVALO_PENDIENTES_MS);
    return () => {
      vigente = false;
      clearInterval(intervalo);
    };
  }, []);

  return (
    <section aria-labelledby="pendientes-titulo" className="mt-6" data-testid="pendientes-panel">
      <h2 id="pendientes-titulo" className="font-semibold text-lg text-neutral-900">
        Por atender
      </h2>
      {estado.tipo === 'cargando' ? (
        <p className="mt-3 inline-flex items-center gap-2 text-neutral-500 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Cargando pendientes…
        </p>
      ) : null}
      {estado.tipo === 'error' ? (
        <p role="alert" className="mt-3 text-danger-700 text-sm">
          {estado.mensaje}
        </p>
      ) : null}
      {estado.tipo === 'listo' ? (
        <Lista datos={estado.datos} desactualizado={estado.desactualizado} />
      ) : null}
    </section>
  );
}

function Lista({ datos, desactualizado }: { datos: Pendientes; desactualizado: boolean }) {
  const ahora = new Date(datos.calculado_en);
  const total = datos.pendientes.reduce((suma, p) => suma + p.cantidad, 0);
  return (
    <>
      <p className="mt-1 text-neutral-600 text-sm" data-testid="pendientes-resumen">
        {resumen(total)}
      </p>
      {desactualizado ? (
        <output className="mt-1 block text-neutral-500 text-sm">
          No se pudo actualizar; se muestra la última lectura.
        </output>
      ) : null}
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {datos.pendientes.map((p) => (
          <Pendiente key={p.tipo} pendiente={p} ahora={ahora} />
        ))}
      </ul>
    </>
  );
}

function Pendiente({ pendiente, ahora }: { pendiente: PendientePanel; ahora: Date }) {
  const textos = TEXTOS[pendiente.tipo];
  const hay = pendiente.cantidad > 0;
  const destino =
    pendiente.tipo === 'invitaciones_por_vencer' && pendiente.origen_proximo
      ? DESTINO_INVITACION[pendiente.origen_proximo]
      : textos.destino;
  const titulo = hay
    ? pendiente.cantidad === 1
      ? textos.uno
      : textos.varios(pendiente.cantidad)
    : textos.nombre;
  return (
    <li
      className="flex flex-col gap-1 rounded-lg border border-neutral-200 bg-white p-4"
      data-testid={`pendiente-${pendiente.tipo}`}
      data-cantidad={pendiente.cantidad}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold text-neutral-900">{titulo}</p>
        <span
          className={
            hay
              ? 'shrink-0 rounded-full bg-warning-50 px-2 py-0.5 font-medium text-warning-700 text-xs'
              : 'shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 font-medium text-neutral-700 text-xs'
          }
        >
          {hay ? 'Por atender' : 'Al día'}
        </span>
      </div>
      <p
        className="text-neutral-600 text-sm"
        data-testid={`pendiente-${pendiente.tipo}-antiguedad`}
      >
        {hay
          ? (antiguedadDePendiente(pendiente, ahora) ?? 'Sin fecha registrada.')
          : textos.ninguno}
      </p>
      {hay ? (
        <Link
          to={destino}
          className="mt-1 self-start font-medium text-primary-700 text-sm underline-offset-2 hover:underline"
          data-testid={`pendiente-${pendiente.tipo}-enlace`}
        >
          {textos.accion}
        </Link>
      ) : null}
    </li>
  );
}
