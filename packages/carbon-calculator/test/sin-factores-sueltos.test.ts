import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  REFERENCIA_HUELLACHILE_2025,
  TABLA_FACTORES_CERTIFICADO,
  type TipoCombustible,
  obtenerFactorEmision,
} from '../src/index.js';

/**
 * Guardián de la fuente única de factores de emisión (`.specs/huella-fuente-unica`,
 * criterio 3). Recorre el código de producción del monorepo fuera de este paquete
 * y falla si encuentra escrito a mano un factor de emisión: un literal numérico o
 * una cifra dentro de un texto (string, template o texto JSX) cuyo valor sea un
 * factor vigente del motor o uno histórico. Los comentarios no cuentan: el
 * recorrido usa el AST de TypeScript, que no los incluye.
 *
 * Quien necesite un factor lo importa de `@booster-ai/carbon-calculator`.
 */

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PAQUETE_FUENTE = 'packages/carbon-calculator/';

/** Todos los combustibles del motor; `satisfies` obliga a sumar los nuevos. */
const COMBUSTIBLES = Object.keys({
  diesel: true,
  gasolina: true,
  gas_glp: true,
  gas_gnc: true,
  electrico: true,
  hibrido_diesel: true,
  hibrido_gasolina: true,
  hidrogeno: true,
} satisfies Record<TipoCombustible, true>) as TipoCombustible[];

/**
 * Factores que el motor usó antes y ya no usa, tomados del historial de
 * `factores/sec-chile-2024.ts` (versión 0 y FIX-013) y de la página de
 * metodología que quedó desfasada. Son la referencia independiente del
 * guardián: no salen del código vigente, así que una copia vieja que alguien
 * reintroduzca también se detecta.
 */
const FACTORES_HISTORICOS = [
  // Versión 0: diésel, gasolina, GLP, GNC (TTW, WTT, WTW).
  3.16, 0.61, 3.77, 2.35, 0.49, 2.84, 1.66, 2.13, 2.53,
  // FIX-013: diésel 2,70 + 0,55 = 3,25 e híbrido diésel 70 %.
  2.7, 0.55, 3.25, 1.89, 0.385, 2.275,
  // Página de metodología desfasada: 2,68 (CO₂ estequiométrico), 2,32 y 2,07.
  2.68, 2.32, 2.07,
];

function redondear3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Un valor sirve para el guardián si tiene al menos dos decimales: 0, 0,3, 2 o
 * 10 aparecen en cualquier código por motivos ajenos a la huella.
 */
function distintivo(n: number): boolean {
  return !Number.isInteger(redondear3(n * 10));
}

function factoresVigentes(): number[] {
  const valores: number[] = [];
  for (const c of COMBUSTIBLES) {
    const f = obtenerFactorEmision(c);
    valores.push(f.ttwKgco2e, f.wttKgco2e, f.ttwKgco2e + f.wttKgco2e);
  }
  for (const fila of TABLA_FACTORES_CERTIFICADO) {
    valores.push(fila.ttw, fila.wtt, fila.wtw);
  }
  const { ttwKgco2ePorL, wttKgco2ePorL } = REFERENCIA_HUELLACHILE_2025;
  valores.push(ttwKgco2ePorL, wttKgco2ePorL, ttwKgco2ePorL + wttKgco2ePorL);
  return valores;
}

const PROHIBIDOS = new Set(
  [...factoresVigentes(), ...FACTORES_HISTORICOS].map(redondear3).filter(distintivo),
);

interface Excepcion {
  archivo: string;
  /** Texto exacto del nodo (literal o string) en el que aparece la cifra. */
  texto: string;
  motivo: string;
}

/**
 * Apariciones conocidas que no son un factor aplicado. Cada una cubre un solo
 * nodo: el mismo valor en otro literal del mismo archivo sí se reporta. El
 * tercer test comprueba que cada una aparece exactamente una vez (fuera de
 * comentarios), para que la lista no quede vieja.
 */
const PERMITIDOS: readonly Excepcion[] = [
  {
    archivo: 'apps/api/src/jobs/reemitir-certificado.ts',
    texto: "'el factor va con punto decimal, p. ej. 3.24'",
    motivo: 'ejemplo de formato en el mensaje de error de la variable FACTOR_NUEVO del job',
  },
  {
    archivo: 'packages/fuel-report/src/lienzo.ts',
    texto: '0.45',
    motivo: 'componente verde del color GRIS, rgb(0.42, 0.45, 0.48)',
  },
];

function claveExcepcion(archivo: string, texto: string): string {
  return `${archivo}|${texto}`;
}

const EXTENSIONES = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;
const ES_PRUEBA = /\.(?:test|spec)\.[cm]?[jt]sx?$|\.local\.test\./;
const CARPETAS_OMITIDAS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.turbo',
  'test',
  'tests',
  '__tests__',
  'e2e',
  'e2e-local',
  'e2e-conductor',
  'fixtures',
]);

function archivos(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entrada) => {
    const ruta = join(dir, entrada.name);
    if (entrada.isDirectory()) {
      return CARPETAS_OMITIDAS.has(entrada.name) ? [] : archivos(ruta);
    }
    return EXTENSIONES.test(entrada.name) && !ES_PRUEBA.test(entrada.name) ? [ruta] : [];
  });
}

function codigoDeProduccion(): string[] {
  const raices = ['apps', 'packages'].flatMap((grupo) =>
    readdirSync(join(RAIZ, grupo), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => join(RAIZ, grupo, d.name)),
  );
  return raices
    .filter((r) => !`${relative(RAIZ, r).split('\\').join('/')}/`.startsWith(PAQUETE_FUENTE))
    .flatMap((r) =>
      ['src', 'scripts']
        .map((sub) => join(r, sub))
        .filter((sub) => existsSync(sub))
        .flatMap((sub) => archivos(sub)),
    );
}

/** Cifras dentro de un texto: «3,24», «2.68», «140 × 2,67». */
const CIFRA_EN_TEXTO = /(?<![\d.,])\d+[.,]\d+(?![\d.,]*\d)/g;

interface Hallazgo {
  archivo: string;
  linea: number;
  valor: number;
  texto: string;
}

function valoresDelNodo(nodo: ts.Node, fuente: ts.SourceFile): number[] {
  if (ts.isNumericLiteral(nodo)) {
    return nodo.getText(fuente).includes('.') ? [Number(nodo.text.replace(/_/g, ''))] : [];
  }
  if (
    ts.isStringLiteral(nodo) ||
    ts.isNoSubstitutionTemplateLiteral(nodo) ||
    ts.isTemplateHead(nodo) ||
    ts.isTemplateMiddle(nodo) ||
    ts.isTemplateTail(nodo) ||
    ts.isJsxText(nodo)
  ) {
    return [...nodo.text.matchAll(CIFRA_EN_TEXTO)].map((m) => Number(m[0].replace(',', '.')));
  }
  return [];
}

/**
 * Descarte barato antes del AST: un archivo sin ninguna cifra prohibida en su
 * texto crudo (comentarios incluidos) no puede tener un hallazgo.
 */
function puedeTenerFactores(contenido: string): boolean {
  return [...contenido.matchAll(CIFRA_EN_TEXTO)].some((m) =>
    PROHIBIDOS.has(redondear3(Number(m[0].replace(',', '.')))),
  );
}

interface Revision {
  hallazgos: Hallazgo[];
  /** Veces que se usó cada excepción, por `claveExcepcion`. */
  excepcionesUsadas: Map<string, number>;
}

interface Fuente {
  /** Ruta relativa a la raíz del repo, con `/`. */
  archivo: string;
  contenido: string;
}

function revisarFuentes(fuentes: Iterable<Fuente>): Revision {
  const hallazgos: Hallazgo[] = [];
  const excepcionesUsadas = new Map<string, number>();
  const permitidos = new Set(PERMITIDOS.map((e) => claveExcepcion(e.archivo, e.texto)));
  for (const { archivo, contenido } of fuentes) {
    if (!puedeTenerFactores(contenido)) {
      continue;
    }
    const tipo = /x$/.test(archivo) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const fuente = ts.createSourceFile(archivo, contenido, ts.ScriptTarget.Latest, true, tipo);
    const visitar = (nodo: ts.Node): void => {
      const prohibidos = valoresDelNodo(nodo, fuente)
        .map(redondear3)
        .filter((v) => PROHIBIDOS.has(v));
      if (prohibidos.length > 0) {
        const texto = nodo.getText(fuente);
        const clave = claveExcepcion(archivo, texto);
        if (permitidos.has(clave)) {
          excepcionesUsadas.set(clave, (excepcionesUsadas.get(clave) ?? 0) + 1);
        } else {
          const { line } = fuente.getLineAndCharacterOfPosition(nodo.getStart(fuente));
          for (const valor of prohibidos) {
            hallazgos.push({ archivo, linea: line + 1, valor, texto });
          }
        }
      }
      ts.forEachChild(nodo, visitar);
    };
    visitar(fuente);
  }
  return { hallazgos, excepcionesUsadas };
}

function* leer(rutas: readonly string[]): Generator<Fuente> {
  for (const ruta of rutas) {
    yield {
      archivo: relative(RAIZ, ruta).split('\\').join('/'),
      contenido: readFileSync(ruta, 'utf8'),
    };
  }
}

let revisionDelRepo: Revision | undefined;

/** El recorrido del repo se hace una vez y lo comparten los tests. */
function revisarRepo(): Revision {
  revisionDelRepo ??= revisarFuentes(leer(codigoDeProduccion()));
  return revisionDelRepo;
}

/** Recorrer y parsear todo el monorepo tarda varios segundos con CI en paralelo. */
const TIEMPO_RECORRIDO_MS = 60_000;

describe('factores de emisión fuera de @booster-ai/carbon-calculator', () => {
  it('el conjunto de valores prohibidos incluye los factores vigentes y los históricos', () => {
    // Referencia independiente: las cifras publicadas (GLEC v2.0 T32 y la página vieja).
    for (const v of [2.67, 0.57, 3.24, 2.31, 2.05, 2.68, 2.32, 2.07, 3.25, 2.74, 0.624]) {
      expect(PROHIBIDOS.has(v), String(v)).toBe(true);
    }
    // Los redondos no entran: generarían falsos positivos en cualquier código.
    for (const v of [0, 0.3, 2, 10]) {
      expect(PROHIBIDOS.has(v), String(v)).toBe(false);
    }
  });

  it(
    'ningún archivo de producción escribe un factor a mano',
    () => {
      expect(codigoDeProduccion().length).toBeGreaterThan(100);
      const hallazgos = revisarRepo().hallazgos.map(
        (h) => `${h.archivo}:${h.linea} — ${h.valor} — ${h.texto.slice(0, 120)}`,
      );
      expect(hallazgos).toEqual([]);
    },
    TIEMPO_RECORRIDO_MS,
  );

  it(
    'cada excepción declarada aparece exactamente una vez, fuera de comentarios',
    () => {
      const { excepcionesUsadas } = revisarRepo();
      for (const e of PERMITIDOS) {
        const clave = claveExcepcion(e.archivo, e.texto);
        expect(excepcionesUsadas.get(clave) ?? 0, `${clave} (${e.motivo})`).toBe(1);
      }
    },
    TIEMPO_RECORRIDO_MS,
  );

  it('detecta un factor en literal, en string, en template y en texto JSX, y no en comentarios', () => {
    const casos: Record<string, string> = {
      'literal.ts': 'const f = 2.67;',
      'string.ts': "const s = 'Diésel: 3,24 kg';",
      'template.ts': 'const t = `x ${a} 2,68 y`;',
      'jsx.tsx': 'const e = <p>emisiones = 140 L × 2,31</p>;',
      'comentario.ts': '// 2.67 en un comentario\nconst ok = 1.5; /* 3,24 */',
      'miles.ts': "const m = '1.000 kg y 12,345 t';",
    };
    const encontrados = Object.entries(casos).map(([nombre, codigo]) => {
      const tipo = nombre.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const fuente = ts.createSourceFile(nombre, codigo, ts.ScriptTarget.Latest, true, tipo);
      const valores: number[] = [];
      const visitar = (nodo: ts.Node): void => {
        valores.push(
          ...valoresDelNodo(nodo, fuente)
            .map(redondear3)
            .filter((v) => PROHIBIDOS.has(v)),
        );
        ts.forEachChild(nodo, visitar);
      };
      visitar(fuente);
      return [nombre, valores];
    });
    expect(Object.fromEntries(encontrados)).toEqual({
      'literal.ts': [2.67],
      'string.ts': [3.24],
      'template.ts': [2.68],
      'jsx.tsx': [2.31],
      'comentario.ts': [],
      'miles.ts': [],
    });
  });

  it('una excepción cubre un solo nodo: otro literal con el mismo valor en el archivo se reporta', () => {
    const archivo = 'apps/api/src/jobs/reemitir-certificado.ts';
    const conOtro = revisarFuentes([
      {
        archivo,
        contenido:
          "z.string().regex(/x/, 'el factor va con punto decimal, p. ej. 3.24');\nconst F = 3.24;",
      },
    ]);
    expect(conOtro.hallazgos.map((h) => `${h.linea}:${h.texto}`)).toEqual(['2:3.24']);
    expect(conOtro.excepcionesUsadas.get(claveExcepcion(archivo, PERMITIDOS[0]?.texto ?? ''))).toBe(
      1,
    );

    const soloComentario = revisarFuentes([{ archivo, contenido: '// p. ej. 3.24\nconst x = 1;' }]);
    expect(soloComentario.hallazgos).toEqual([]);
    expect(soloComentario.excepcionesUsadas.size).toBe(0);
  });
});
