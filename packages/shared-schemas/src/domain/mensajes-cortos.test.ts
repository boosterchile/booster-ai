import { describe, expect, it } from 'vitest';
import {
  CODIGOS_MENSAJE_CORTO,
  HORAS_MENSAJE_CORTO,
  enviarMensajeCortoBodySchema,
  textoMensajeCorto,
} from './mensajes-cortos.js';

describe('catálogo de mensajes cortos', () => {
  it('cada código tiene texto para generador y para quien recibe', () => {
    for (const codigo of CODIGOS_MENSAJE_CORTO) {
      const hora = codigo === 'recibo_hasta' ? '18:00' : null;
      for (const remitente of ['generador', 'destinatario'] as const) {
        const texto = textoMensajeCorto(codigo, remitente, hora);
        expect(texto.length).toBeGreaterThan(10);
        expect(texto).not.toContain('{');
      }
    }
  });

  it('el texto depende de quién lo manda', () => {
    expect(textoMensajeCorto('porton_trasero', 'destinatario', null)).toBe(
      'Recibo por el portón de atrás.',
    );
    expect(textoMensajeCorto('porton_trasero', 'generador', null)).toBe(
      'Recibimos por el portón de atrás.',
    );
    expect(textoMensajeCorto('recibo_hasta', 'destinatario', '18:00')).toBe(
      'Hoy recibo hasta las 18:00.',
    );
    expect(textoMensajeCorto('recibo_hasta', 'generador', '17:30')).toBe(
      'Hoy recibimos hasta las 17:30.',
    );
  });

  it('las horas van cada 30 minutos, de 08:00 a 22:00', () => {
    expect(HORAS_MENSAJE_CORTO[0]).toBe('08:00');
    expect(HORAS_MENSAJE_CORTO).toContain('17:30');
    expect(HORAS_MENSAJE_CORTO[HORAS_MENSAJE_CORTO.length - 1]).toBe('22:00');
    expect(HORAS_MENSAJE_CORTO).toHaveLength(29);
  });
});

describe('enviarMensajeCortoBodySchema', () => {
  const valido = (body: unknown) => enviarMensajeCortoBodySchema.safeParse(body).success;

  it('acepta un código sin hora y recibo_hasta con hora de la lista', () => {
    expect(valido({ codigo: 'porton_trasero' })).toBe(true);
    expect(valido({ codigo: 'recibo_hasta', hora: '18:00' })).toBe(true);
  });

  it('rechaza un código desconocido', () => {
    expect(valido({ codigo: 'texto_libre' })).toBe(false);
    expect(valido({})).toBe(false);
  });

  it('rechaza recibo_hasta sin hora o con una hora fuera de la lista', () => {
    expect(valido({ codigo: 'recibo_hasta' })).toBe(false);
    expect(valido({ codigo: 'recibo_hasta', hora: '18:10' })).toBe(false);
    expect(valido({ codigo: 'recibo_hasta', hora: 'ya mismo' })).toBe(false);
  });

  it('rechaza una hora en un mensaje que no la lleva', () => {
    expect(valido({ codigo: 'porton_trasero', hora: '18:00' })).toBe(false);
  });

  it('no deja pasar campos de texto libre', () => {
    expect(valido({ codigo: 'porton_trasero', texto: 'hola' })).toBe(false);
  });
});
