import { describe, expect, it } from 'vitest';
import { entregaActiva } from './use-llegada-destino.js';

const base = { estado: 'en_destino' as const, distancia_m: 40, detenido: true };

describe('entregaActiva', () => {
  it('con respuesta manda lo que dice el API', () => {
    expect(
      entregaActiva({ data: { ...base, puede_confirmar: true }, isError: false, isPending: false }),
    ).toEqual({ activa: true, comprobando: false });
    expect(
      entregaActiva({
        data: { ...base, estado: 'lejos', puede_confirmar: false },
        isError: false,
        isPending: false,
      }),
    ).toEqual({ activa: false, comprobando: false });
  });

  it('mientras llega la primera respuesta, espera', () => {
    expect(entregaActiva({ isError: false, isPending: true })).toEqual({
      activa: false,
      comprobando: true,
    });
  });

  it('si la consulta falla no hay con qué comprobar: el botón queda activo', () => {
    expect(entregaActiva({ isError: true, isPending: false })).toEqual({
      activa: true,
      comprobando: false,
    });
  });
});
