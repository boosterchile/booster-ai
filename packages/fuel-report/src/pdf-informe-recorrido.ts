import {
  FONDO,
  GRIS,
  LINEA,
  type Lienzo,
  MARGEN,
  UTIL,
  VERDE,
  abrirLienzo,
  dibujarPies,
  lineaHorizontal,
  partirEnLineas,
} from './lienzo.js';
import type { ModeloInformeRecorrido } from './modelo-informe-recorrido.js';
import { dibujarCroquis, dibujarTabla } from './pdf-informe-desviacion.js';

/**
 * Dibuja el informe de recorrido en tamaño carta. No decide nada: cada texto
 * viene resuelto en el modelo.
 */

const COLUMNAS_TRAMOS = [
  { titulo: 'Horas', ancho: 118 },
  { titulo: 'Estado', ancho: 84 },
  { titulo: 'Duración', ancho: 66 },
  { titulo: 'Distancia', ancho: 62 },
  { titulo: 'Vel. máxima', ancho: 62 },
  { titulo: 'Lugar', ancho: UTIL - 392 },
] as const;

const COLUMNAS_INTERVALOS = [
  { titulo: 'Hora', ancho: 150 },
  { titulo: 'Estado', ancho: 100 },
  { titulo: 'Vel. máxima', ancho: 90 },
  { titulo: 'Lugar', ancho: UTIL - 340 },
] as const;

const CIFRAS_POR_FILA = 4;

function dibujarEncabezado(l: Lienzo, m: ModeloInformeRecorrido): void {
  l.texto(m.titulo, MARGEN, l.y - 18, 18, l.fuentes.bold);
  l.y -= 34;
  // Dos filas de dos datos: el período no cabe en una columna angosta.
  const ancho = UTIL / 2;
  for (let fila = 0; fila < m.encabezado.length; fila += 2) {
    const datos = m.encabezado.slice(fila, fila + 2);
    const valores = datos.map((dato) =>
      partirEnLineas(dato.valor, l.fuentes.semibold, 10, ancho - 10).slice(0, 2),
    );
    datos.forEach((dato, i) => {
      const x = MARGEN + i * ancho;
      l.texto(dato.rotulo.toUpperCase(), x, l.y - 7, 7, l.fuentes.semibold, GRIS);
      (valores[i] ?? []).forEach((linea, k) => {
        l.texto(linea, x, l.y - 21 - k * 13, 10, l.fuentes.semibold);
      });
    });
    l.y -= 19 + 13 * Math.max(...valores.map((v) => v.length));
  }
  l.y -= 4;
  lineaHorizontal(l);
  l.y -= 14;
}

function dibujarCifras(l: Lienzo, cifras: ModeloInformeRecorrido['cifras']): void {
  const separacion = 8;
  const ancho = (UTIL - separacion * (CIFRAS_POR_FILA - 1)) / CIFRAS_POR_FILA;
  const alto = 44;
  for (let fila = 0; fila < cifras.length; fila += CIFRAS_POR_FILA) {
    l.asegurar(alto + separacion);
    cifras.slice(fila, fila + CIFRAS_POR_FILA).forEach((cifra, i) => {
      const x = MARGEN + i * (ancho + separacion);
      l.pagina.drawRectangle({
        x,
        y: l.y - alto,
        width: ancho,
        height: alto,
        borderColor: LINEA,
        borderWidth: 0.7,
      });
      l.texto(cifra.rotulo.toUpperCase(), x + 8, l.y - 14, 6.5, l.fuentes.semibold, GRIS);
      l.texto(cifra.valor, x + 8, l.y - 33, 13, l.fuentes.bold);
    });
    l.y -= alto + separacion;
  }
}

function dibujarAviso(l: Lienzo, texto: string): void {
  const alto = 40;
  l.asegurar(alto);
  l.pagina.drawRectangle({ x: MARGEN, y: l.y - alto, width: UTIL, height: alto, color: FONDO });
  l.pagina.drawRectangle({ x: MARGEN, y: l.y - alto, width: 4, height: alto, color: GRIS });
  l.texto(texto, MARGEN + 16, l.y - 24, 11, l.fuentes.semibold);
  l.y -= alto + 12;
}

export async function generarPdfInformeRecorrido(
  modelo: ModeloInformeRecorrido,
  emitidoEn: Date,
): Promise<Uint8Array> {
  const l = await abrirLienzo(modelo.titulo, emitidoEn);
  dibujarEncabezado(l, modelo);

  if (modelo.sinReportes) {
    dibujarAviso(l, modelo.sinReportes);
  } else {
    dibujarCifras(l, modelo.cifras);

    if (modelo.croquis) {
      l.titulo('Trazado');
      dibujarCroquis(l, modelo.croquis, 240);
      l.parrafo(modelo.notaCroquis, { tamano: 8, color: GRIS });
    }

    l.titulo('Tramos');
    if (modelo.tramos.length === 0) {
      l.parrafo('El equipo del camión envió un solo reporte en el período: no hay tramos.', {
        tamano: 9,
      });
    } else {
      dibujarTabla(
        l,
        COLUMNAS_TRAMOS,
        modelo.tramos.map((t) => ({
          celdas: [t.horas, t.estado, t.duracion, t.distancia, t.velocidad, t.lugar],
          ...(t.esDetencion ? { negrita: 1, color: VERDE } : {}),
          enlaces: [null, null, null, null, null, t.enlace],
        })),
      );
    }

    l.titulo('Ubicación cada 15 minutos');
    l.parrafo(modelo.notaIntervalos, { tamano: 8, color: GRIS });
    if (modelo.intervalos) {
      l.y -= 4;
      dibujarTabla(
        l,
        COLUMNAS_INTERVALOS,
        modelo.intervalos.map((f) => ({
          celdas: [f.horas, f.estado, f.velocidad, f.lugar],
          enlaces: [null, null, null, f.enlace],
        })),
      );
    }

    l.titulo('Sin datos');
    if (modelo.sinDatos.length === 0) {
      l.parrafo('El equipo del camión reportó durante todo el período.', { tamano: 9 });
    }
    for (const lapso of modelo.sinDatos) {
      l.parrafo(lapso, { tamano: 9 });
    }
  }

  l.titulo('Notas de lectura');
  for (const nota of modelo.notas) {
    l.parrafo(nota, { tamano: 8.5 });
    l.y -= 3;
  }

  dibujarPies(l, modelo.pie);
  return l.doc.save();
}
