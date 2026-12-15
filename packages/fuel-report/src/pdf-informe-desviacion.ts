import { type Color, rgb } from 'pdf-lib';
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
  lineaHorizontal,
  partirEnLineas,
} from './lienzo.js';
import type {
  Croquis,
  GraficoDia,
  ModeloInformeDesviacion,
  Tono,
} from './modelo-informe-desviacion.js';

/**
 * Dibuja el informe de una desviación en tamaño carta. No decide nada: cada
 * texto viene resuelto en el modelo.
 */

const COLOR_ESTADO: Record<ModeloInformeDesviacion['estado']['tipo'], Color> = {
  confirmada: AMBAR,
  por_analizar: GRIS,
  explicada: VERDE,
};

const COLOR_TONO: Record<Tono, Color> = { bien: VERDE, neutro: GRIS, alerta: AMBAR };
const FRANJA_DESVIACION = rgb(0.99, 0.93, 0.82);
const BLANCO = rgb(1, 1, 1);

function enlaceMapa(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
}

function dibujarEncabezado(l: Lienzo, m: ModeloInformeDesviacion): void {
  l.texto(m.titulo, MARGEN, l.y - 18, 18, l.fuentes.bold);
  l.y -= 34;
  // Dos filas de tres datos: «Cuándo» y «Variación» no caben en una sola.
  const ancho = UTIL / 3;
  for (let fila = 0; fila < m.encabezado.length; fila += 3) {
    const datos = m.encabezado.slice(fila, fila + 3);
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
  l.texto('LUGAR', MARGEN, l.y - 7, 7, l.fuentes.semibold, GRIS);
  l.texto(m.lugar, MARGEN, l.y - 21, 10, l.fuentes.semibold);
  l.enlace(
    MARGEN,
    l.y - 24,
    l.fuentes.semibold.widthOfTextAtSize(m.lugar, 10),
    13,
    enlaceMapa(m.lat, m.lng),
  );
  l.y -= 32;
  lineaHorizontal(l);
  l.y -= 14;
}

function dibujarEstado(l: Lienzo, m: ModeloInformeDesviacion): void {
  const lineas = partirEnLineas(m.estado.texto, l.fuentes.regular, 9.5, UTIL - 28);
  const alto = 16 + 18 + lineas.length * 13.3 + 10;
  l.asegurar(alto);
  const color = COLOR_ESTADO[m.estado.tipo];
  l.pagina.drawRectangle({ x: MARGEN, y: l.y - alto, width: UTIL, height: alto, color: FONDO });
  l.pagina.drawRectangle({ x: MARGEN, y: l.y - alto, width: 4, height: alto, color });
  let y = l.y - 16;
  l.texto(m.estado.titulo, MARGEN + 16, y - 13, 13, l.fuentes.bold, color);
  y -= 24;
  for (const linea of lineas) {
    l.texto(linea, MARGEN + 16, y - 9.5, 9.5);
    y -= 13.3;
  }
  l.y -= alto + 12;
}

function dibujarGrafico(l: Lienzo, g: GraficoDia): void {
  const alto = 140;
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

  for (const d of g.detenciones) {
    const x0 = x(d.desdeMs);
    l.pagina.drawRectangle({
      x: x0,
      y: abajo,
      width: Math.max(1, x(d.hastaMs) - x0),
      height: arriba - abajo,
      color: d.esDesviacion ? FRANJA_DESVIACION : SOMBRA,
    });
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
  for (const marca of g.marcasHora) {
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
      color: BLANCO,
      borderColor: VERDE,
      borderWidth: 1.4,
    });
  }
  l.y -= alto + 16;
}

export function dibujarCroquis(l: Lienzo, c: Croquis, alto = 150): void {
  l.asegurar(alto + 14);
  const margenInterior = 14;
  const anchoUtil = UTIL - 2 * margenInterior;
  const altoUtil = alto - 2 * margenInterior;
  // La misma escala en los dos ejes: un croquis estirado miente sobre las distancias.
  const escala = Math.min(anchoUtil / Math.max(c.anchoKm, 0.2), altoUtil / Math.max(c.altoKm, 0.2));
  const x0 = MARGEN + margenInterior + (anchoUtil - c.anchoKm * escala) / 2;
  const y0 = l.y - alto + margenInterior + (altoUtil - c.altoKm * escala) / 2;
  const px = (km: number) => x0 + km * escala;
  const py = (km: number) => y0 + km * escala;

  l.pagina.drawRectangle({
    x: MARGEN,
    y: l.y - alto,
    width: UTIL,
    height: alto,
    borderColor: LINEA,
    borderWidth: 0.7,
  });
  for (let i = 1; i < c.recorrido.length; i++) {
    const [ax, ay] = c.recorrido[i - 1] as [number, number];
    const [bx, by] = c.recorrido[i] as [number, number];
    l.pagina.drawLine({
      start: { x: px(ax), y: py(ay) },
      end: { x: px(bx), y: py(by) },
      thickness: 1.2,
      color: GRIS,
    });
  }
  for (const d of c.detenciones) {
    const color = d.esDesviacion ? AMBAR : VERDE;
    l.pagina.drawCircle({ x: px(d.x), y: py(d.y), size: 7, color });
    const numero = String(d.numero);
    const ancho = l.fuentes.bold.widthOfTextAtSize(numero, 8);
    l.texto(numero, px(d.x) - ancho / 2, py(d.y) - 2.9, 8, l.fuentes.bold, BLANCO);
  }
  // Barra de escala: 1, 5, 10, 50 o 100 km, la mayor que quepa en un cuarto del ancho.
  const barraKm = [100, 50, 10, 5, 1].find((km) => km * escala <= anchoUtil / 4) ?? 1;
  const bx = MARGEN + 8;
  const by = l.y - alto + 7;
  l.pagina.drawLine({
    start: { x: bx, y: by },
    end: { x: bx + barraKm * escala, y: by },
    thickness: 1.5,
    color: GRIS,
  });
  l.texto(`${barraKm} km`, bx + barraKm * escala + 4, by - 2.5, 7, l.fuentes.regular, GRIS);
  l.y -= alto + 8;
}

const COLUMNAS_CRONOLOGIA = [
  { titulo: 'Hora', ancho: 62 },
  { titulo: 'Qué', ancho: 122 },
  { titulo: 'Nivel', ancho: 70 },
  { titulo: 'Lo que registró el camión', ancho: UTIL - 254 },
] as const;

const COLUMNAS_COMPROBACION = [
  { titulo: 'Comprobación', ancho: 96 },
  { titulo: 'Resultado', ancho: 150 },
  { titulo: 'El dato que la sostiene', ancho: UTIL - 246 },
] as const;

function xDe(columnas: readonly { ancho: number }[], i: number): number {
  let x = MARGEN;
  for (let k = 0; k < i; k++) {
    x += columnas[k]?.ancho ?? 0;
  }
  return x;
}

function dibujarCabecera(l: Lienzo, columnas: readonly { titulo: string; ancho: number }[]): void {
  columnas.forEach((c, i) => {
    l.texto(c.titulo.toUpperCase(), xDe(columnas, i), l.y - 7, 6.5, l.fuentes.semibold, GRIS);
  });
  l.y -= 12;
  lineaHorizontal(l);
}

/**
 * Una tabla de celdas de texto que se parten en líneas; repite la cabecera al
 * cambiar de página. `enlaces[i]` vuelve la celda `i` de la fila un enlace.
 */
export function dibujarTabla(
  l: Lienzo,
  columnas: readonly { titulo: string; ancho: number }[],
  filas: {
    celdas: string[];
    negrita?: number;
    color?: Color;
    resaltada?: boolean;
    enlaces?: (string | null)[];
  }[],
): void {
  dibujarCabecera(l, columnas);
  const tamano = 8;
  const interlinea = 10.5;
  for (const fila of filas) {
    const lineas = fila.celdas.map((celda, i) =>
      partirEnLineas(
        celda,
        i === fila.negrita ? l.fuentes.semibold : l.fuentes.regular,
        tamano,
        (columnas[i]?.ancho ?? 0) - 6,
      ),
    );
    const alto = Math.max(...lineas.map((x) => x.length)) * interlinea + 9;
    if (l.asegurar(alto + 4)) {
      dibujarCabecera(l, columnas);
    }
    if (fila.resaltada) {
      l.pagina.drawRectangle({
        x: MARGEN - 4,
        y: l.y - alto,
        width: UTIL + 8,
        height: alto,
        color: FRANJA_DESVIACION,
      });
    }
    const base = l.y - 5 - tamano;
    lineas.forEach((celda, i) => {
      celda.forEach((linea, k) => {
        l.texto(
          linea,
          xDe(columnas, i),
          base - k * interlinea,
          tamano,
          i === fila.negrita ? l.fuentes.semibold : l.fuentes.regular,
          i === fila.negrita && fila.color ? fila.color : undefined,
        );
      });
      const url = fila.enlaces?.[i];
      if (url) {
        l.enlace(xDe(columnas, i), l.y - alto + 2, (columnas[i]?.ancho ?? 0) - 6, alto - 4, url);
      }
    });
    l.y -= alto;
    lineaHorizontal(l, 0.4);
  }
}

export async function generarPdfInformeDesviacion(
  modelo: ModeloInformeDesviacion,
  emitidoEn: Date,
): Promise<Uint8Array> {
  const l = await abrirLienzo(modelo.titulo, emitidoEn);

  dibujarEncabezado(l, modelo);
  dibujarEstado(l, modelo);

  l.titulo('Cuándo: el nivel del estanque ese día');
  if (modelo.grafico) {
    dibujarGrafico(l, modelo.grafico);
  }
  l.parrafo(modelo.notaGrafico, { tamano: 8, color: GRIS });

  l.titulo('Dónde: el recorrido y sus detenciones');
  if (modelo.croquis) {
    dibujarCroquis(l, modelo.croquis);
  }
  l.parrafo(modelo.notaCroquis, { tamano: 8, color: GRIS });
  l.y -= 4;
  // La lista va entera en una página si cabe en media.
  if (modelo.detenciones.length <= 20) {
    l.asegurar(14 * modelo.detenciones.length);
  }
  for (const d of modelo.detenciones) {
    l.asegurar(14);
    const y = l.y - 9;
    l.texto(`${d.numero}.`, MARGEN, y, 8.5, l.fuentes.semibold, d.esDesviacion ? AMBAR : VERDE);
    l.texto(d.texto, MARGEN + 14, y, 8.5);
    const coordenadas = `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`;
    const ancho = l.fuentes.regular.widthOfTextAtSize(coordenadas, 7.5);
    l.texto(coordenadas, ANCHO - MARGEN - ancho, y, 7.5, l.fuentes.regular, GRIS);
    l.enlace(ANCHO - MARGEN - ancho, y - 2, ancho, 10, enlaceMapa(d.lat, d.lng));
    l.y -= 14;
  }

  l.titulo('Qué pasó: paso a paso');
  dibujarTabla(
    l,
    COLUMNAS_CRONOLOGIA,
    modelo.cronologia.map((f) => ({
      celdas: [f.horas, f.que, f.nivel, f.registro],
      resaltada: f.esDesviacion,
    })),
  );

  l.titulo('Por qué: lo que dicen los datos');
  dibujarTabla(
    l,
    COLUMNAS_COMPROBACION,
    modelo.comprobaciones.map((c) => ({
      celdas: [c.nombre, c.resultado, c.dato],
      negrita: 1,
      color: COLOR_TONO[c.tono],
    })),
  );
  l.y -= 8;
  l.parrafo(modelo.nota, { tamano: 8.5 });

  if (modelo.conclusion) {
    l.titulo('Conclusión de Booster');
    l.asegurar(40);
    l.texto(modelo.conclusion.resultado, MARGEN, l.y - 10, 10, l.fuentes.semibold);
    l.y -= 16;
    l.parrafo(modelo.conclusion.causa, { tamano: 9.5 });
    l.y -= 2;
    l.parrafo(modelo.conclusion.firma, { tamano: 8, color: GRIS });
  }

  l.titulo('Estados');
  for (const estado of modelo.estados) {
    l.asegurar(14);
    l.texto(estado.nombre, MARGEN, l.y - 9, 8.5, l.fuentes.semibold);
    l.parrafo(estado.significado, { x: MARGEN + 76, tamano: 8.5 });
    l.y -= 2;
  }

  dibujarPies(l, modelo.pie);
  return l.doc.save();
}
