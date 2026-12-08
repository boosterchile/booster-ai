import { Button } from '@booster-ai/ui-components';
import {
  COLOR_CONDUCTOR_KEYS,
  COLOR_CONDUCTOR_LABEL,
  LETRA_CONDUCTOR_KEYS,
  LETRA_CONDUCTOR_LABEL,
  rampaDeColorConductor,
} from '@booster-ai/ui-tokens';
import { Link, Navigate } from '@tanstack/react-router';
import { ArrowLeft, Check, ChevronRight } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { signOutUser } from '../hooks/use-auth.js';
import { useFeatureFlags } from '../hooks/use-feature-flags.js';
import { usePreferenciasConductor } from '../hooks/use-preferencias-conductor.js';
import { flagsDe } from '../lib/capacidades.js';
import {
  createCoachingVoice,
  loadAutoplayPreference,
  saveAutoplayPreference,
} from '../services/coaching-voice.js';
import {
  type PermissionStatus,
  queryDriverPermissions,
  requestGeolocationPermission,
} from '../services/driver-mode-permissions.js';
import { type VozConductor, perfilDeVoz } from '../services/preferencias-conductor.js';
import { isWakeWordEnabled, setWakeWordEnabled } from '../services/wake-word-preference.js';

/**
 * /app/conductor/configuracion — «Tu Booster»: letra, color y voz de quien
 * conduce (rediseño, frente 9; `.specs/frente9-conductor/` salida 4; maqueta
 * `ConductorAjustes`).
 *
 * Frases cortas arriba; el detalle técnico y legal queda plegado en «Cómo
 * funciona Booster contigo». Todo se guarda en el teléfono y se aplica al
 * instante, en esta pantalla y en el Inicio del conductor.
 *
 * La activación sin manos (ADR-036) solo aparece cuando la bandera está
 * encendida: mientras no exista, la pantalla no la anuncia.
 */

const VOCES: Array<{ clave: VozConductor; nombre: string }> = [
  { clave: 'tranquila', nombre: 'Voz 1 · tranquila' },
  { clave: 'animada', nombre: 'Voz 2 · animada' },
];

const MUESTRA_DE_VOZ = 'Hola, soy Booster. Así te voy a hablar.';

/** El detalle técnico y legal que la pantalla deja plegado. */
const COMO_FUNCIONA: Array<{ titulo: string; texto: string }> = [
  {
    titulo: 'Cuándo habla Booster',
    texto:
      'Cuando el teléfono mide 3 km/h o menos durante 4 segundos, Booster te considera detenido y recién ahí lee los avisos. Si vuelves a moverte, se calla.',
  },
  {
    titulo: 'La voz nunca confirma sola',
    texto:
      'Decir «confirmar retiro» o «confirmar entrega» abre la confirmación; el viaje cambia cuando tú la aceptas.',
  },
  {
    titulo: 'El micrófono',
    texto:
      'Se abre cuando tocas el botón y se cierra al terminar la frase. La frase la reconoce tu navegador; Booster recibe solo el texto.',
  },
  {
    titulo: 'La ubicación',
    texto:
      'Si tu camión tiene equipo, la posición la reporta el camión. Si no, la envía tu teléfono entre el retiro y la entrega, con la pantalla del viaje al frente.',
  },
  {
    titulo: 'La ley',
    texto:
      'Manipular el teléfono mientras conduces está prohibido (Ley 18.290, artículo 199, letra C). Por eso Booster habla y los botones son grandes: para tocarlos con el camión detenido.',
  },
];

export function ConductorConfiguracionRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => {
        if (ctx.kind !== 'onboarded') {
          return null;
        }
        // Gate por rol, igual que /app/conductor: esta configuración es del
        // conductor; cualquier otro rol vuelve a su shell.
        // CHEQUEOS_REEMPLAZADOS panel-conductor-config: antes role !== 'conductor'.
        if (!flagsDe(ctx.me).panelConductor) {
          return <Navigate to="/app" />;
        }
        return <ConductorConfiguracionPage />;
      }}
    </ProtectedRoute>
  );
}

function ConductorConfiguracionPage() {
  const { preferencias, cambiar, guardado } = usePreferenciasConductor();
  const { flags } = useFeatureFlags();
  const [avisosPorAudio, setAvisosPorAudio] = useState(() => loadAutoplayPreference());
  const [sinManos, setSinManos] = useState(() => isWakeWordEnabled());
  const [ubicacion, setUbicacion] = useState<PermissionStatus>('unknown');
  const [pidiendoUbicacion, setPidiendoUbicacion] = useState(false);

  // Solo lee el estado del permiso: no dispara el aviso del navegador.
  useEffect(() => {
    let cancelado = false;
    queryDriverPermissions()
      .then((estado) => {
        if (!cancelado) {
          setUbicacion(estado.geo);
        }
      })
      .catch(() => {
        // Sin lectura queda «desconocido», que ofrece «Permitir».
        if (!cancelado) {
          setUbicacion('unknown');
        }
      });
    return () => {
      cancelado = true;
    };
  }, []);

  async function pedirUbicacion() {
    setPidiendoUbicacion(true);
    try {
      setUbicacion(await requestGeolocationPermission());
    } finally {
      setPidiendoUbicacion(false);
    }
  }

  function elegirVoz(voz: VozConductor) {
    cambiar({ voz });
    // Elegirla la hace sonar: es la única forma de saber cuál es cuál.
    createCoachingVoice(perfilDeVoz(voz)).play(MUESTRA_DE_VOZ);
  }

  return (
    <div className="flex min-h-screen flex-col bg-neutral-50">
      <header className="border-neutral-200 border-b bg-white pt-safe">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3 sm:px-6">
          <Link
            to="/app/conductor"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-neutral-200 text-neutral-700 transition hover:bg-neutral-100"
            aria-label="Volver a tu viaje"
            data-testid="volver-al-inicio"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </Link>
          <div>
            <h1 className="font-bold text-neutral-900 text-xl tracking-tight">Tu Booster</h1>
            <p className="text-neutral-600 text-sm">Se guarda en este teléfono.</p>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-4 sm:px-6 sm:py-6">
        {guardado ? null : (
          <p
            role="alert"
            className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900 text-sm"
          >
            Este teléfono no dejó guardar el cambio. Se aplica ahora, pero no se va a conservar.
          </p>
        )}

        <Tarjeta titulo="Tamaño de la letra" testId="letra-card">
          <div className="mt-3 grid grid-cols-3 gap-2">
            {LETRA_CONDUCTOR_KEYS.map((clave) => (
              <Opcion
                key={clave}
                grupo="letra"
                valor={clave}
                elegida={preferencias.letra === clave}
                onElegir={() => cambiar({ letra: clave })}
                className="justify-center text-center"
              >
                {LETRA_CONDUCTOR_LABEL[clave]}
              </Opcion>
            ))}
          </div>
        </Tarjeta>

        <Tarjeta titulo="Color" testId="color-card">
          <div className="mt-3 flex flex-wrap gap-3">
            {COLOR_CONDUCTOR_KEYS.map((clave) => {
              const elegido = preferencias.color === clave;
              return (
                <label
                  key={clave}
                  className="relative inline-flex cursor-pointer flex-col items-center gap-1"
                >
                  <input
                    type="radio"
                    name="color"
                    value={clave}
                    checked={elegido}
                    onChange={() => cambiar({ color: clave })}
                    className="peer sr-only"
                    data-testid={`color-${clave}`}
                  />
                  {/* El color sale de los tokens; el elegido lleva además un visto. */}
                  <span
                    aria-hidden
                    className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-white text-white ring-2 ring-neutral-300 peer-checked:ring-4 peer-checked:ring-neutral-900 peer-focus-visible:ring-4 peer-focus-visible:ring-neutral-900"
                    style={{ backgroundColor: rampaDeColorConductor(clave)[600] }}
                  >
                    {elegido ? <Check className="h-5 w-5" /> : null}
                  </span>
                  <span className="text-neutral-700 text-xs">{COLOR_CONDUCTOR_LABEL[clave]}</span>
                </label>
              );
            })}
          </div>
          <Casilla
            className="mt-4"
            marcada={preferencias.contrasteAlto}
            onCambiar={(contrasteAlto) => cambiar({ contrasteAlto })}
            testId="contraste-alto"
          >
            Contraste alto, para el sol
          </Casilla>
        </Tarjeta>

        <Tarjeta titulo="La voz de Booster" testId="voz-card">
          <Casilla
            className="mt-3"
            marcada={avisosPorAudio}
            onCambiar={(encendidos) => {
              setAvisosPorAudio(encendidos);
              saveAutoplayPreference(encendidos);
            }}
            testId="autoplay-toggle"
          >
            Avisos por audio
          </Casilla>
          <div className="mt-3 space-y-2 border-neutral-200 border-t pt-3">
            {VOCES.map((voz) => (
              <Opcion
                key={voz.clave}
                grupo="voz"
                valor={voz.clave}
                elegida={preferencias.voz === voz.clave}
                onElegir={() => elegirVoz(voz.clave)}
              >
                {voz.nombre}
              </Opcion>
            ))}
          </div>
          <p className="mt-3 text-neutral-600 text-sm">
            Booster solo habla con el camión detenido o para algo importante.
          </p>
          {flags.wake_word_voice_activated ? (
            <div className="mt-3 border-neutral-200 border-t pt-3" data-testid="wake-word-card">
              <Casilla
                marcada={sinManos}
                onCambiar={(encendida) => {
                  setSinManos(encendida);
                  setWakeWordEnabled(encendida);
                }}
                testId="wake-word-toggle"
              >
                Activar con la voz, sin tocar
              </Casilla>
              <p className="mt-2 text-neutral-600 text-sm">
                Di “Oye Booster” con el camión detenido y después tu comando. El audio no sale de tu
                teléfono, y tu pantalla de viaje muestra si el micrófono está escuchando.
              </p>
            </div>
          ) : null}
        </Tarjeta>

        <Tarjeta titulo="Permisos" testId="permissions-card">
          <div className="mt-2 divide-y divide-neutral-200">
            <div className="flex items-center justify-between gap-3 py-3">
              <p className="font-semibold text-base text-neutral-900">Ubicación del teléfono</p>
              <EstadoUbicacion
                estado={ubicacion}
                pidiendo={pidiendoUbicacion}
                onPedir={() => void pedirUbicacion()}
              />
            </div>
            {ubicacion === 'denied' ? (
              <p className="py-3 text-neutral-700 text-sm" data-testid="geo-denied-help">
                Está bloqueada. Actívala en los ajustes del navegador para este sitio y vuelve aquí.
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-3 py-3">
              <p className="font-semibold text-base text-neutral-900">Micrófono</p>
              <span
                className="rounded-md bg-neutral-100 px-2 py-1 font-medium text-neutral-800 text-xs"
                data-testid="mic-status"
              >
                {flags.wake_word_voice_activated && sinManos
                  ? 'Con el camión detenido'
                  : 'Solo cuando lo tocas'}
              </span>
            </div>
          </div>
        </Tarjeta>

        <details
          className="group rounded-lg border border-neutral-200 bg-white"
          data-testid="how-it-works-card"
        >
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold text-base text-neutral-900">
            Cómo funciona Booster contigo
            <ChevronRight
              className="h-5 w-5 shrink-0 text-neutral-600 transition group-open:rotate-90"
              aria-hidden
            />
          </summary>
          <dl className="space-y-3 border-neutral-200 border-t px-4 py-3">
            {COMO_FUNCIONA.map((punto) => (
              <div key={punto.titulo}>
                <dt className="font-semibold text-neutral-900 text-sm">{punto.titulo}</dt>
                <dd className="mt-0.5 text-neutral-700 text-sm">{punto.texto}</dd>
              </div>
            ))}
          </dl>
        </details>

        <Button
          variant="secondary"
          onClick={() => {
            // Solo cierra la sesión: ProtectedRoute lleva a /login cuando no hay usuario.
            void signOutUser();
          }}
          className="w-full text-base"
          data-testid="salir-de-la-cuenta"
        >
          Salir de la cuenta
        </Button>
      </main>
    </div>
  );
}

function Tarjeta({
  titulo,
  testId,
  children,
}: {
  titulo: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={titulo}
      data-testid={testId}
      className="rounded-lg border border-neutral-200 bg-white p-4"
    >
      <h2 className="font-semibold text-neutral-600 text-xs uppercase tracking-wider">{titulo}</h2>
      {children}
    </section>
  );
}

/** Una opción de un grupo excluyente: un radio nativo con forma de tarjeta. */
function Opcion({
  grupo,
  valor,
  elegida,
  onElegir,
  className = '',
  children,
}: {
  grupo: string;
  valor: string;
  elegida: boolean;
  onElegir: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className="relative block cursor-pointer">
      <input
        type="radio"
        name={grupo}
        value={valor}
        checked={elegida}
        onChange={onElegir}
        className="peer sr-only"
        data-testid={`${grupo}-${valor}`}
      />
      <span
        className={`flex min-h-14 items-center rounded-md border-2 border-neutral-300 bg-white px-3 py-2 font-semibold text-base text-neutral-900 peer-checked:border-primary-700 peer-checked:bg-primary-50 peer-checked:text-primary-900 peer-focus-visible:ring-4 peer-focus-visible:ring-primary-300 ${className}`}
      >
        {children}
      </span>
    </label>
  );
}

function Casilla({
  marcada,
  onCambiar,
  testId,
  className = '',
  children,
}: {
  marcada: boolean;
  onCambiar: (marcada: boolean) => void;
  testId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 font-semibold text-base text-neutral-900 ${className}`}
    >
      {children}
      <input
        type="checkbox"
        checked={marcada}
        onChange={(evento) => onCambiar(evento.target.checked)}
        className="h-6 w-6 shrink-0 rounded border-neutral-400 text-primary-600 focus:ring-primary-500"
        data-testid={testId}
      />
    </label>
  );
}

function EstadoUbicacion({
  estado,
  pidiendo,
  onPedir,
}: {
  estado: PermissionStatus;
  pidiendo: boolean;
  onPedir: () => void;
}) {
  if (estado === 'granted') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-md bg-success-50 px-2 py-1 font-medium text-success-800 text-xs"
        data-testid="geo-granted-pill"
      >
        <Check className="h-3.5 w-3.5" aria-hidden />
        Lista
      </span>
    );
  }
  if (estado === 'denied') {
    return (
      <span className="rounded-md bg-amber-50 px-2 py-1 font-medium text-amber-900 text-xs">
        Bloqueada
      </span>
    );
  }
  if (estado === 'unsupported') {
    return (
      <span className="rounded-md bg-neutral-100 px-2 py-1 font-medium text-neutral-800 text-xs">
        Este navegador no la ofrece
      </span>
    );
  }
  return (
    <Button variant="primary" onClick={onPedir} disabled={pidiendo} data-testid="geo-request-btn">
      {pidiendo ? 'Pidiendo…' : 'Permitir'}
    </Button>
  );
}
