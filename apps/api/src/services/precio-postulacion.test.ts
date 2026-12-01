import { describe, expect, it } from 'vitest';
import {
  CargaSinTasaCongeladaError,
  evaluarOfertaDePrecio,
  maximoARecibir,
  precioViajeDePostulacion,
} from './precio-postulacion.js';

const pide = {
  formaAsignacion: 'pido_ofertas',
  comisionPctAplicada: '5.00',
  precioMaximoClp: 100_000,
};
const elijo = { formaAsignacion: 'elijo_yo', comisionPctAplicada: '5.00', precioMaximoClp: null };

describe('precio en «Pido ofertas»', () => {
  it('el transportista ve el máximo convertido a lo que recibe', () => {
    expect(maximoARecibir(pide)).toBe(95_000);
    expect(maximoARecibir({ ...pide, precioMaximoClp: null })).toBeNull();
    expect(maximoARecibir(elijo)).toBeNull();
  });

  it('95.000 con 5 % es un viaje de 100.000; 95.001 pasa del tope', () => {
    expect(evaluarOfertaDePrecio(pide, 95_000)).toMatchObject({
      ok: true,
      precioViajeClp: 100_000,
    });
    expect(evaluarOfertaDePrecio(pide, 95_001)).toEqual({
      ok: false,
      motivo: 'sobre_el_maximo',
      maximoNetoClp: 95_000,
    });
  });

  it('el precio del viaje de una postulación sale de lo ofertado', () => {
    expect(precioViajeDePostulacion(pide, 95_000)).toBe(100_000);
    expect(precioViajeDePostulacion({ ...pide, precioMaximoClp: null }, 190_000)).toBe(200_000);
  });

  it('en las demás formas no hay precio que fijar', () => {
    expect(precioViajeDePostulacion(elijo, 150_000)).toBeNull();
  });

  it('una postulación sin precio, o con uno no válido, lanza', () => {
    expect(() => precioViajeDePostulacion(pide, null)).toThrow(/sin precio/);
    expect(() => precioViajeDePostulacion(pide, 99_000)).toThrow(/no válido/);
  });

  it('sin tasa congelada no se calcula nada', () => {
    const sinTasa = { ...pide, comisionPctAplicada: null };
    expect(() => maximoARecibir(sinTasa)).toThrow(CargaSinTasaCongeladaError);
    expect(() => evaluarOfertaDePrecio(sinTasa, 95_000)).toThrow(CargaSinTasaCongeladaError);
  });
});
