import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** El texto del PDF, una entrada por página, con los espacios normalizados. */
export async function textoPorPagina(bytes: Uint8Array): Promise<string[]> {
  const doc = await getDocument({ data: new Uint8Array(bytes), disableFontFace: true }).promise;
  const paginas: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const contenido = await (await doc.getPage(i)).getTextContent();
    paginas.push(
      contenido.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' '),
    );
  }
  return paginas;
}

/** Las direcciones de los enlaces del PDF. */
export async function enlaces(bytes: Uint8Array): Promise<string[]> {
  const doc = await getDocument({ data: new Uint8Array(bytes), disableFontFace: true }).promise;
  const urls: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    for (const a of await (await doc.getPage(i)).getAnnotations()) {
      if (typeof a.url === 'string') {
        urls.push(a.url);
      }
    }
  }
  return urls;
}
