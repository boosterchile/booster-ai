"""Sonda del canary como Cloud Run Job: manifiesto, estado, logs y el script.

canary_probe_cloud_run.sh se prueba con un gcloud falso en el PATH, que
responde desde variables de entorno y anota cada llamada.
"""

import json
import os
import stat
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

from canary_synthetic_probe import (
    aplicar_log_job,
    clasificar_ejecucion,
    lineas_desde_logging,
    manifiesto_job_cloud_run,
)

SCRIPT = Path(__file__).with_name('canary_probe_cloud_run.sh')
TAG = 'canary-signup-0123456789ab'
URL = f'https://{TAG}---booster-ai-api-abcdefghij-tl.a.run.app'
IMAGEN = 'southamerica-west1-docker.pkg.dev/proyecto/containers/api@sha256:' + ('b' * 64)


def _manifiesto(**cambios):
    args = {
        'job_name': 'canary-probe-0123456789ab',
        'image': IMAGEN,
        'url': URL,
        'tag': TAG,
        'cantidad': 35,
        'deadline_epoch': 1_700_000_000,
        'service_account': 'canary-probe@proyecto.iam.gserviceaccount.com',
        'network': 'booster-ai-vpc',
        'subnetwork': 'booster-ai-private',
    }
    args.update(cambios)
    return manifiesto_job_cloud_run(**args)


class ManifiestoCloudRunTest(unittest.TestCase):
    def test_sale_por_la_vpc_y_conecta_a_la_vip_privada(self) -> None:
        doc = json.loads(_manifiesto())
        self.assertEqual(doc['apiVersion'], 'run.googleapis.com/v1')
        self.assertEqual(doc['kind'], 'Job')
        self.assertEqual(doc['metadata']['name'], 'canary-probe-0123456789ab')
        anotaciones = doc['spec']['template']['metadata']['annotations']
        self.assertEqual(anotaciones['run.googleapis.com/vpc-access-egress'], 'all-traffic')
        self.assertEqual(
            json.loads(anotaciones['run.googleapis.com/network-interfaces']),
            [{'network': 'booster-ai-vpc', 'subnetwork': 'booster-ai-private'}],
        )
        tarea = doc['spec']['template']['spec']['template']['spec']
        self.assertEqual(tarea['maxRetries'], 0)
        self.assertEqual(tarea['serviceAccountName'], 'canary-probe@proyecto.iam.gserviceaccount.com')
        contenedor = tarea['containers'][0]
        self.assertEqual(contenedor['image'], IMAGEN)
        self.assertEqual(contenedor['command'], ['node'])
        self.assertEqual(contenedor['args'][0], '-e')
        script = contenedor['args'][1]
        self.assertIn("method: 'GET'", script)
        self.assertIn('CANARY_CONNECT_IP', script)
        self.assertNotIn('POST', script)
        self.assertNotIn('Authorization', script)
        env = {item['name']: item['value'] for item in contenedor['env']}
        self.assertEqual(env['CANARY_URL'], URL)
        self.assertEqual(env['CANARY_TAG'], TAG)
        self.assertEqual(env['CANARY_COUNT'], '35')
        self.assertEqual(env['CANARY_CONNECT_IP'], '199.36.153.8')

    def test_rechaza_imagen_sin_digest_url_ajena_y_sin_red(self) -> None:
        with self.assertRaises(ValueError):
            _manifiesto(image='southamerica-west1-docker.pkg.dev/proyecto/containers/api:abc')
        with self.assertRaises(ValueError):
            _manifiesto(url='https://api.boosterchile.com')
        with self.assertRaises(ValueError):
            _manifiesto(subnetwork='')
        with self.assertRaises(ValueError):
            _manifiesto(service_account='')


class EstadoEjecucionTest(unittest.TestCase):
    def test_estados(self) -> None:
        self.assertEqual(clasificar_ejecucion(None), 'ausente')
        self.assertEqual(clasificar_ejecucion({}), 'ausente')
        self.assertEqual(
            clasificar_ejecucion({'status': {'conditions': [{'type': 'Completed', 'status': 'True'}]}}),
            'completo',
        )
        self.assertEqual(
            clasificar_ejecucion({'status': {'conditions': [{'type': 'Completed', 'status': 'False'}]}}),
            'fallido',
        )
        self.assertEqual(
            clasificar_ejecucion({'status': {'conditions': [{'type': 'Completed', 'status': 'Unknown'}]}}),
            'pendiente',
        )
        self.assertEqual(clasificar_ejecucion({'status': {'failedCount': 1}}), 'fallido')
        self.assertEqual(clasificar_ejecucion({'status': {'runningCount': 1}}), 'pendiente')


class LineasLoggingTest(unittest.TestCase):
    def test_json_y_texto_quedan_como_el_log_del_pod(self) -> None:
        resumen = {
            'resumen': {
                'llego_a_la_app': True,
                'cinco_xx': 0,
                'cuatro_xx': 0,
                'errores_transporte': 0,
                'respuestas_app': 35,
                'latencias_ms': [12, 15],
                'p95_ms': 15,
                'total_plan': 35,
            }
        }
        entradas = [
            {'jsonPayload': {'i': 0, 'path': '/health', 'status': 200, 'ms': 12}},
            {'textPayload': 'línea de texto'},
            {'jsonPayload': resumen},
            'basura',
        ]
        log = lineas_desde_logging(entradas)
        self.assertEqual(len(log.splitlines()), 3)
        resultado = aplicar_log_job({'job': 'no_corrido'}, log, 'completo')
        self.assertEqual(resultado['job'], 'ok')
        self.assertEqual(resultado['respuestas_app'], 35)

    def test_sin_entradas(self) -> None:
        self.assertEqual(lineas_desde_logging([]), '')


FAKE_GCLOUD = r"""#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$*" in
  *"run jobs replace"*) exit "${FAKE_REPLACE_EXIT:-0}" ;;
  *"run jobs execute"*) echo "${FAKE_EXEC-canary-probe-0123456789ab-x7k2p}" ;;
  *"jobs executions list"*) echo "${FAKE_EXEC_LIST:-}" ;;
  *"jobs executions describe"*) echo "$FAKE_DESCRIBE" ;;
  *"logging read"*) echo "$FAKE_LOGS" ;;
  *"run jobs delete"*) exit 0 ;;
  *) echo "llamada inesperada: $*" >&2; exit 99 ;;
esac
"""

LOGS_OK = json.dumps(
    [
        {'jsonPayload': {'i': 0, 'path': '/health', 'status': 200, 'ms': 10}},
        {
            'jsonPayload': {
                'resumen': {
                    'llego_a_la_app': True,
                    'cinco_xx': 0,
                    'cuatro_xx': 0,
                    'errores_transporte': 0,
                    'respuestas_app': 1,
                    'latencias_ms': [10],
                    'p95_ms': 10,
                    'total_plan': 1,
                }
            }
        },
    ]
)


class ScriptCloudRunTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        fake = Path(self.tmp.name) / 'gcloud'
        fake.write_text(FAKE_GCLOUD)
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        self.calls = Path(self.tmp.name) / 'calls.log'
        self.calls.write_text('')
        self.manifest = Path(self.tmp.name) / 'job.json'
        self.manifest.write_text(_manifiesto())
        self.log_out = Path(self.tmp.name) / 'job.log'

    def run_script(self, **fake):
        env = {
            **os.environ,
            'PATH': f"{self.tmp.name}:{os.environ['PATH']}",
            'FAKE_LOG': str(self.calls),
            'FAKE_DESCRIBE': json.dumps({'status': {'conditions': [{'type': 'Completed', 'status': 'True'}]}}),
            'FAKE_LOGS': LOGS_OK,
            'CANARY_CR_POLL': '0',
            'CANARY_CR_LOGS_TIMEOUT': '1',
        }
        env.update({f'FAKE_{k.upper()}': v for k, v in fake.items()})
        return subprocess.run(
            [
                'bash',
                str(SCRIPT),
                str(self.manifest),
                'canary-probe-0123456789ab',
                'southamerica-west1',
                str(int(time.time()) + 30),
                str(self.log_out),
            ],
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )

    def test_corre_lee_logs_y_borra(self) -> None:
        res = self.run_script()
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout.strip().splitlines()[-1], 'completo')
        self.assertIn('"resumen"', self.log_out.read_text())
        llamadas = self.calls.read_text()
        self.assertIn('run jobs replace', llamadas)
        self.assertIn('--async', llamadas)
        lectura = [linea for linea in llamadas.splitlines() if 'logging read' in linea]
        self.assertTrue(lectura)
        self.assertIn('"run.googleapis.com/execution_name"="canary-probe-0123456789ab-x7k2p"', lectura[0])
        self.assertIn('run jobs delete canary-probe-0123456789ab', llamadas)

    def test_sin_permiso_para_crear_vuelve_3(self) -> None:
        res = self.run_script(replace_exit='1')
        self.assertEqual(res.returncode, 3)
        self.assertEqual(res.stdout.strip(), 'no_creado')
        self.assertNotIn('execute', self.calls.read_text())

    def test_sin_ejecucion_borra_el_job_y_vuelve_3(self) -> None:
        res = self.run_script(exec='', exec_list='')
        self.assertEqual(res.returncode, 3)
        self.assertIn('run jobs delete', self.calls.read_text())

    def test_ejecucion_fallida_se_informa(self) -> None:
        res = self.run_script(
            describe=json.dumps({'status': {'conditions': [{'type': 'Completed', 'status': 'False'}]}}),
            logs='[]',
        )
        self.assertEqual(res.returncode, 0)
        self.assertEqual(res.stdout.strip().splitlines()[-1], 'fallido')
        self.assertEqual(self.log_out.read_text(), '')


if __name__ == '__main__':
    unittest.main()
