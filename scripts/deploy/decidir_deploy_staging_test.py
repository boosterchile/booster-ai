"""Tests de la decisión de «Deploy staging» (.specs/costos-diciembre, ADR-099).

Staging despliega de noche, a mano y con cada solicitud de release. De noche y a
mano sin forzar no despliega si la punta ya está en staging o si desde el
último deploy exitoso solo cambió documentación. Un push con una solicitud de
release despliega siempre: release-on-request.yml exige el E2E de staging sobre
el mismo commit de la solicitud.
"""

from __future__ import annotations

import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import decidir_deploy_staging as dds
from decidir_deploy_staging import (
    JOB_DEPLOY,
    Intento,
    decidir,
    es_documentacion,
    ultimo_intento,
)

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / '.github/workflows/release-staging.yml'
SCRIPT = Path(__file__).resolve().parent / 'decidir_deploy_staging.py'

SHA_A = 'a' * 40
SHA_B = 'b' * 40


def _sin_cambios(base: str) -> list[str] | None:
    raise AssertionError(f'no debía mirar el diff desde {base}')


class DocumentacionTest(unittest.TestCase):
    def test_rutas_de_documentacion(self) -> None:
        for ruta in (
            'docs/audits/costos-2026-12.md',
            'docs/diagramas/flujo.png',
            '.specs/costos-diciembre/spec.md',
            'README.md',
            'apps/api/README.md',
            'packages/logger/CHANGELOG.md',
            'playbooks/incidente.yml',
            'references/glec/tabla.csv',
            'audit-outputs/2026-12/salida.json',
        ):
            with self.subTest(ruta=ruta):
                self.assertTrue(es_documentacion(ruta))

    def test_rutas_que_despliegan(self) -> None:
        for ruta in (
            'apps/api/src/server.ts',
            'packages/shared-schemas/src/domain/carga.ts',
            'infrastructure/compute.tf',
            'cloudbuild.production.yaml',
            '.github/workflows/release-staging.yml',
            'scripts/deploy/canary_synthetic_probe.py',
            'pnpm-lock.yaml',
            'docsx/nota.ts',
            'apps/web/docs/ayuda.tsx',
            # Las solicitudes de release son .md, pero no son documentación.
            '.github/release-requests/2026-12-13-costos.md',
        ):
            with self.subTest(ruta=ruta):
                self.assertFalse(es_documentacion(ruta))


class UltimoIntentoTest(unittest.TestCase):
    def test_salta_la_corrida_actual_y_las_que_no_desplegaron(self) -> None:
        corridas = [
            {'id': 9, 'status': 'in_progress', 'head_sha': 'z' * 40, 'html_url': 'u9'},
            {'id': 8, 'status': 'completed', 'head_sha': 'y' * 40, 'html_url': 'u8'},
            {'id': 7, 'status': 'completed', 'head_sha': 'x' * 40, 'html_url': 'u7'},
            {'id': 6, 'status': 'completed', 'head_sha': SHA_A, 'html_url': 'u6'},
            {'id': 5, 'status': 'completed', 'head_sha': SHA_B, 'html_url': 'u5'},
        ]
        jobs = {
            # 8: el job de deploy se saltó (noche sin cambios).
            8: [{'name': 'Decidir si se despliega', 'conclusion': 'success'},
                {'name': JOB_DEPLOY, 'conclusion': 'skipped'}],
            # 7: cancelada mientras esperaba la concurrencia: sin jobs.
            7: [],
            6: [{'name': JOB_DEPLOY, 'conclusion': 'success'}],
            5: [{'name': JOB_DEPLOY, 'conclusion': 'failure'}],
        }
        pedidas: list[int] = []

        def jobs_de(run_id: int) -> list[dict[str, object]]:
            pedidas.append(run_id)
            return jobs[run_id]

        intento = ultimo_intento(corridas, jobs_de, run_actual=9)
        self.assertEqual(intento, Intento(run_id=6, sha=SHA_A, conclusion='success', url='u6'))
        # Se detiene en el primer intento real: no lee corridas más viejas.
        self.assertEqual(pedidas, [8, 7, 6])

    def test_un_intento_fallido_o_cancelado_cuenta(self) -> None:
        for conclusion in ('failure', 'cancelled', 'timed_out'):
            with self.subTest(conclusion=conclusion):
                corridas = [{'id': 3, 'status': 'completed', 'head_sha': SHA_B, 'html_url': 'u3'}]
                intento = ultimo_intento(
                    corridas, lambda _id: [{'name': JOB_DEPLOY, 'conclusion': conclusion}], run_actual=4
                )
                self.assertEqual(intento, Intento(3, SHA_B, conclusion, 'u3'))

    def test_un_rerun_de_un_deploy_viejo_es_el_ultimo(self) -> None:
        # R1 (commit A) falló; R2 (commit B) desplegó; después alguien relanzó
        # R1 y A quedó encima de B. La API lista por creación: R2 primero.
        corridas = [
            {'id': 2, 'status': 'completed', 'head_sha': SHA_B, 'html_url': 'u2',
             'updated_at': '2026-12-13T06:40:00Z'},
            {'id': 1, 'status': 'completed', 'head_sha': SHA_A, 'html_url': 'u1',
             'updated_at': '2026-12-13T09:15:00Z'},
        ]
        jobs = {
            1: [{'name': JOB_DEPLOY, 'conclusion': 'success'}],
            2: [{'name': JOB_DEPLOY, 'conclusion': 'success'}],
        }
        intento = ultimo_intento(corridas, lambda run_id: jobs[run_id], run_actual=3)
        self.assertEqual(intento, Intento(1, SHA_A, 'success', 'u1'))
        # Y la noche con la punta en B despliega.
        decision = decidir('schedule', False, SHA_B, intento, lambda _b: ['apps/api/src/a.ts'])
        self.assertTrue(decision.desplegar)

    def test_sin_intentos(self) -> None:
        corridas = [{'id': 3, 'status': 'completed', 'head_sha': SHA_B, 'html_url': 'u3'}]
        self.assertIsNone(
            ultimo_intento(corridas, lambda _id: [{'name': JOB_DEPLOY, 'conclusion': 'skipped'}], 4)
        )
        self.assertIsNone(ultimo_intento([], lambda _id: [], 4))


class DecidirTest(unittest.TestCase):
    def test_push_con_solicitud_despliega_siempre(self) -> None:
        # Aunque la punta ya figure desplegada: release-on-request.yml espera su E2E.
        exito = Intento(1, SHA_B, 'success', 'u')
        decision = decidir(
            'push', False, SHA_B, exito, _sin_cambios,
            solicitudes=['.github/release-requests/2026-12-13-x.md'],
        )
        self.assertTrue(decision.desplegar)
        self.assertIn('solicitud de release', decision.motivo)

    def test_push_que_solo_borra_solicitudes_no_despliega(self) -> None:
        # release-on-request.yml tampoco hace nada con un borrado (--diff-filter=AM).
        decision = decidir('push', False, SHA_B, None, _sin_cambios, solicitudes=[])
        self.assertFalse(decision.desplegar)
        self.assertIn('borró o renombró', decision.motivo)

    def test_push_sin_poder_leer_las_solicitudes_despliega(self) -> None:
        decision = decidir('push', False, SHA_B, None, _sin_cambios, solicitudes=None)
        self.assertTrue(decision.desplegar)

    def test_manual_forzado_despliega_siempre(self) -> None:
        exito = Intento(1, SHA_B, 'success', 'u')
        decision = decidir('workflow_dispatch', True, SHA_B, exito, _sin_cambios)
        self.assertTrue(decision.desplegar)
        self.assertIn('forzar', decision.motivo)

    def test_evento_imprevisto_despliega(self) -> None:
        decision = decidir('repository_dispatch', False, SHA_B, None, _sin_cambios)
        self.assertTrue(decision.desplegar)

    def test_sin_deploy_previo_despliega(self) -> None:
        for evento in ('schedule', 'workflow_dispatch'):
            with self.subTest(evento=evento):
                decision = decidir(evento, False, SHA_B, None, _sin_cambios)
                self.assertTrue(decision.desplegar)
                self.assertIn('no hay deploy previo', decision.motivo)

    def test_ultimo_intento_fallido_despliega_aunque_sea_el_mismo_commit(self) -> None:
        # Un deploy que falló puede dejar staging a medias.
        decision = decidir('schedule', False, SHA_B, Intento(1, SHA_B, 'failure', 'u'), _sin_cambios)
        self.assertTrue(decision.desplegar)
        self.assertIn('failure', decision.motivo)

    def test_punta_ya_desplegada_no_despliega(self) -> None:
        for evento in ('schedule', 'workflow_dispatch'):
            with self.subTest(evento=evento):
                decision = decidir(evento, False, SHA_B, Intento(1, SHA_B, 'success', 'u'), _sin_cambios)
                self.assertFalse(decision.desplegar)
                self.assertIn('ya está desplegado', decision.motivo)

    def test_solo_documentacion_no_despliega(self) -> None:
        vistos: list[str] = []

        def cambios(base: str) -> list[str] | None:
            vistos.append(base)
            return ['docs/a.md', '.specs/x/estado.md', 'apps/api/README.md']

        decision = decidir('schedule', False, SHA_B, Intento(1, SHA_A, 'success', 'u'), cambios)
        self.assertEqual(vistos, [SHA_A])
        self.assertFalse(decision.desplegar)
        self.assertIn('solo cambió documentación', decision.motivo)

    def test_diff_vacio_no_despliega(self) -> None:
        decision = decidir('schedule', False, SHA_B, Intento(1, SHA_A, 'success', 'u'), lambda _b: [])
        self.assertFalse(decision.desplegar)

    def test_codigo_despliega(self) -> None:
        decision = decidir(
            'workflow_dispatch',
            False,
            SHA_B,
            Intento(1, SHA_A, 'success', 'u'),
            lambda _b: ['docs/a.md', 'apps/api/src/server.ts'],
        )
        self.assertTrue(decision.desplegar)
        self.assertIn('apps/api/src/server.ts', decision.motivo)

    def test_solicitud_de_release_en_el_diff_despliega(self) -> None:
        decision = decidir(
            'schedule',
            False,
            SHA_B,
            Intento(1, SHA_A, 'success', 'u'),
            lambda _b: ['.github/release-requests/2026-12-13-x.md'],
        )
        self.assertTrue(decision.desplegar)

    def test_base_que_no_es_ancestro_despliega(self) -> None:
        decision = decidir('schedule', False, SHA_B, Intento(1, SHA_A, 'success', 'u'), lambda _b: None)
        self.assertTrue(decision.desplegar)
        self.assertIn('no es ancestro', decision.motivo)


def _git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ['git', *args], cwd=repo, check=True, capture_output=True, text=True
    ).stdout.strip()


class CliTest(unittest.TestCase):
    """main() con un repo git real y un `gh` falso que responde la API de Actions."""

    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        self.repo = self.tmp / 'repo'
        self.repo.mkdir()
        _git(self.repo, 'init', '-q')
        _git(self.repo, 'config', 'user.email', 'test@example.invalid')
        _git(self.repo, 'config', 'user.name', 'test')
        (self.repo / 'app.ts').write_text('export const a = 1;\n', encoding='utf-8')
        _git(self.repo, 'add', '.')
        _git(self.repo, 'commit', '-q', '-m', 'base')
        self.base = _git(self.repo, 'rev-parse', 'HEAD')
        self.bin = self.tmp / 'bin'
        self.bin.mkdir()
        self.respuestas = self.tmp / 'respuestas.json'
        gh = self.bin / 'gh'
        # El gh falso busca la respuesta por la ruta pedida; sin respuesta sale 1.
        gh.write_text(
            '#!/usr/bin/env python3\n'
            'import json, sys\n'
            f'datos = json.load(open({str(self.respuestas)!r}))\n'
            'ruta = sys.argv[2]\n'
            'for clave, valor in datos.items():\n'
            '    if ruta.startswith(clave):\n'
            '        print(json.dumps(valor)); sys.exit(0)\n'
            'print("gh falso: sin respuesta para " + ruta, file=sys.stderr); sys.exit(1)\n',
            encoding='utf-8',
        )
        gh.chmod(gh.stat().st_mode | stat.S_IEXEC)

    def tearDown(self) -> None:
        subprocess.run(['rm', '-rf', str(self.tmp)], check=True)

    def _api(self, sha_desplegado: str) -> None:
        self.respuestas.write_text(
            json.dumps(
                {
                    'repos/o/r/actions/workflows/release-staging.yml/runs': {
                        'workflow_runs': [
                            {'id': 20, 'status': 'completed', 'head_sha': sha_desplegado, 'html_url': 'u20'}
                        ]
                    },
                    'repos/o/r/actions/runs/20/jobs': {
                        'jobs': [{'name': JOB_DEPLOY, 'conclusion': 'success'}]
                    },
                }
            ),
            encoding='utf-8',
        )

    def _correr(self, evento: str, sha: str, forzar: str = '', antes: str = '') -> tuple[str, str, str]:
        salida = self.tmp / 'output'
        resumen = self.tmp / 'summary'
        salida.write_text('', encoding='utf-8')
        resumen.write_text('', encoding='utf-8')
        env = {
            **os.environ,
            'PATH': f'{self.bin}{os.pathsep}{os.environ["PATH"]}',
            'EVENTO': evento,
            'FORZAR': forzar,
            'SHA': sha,
            'ANTES': antes,
            'REPO': 'o/r',
            'RUN_ID': '21',
            'GITHUB_OUTPUT': str(salida),
            'GITHUB_STEP_SUMMARY': str(resumen),
        }
        proceso = subprocess.run(
            [sys.executable, '-I', str(SCRIPT)],
            cwd=self.repo,
            env=env,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proceso.returncode, 0, proceso.stderr)
        return (
            salida.read_text(encoding='utf-8'),
            resumen.read_text(encoding='utf-8'),
            proceso.stdout,
        )

    def test_noche_con_solo_documentacion_no_despliega(self) -> None:
        (self.repo / 'docs').mkdir()
        (self.repo / 'docs' / 'nota.md').write_text('hola\n', encoding='utf-8')
        _git(self.repo, 'add', '.')
        _git(self.repo, 'commit', '-q', '-m', 'docs')
        punta = _git(self.repo, 'rev-parse', 'HEAD')
        self._api(self.base)
        salida, resumen, _ = self._correr('schedule', punta)
        self.assertIn('desplegar=false', salida)
        self.assertIn('solo cambió documentación', resumen)
        self.assertIn(self.base[:12], resumen)

    def test_noche_con_codigo_despliega(self) -> None:
        (self.repo / 'app.ts').write_text('export const a = 2;\n', encoding='utf-8')
        _git(self.repo, 'commit', '-q', '-am', 'codigo')
        punta = _git(self.repo, 'rev-parse', 'HEAD')
        self._api(self.base)
        salida, resumen, _ = self._correr('schedule', punta)
        self.assertIn('desplegar=true', salida)
        self.assertIn('app.ts', resumen)

    def test_manual_sin_forzar_con_la_punta_desplegada_no_despliega(self) -> None:
        self._api(self.base)
        salida, resumen, _ = self._correr('workflow_dispatch', self.base, forzar='false')
        self.assertIn('desplegar=false', salida)
        self.assertIn('ya está desplegado', resumen)

    def test_manual_forzado_no_consulta_la_api(self) -> None:
        self.respuestas.write_text('{}', encoding='utf-8')
        salida, _, _ = self._correr('workflow_dispatch', self.base, forzar='true')
        self.assertIn('desplegar=true', salida)

    def test_push_con_solicitud_despliega_sin_consultar_la_api(self) -> None:
        (self.repo / '.github' / 'release-requests').mkdir(parents=True)
        (self.repo / '.github' / 'release-requests' / 'x.md').write_text('pedido\n', encoding='utf-8')
        _git(self.repo, 'add', '.')
        _git(self.repo, 'commit', '-q', '-m', 'solicitud')
        punta = _git(self.repo, 'rev-parse', 'HEAD')
        self.respuestas.write_text('{}', encoding='utf-8')
        salida, resumen, _ = self._correr('push', punta, antes=self.base)
        self.assertIn('desplegar=true', salida)
        self.assertIn('x.md', resumen)

    def test_push_que_solo_borra_la_solicitud_no_despliega(self) -> None:
        (self.repo / '.github' / 'release-requests').mkdir(parents=True)
        (self.repo / '.github' / 'release-requests' / 'x.md').write_text('pedido\n', encoding='utf-8')
        _git(self.repo, 'add', '.')
        _git(self.repo, 'commit', '-q', '-m', 'solicitud')
        antes = _git(self.repo, 'rev-parse', 'HEAD')
        _git(self.repo, 'rm', '-q', '.github/release-requests/x.md')
        _git(self.repo, 'commit', '-q', '-m', 'borra')
        punta = _git(self.repo, 'rev-parse', 'HEAD')
        self.respuestas.write_text('{}', encoding='utf-8')
        salida, resumen, _ = self._correr('push', punta, antes=antes)
        self.assertIn('desplegar=false', salida)
        self.assertIn('borró o renombró', resumen)

    def test_push_con_before_desconocido_usa_el_padre(self) -> None:
        (self.repo / '.github' / 'release-requests').mkdir(parents=True)
        (self.repo / '.github' / 'release-requests' / 'x.md').write_text('pedido\n', encoding='utf-8')
        _git(self.repo, 'add', '.')
        _git(self.repo, 'commit', '-q', '-m', 'solicitud')
        punta = _git(self.repo, 'rev-parse', 'HEAD')
        self.respuestas.write_text('{}', encoding='utf-8')
        salida, _, _ = self._correr('push', punta, antes='0' * 40)
        self.assertIn('desplegar=true', salida)

    def test_git_diff_que_falla_despliega_con_aviso(self) -> None:
        (self.repo / 'app.ts').write_text('export const a = 3;\n', encoding='utf-8')
        _git(self.repo, 'commit', '-q', '-am', 'codigo')
        punta = _git(self.repo, 'rev-parse', 'HEAD')
        self._api(self.base)
        # Un git que responde cat-file y merge-base pero falla en diff.
        git_real = subprocess.run(['which', 'git'], capture_output=True, text=True, check=True).stdout.strip()
        falso = self.bin / 'git'
        falso.write_text(
            '#!/usr/bin/env bash\n'
            'if [ "$1" = diff ]; then echo "fatal: diff roto" >&2; exit 128; fi\n'
            f'exec {git_real} "$@"\n',
            encoding='utf-8',
        )
        falso.chmod(falso.stat().st_mode | stat.S_IEXEC)
        salida, resumen, stdout = self._correr('schedule', punta)
        self.assertIn('desplegar=true', salida)
        self.assertIn('::warning::', stdout)
        self.assertIn('git', resumen)

    def test_api_caida_despliega_con_aviso(self) -> None:
        self.respuestas.write_text('{}', encoding='utf-8')
        salida, resumen, stdout = self._correr('schedule', self.base)
        self.assertIn('desplegar=true', salida)
        self.assertIn('::warning::', stdout)
        self.assertIn('no se pudo leer', resumen)

    def test_base_desconocida_despliega(self) -> None:
        self._api('c' * 40)
        salida, resumen, _ = self._correr('schedule', self.base)
        self.assertIn('desplegar=true', salida)
        self.assertIn('no es ancestro', resumen)


def _bloque_on(texto: str) -> str:
    inicio = texto.index('\non:\n')
    fin = texto.index('\nconcurrency:', inicio)
    return texto[inicio:fin]


def _job(texto: str, nombre: str) -> str:
    inicio = texto.index(f'\n  {nombre}:\n')
    siguiente = re.search(r'\n  [a-z][a-z0-9-]*:\n', texto[inicio + 1:])
    fin = inicio + 1 + siguiente.start() if siguiente else len(texto)
    return texto[inicio:fin]


class WorkflowTest(unittest.TestCase):
    def setUp(self) -> None:
        self.texto = WORKFLOW.read_text(encoding='utf-8')
        self.on = _bloque_on(self.texto)

    def test_disparadores(self) -> None:
        # Una vez por noche, en UTC.
        crons = re.findall(r"- cron: '([^']+)'", self.on)
        self.assertEqual(len(crons), 1)
        minuto, hora, *resto = crons[0].split()
        self.assertEqual(resto, ['*', '*', '*'])
        self.assertTrue(minuto.isdigit() and hora.isdigit())
        # Madrugada en Chile: UTC-3 en verano, UTC-4 en invierno.
        for desfase in (3, 4):
            self.assertIn((int(hora) - desfase) % 24, range(0, 6))
        # A mano, con un booleano para forzar.
        self.assertRegex(
            self.on,
            r"workflow_dispatch:\n    inputs:\n      forzar:\n(        .+\n)*?        type: boolean\n",
        )
        self.assertIn('default: false', self.on)
        # push a main solo con solicitudes de release.
        self.assertRegex(
            self.on,
            r"push:\n    branches: \[main\]\n    paths:\n      - '\.github/release-requests/\*\*'\n",
        )
        self.assertNotIn('paths-ignore', self.texto)
        self.assertNotIn("'!", self.on)
        self.assertNotIn('pull_request', self.on)

    def test_job_que_decide_es_barato_y_lee_actions(self) -> None:
        job = _job(self.texto, 'decidir')
        self.assertIn('runs-on: ubuntu-latest', job)
        self.assertIn('actions: read', job)
        self.assertIn('contents: read', job)
        self.assertNotIn('id-token', job)
        self.assertNotIn('google-github-actions', job)
        self.assertNotIn('gcloud', job)
        self.assertIn('fetch-depth: 0', job)
        self.assertIn('python3 scripts/deploy/decidir_deploy_staging.py', job)
        self.assertIn('FORZAR: ${{ inputs.forzar }}', job)
        self.assertIn('SHA: ${{ github.sha }}', job)
        self.assertIn('EVENTO: ${{ github.event_name }}', job)
        self.assertIn('ANTES: ${{ github.event.before }}', job)
        self.assertIn('desplegar: ${{ steps.decision.outputs.desplegar }}', job)

    def test_deploy_depende_de_la_decision(self) -> None:
        job = _job(self.texto, 'deploy-staging')
        self.assertIn(f'name: {JOB_DEPLOY}', job)
        self.assertIn('needs: decidir', job)
        self.assertIn("needs.decidir.outputs.desplegar == 'true'", job)
        self.assertIn("vars.STAGING_PROJECT_ID != ''", job)
        # Despliega el mismo commit que evaluó la decisión.
        self.assertIn('_COMMIT_SHA=${{ github.sha }}', job)

    def test_el_nombre_del_workflow_no_cambia(self) -> None:
        # e2e-staging.yml se dispara por workflow_run sobre este nombre, y
        # decidir_deploy_staging.py lee las corridas de este archivo.
        self.assertTrue(self.texto.startswith('name: Deploy staging\n'))
        e2e = (ROOT / '.github/workflows/e2e-staging.yml').read_text(encoding='utf-8')
        self.assertIn("workflows: ['Deploy staging']", e2e)
        self.assertEqual(dds.ARCHIVO_WORKFLOW, WORKFLOW.name)


if __name__ == '__main__':
    unittest.main()
