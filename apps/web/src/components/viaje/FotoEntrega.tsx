import { Button } from '@booster-ai/ui-components';
import { Camera } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api-client.js';
import { logger } from '../../lib/logger.js';

/**
 * Foto de la entrega (`.specs/foto-entrega/` §4), para la transportista y
 * quien generó la carga. Se pide al tocar: la imagen la entrega el api con la
 * sesión, no una URL pública, y no se descarga si nadie la mira.
 */
export function FotoEntrega({ ruta }: { ruta: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(false);

  // El object URL vive mientras la foto está en pantalla.
  useEffect(() => {
    return () => {
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [url]);

  async function ver() {
    setError(false);
    setCargando(true);
    try {
      setUrl(URL.createObjectURL(await api.getBlob(ruta)));
    } catch (err) {
      logger.warn({ err, ruta }, 'no se pudo cargar la foto de la entrega');
      setError(true);
    } finally {
      setCargando(false);
    }
  }

  return (
    <section
      data-testid="foto-entrega-vista"
      aria-label="Foto de la entrega"
      className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm"
    >
      <h2 className="font-semibold text-base text-neutral-900">Foto de la entrega</h2>
      {url ? (
        <img
          src={url}
          alt="Foto tomada por quien condujo al confirmar la entrega"
          className="mt-3 max-h-96 w-full rounded-md object-contain"
        />
      ) : (
        <Button variant="secondary" onClick={() => void ver()} disabled={cargando} className="mt-3">
          <Camera className="h-4 w-4" aria-hidden />
          {cargando ? 'Cargando…' : 'Ver foto'}
        </Button>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-danger-700 text-sm">
          No pudimos cargar la foto. Intenta de nuevo.
        </p>
      ) : null}
    </section>
  );
}
