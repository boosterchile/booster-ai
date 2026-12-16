"""Tests del disparador nocturno de staging (.specs/staging-deploy-scheduler).

Cloud Scheduler lanza un Cloud Workflow que pide a GitHub el workflow_dispatch
de «Deploy staging». Estos tests leen el .tf, el YAML del Workflow y
release-staging.yml como texto: comprueban que las tres piezas apuntan al mismo
workflow y a la misma hora, que nada se crea fuera de staging y que el token de
GitHub solo sale de Secret Manager.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

from decidir_deploy_staging import ARCHIVO_WORKFLOW

RAIZ = Path(__file__).resolve().parents[2]
TF = RAIZ / 'infrastructure' / 'staging-deploy-scheduler.tf'
WORKFLOW_GCP = RAIZ / 'infrastructure' / 'workflows' / 'lanzar-deploy-staging.yaml'
WORKFLOW_GITHUB = RAIZ / '.github' / 'workflows' / ARCHIVO_WORKFLOW

# Prefijos de los tokens de GitHub (personales, de app y de instalación).
PREFIJOS_DE_TOKEN = ('ghp_', 'github_pat_', 'gho_', 'ghu_', 'ghs_', 'ghr_')


def _sin_comentarios(texto: str) -> str:
    return '\n'.join(linea for linea in texto.splitlines() if not linea.lstrip().startswith('#'))


def _recursos(tf: str) -> dict[str, str]:
    """Cuerpo de cada bloque `resource`, por «tipo.nombre»."""
    partes = re.split(r'^resource "([^"]+)" "([^"]+)" \{\n', tf, flags=re.MULTILINE)
    recursos: dict[str, str] = {}
    for i in range(1, len(partes), 3):
        cuerpo = partes[i + 2]
        fin = re.search(r'^\}\n', cuerpo, flags=re.MULTILINE)
        recursos[f'{partes[i]}.{partes[i + 1]}'] = cuerpo[: fin.start()] if fin else cuerpo
    return recursos


class TerraformTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tf = _sin_comentarios(TF.read_text(encoding='utf-8'))
        self.recursos = _recursos(self.tf)

    def test_declara_las_piezas_del_disparador(self) -> None:
        self.assertEqual(
            sorted(self.recursos),
            [
                'google_cloud_scheduler_job.lanzar_deploy_staging',
                'google_project_iam_member.staging_deploy_trigger',
                'google_project_service.lanzar_deploy_staging',
                'google_secret_manager_secret.github_actions_dispatch_token',
                'google_secret_manager_secret_iam_member.staging_deploy_trigger_lee_token',
                'google_secret_manager_secret_version.github_actions_dispatch_token_placeholder',
                'google_service_account.staging_deploy_trigger',
                'google_workflows_workflow.lanzar_deploy_staging',
            ],
        )

    def test_todo_recurso_es_solo_de_staging(self) -> None:
        self.assertIn('lanzar_deploy_staging_activo = var.environment == "staging"', self.tf)
        for nombre, cuerpo in self.recursos.items():
            with self.subTest(recurso=nombre):
                self.assertRegex(
                    cuerpo,
                    r'(count\s+= local\.lanzar_deploy_staging_activo \? 1 : 0\n'
                    r'|for_each = local\.lanzar_deploy_staging_activo \? toset\(\[\n(.+\n)+?\s+\]\) : toset\(\[\]\)\n)',
                )

    def test_la_cuenta_solo_lee_su_secreto(self) -> None:
        # secretAccessor va sobre el secreto, nunca a nivel proyecto.
        proyecto = self.recursos['google_project_iam_member.staging_deploy_trigger']
        self.assertEqual(re.findall(r'"(roles/[^"]+)"', proyecto), ['roles/workflows.invoker'])
        secreto = self.recursos['google_secret_manager_secret_iam_member.staging_deploy_trigger_lee_token']
        self.assertIn('"roles/secretmanager.secretAccessor"', secreto)
        self.assertIn('google_secret_manager_secret.github_actions_dispatch_token[0].secret_id', secreto)

    def test_el_valor_del_secreto_lo_carga_el_po(self) -> None:
        version = self.recursos['google_secret_manager_secret_version.github_actions_dispatch_token_placeholder']
        self.assertIn('PLACEHOLDER', version)
        self.assertIn('ignore_changes = [secret_data, enabled]', version)

    def test_sin_registro_de_llamadas(self) -> None:
        # La llamada a GitHub lleva el token en una cabecera.
        self.assertNotIn('call_log_level', self.tf)

    def test_el_workflow_recibe_el_mismo_archivo_que_busca_decidir(self) -> None:
        self.assertIn(f'lanzar_deploy_staging_archivo_workflow = "{ARCHIVO_WORKFLOW}"', self.tf)
        workflow = self.recursos['google_workflows_workflow.lanzar_deploy_staging']
        self.assertIn('ARCHIVO_WORKFLOW = local.lanzar_deploy_staging_archivo_workflow', workflow)
        self.assertIn('REPOSITORIO      = var.github_repository', workflow)
        self.assertIn('file("${path.module}/workflows/lanzar-deploy-staging.yaml")', workflow)
        self.assertNotIn('templatefile', workflow)

    def test_scheduler_a_la_hora_del_cron_de_github(self) -> None:
        job = self.recursos['google_cloud_scheduler_job.lanzar_deploy_staging']
        crons = re.findall(r"- cron: '([^']+)'", WORKFLOW_GITHUB.read_text(encoding='utf-8'))
        self.assertEqual(len(crons), 1)
        horario = re.search(r'schedule\s+= "([^"]+)"', job)
        self.assertIsNotNone(horario)
        self.assertEqual(horario.group(1), crons[0])
        # El cron de GitHub es UTC.
        self.assertIn('time_zone        = "Etc/UTC"', job)
        self.assertIn(
            'uri         = "https://workflowexecutions.googleapis.com/v1/'
            '${google_workflows_workflow.lanzar_deploy_staging[0].id}/executions"',
            job,
        )
        self.assertRegex(
            job,
            r'oauth_token \{\n\s+service_account_email = google_service_account\.staging_deploy_trigger\[0\]\.email\n',
        )


class WorkflowDeGcpTest(unittest.TestCase):
    def setUp(self) -> None:
        self.texto = _sin_comentarios(WORKFLOW_GCP.read_text(encoding='utf-8'))

    def test_lanza_el_workflow_que_decide_sobre_main_sin_forzar(self) -> None:
        self.assertIn(
            'url: ${"https://api.github.com/repos/" + sys.get_env("REPOSITORIO") + "/actions/workflows/" '
            '+ sys.get_env("ARCHIVO_WORKFLOW") + "/dispatches"}',
            self.texto,
        )
        self.assertRegex(self.texto, r'body:\n\s+ref: main\n\s+timeout:')
        # Sin `inputs`: `forzar` queda en su valor por defecto (false).
        self.assertNotIn('inputs', self.texto)
        self.assertNotIn('forzar', self.texto)

    def test_el_token_solo_sale_de_secret_manager(self) -> None:
        self.assertIn('call: googleapis.secretmanager.v1.projects.secrets.versions.accessString', self.texto)
        self.assertIn('secret_id: ${sys.get_env("SECRETO_TOKEN")}', self.texto)
        for prefijo in PREFIJOS_DE_TOKEN:
            self.assertNotIn(prefijo, self.texto)
            self.assertNotIn(prefijo, TF.read_text(encoding='utf-8'))
        # `token` solo se usa en la cabecera; el resultado es el código HTTP.
        self.assertEqual(self.texto.count('token'), 3)
        self.assertRegex(self.texto, r'Authorization: \$\{"Bearer " \+ text\.replace_all_regex\(token, ')
        self.assertRegex(self.texto, r'return: \$\{respuesta\.code\}\s*$')
        self.assertNotIn('sys.log', self.texto)


if __name__ == '__main__':
    unittest.main()
