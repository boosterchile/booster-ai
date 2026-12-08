import { describe, expect, it } from 'vitest';
import { nombreDePila, saludoConductor } from './saludo.js';

// 2026-12-07 en Santiago es UTC-3.
const a = (horaUtc: string) => new Date(`2026-12-07T${horaUtc}:00Z`);

describe('saludoConductor', () => {
  it('antes de salir saluda por la hora de Santiago, no por la del teléfono', () => {
    expect(saludoConductor('proximo', 'Rosa Soto', a('12:00'))).toBe('Buenos días, Rosa');
    expect(saludoConductor(null, 'Rosa Soto', a('18:00'))).toBe('Buenas tardes, Rosa');
    expect(saludoConductor('proximo', 'Rosa Soto', a('23:30'))).toBe('Buenas noches, Rosa');
    // 03:00 UTC son las 00:00 en Santiago.
    expect(saludoConductor(null, 'Rosa Soto', a('03:00'))).toBe('Buenas noches, Rosa');
  });

  it('en ruta desea buen camino y al entregar cierra el viaje', () => {
    expect(saludoConductor('en_camino', 'Rosa Soto', a('12:00'))).toBe('Buen camino, Rosa');
    expect(saludoConductor('entregado', 'Rosa Soto', a('12:00'))).toBe('Listo, Rosa. Una menos.');
  });

  it('sin nombre no deja una coma colgando', () => {
    expect(saludoConductor('proximo', '  ', a('12:00'))).toBe('Buenos días');
    expect(saludoConductor('entregado', '', a('12:00'))).toBe('Listo. Una menos.');
    expect(nombreDePila('  María   José Pérez ')).toBe('María');
  });
});
