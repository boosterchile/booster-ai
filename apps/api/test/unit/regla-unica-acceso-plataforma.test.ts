import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * `.specs/acceso-panel-plataforma` SC1: una sola regla de acceso al panel.
 *
 * La decide `tieneAccesoPlataforma` (`src/auth/acceso-plataforma.ts`), y la
 * aplican `requirePlatformAdmin` y `GET /me`. Este recorrido falla si una ruta
 * vuelve a declarar su propio guard o a comparar la lista de respaldo en línea.
 */

const RAIZ_API = join(import.meta.dirname, '..', '..');
const SRC = join(RAIZ_API, 'src');
const PERMITIDOS = new Set(['src/auth/acceso-plataforma.ts']);

function archivosTs(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) {
      return archivosTs(ruta);
    }
    return nombre.endsWith('.ts') && !nombre.endsWith('.test.ts') ? [ruta] : [];
  });
}

const fuentes = archivosTs(SRC).map((ruta) => ({
  ruta: relative(RAIZ_API, ruta),
  texto: readFileSync(ruta, 'utf8'),
}));

describe('regla única de acceso al panel (SC1)', () => {
  it('solo el middleware declara requirePlatformAdmin', () => {
    const declarantes = fuentes
      .filter((f) => /function\s+requirePlatformAdmin\s*\(/.test(f.texto))
      .map((f) => f.ruta);
    expect(declarantes).toEqual(['src/middleware/require-platform-admin.ts']);
  });

  it('ninguna ruta compara la lista de respaldo en línea', () => {
    const patron =
      /(BOOSTER_PLATFORM_ADMIN_EMAILS|allowlist|adminAllowlist|listaPersonal)\s*\.\s*(includes|has)\s*\(/;
    const conCopia = fuentes
      .filter((f) => !PERMITIDOS.has(f.ruta) && patron.test(f.texto))
      .map((f) => f.ruta);
    expect(conCopia).toEqual([]);
  });

  it('el recorrido ve el guard y la regla', () => {
    const rutas = fuentes.map((f) => f.ruta);
    expect(rutas).toContain('src/middleware/require-platform-admin.ts');
    expect(rutas).toContain('src/auth/acceso-plataforma.ts');
  });

  /**
   * `.specs/roles-personal-booster/spec.md`, criterio 4 (ADR-102): una ruta
   * pide un permiso por su nombre, con `requirePlatformAdmin(c, { permiso })`.
   * No lee el rol ni consulta la tabla de permisos por su cuenta.
   */
  describe('roles del personal: nadie decide por rol fuera de la regla y el guard', () => {
    const DECIDEN = new Set([
      'src/auth/acceso-plataforma.ts',
      'src/middleware/require-platform-admin.ts',
    ]);
    const LEEN_O_ESCRIBEN_EL_ROL = new Set([
      'src/db/schema.ts',
      'src/auth/acceso-plataforma.ts',
      'src/routes/admin-personal-booster.ts',
      'src/services/confirmacion-acceso-booster.ts',
      'src/services/invitar-correo-cuenta.ts',
      'src/routes/me.ts',
      'src/services/bootstrap-platform-admin.ts',
      'src/routes/empresas.ts',
      // Lee el rol de quien entró como un usuario para pedirle el permiso (ADR-102, punto 11).
      'src/routes/vehiculos.ts',
    ]);

    function conRolTienePermisoORolPersonalDe(lista: typeof fuentes): string[] {
      return lista
        .filter((f) => !DECIDEN.has(f.ruta) && /\b(rolTienePermiso|rolPersonalDe)\b/.test(f.texto))
        .map((f) => f.ruta);
    }

    it('solo la regla y el guard usan rolTienePermiso y rolPersonalDe', () => {
      expect(conRolTienePermisoORolPersonalDe(fuentes)).toEqual([]);
    });

    it('la regla y el guard sí los usan: el patrón ve lo que busca', () => {
      const regla = fuentes.find((f) => f.ruta === 'src/auth/acceso-plataforma.ts');
      expect(regla?.texto).toMatch(/\brolTienePermiso\b/);
      expect(regla?.texto).toMatch(/function\s+rolPersonalDe\s*\(/);
    });

    it('una ruta de ejemplo que importa rolTienePermiso queda señalada', () => {
      const ejemplo = {
        ruta: 'src/routes/ejemplo.ts',
        texto:
          "import { rolTienePermiso } from '@booster-ai/shared-schemas';\nif (rolTienePermiso(rol, 'gestionar_personal')) {}",
      };
      expect(conRolTienePermisoORolPersonalDe([...fuentes, ejemplo])).toEqual([
        'src/routes/ejemplo.ts',
      ]);
    });

    /** El texto sin las líneas de comentario: un nombre citado en un comentario no cuenta. */
    function sinComentarios(texto: string): string {
      return texto
        .split('\n')
        .filter((linea) => !/^\s*(\/\/|\/?\*)/.test(linea))
        .join('\n');
    }

    function importan(nombre: string, lista: typeof fuentes): string[] {
      const patron = new RegExp(`\\b${nombre}\\b`);
      return lista
        .filter((f) => f.ruta !== 'src/auth/acceso-plataforma.ts' && patron.test(f.texto))
        .map((f) => f.ruta)
        .sort();
    }

    it('cuentaTienePermiso y accesoParaRespuesta solo se usan donde dice la lista cerrada', () => {
      // `cuentaTienePermiso` no mira el segundo factor. La usa solo la descarga
      // del informe de recorrido dentro de «Entrar como un usuario»
      // (`.specs/informe-recorrido-descargable`, D11).
      expect(importan('cuentaTienePermiso', fuentes)).toEqual(['src/routes/vehiculos.ts']);
      expect(importan('accesoParaRespuesta', fuentes)).toEqual([
        'src/routes/empresas.ts',
        'src/routes/me.ts',
      ]);
    });

    function comparanConUnRol(lista: typeof fuentes): string[] {
      const patron =
        /\b(rol|rol_personal_booster|rolPersonalBooster)\s*[!=]==?\s*['"](administrador|operaciones)['"]/;
      return lista
        .filter(
          (f) => f.ruta !== 'src/auth/acceso-plataforma.ts' && patron.test(sinComentarios(f.texto)),
        )
        .map((f) => f.ruta);
    }

    it('nadie compara un rol con su nombre fuera de la regla, salvo bootstrap al reconciliar', () => {
      expect(comparanConUnRol(fuentes)).toEqual(['src/services/bootstrap-platform-admin.ts']);
      const ejemplo = {
        ruta: 'src/routes/ejemplo.ts',
        texto: "if (auth.rol === 'administrador') {\n  descargar();\n}",
      };
      expect(comparanConUnRol([ejemplo])).toEqual(['src/routes/ejemplo.ts']);
    });

    it('la columna del rol aparece solo en la lista cerrada de archivos', () => {
      const conColumna = fuentes
        .filter((f) =>
          /\b(rolPersonalBooster|rol_personal_booster)\b/.test(sinComentarios(f.texto)),
        )
        .map((f) => f.ruta);
      expect(conColumna.filter((ruta) => !LEEN_O_ESCRIBEN_EL_ROL.has(ruta))).toEqual([]);
      expect(conColumna).toContain('src/db/schema.ts');
      expect(conColumna).toContain('src/auth/acceso-plataforma.ts');
    });
  });
});
