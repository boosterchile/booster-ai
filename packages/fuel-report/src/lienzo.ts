import { type FuentesCert, embeberFuentes } from '@booster-ai/certificate-generator/fuentes';
import { type Color, PDFDocument, type PDFFont, type PDFPage, PDFString, rgb } from 'pdf-lib';

/**
 * Lo que comparten los informes de combustible al dibujarse: la página carta,
 * los colores, el texto partido en líneas y el pie.
 */

export const ANCHO = 612;
export const ALTO = 792;
export const MARGEN = 48;
export const UTIL = ANCHO - 2 * MARGEN;
export const PIE_ALTO = 34;

export const VERDE = rgb(0x16 / 255, 0x80 / 255, 0x47 / 255);
export const AMBAR = rgb(0xb4 / 255, 0x53 / 255, 0x09 / 255);
export const TINTA = rgb(0.13, 0.15, 0.17);
export const GRIS = rgb(0.42, 0.45, 0.48);
export const LINEA = rgb(0.86, 0.88, 0.9);
export const FONDO = rgb(0.96, 0.97, 0.97);
export const SOMBRA = rgb(0.93, 0.93, 0.9);

/** Parte un texto en líneas que caben en `ancho`. Una palabra más ancha queda sola. */
export function partirEnLineas(
  texto: string,
  fuente: Pick<PDFFont, 'widthOfTextAtSize'>,
  tamano: number,
  ancho: number,
): string[] {
  const lineas: string[] = [];
  let actual = '';
  for (const palabra of texto.split(/\s+/).filter((p) => p !== '')) {
    const candidata = actual === '' ? palabra : `${actual} ${palabra}`;
    if (actual !== '' && fuente.widthOfTextAtSize(candidata, tamano) > ancho) {
      lineas.push(actual);
      actual = palabra;
    } else {
      actual = candidata;
    }
  }
  if (actual !== '') {
    lineas.push(actual);
  }
  return lineas;
}

export class Lienzo {
  pagina: PDFPage;
  /** Borde superior libre, en puntos desde abajo. */
  y = ALTO - MARGEN;

  constructor(
    readonly doc: PDFDocument,
    readonly fuentes: FuentesCert,
  ) {
    this.pagina = doc.addPage([ANCHO, ALTO]);
  }

  /** Abre una página si no quedan `alto` puntos. Devuelve si la abrió. */
  asegurar(alto: number): boolean {
    if (this.y - alto >= MARGEN + PIE_ALTO) {
      return false;
    }
    this.pagina = this.doc.addPage([ANCHO, ALTO]);
    this.y = ALTO - MARGEN;
    return true;
  }

  texto(
    texto: string,
    x: number,
    y: number,
    tamano: number,
    fuente: PDFFont = this.fuentes.regular,
    color: Color = TINTA,
  ): void {
    this.pagina.drawText(texto, { x, y, size: tamano, font: fuente, color });
  }

  textoDerecha(texto: string, xDerecha: number, y: number, tamano: number, fuente: PDFFont): void {
    this.texto(texto, xDerecha - fuente.widthOfTextAtSize(texto, tamano), y, tamano, fuente);
  }

  /** Un párrafo desde `this.y` hacia abajo. Avanza `this.y`. */
  parrafo(
    texto: string,
    opts: { x?: number; ancho?: number; tamano?: number; fuente?: PDFFont; color?: Color } = {},
  ): void {
    const tamano = opts.tamano ?? 9.5;
    const fuente = opts.fuente ?? this.fuentes.regular;
    const x = opts.x ?? MARGEN;
    const interlinea = tamano * 1.4;
    for (const linea of partirEnLineas(texto, fuente, tamano, opts.ancho ?? UTIL - (x - MARGEN))) {
      this.asegurar(interlinea);
      this.texto(linea, x, this.y - tamano, tamano, fuente, opts.color ?? TINTA);
      this.y -= interlinea;
    }
  }

  titulo(texto: string): void {
    this.asegurar(60);
    this.y -= 10;
    this.texto(texto, MARGEN, this.y - 11, 11, this.fuentes.bold);
    this.y -= 20;
  }

  enlace(x: number, y: number, ancho: number, alto: number, url: string): void {
    const anotacion = this.doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [x, y, x + ancho, y + alto],
      Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
    });
    this.pagina.node.addAnnot(this.doc.context.register(anotacion));
  }
}

export function dibujarPies(l: Lienzo, pie: string): void {
  const paginas = l.doc.getPages();
  paginas.forEach((pagina, i) => {
    pagina.drawLine({
      start: { x: MARGEN, y: MARGEN + 14 },
      end: { x: ANCHO - MARGEN, y: MARGEN + 14 },
      thickness: 0.5,
      color: LINEA,
    });
    pagina.drawText(pie, { x: MARGEN, y: MARGEN, size: 7.5, font: l.fuentes.regular, color: GRIS });
    const numero = `Página ${i + 1} de ${paginas.length}`;
    pagina.drawText(numero, {
      x: ANCHO - MARGEN - l.fuentes.regular.widthOfTextAtSize(numero, 7.5),
      y: MARGEN,
      size: 7.5,
      font: l.fuentes.regular,
      color: GRIS,
    });
  });
}

/** Un documento carta vacío, con sus metadatos y las fuentes embebidas. */
export async function abrirLienzo(titulo: string, emitidoEn: Date): Promise<Lienzo> {
  const doc = await PDFDocument.create();
  doc.setTitle(titulo);
  doc.setAuthor('Booster');
  doc.setCreator('Booster Fleet');
  doc.setProducer('Booster Fleet');
  doc.setLanguage('es-CL');
  doc.setCreationDate(emitidoEn);
  doc.setModificationDate(emitidoEn);
  return new Lienzo(doc, await embeberFuentes(doc));
}

/** Línea horizontal de borde a borde en `l.y`. */
export function lineaHorizontal(l: Lienzo, grosor = 0.7): void {
  l.pagina.drawLine({
    start: { x: MARGEN, y: l.y },
    end: { x: ANCHO - MARGEN, y: l.y },
    thickness: grosor,
    color: LINEA,
  });
}
