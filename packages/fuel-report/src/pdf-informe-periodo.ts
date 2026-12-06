import type { Color } from 'pdf-lib';
import { rgb } from 'pdf-lib';
import {
  AMBAR,
  ANCHO,
  FONDO,
  GRIS,
  LINEA,
  type Lienzo,
  MARGEN,
  SOMBRA,
  UTIL,
  VERDE,
  abrirLienzo,
  dibujarPies,
  partirEnLineas,
} from './lienzo.js';
import type {
  FilaRespaldo,
  GraficoNivel,
  ModeloInformePeriodo,
  TipoResultado,
} from './modelo-informe-periodo.js';

/**
 * Dibuja el informe del período en tamaño carta. No decide nada: cada texto
 * viene resuelto en el modelo.
 */

const COLOR_RESULTADO: Record<TipoResultado, Color> = {
  sin_desviacion: VERDE,
  con_desviacion: AMBAR,
  sin_combustible: GRIS,
};

const COLOR_TONO: Record<FilaRespaldo['tono'], Color> = {
  bien: VERDE,
  neutro: GRIS,
  alerta: AMBAR,
};

function dibujarEncabezado(l: Lienzo, m: ModeloInformePeriodo): void {
  l.texto(m.titulo, MARGEN, l.y - 18, 18, l.fuentes.bold);
  l.y -= 34;
  // La empresa es el dato más largo: se lleva el ancho que los otros no usan.
  const anchos = m.encabezado.map((dato) =>
    dato.rotulo === 'Empresa' ? UTIL - 106 * (m.encabezado.length - 1) : 106,
  );
  const valores = m.encabezado.map((dato, i) =>
    partirEnLineas(dato.valor, l.fuentes.semibold, 10, (anchos[i] ?? 106) - 10).slice(0, 2),
  );
  let x = MARGEN;
  m.encabezado.forEach((dato, i) => {
    l.texto(dato.rotulo.toUpperCase(), x, l.y - 7, 7, l.fuentes.semibold, GRIS);
    (valores[i] ?? []).forEach((linea, k) => {
      l.texto(linea, x, l.y - 21 - k * 13, 10, l.fuentes.semibold);
    });
    x += anchos[i] ?? 106;
  });
  l.y -= 19 + 13 * Math.max(...valores.map((v) => v.length));
  l.pagina.drawLine({
    start: { x: MARGEN, y: l.y },
    end: { x: ANCHO - MARGEN, y: l.y },
    thickness: 0.7,
    color: LINEA,
  });
  l.y -= 14;
}

function dibujarResultado(l: Lienzo, m: ModeloInformePeriodo): void {
  const r = m.resultado;
  const interior = UTIL - 28;
  const lineasTexto = partirEnLineas(r.texto, l.fuentes.regular, 9.5, interior);
  const lineasDetalle = r.detalle.map((d) =>
    partirEnLineas(d, l.fuentes.regular, 9.5, interior - 10),
  );
  const alto =
    16 +
    18 +
    lineasTexto.length * 13.3 +
    lineasDetalle.reduce((suma, lineas) => suma + lineas.length * 13.3 + 3, 0) +
    10;
  l.asegurar(alto);
  const color = COLOR_RESULTADO[r.tipo];
  l.pagina.drawRectangle({ x: MARGEN, y: l.y - alto, width: UTIL, height: alto, color: FONDO });
  l.pagina.drawRectangle({ x: MARGEN, y: l.y - alto, width: 4, height: alto, color });
  let y = l.y - 16;
  l.texto(r.titulo, MARGEN + 16, y - 13, 13, l.fuentes.bold, color);
  y -= 18 + 6;
  for (const linea of lineasTexto) {
    l.texto(linea, MARGEN + 16, y - 9.5, 9.5);
    y -= 13.3;
  }
  for (const lineas of lineasDetalle) {
    y -= 3;
    l.texto('•', MARGEN + 16, y - 9.5, 9.5, l.fuentes.bold, color);
    for (const linea of lineas) {
      l.texto(linea, MARGEN + 26, y - 9.5, 9.5);
      y -= 13.3;
    }
  }
  l.y -= alto + 12;
}

function dibujarCifras(l: Lienzo, m: ModeloInformePeriodo): void {
  const separacion = 8;
  const ancho = (UTIL - separacion * (m.cifras.length - 1)) / m.cifras.length;
  const detalles = m.cifras.map((c) =>
    partirEnLineas(c.detalle, l.fuentes.regular, 7.5, ancho - 16),
  );
  const alto = 36 + Math.max(...detalles.map((d) => d.length)) * 10 + 8;
  l.asegurar(alto);
  m.cifras.forEach((cifra, i) => {
    const x = MARGEN + i * (ancho + separacion);
    l.pagina.drawRectangle({
      x,
      y: l.y - alto,
      width: ancho,
      height: alto,
      borderColor: LINEA,
      borderWidth: 0.7,
    });
    l.texto(cifra.valor, x + 8, l.y - 24, 16, l.fuentes.bold);
    const anchoValor = l.fuentes.bold.widthOfTextAtSize(cifra.valor, 16);
    l.texto(cifra.unidad, x + 8 + anchoValor + 4, l.y - 24, 8, l.fuentes.regular, GRIS);
    (detalles[i] ?? []).forEach((linea, k) => {
      l.texto(linea, x + 8, l.y - 38 - k * 10, 7.5, l.fuentes.regular, GRIS);
    });
  });
  l.y -= alto + 8;
}

function dibujarGrafico(l: Lienzo, g: GraficoNivel): void {
  const alto = 150;
  l.asegurar(alto + 30);
  const izq = MARGEN + 30;
  const der = ANCHO - MARGEN - 4;
  const arriba = l.y - 8;
  const abajo = l.y - alto;
  const x = (t: number) =>
    izq +
    ((Math.min(Math.max(t, g.desdeMs), g.hastaMs) - g.desdeMs) / (g.hastaMs - g.desdeMs)) *
      (der - izq);
  const y = (pct: number) => abajo + (pct / 100) * (arriba - abajo);

  for (const tramo of g.sinDato) {
    const x0 = x(tramo.desdeMs);
    const x1 = x(tramo.hastaMs);
    l.pagina.drawRectangle({
      x: x0,
      y: abajo,
      width: x1 - x0,
      height: arriba - abajo,
      color: SOMBRA,
    });
    if (l.fuentes.regular.widthOfTextAtSize(tramo.texto, 7) < x1 - x0 - 6) {
      l.texto(tramo.texto, x0 + 4, arriba - 10, 7, l.fuentes.regular, GRIS);
    }
  }
  for (const pct of [0, 25, 50, 75, 100]) {
    l.pagina.drawLine({
      start: { x: izq, y: y(pct) },
      end: { x: der, y: y(pct) },
      thickness: 0.5,
      color: LINEA,
    });
    l.textoDerecha(`${pct} %`, izq - 5, y(pct) - 2.5, 7, l.fuentes.regular);
  }
  for (const marca of g.marcasDia) {
    const ancho = l.fuentes.regular.widthOfTextAtSize(marca.texto, 7);
    const centro = Math.min(Math.max(x(marca.tMs), izq + ancho / 2), der - ancho / 2);
    l.texto(marca.texto, centro - ancho / 2, abajo - 11, 7, l.fuentes.regular, GRIS);
  }
  for (const tramo of g.tramos) {
    for (let i = 1; i < tramo.length; i++) {
      const [t0, v0] = tramo[i - 1] as [number, number];
      const [t1, v1] = tramo[i] as [number, number];
      l.pagina.drawLine({
        start: { x: x(t0), y: y(v0) },
        end: { x: x(t1), y: y(v1) },
        thickness: 1.1,
        color: VERDE,
      });
    }
    const unico = tramo.length === 1 ? tramo[0] : undefined;
    if (unico) {
      l.pagina.drawCircle({ x: x(unico[0]), y: y(unico[1]), size: 0.8, color: VERDE });
    }
  }
  for (const carga of g.cargas) {
    l.pagina.drawCircle({
      x: x(carga.tMs),
      y: y(carga.pct),
      size: 3.2,
      color: rgb(1, 1, 1),
      borderColor: VERDE,
      borderWidth: 1.4,
    });
  }
  l.y -= alto + 16;
}

const COLUMNAS = [
  { titulo: 'Fecha', ancho: 38 },
  { titulo: 'Hora', ancho: 58 },
  { titulo: 'Lugar', ancho: 104 },
  { titulo: 'Nivel', ancho: 60 },
  { titulo: 'Puntos', ancho: 36 },
  { titulo: 'Lectura', ancho: 72 },
  { titulo: 'Por qué', ancho: UTIL - 368 },
] as const;

function xColumna(i: number): number {
  let x = MARGEN;
  for (let k = 0; k < i; k++) {
    x += COLUMNAS[k]?.ancho ?? 0;
  }
  return x;
}

function dibujarCabeceraRespaldo(l: Lienzo): void {
  COLUMNAS.forEach((c, i) => {
    l.texto(c.titulo.toUpperCase(), xColumna(i), l.y - 7, 6.5, l.fuentes.semibold, GRIS);
  });
  l.y -= 12;
  l.pagina.drawLine({
    start: { x: MARGEN, y: l.y },
    end: { x: ANCHO - MARGEN, y: l.y },
    thickness: 0.7,
    color: LINEA,
  });
}

function dibujarRespaldo(l: Lienzo, m: ModeloInformePeriodo): void {
  l.titulo('Respaldo: detenciones con cambio de nivel');
  l.parrafo(m.notaRespaldo, { tamano: 8, color: GRIS });
  l.y -= 6;
  dibujarCabeceraRespaldo(l);
  const tamano = 8;
  const interlinea = 10.5;
  for (const fila of m.respaldo) {
    const porQue = partirEnLineas(
      fila.porQue,
      l.fuentes.regular,
      tamano,
      (COLUMNAS[6]?.ancho ?? 0) - 4,
    );
    const lugar = partirEnLineas(
      fila.lugar,
      l.fuentes.regular,
      tamano,
      (COLUMNAS[2]?.ancho ?? 0) - 6,
    );
    const lineas = Math.max(porQue.length, lugar.length + 1);
    const alto = lineas * interlinea + 9;
    if (l.asegurar(alto + 4)) {
      dibujarCabeceraRespaldo(l);
    }
    const base = l.y - 5 - tamano;
    l.texto(fila.fecha, xColumna(0), base, tamano);
    l.texto(fila.horas, xColumna(1), base, tamano);
    lugar.forEach((linea, k) => l.texto(linea, xColumna(2), base - k * interlinea, tamano));
    const coordenadas = `${fila.lat.toFixed(5)}, ${fila.lng.toFixed(5)}`;
    const yCoord = base - lugar.length * interlinea;
    l.texto(coordenadas, xColumna(2), yCoord, 6.5, l.fuentes.regular, GRIS);
    l.enlace(
      xColumna(2),
      yCoord - 2,
      l.fuentes.regular.widthOfTextAtSize(coordenadas, 6.5),
      9,
      `https://www.google.com/maps?q=${fila.lat.toFixed(5)},${fila.lng.toFixed(5)}`,
    );
    l.texto(fila.nivel, xColumna(3), base, tamano);
    l.texto(fila.puntos, xColumna(4), base, tamano, l.fuentes.semibold);
    l.texto(fila.lectura, xColumna(5), base, tamano, l.fuentes.semibold, COLOR_TONO[fila.tono]);
    porQue.forEach((linea, k) => l.texto(linea, xColumna(6), base - k * interlinea, tamano));
    l.y -= alto;
    l.pagina.drawLine({
      start: { x: MARGEN, y: l.y },
      end: { x: ANCHO - MARGEN, y: l.y },
      thickness: 0.4,
      color: LINEA,
    });
  }
}

export async function generarPdfInformePeriodo(
  modelo: ModeloInformePeriodo,
  emitidoEn: Date,
): Promise<Uint8Array> {
  const l = await abrirLienzo(modelo.titulo, emitidoEn);

  dibujarEncabezado(l, modelo);
  dibujarResultado(l, modelo);
  dibujarCifras(l, modelo);

  if (modelo.grafico) {
    l.titulo('Nivel del estanque en el período');
    dibujarGrafico(l, modelo.grafico);
  }
  if (modelo.notaGrafico !== '') {
    l.parrafo(modelo.notaGrafico, { tamano: 8, color: GRIS });
  }

  if (modelo.comoSeDecide.length > 0) {
    l.titulo('Cómo se decide');
    modelo.comoSeDecide.forEach((paso, i) => {
      l.asegurar(14);
      l.texto(`${i + 1}.`, MARGEN, l.y - 9.5, 9.5, l.fuentes.semibold, VERDE);
      l.parrafo(paso, { x: MARGEN + 14 });
      l.y -= 2;
    });
  }

  if (modelo.balance.length > 0) {
    l.titulo('Balance del período');
    for (const fila of modelo.balance) {
      l.asegurar(16);
      l.texto(fila.concepto, MARGEN, l.y - 10, 9.5);
      l.textoDerecha(fila.valor, ANCHO - MARGEN, l.y - 10, 9.5, l.fuentes.semibold);
      l.y -= 16;
      l.pagina.drawLine({
        start: { x: MARGEN, y: l.y + 2 },
        end: { x: ANCHO - MARGEN, y: l.y + 2 },
        thickness: 0.4,
        color: LINEA,
      });
    }
  }

  l.titulo('Alcance: lo que este informe puede ver');
  for (const punto of modelo.alcance) {
    l.asegurar(14);
    l.texto('•', MARGEN, l.y - 9.5, 9.5, l.fuentes.bold, GRIS);
    l.parrafo(punto, { x: MARGEN + 10 });
    l.y -= 2;
  }

  if (modelo.respaldo.length > 0) {
    dibujarRespaldo(l, modelo);
  }

  dibujarPies(l, modelo.pie);
  return l.doc.save();
}
