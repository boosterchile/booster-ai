import { describe, expect, it } from 'vitest';
import { ventanaFotoEntregaAbierta } from './foto-entrega.js';

const AHORA = new Date('2026-11-30T15:00:00.000Z');
const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);

describe('ventanaFotoEntregaAbierta', () => {
  it('con el viaje abierto se puede subir', () => {
    expect(ventanaFotoEntregaAbierta('asignado', null, AHORA)).toBe(true);
    expect(ventanaFotoEntregaAbierta('recogido', null, AHORA)).toBe(true);
  });

  it('entregado: hasta 30 minutos después', () => {
    expect(ventanaFotoEntregaAbierta('entregado', hace(5), AHORA)).toBe(true);
    expect(ventanaFotoEntregaAbierta('entregado', hace(30), AHORA)).toBe(true);
    expect(ventanaFotoEntregaAbierta('entregado', hace(31), AHORA)).toBe(false);
  });

  it('entregado sin fecha, o cancelado: no', () => {
    expect(ventanaFotoEntregaAbierta('entregado', null, AHORA)).toBe(false);
    expect(ventanaFotoEntregaAbierta('cancelado', null, AHORA)).toBe(false);
  });
});
