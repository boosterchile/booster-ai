import {
  MENSAJE_TELEFONO,
  type TipoSolicitante,
  normalizePhone,
  signupRequestSchema,
  tipoSolicitanteSchema,
} from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { zodResolver } from '@hookform/resolvers/zod';
import { Send } from 'lucide-react';
import { useState } from 'react';
import { type UseFormSetError, useForm } from 'react-hook-form';
import { z } from 'zod';
import { FormField, inputClass } from '../components/FormField.js';
import { ApiError, api } from '../lib/api-client.js';
import { zValidatorIssuePaths } from '../lib/form-validation.js';

interface SolicitarAccesoFormValues {
  /** Vacío hasta que la persona elige; el resolver exige un `TipoSolicitante`. */
  tipoSolicitante: string;
  nombreCompleto: string;
  empresa: string;
  email: string;
  telefono: string;
}

const EMPTY_VALUES: SolicitarAccesoFormValues = {
  tipoSolicitante: '',
  nombreCompleto: '',
  empresa: '',
  email: '',
  telefono: '',
};

// Single source of truth del copy de error por campo: se usa tanto en la
// validación client-side (zodResolver) como en el mapeo de issues 400/422
// del backend (`mapValidationIssuesToForm`).
const TIPO_ERROR_COPY = 'Elige qué haces.';
const NOMBRE_COMPLETO_ERROR_COPY = 'Ingresa tu nombre (máx. 200 caracteres).';
const EMPRESA_ERROR_COPY = 'Ingresa el nombre de tu empresa (máx. 200 caracteres).';
const EMAIL_ERROR_COPY = 'Ingresa un correo válido.';
const TELEFONO_ERROR_COPY = MENSAJE_TELEFONO;

/**
 * Espejo del contrato del backend (`apps/api/src/routes/signup-request.ts`):
 * reutiliza los validadores de `signupRequestSchema` (`packages/shared-schemas`)
 * vía `.refine()`, con el copy en español del formulario. El backend acepta
 * `tipoSolicitante`, `empresa` y `telefono` como opcionales (una pantalla vieja
 * en caché no recibe 422 durante un despliegue); esta pantalla los exige
 * (`.specs/frente4-alta-primer-viaje` §1).
 */
const solicitarAccesoFormSchema = z.object({
  tipoSolicitante: z
    .string()
    .refine((v) => tipoSolicitanteSchema.safeParse(v).success, TIPO_ERROR_COPY),
  nombreCompleto: z
    .string()
    .refine(
      (v) => signupRequestSchema.shape.nombreCompleto.safeParse(v).success,
      NOMBRE_COMPLETO_ERROR_COPY,
    ),
  empresa: z
    .string()
    .refine((v) => v.trim().length > 0 && v.trim().length <= 200, EMPRESA_ERROR_COPY),
  email: z
    .string()
    .refine((v) => signupRequestSchema.shape.email.safeParse(v).success, EMAIL_ERROR_COPY),
  telefono: z.string().refine((v) => normalizePhone(v) !== null, TELEFONO_ERROR_COPY),
});

type SubmitState = 'idle' | 'success';

/** Qué obtiene cada uno (maqueta `SolicitarAcceso`). */
const QUE_OBTIENES: ReadonlyArray<{ titulo: string; texto: string }> = [
  {
    titulo: 'Si envías carga',
    texto:
      'Publicas tu carga, sigues el camión y recibes un certificado de huella por cada viaje. Y tu guía de despacho sale con los datos de transporte que el SII exige desde 2026.',
  },
  {
    titulo: 'Si transportas',
    texto:
      'Tu flota, tus documentos y tu combustible en una pantalla. Todos tus viajes se miden, y hay carga de retorno cuando existe.',
  },
  {
    titulo: 'Si recibes',
    texto:
      'Ves venir el camión en el mapa con el enlace que te envía quien despacha, sin crear una cuenta.',
  },
];

const OPCIONES_TIPO: ReadonlyArray<{ valor: TipoSolicitante; texto: string }> = [
  { valor: 'envia_carga', texto: 'Envío carga' },
  { valor: 'transporta_carga', texto: 'Transporto carga' },
];

/**
 * /solicitar-acceso — alta de usuarios gateada por admin (SEC-001 Sprint 2b,
 * ADR-052).
 *
 * El visitante pide acceso acá; alguien de Booster recibe el aviso por correo
 * y aprueba o rechaza desde `/app/platform-admin/signup-requests`; quien es
 * aprobado recibe en su correo el enlace para crear su empresa
 * (`.specs/frente4-alta-primer-viaje`). POST público (sin sesión) a
 * `POST /api/v1/signup-request`.
 *
 * Anti-enumeración (SC-1.2.5): el backend responde `202 {ok:true}` SIEMPRE,
 * sin importar si el correo ya existía — el mensaje de éxito es neutro y
 * NUNCA insinúa si el correo ya estaba registrado.
 *
 * Textos de la maqueta `SolicitarAcceso` del rediseño (frente 4). La maqueta
 * deja el plazo de respuesta por definir: esta pantalla no promete uno.
 */
export function SolicitarAccesoRoute() {
  const [state, setState] = useState<SubmitState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SolicitarAccesoFormValues>({
    resolver: zodResolver(solicitarAccesoFormSchema),
    mode: 'onSubmit',
    defaultValues: EMPTY_VALUES,
  });

  async function onSubmit(values: SolicitarAccesoFormValues) {
    setErrorMessage(null);
    try {
      await api.post('/api/v1/signup-request', {
        tipoSolicitante: tipoSolicitanteSchema.parse(values.tipoSolicitante),
        nombreCompleto: values.nombreCompleto.trim(),
        empresa: values.empresa.trim(),
        email: values.email.trim(),
        telefono: normalizePhone(values.telefono) ?? values.telefono,
      });
      setState('success');
    } catch (err) {
      // 400/422 → intenta mapear los issues de validación del backend a
      // los campos del form (setError) en vez del banner genérico.
      const mappedToFields = mapValidationIssuesToForm(err, setError);
      if (!mappedToFields) {
        setErrorMessage(translateSignupRequestError(err));
      }
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-neutral-50">
      <header className="border-neutral-200 border-b bg-white px-6 pt-safe-4 pb-4">
        <div className="mx-auto flex max-w-6xl items-center gap-2">
          <img src="/icons/icon.svg" alt="" aria-hidden className="h-7 w-7" />
          <span className="font-semibold text-lg text-neutral-900">Booster</span>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-5xl flex-1 gap-10 px-6 py-10 md:grid-cols-2">
        <section aria-labelledby="solicitar-acceso-lema">
          <p
            id="solicitar-acceso-lema"
            className="font-bold text-3xl text-neutral-900 tracking-tight"
          >
            Transporta más, impacta menos.
          </p>
          <p className="mt-3 text-neutral-600">
            Carga por carretera en Chile. Rutas ecoeficientes y la huella de cada viaje medida, para
            quien envía carga y para quien la transporta.
          </p>
          <dl className="mt-6 space-y-4">
            {QUE_OBTIENES.map((item) => (
              <div key={item.titulo}>
                <dt className="font-semibold text-neutral-500 text-xs uppercase tracking-wide">
                  {item.titulo}
                </dt>
                <dd className="mt-1 text-neutral-800 text-sm">{item.texto}</dd>
              </div>
            ))}
          </dl>
        </section>

        <div className="w-full">
          <h1 className="font-bold text-2xl text-neutral-900 tracking-tight">Pide tu acceso</h1>
          <p className="mt-2 text-neutral-600 text-sm">
            Te escribimos a tu correo con tu enlace para entrar.
          </p>

          {state === 'success' ? (
            <output className="mt-6 block rounded-md border border-success-500/30 bg-success-50 p-3 text-sm text-success-700">
              Recibimos tu solicitud. Cuando la revisemos, te escribimos a tu correo con tu enlace
              para entrar.
            </output>
          ) : (
            <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-md border border-danger-500/30 bg-danger-50 p-3 text-danger-700 text-sm"
                >
                  {errorMessage}
                </div>
              )}

              <fieldset aria-describedby={errors.tipoSolicitante ? 'tipo-error' : undefined}>
                <legend className="block font-medium text-neutral-700 text-sm">
                  ¿Qué haces? <span aria-hidden>*</span>
                </legend>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {OPCIONES_TIPO.map((opcion) => (
                    <label
                      key={opcion.valor}
                      className="flex cursor-pointer items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 py-2 text-neutral-900 text-sm has-[:checked]:border-primary-600 has-[:checked]:ring-1 has-[:checked]:ring-primary-600"
                    >
                      <input type="radio" value={opcion.valor} {...register('tipoSolicitante')} />
                      {opcion.texto}
                    </label>
                  ))}
                </div>
                {errors.tipoSolicitante?.message ? (
                  <p id="tipo-error" role="alert" className="mt-1 text-danger-700 text-sm">
                    {errors.tipoSolicitante.message}
                  </p>
                ) : null}
              </fieldset>

              <FormField
                label="Tu nombre"
                required
                error={errors.nombreCompleto?.message}
                render={({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    type="text"
                    autoComplete="name"
                    {...register('nombreCompleto')}
                    className={inputClass(!!errors.nombreCompleto)}
                  />
                )}
              />

              <FormField
                label="Empresa"
                required
                error={errors.empresa?.message}
                render={({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    type="text"
                    autoComplete="organization"
                    {...register('empresa')}
                    className={inputClass(!!errors.empresa)}
                  />
                )}
              />

              <FormField
                label="Correo"
                required
                error={errors.email?.message}
                render={({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    type="email"
                    autoComplete="email"
                    {...register('email')}
                    className={inputClass(!!errors.email)}
                  />
                )}
              />

              <FormField
                label="Teléfono"
                required
                hint="Por ejemplo, +56 9 1234 5678"
                error={errors.telefono?.message}
                render={({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    type="tel"
                    autoComplete="tel"
                    {...register('telefono')}
                    className={inputClass(!!errors.telefono)}
                  />
                )}
              />

              <Button variant="primary" type="submit" disabled={isSubmitting} className="w-full">
                <Send className="h-4 w-4" aria-hidden />
                {isSubmitting ? 'Enviando…' : 'Pedir acceso'}
              </Button>
            </form>
          )}

          <p className="mt-6 text-center text-neutral-600 text-sm">
            <a
              href="/login"
              data-testid="solicitar-acceso-link-login"
              className="font-medium text-primary-600 hover:underline"
            >
              Ya tengo cuenta
            </a>
          </p>
        </div>
      </main>
    </div>
  );
}

/**
 * Traduce el resultado del POST a un mensaje neutro para el usuario. Usa
 * `ApiError.status`/`.code` — NUNCA `err.message.includes(...)` (CLAUDE.md
 * §requisito 3 de la spec de esta página).
 *
 * Nota de discrepancia de contrato: el brief (y la auditoría que lo generó)
 * cita `422` para body inválido, pero `apps/api/src/routes/signup-request.test.ts`
 * (líneas 122-159) verifica que el comportamiento real es `400` — el route
 * usa `zValidator('json', schema)` sin hook custom, que es el default de
 * `@hono/zod-validator`. Se tratan ambos status como "validación" acá: el
 * form ya espeja el contrato client-side, así que este branch es puramente
 * defensivo (bypass del form o drift futuro del backend hacia 422).
 *
 * Es el **fallback**: `onSubmit` primero intenta `mapValidationIssuesToForm`
 * (error por campo vía `setError`); solo si esa función devuelve `false`
 * (shape no mapeable) se usa este banner genérico para 400/422.
 */
function translateSignupRequestError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return 'Demasiados intentos, espera unos minutos.';
    }
    if (err.status === 400 || err.status === 422) {
      return 'Revisa los datos ingresados e intenta nuevamente.';
    }
  }
  return 'No pudimos procesar tu solicitud, intenta más tarde.';
}

/**
 * Copy en español por campo para cuando el backend rechaza el body con un
 * issue de zod en ese `path` — nunca se usa el `issue.message` crudo del
 * backend (viene en inglés, ej. "Invalid email", por ser el default de
 * `@hono/zod-validator`/zod sin locale custom).
 */
const FIELD_ERROR_COPY: Record<keyof SolicitarAccesoFormValues, string> = {
  tipoSolicitante: TIPO_ERROR_COPY,
  nombreCompleto: NOMBRE_COMPLETO_ERROR_COPY,
  empresa: EMPRESA_ERROR_COPY,
  email: EMAIL_ERROR_COPY,
  telefono: TELEFONO_ERROR_COPY,
};

function esCampoDelForm(campo: unknown): campo is keyof SolicitarAccesoFormValues {
  return typeof campo === 'string' && Object.hasOwn(FIELD_ERROR_COPY, campo);
}

/**
 * Mapea el payload 400/422 del backend a los campos del form vía
 * `setError` de react-hook-form, por `path` del issue de zod. El parsing
 * del shape zValidator vive en `lib/form-validation.ts`
 * (`zValidatorIssuePaths` — shape verificado empíricamente contra
 * `apps/api/src/routes/signup-request.ts`).
 *
 * Devuelve `true` si mapeó al menos un issue a un campo conocido del form
 * — en ese caso el caller NO debe mostrar el
 * banner genérico. Devuelve `false` (fallback) cuando el error no trae
 * shape zValidator o ningún `path[0]` corresponde a un campo del form.
 */
function mapValidationIssuesToForm(
  err: unknown,
  setFieldError: UseFormSetError<SolicitarAccesoFormValues>,
): boolean {
  const paths = zValidatorIssuePaths(err);
  if (!paths) {
    return false;
  }

  let mappedAny = false;
  for (const path of paths) {
    const field = path[0];
    if (esCampoDelForm(field)) {
      setFieldError(field, { type: 'server', message: FIELD_ERROR_COPY[field] });
      mappedAny = true;
    }
  }
  return mappedAny;
}
