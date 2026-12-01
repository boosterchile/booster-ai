/**
 * Formateador único de kilómetros de retorno (`.specs/retornos-vacios`): punto
 * de miles y sin decimales. Las cifras de retornos vacíos de toda la
 * aplicación pasan por aquí, para que dos pantallas no escriban distinto el
 * mismo dato.
 */
export function formatoKilometros(km: number): string {
  const entero = Math.round(km);
  const texto = new Intl.NumberFormat('es-CL', {
    maximumFractionDigits: 0,
    useGrouping: 'always',
  }).format(entero);
  return `${texto} km`;
}
