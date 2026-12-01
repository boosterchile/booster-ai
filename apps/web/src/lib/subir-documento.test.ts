import { describe, expect, it } from 'vitest';
import { searchSubirDocumento, tiposDe } from './subir-documento.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('searchSubirDocumento', () => {
  it('acepta un camión con un tipo de camión', () => {
    expect(searchSubirDocumento({ de: 'vehiculo', id: ID, tipo: 'soap' })).toEqual({
      de: 'vehiculo',
      id: ID,
      tipo: 'soap',
    });
  });

  it('descarta el tipo que no es de ese dueño', () => {
    expect(searchSubirDocumento({ de: 'vehiculo', id: ID, tipo: 'licencia_conducir' })).toEqual({
      de: 'vehiculo',
      id: ID,
    });
    expect(searchSubirDocumento({ de: 'conductor', id: ID, tipo: 'licencia_conducir' })).toEqual({
      de: 'conductor',
      id: ID,
      tipo: 'licencia_conducir',
    });
  });

  it('sin dueño válido o sin un id con forma de uuid no deja nada', () => {
    expect(searchSubirDocumento({ de: 'empresa', id: ID })).toEqual({});
    expect(searchSubirDocumento({ de: 'vehiculo', id: '../otra' })).toEqual({});
    expect(searchSubirDocumento({ de: 'vehiculo' })).toEqual({});
  });
});

describe('tiposDe', () => {
  it('cada tipo tiene su nombre con artículo para el título', () => {
    for (const de of ['vehiculo', 'conductor'] as const) {
      for (const tipo of tiposDe(de)) {
        expect(tipo.articulo).toMatch(/^(el|la|un) /);
      }
    }
  });
});
