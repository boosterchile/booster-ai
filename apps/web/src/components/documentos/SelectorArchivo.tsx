import { Button } from '@booster-ai/ui-components';
import { Camera, Paperclip, Upload, X } from 'lucide-react';
import { useId, useRef } from 'react';
import { MAX_ARCHIVO_BYTES, tamanoLegible } from '../../lib/subir-documento.js';

/**
 * Elegir el archivo de un documento (`.specs/archivo-documentos-flota`):
 * cualquier formato, hasta 15 MB. «Tomar una foto» abre la cámara en el
 * teléfono; en el computador abre el mismo selector.
 */
export function SelectorArchivo({
  archivo,
  onCambio,
  onError,
  disabled = false,
}: {
  archivo: File | null;
  onCambio: (archivo: File | null) => void;
  /** Un archivo rechazado antes de subirlo (pesa más de 15 MB). */
  onError: (mensaje: string | null) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const elegir = useRef<HTMLInputElement>(null);
  const foto = useRef<HTMLInputElement>(null);

  function tomar(lista: FileList | null) {
    const elegido = lista?.[0] ?? null;
    if (!elegido) {
      return;
    }
    if (elegido.size > MAX_ARCHIVO_BYTES) {
      onError(`El archivo pesa ${tamanoLegible(elegido.size)}; el máximo es 15 MB.`);
      onCambio(null);
      return;
    }
    onError(null);
    onCambio(elegido);
  }

  return (
    <div
      className="rounded-lg border-2 border-neutral-300 border-dashed bg-neutral-50 px-4 py-5 text-center"
      data-testid="selector-archivo"
    >
      <input
        ref={elegir}
        id={`${id}-archivo`}
        type="file"
        // Fuera del orden de Tab y del árbol de accesibilidad: se abre con los
        // dos botones de abajo.
        hidden
        disabled={disabled}
        onChange={(e) => {
          tomar(e.target.files);
          e.target.value = '';
        }}
        data-testid="selector-archivo-input"
      />
      <input
        ref={foto}
        type="file"
        accept="image/*"
        capture="environment"
        // Fuera del orden de Tab y del árbol de accesibilidad: se abre con los
        // dos botones de abajo.
        hidden
        disabled={disabled}
        onChange={(e) => {
          tomar(e.target.files);
          e.target.value = '';
        }}
      />
      {archivo ? (
        <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
          <Paperclip className="h-4 w-4 text-primary-700" aria-hidden />
          <span className="font-medium text-neutral-900" data-testid="selector-archivo-nombre">
            {archivo.name}
          </span>
          <span className="text-neutral-600">{tamanoLegible(archivo.size)}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => onCambio(null)}
            aria-label={`Quitar ${archivo.name}`}
          >
            <X className="h-4 w-4" aria-hidden /> Quitar
          </Button>
        </div>
      ) : (
        <>
          <Upload className="mx-auto h-6 w-6 text-primary-700" aria-hidden />
          <p className="mt-2 font-medium text-neutral-900 text-sm">El archivo (opcional)</p>
          <p className="mt-1 text-neutral-600 text-xs">Cualquier formato, hasta 15 MB.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() => elegir.current?.click()}
            >
              Elegir archivo
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() => foto.current?.click()}
            >
              <Camera className="h-4 w-4" aria-hidden /> Tomar una foto
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Sube el archivo de un documento ya creado. Si falla, borra el documento
 * recién creado para no dejarlo a medias y lanza el error con su mensaje.
 */
export async function subirArchivoDeDocumentoNuevo(opts: {
  de: 'vehiculo' | 'conductor';
  documentoId: string;
  archivo: File;
  subir: (ruta: string, form: FormData) => Promise<unknown>;
  borrar: (ruta: string) => Promise<unknown>;
  mensaje: (code: string | undefined) => string;
}): Promise<void> {
  const form = new FormData();
  form.append('file', opts.archivo, opts.archivo.name);
  try {
    await opts.subir(`/documentos/${opts.de}-doc/${opts.documentoId}/archivo`, form);
  } catch (err) {
    const code = (err as { code?: string }).code;
    try {
      await opts.borrar(`/documentos/${opts.de}-doc/${opts.documentoId}`);
    } catch (errBorrar) {
      throw new Error(
        `${opts.mensaje(code)} El documento quedó guardado sin archivo; súbelo desde la ficha.`,
        { cause: errBorrar },
      );
    }
    throw new Error(opts.mensaje(code), { cause: err });
  }
}
