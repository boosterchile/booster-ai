"""Decide si «Deploy staging» despliega (.specs/costos-diciembre, ADR-099). Stdlib.

Lo corre el job `decidir` de .github/workflows/release-staging.yml, en un runner
de GitHub y sin credenciales de GCP. Escribe `desplegar=true|false` en
GITHUB_OUTPUT y el motivo en el resumen del run.

- push (solo con `.github/release-requests/**`): despliega si agregó o modificó
  una solicitud, con el mismo cálculo que release-on-request.yml, que exige el
  E2E de staging sobre ese commit. Un push que solo borra o renombra no despliega.
- workflow_dispatch con `forzar`: despliega siempre.
- schedule y workflow_dispatch sin forzar: no despliega si la punta ya está en
  staging o si desde el último deploy exitoso solo cambió documentación.

El último deploy sale de la API de Actions: las corridas terminadas de este
workflow, ordenadas por `updated_at` de la más reciente a la más vieja, y en
cada una el job JOB_DEPLOY. La primera en que ese job corrió (no `skipped`) es
el último intento. Se ordena por `updated_at` y no por creación porque relanzar
una corrida vieja la vuelve a dejar encima: staging queda con ese código. Si el
intento no terminó en `success`, staging puede haber quedado a medias y se
despliega. Una corrida sin deploy (noche sin cambios) también termina en verde,
así que la conclusión de la corrida no alcanza: hay que mirar el job.

Ante cualquier duda (API caída, git que falla, commit desconocido, base que no
es ancestro, evento no previsto) despliega: el error de más es gastar un build, nunca
saltarse un cambio.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any

ARCHIVO_WORKFLOW = 'release-staging.yml'
JOB_DEPLOY = 'Deploy to staging'
# Corridas a revisar. Con más noches seguidas sin deploy que esto, despliega.
CORRIDAS_A_REVISAR = 50

# Lista nueva (ADR-099). El código de apps/ y packages/ no importa ni lee estos
# archivos: las imágenes no copian docs/ ni .specs/, y ningún build ni test lee
# un .md (salvo las solicitudes de release, que sí despliegan).
RUTAS_DOCUMENTACION = (
    'docs/**',
    '.specs/**',
    '**/*.md',
    'playbooks/**',
    'references/**',
    'audit-outputs/**',
)
# Las solicitudes de release son .md, pero no son documentación.
RUTAS_QUE_DESPLIEGAN = ('.github/release-requests/**',)


def _a_regex(patron: str) -> re.Pattern[str]:
    """Glob de GitHub: `*` no cruza `/`, `**` sí."""
    salida, i = '', 0
    while i < len(patron):
        if patron.startswith('**/', i):
            salida, i = salida + '(?:.*/)?', i + 3
        elif patron.startswith('**', i):
            salida, i = salida + '.*', i + 2
        elif patron[i] == '*':
            salida, i = salida + '[^/]*', i + 1
        else:
            salida, i = salida + re.escape(patron[i]), i + 1
    return re.compile(salida + r'\Z')


_DOCS = tuple(_a_regex(p) for p in RUTAS_DOCUMENTACION)
_DESPLIEGAN = tuple(_a_regex(p) for p in RUTAS_QUE_DESPLIEGAN)


def es_documentacion(ruta: str) -> bool:
    if any(r.match(ruta) for r in _DESPLIEGAN):
        return False
    return any(r.match(ruta) for r in _DOCS)


@dataclass(frozen=True)
class Intento:
    """El último deploy a staging que llegó a correr."""

    run_id: int
    sha: str
    conclusion: str
    url: str


@dataclass(frozen=True)
class Decision:
    desplegar: bool
    motivo: str


def ultimo_intento(
    corridas: Iterable[Mapping[str, Any]],
    jobs_de: Callable[[int], list[dict[str, Any]]],
    run_actual: int,
) -> Intento | None:
    """Corrida actualizada más recientemente cuyo job de deploy corrió."""
    ordenadas = sorted(corridas, key=lambda c: str(c.get('updated_at') or ''), reverse=True)
    for corrida in ordenadas:
        run_id = int(corrida['id'])
        if run_id == run_actual or corrida.get('status') != 'completed':
            continue
        job = next((j for j in jobs_de(run_id) if j.get('name') == JOB_DEPLOY), None)
        if job is None or job.get('conclusion') in (None, 'skipped'):
            continue
        return Intento(
            run_id=run_id,
            sha=str(corrida['head_sha']),
            conclusion=str(job['conclusion']),
            url=str(corrida.get('html_url') or ''),
        )
    return None


def decidir(
    evento: str,
    forzar: bool,
    sha: str,
    intento: Intento | None,
    cambios: Callable[[str], list[str] | None],
    solicitudes: list[str] | None = None,
) -> Decision:
    """`cambios(base)` da los archivos cambiados de base a sha, o None si no se puede saber.

    `solicitudes` (solo push): solicitudes agregadas o modificadas, o None si no se pudo leer.
    """
    if evento == 'push':
        if solicitudes is None:
            return Decision(True, 'push a main: no se pudieron leer las solicitudes de release, se despliega')
        if not solicitudes:
            return Decision(False, 'el push solo borró o renombró solicitudes de release (igual que release-on-request.yml)')
        lista = ', '.join(f'`{s}`' for s in solicitudes[:5])
        return Decision(
            True,
            f'push con solicitud de release ({lista}): release-on-request.yml exige el E2E de staging sobre este commit',
        )
    if evento == 'workflow_dispatch' and forzar:
        return Decision(True, 'disparo manual con `forzar`')
    if evento not in ('schedule', 'workflow_dispatch'):
        return Decision(True, f'evento `{evento}` no previsto: se despliega')
    if intento is None:
        return Decision(
            True,
            f'no hay deploy previo de staging en las últimas {CORRIDAS_A_REVISAR} corridas',
        )
    corto = intento.sha[:12]
    if intento.conclusion != 'success':
        return Decision(
            True,
            f'el último deploy ({corto}, run {intento.run_id}) terminó en `{intento.conclusion}`: '
            'staging puede haber quedado a medias',
        )
    if intento.sha == sha:
        return Decision(False, f'{sha[:12]} ya está desplegado en staging (run {intento.run_id})')
    archivos = cambios(intento.sha)
    if archivos is None:
        return Decision(
            True,
            f'no se pudo comparar {corto} (último deploy) con {sha[:12]}: no es ancestro, '
            'no está en el clon o git falló; no se puede probar que solo cambió documentación',
        )
    fuera = [a for a in archivos if not es_documentacion(a)]
    if not fuera:
        return Decision(
            False,
            f'desde {corto} (último deploy, run {intento.run_id}) solo cambió documentación '
            f'({len(archivos)} archivos)',
        )
    muestra = ', '.join(f'`{a}`' for a in fuera[:5])
    resto = f' y {len(fuera) - 5} más' if len(fuera) > 5 else ''
    return Decision(
        True,
        f'{len(fuera)} archivos fuera de la documentación desde {corto} (último deploy): {muestra}{resto}',
    )


def _gh_api(ruta: str) -> Any:
    salida = subprocess.run(['gh', 'api', ruta], check=True, capture_output=True, text=True)
    return json.loads(salida.stdout)


def _existe(commit: str) -> bool:
    return subprocess.run(['git', 'cat-file', '-e', f'{commit}^{{commit}}'], capture_output=True).returncode == 0


def _diff(*args: str) -> list[str] | None:
    """Archivos de `git diff --name-only`, o None si git falla."""
    diff = subprocess.run(['git', 'diff', '--name-only', *args], capture_output=True, text=True)
    if diff.returncode != 0:
        print(f'::warning::git diff falló ({diff.stderr.strip()}). Se despliega para no saltarse un cambio.')
        return None
    return [linea for linea in diff.stdout.splitlines() if linea]


def _cambios_git(sha: str) -> Callable[[str], list[str] | None]:
    def cambios(base: str) -> list[str] | None:
        if not _existe(base):
            return None
        ancestro = subprocess.run(['git', 'merge-base', '--is-ancestor', base, sha], capture_output=True)
        if ancestro.returncode != 0:
            return None
        return _diff('--no-renames', base, sha)

    return cambios


def _solicitudes_git(antes: str, sha: str) -> list[str] | None:
    """Solicitudes agregadas o modificadas por el push; mismo cálculo que release-on-request.yml."""
    base = antes
    if not base or set(base) == {'0'} or not _existe(base):
        base = f'{sha}^'
    return _diff('--diff-filter=AM', base, sha, '--', '.github/release-requests/')


def main() -> int:
    evento = os.environ['EVENTO']
    forzar = os.environ.get('FORZAR', '').strip().lower() == 'true'
    sha = os.environ['SHA']
    repo = os.environ['REPO']
    run_actual = int(os.environ['RUN_ID'])

    intento: Intento | None = None
    solicitudes: list[str] | None = None
    aviso = ''
    if evento == 'push':
        solicitudes = _solicitudes_git(os.environ.get('ANTES', ''), sha)
    necesita_historial = evento in ('schedule', 'workflow_dispatch') and not forzar
    if necesita_historial:
        try:
            corridas = _gh_api(
                f'repos/{repo}/actions/workflows/{ARCHIVO_WORKFLOW}/runs'
                f'?status=completed&per_page={CORRIDAS_A_REVISAR}'
            )['workflow_runs']
            intento = ultimo_intento(
                corridas,
                lambda run_id: _gh_api(f'repos/{repo}/actions/runs/{run_id}/jobs?per_page=100')['jobs'],
                run_actual,
            )
        except (subprocess.CalledProcessError, json.JSONDecodeError, KeyError, TypeError, ValueError) as err:
            detalle = getattr(err, 'stderr', '') or str(err)
            aviso = f'no se pudo leer el historial de deploys ({type(err).__name__}: {detalle.strip()})'
            print(f'::warning::{aviso}. Se despliega para no saltarse un cambio.')

    if aviso:
        decision = Decision(True, f'{aviso}: se despliega para no saltarse un cambio')
    else:
        decision = decidir(evento, forzar, sha, intento, _cambios_git(sha), solicitudes)

    with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as fh:
        fh.write(f'desplegar={"true" if decision.desplegar else "false"}\n')

    titulo = 'despliega' if decision.desplegar else 'no despliega'
    lineas = [
        f'### Deploy staging: {titulo}',
        '',
        f'- Motivo: {decision.motivo}.',
        f'- Evento: `{evento}`' + (' (forzado)' if forzar else '') + f'; commit `{sha[:12]}`.',
    ]
    if intento is not None:
        lineas.append(
            f'- Último deploy: `{intento.sha[:12]}`, `{intento.conclusion}`'
            + (f' ([run {intento.run_id}]({intento.url}))' if intento.url else '')
            + '.'
        )
    if not decision.desplegar:
        lineas.append(
            '- Para desplegar igual: «Deploy staging» a mano con `forzar` '
            '(docs/runbooks/staging.md).'
        )
    resumen = '\n'.join(lineas) + '\n'
    with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as fh:
        fh.write(resumen)
    print(f'::notice::Deploy staging {titulo}: {decision.motivo}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
