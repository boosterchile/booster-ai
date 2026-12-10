/**
 * Número con el formato de Chile: coma decimal y punto de miles
 * (`.specs/defectos-recorrido-2026-12-08` SC6). El API entrega los decimales
 * con punto, como número o como texto; escritos tal cual, una persona lee
 * «464.85 km» como cuatrocientos sesenta y cuatro mil.
 *
 * Devuelve `null` si el valor no es un número: quien llama decide qué poner.
 */
export function formatoDecimal(
  valor: number | string,
  decimales: { min?: number; max: number },
): string | null {
  const numero = typeof valor === 'number' ? valor : Number(valor);
  if (typeof valor === 'string' && valor.trim() === '') {
    return null;
  }
  if (!Number.isFinite(numero)) {
    return null;
  }
  return new Intl.NumberFormat('es-CL', {
    minimumFractionDigits: decimales.min ?? 0,
    maximumFractionDigits: decimales.max,
    useGrouping: 'always',
  }).format(numero);
}
