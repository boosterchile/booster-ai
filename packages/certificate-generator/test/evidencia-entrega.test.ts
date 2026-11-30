/**
 * Evidencia de posición de la entrega (`.specs/viaje-por-fases/` §3.2): el
 * certificado dice si la entrega se confirmó en el destino. Sin evidencia lo
 * declara; sin dato (entregas anteriores a la regla) no afirma nada.
 */
import { describe, expect, it } from 'vitest';
import { generarPdfBase } from '../src/generar-pdf-base.js';
import type { DatosMetricasCertificado, DatosViajeCertificado } from '../src/tipos.js';
import { suitePdf } from './pdf-suite.js';
import { itemsPorPagina, plano, textoPorPagina } from './texto-pdf.js';

suitePdf();

const viaje: DatosViajeCertificado = {
  trackingCode: 'BOO-EVID01',
  origenDireccion: 'Miraflores 475, Coquimbo',
  origenRegionCode: 'IV',
  destinoDireccion: 'Av. Balmaceda 1111, La Serena',
  destinoRegionCode: 'IV',
  cargoTipo: 'carga_seca',
  cargoPesoKg: 10000,
  pickupAt: null,
  deliveredAt: null,
};

const metricas: DatosMetricasCertificado = {
  distanciaKmEstimated: 13.5,
  distanciaKmActual: null,
  kgco2eWtwEstimated: 12.4,
  kgco2eWtwActual: null,
  kgco2eTtw: null,
  kgco2eWtt: null,
  combustibleConsumido: null,
  combustibleUnidad: 'L',
  intensidadGco2ePorTonKm: null,
  precisionMethod: 'modelado',
  glecVersion: 'v3.0',
  emissionFactorUsado: 3.24,
  fuenteFactores: 'SEC Chile 2024 + GLEC v3.0',
  calculatedAt: new Date('2026-11-30T15:00:00Z'),
  certificationLevel: 'secundario_modeled',
};

const emp = { id: 'e', legalName: 'Frutas del Elqui SpA', rut: '76.123.456-K' };

const SIN = 'Entrega confirmada sin evidencia de posición.';

async function texto(v: DatosViajeCertificado): Promise<string> {
  const bytes = await generarPdfBase({
    viaje: v,
    metricas,
    empresaShipper: emp,
    verifyUrl: 'https://x/verify',
  });
  return plano((await textoPorPagina(bytes)).join(' '));
}

describe('certificado: evidencia de posición de la entrega', () => {
  it('sin evidencia lo declara, en una sola línea', async () => {
    const v = { ...viaje, evidenciaEntrega: { conEvidenciaPosicion: false, distanciaM: 12400 } };
    const bytes = await generarPdfBase({
      viaje: v,
      metricas,
      empresaShipper: emp,
      verifyUrl: 'https://x/verify',
    });
    expect(plano((await textoPorPagina(bytes)).join(' '))).toContain(SIN);
    const items = (await itemsPorPagina(bytes)).filter((i) =>
      i.str.startsWith('Entrega confirmada'),
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.str).toBe(SIN);
  });

  it('con evidencia imprime la distancia al destino', async () => {
    const t = await texto({
      ...viaje,
      evidenciaEntrega: { conEvidenciaPosicion: true, distanciaM: 40 },
    });
    expect(t).toContain('Entrega confirmada a 40 m del destino.');
    expect(t).not.toContain(SIN);
  });

  it('con evidencia y sin distancia no inventa metros', async () => {
    const t = await texto({
      ...viaje,
      evidenciaEntrega: { conEvidenciaPosicion: true, distanciaM: null },
    });
    expect(t).toContain('Entrega confirmada en el destino.');
  });

  it('sin dato no afirma ni niega', async () => {
    const t = await texto(viaje);
    expect(t).not.toContain('Entrega confirmada');
  });
});
