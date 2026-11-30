import { describe, expect, it } from 'vitest';
import { armarDatosGuia } from './datos-guia-despacho.js';

const completo = {
  tripStatus: 'asignado',
  transportistaRut: '76.412.880-3',
  transportistaRazonSocial: 'Transportes del Norte SpA',
  conductorNombre: 'Rosa Tapia Morales',
  conductorRut: '14.208.331-K',
  patente: 'KZBB26',
  origenDireccion: 'Miraflores 475',
  origenComunaCode: '04102',
  destinoDireccion: 'Av. Balmaceda 1111',
  destinoComunaCode: '04101',
  retiroDesde: new Date('2026-11-24T18:00:00.000Z'),
};

describe('armarDatosGuia', () => {
  it('con transportista, conductor y camión entrega los siete datos', () => {
    expect(armarDatosGuia(completo)).toEqual({
      transportista: { rut: '76.412.880-3', razon_social: 'Transportes del Norte SpA' },
      conductor: { nombre: 'Rosa Tapia Morales', rut: '14.208.331-K' },
      patente: 'KZBB26',
      origen: { direccion: 'Miraflores 475', comuna: 'Coquimbo' },
      destino: { direccion: 'Av. Balmaceda 1111', comuna: 'La Serena' },
      fecha_salida: '2026-11-24',
    });
  });

  it.each(['asignado', 'en_proceso', 'entregado'])('se entrega con el viaje %s', (tripStatus) => {
    expect(armarDatosGuia({ ...completo, tripStatus })).not.toBeNull();
  });

  it.each(['cancelado', 'esperando_match', 'ofertas_enviadas', 'expirado'])(
    'no se entrega con el viaje %s',
    (tripStatus) => {
      expect(armarDatosGuia({ ...completo, tripStatus })).toBeNull();
    },
  );

  it('sin conductor o sin camión esos datos van null y el resto está', () => {
    const d = armarDatosGuia({
      ...completo,
      conductorNombre: null,
      conductorRut: null,
      patente: null,
    });
    expect(d?.conductor).toBeNull();
    expect(d?.patente).toBeNull();
    expect(d?.transportista.rut).toBe('76.412.880-3');
  });

  it('un RUT provisorio de una cuenta sin activar no sale', () => {
    const d = armarDatosGuia({ ...completo, conductorRut: 'pending-rut:71717171-3' });
    expect(d?.conductor).toEqual({ nombre: 'Rosa Tapia Morales', rut: null });
  });

  it('sin comuna, sin fecha o con un código desconocido no inventa', () => {
    const d = armarDatosGuia({
      ...completo,
      origenComunaCode: null,
      destinoComunaCode: '99999',
      retiroDesde: null,
    });
    expect(d?.origen).toEqual({ direccion: 'Miraflores 475', comuna: null });
    expect(d?.destino.comuna).toBeNull();
    expect(d?.fecha_salida).toBeNull();
  });

  it('la fecha de salida es la de Chile, no la de UTC', () => {
    // 02:30Z del 25 es todavía el 24 en Santiago.
    const d = armarDatosGuia({ ...completo, retiroDesde: new Date('2026-11-25T02:30:00.000Z') });
    expect(d?.fecha_salida).toBe('2026-11-24');
  });
});
