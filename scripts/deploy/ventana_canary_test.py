"""Ventana del canary por sustitución (.specs/costos-diciembre, ADR-099).

Prod observa el canary 1800 s (ADR-052). Staging pasa _CANARY_WINDOW_SECONDS=0:
sin ventana, la sonda manda su plan de una vez y canary-verify decide con el
mismo gate antes de promover. La ventana 0 nunca se acepta en el proyecto de
prod, aunque alguien la pase.
"""

from __future__ import annotations

import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLOUDBUILD = ROOT / 'cloudbuild.production.yaml'
VALIDAR = Path(__file__).resolve().parent / 'validar_ventana_canary.sh'
WORKFLOWS = ROOT / '.github/workflows'
PROD = 'booster-ai-494222'
STAGING = 'booster-ai-stg-494222'


def _validar(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(['bash', str(VALIDAR), *args], capture_output=True, text=True)


def _paso(texto: str, desde: str, hasta: str) -> str:
    inicio = texto.index(f'id: {desde}')
    return texto[inicio:texto.index(f'id: {hasta}', inicio)]


class ValidarVentanaTest(unittest.TestCase):
    def test_1800_en_cualquier_proyecto(self) -> None:
        for proyecto in (PROD, STAGING):
            with self.subTest(proyecto=proyecto):
                self.assertEqual(_validar('1800', proyecto).returncode, 0)

    def test_cero_solo_fuera_de_prod(self) -> None:
        self.assertEqual(_validar('0', STAGING).returncode, 0)
        prod = _validar('0', PROD)
        self.assertEqual(prod.returncode, 1)
        self.assertIn('prod', prod.stderr)
        # Sin proyecto no se sabe dónde corre: se trata como prod.
        self.assertEqual(_validar('0', '').returncode, 1)
        self.assertEqual(_validar('0').returncode, 1)

    def test_otras_ventanas_no_se_aceptan(self) -> None:
        for ventana in ('900', '600', '1799', '1801', '3600', '01800', '00', '-1', '', '1800 ', 'abc', '0x0'):
            for proyecto in (PROD, STAGING):
                with self.subTest(ventana=ventana, proyecto=proyecto):
                    resultado = _validar(ventana, proyecto)
                    self.assertEqual(resultado.returncode, 1)
                    self.assertIn('_CANARY_WINDOW_SECONDS', resultado.stderr)

    def test_el_id_de_prod_vive_en_el_script(self) -> None:
        # release-staging.yml reescribe el ID de prod en su copia del pipeline,
        # no en scripts/: si la comparación viviera en el YAML, en staging
        # compararía contra el ID de staging.
        self.assertIn(f"'{PROD}'", VALIDAR.read_text(encoding='utf-8'))


class PipelineTest(unittest.TestCase):
    def setUp(self) -> None:
        self.texto = CLOUDBUILD.read_text(encoding='utf-8')

    def test_default_de_prod_sigue_en_1800(self) -> None:
        self.assertIn("_CANARY_WINDOW_SECONDS: '1800'", self.texto)

    def test_se_valida_antes_de_tocar_el_servicio(self) -> None:
        canary = _paso(self.texto, 'deploy-canary', 'route-canary')
        llamada = "bash scripts/deploy/validar_ventana_canary.sh '${_CANARY_WINDOW_SECONDS}' '$PROJECT_ID'"
        self.assertIn(llamada, canary)
        self.assertLess(canary.index(llamada), canary.index('gcloud run services update booster-ai-api'))
        self.assertNotIn(PROD, canary.split('gcloud run services update', 1)[0])

    def test_canary_sleep_usa_la_ventana_y_acota_el_job_sin_ventana(self) -> None:
        sleep = _paso(self.texto, 'canary-sleep', 'canary-verify')
        self.assertIn("WINDOW='${_CANARY_WINDOW_SECONDS}'", sleep)
        self.assertNotIn('WINDOW=1800', sleep)
        self.assertIn('--window-seconds "$$WINDOW"', sleep)
        # Con ventana: el Job se espera hasta la ventana menos 45 s, como antes.
        self.assertIn('LIMITE=$$(( START + WINDOW - 45 ))', sleep)
        # Sin ventana: tope propio para que el Job arranque en Autopilot.
        self.assertIn('LIMITE=$$(( START + 600 ))', sleep)
        self.assertIn('timeout: 2100s', sleep)

    def test_canary_verify_consulta_la_ventana(self) -> None:
        verify = _paso(self.texto, 'canary-verify', 'deploy-api')
        self.assertIn("WINDOW='${_CANARY_WINDOW_SECONDS}'", verify)
        self.assertIn('export TOKEN REVISION MIN_REQUESTS WINDOW', verify)
        self.assertIn("consulta = ventana if ventana > 0 else 900", verify)
        self.assertIn('timedelta(seconds=consulta)', verify)
        self.assertIn("f'{consulta}s'", verify)
        self.assertNotIn('timedelta(minutes=30)', verify)

    def test_solo_staging_pasa_la_ventana(self) -> None:
        for nombre in ('release.yml', 'release-on-request.yml'):
            with self.subTest(workflow=nombre):
                self.assertNotIn('_CANARY_WINDOW_SECONDS', (WORKFLOWS / nombre).read_text(encoding='utf-8'))
        staging = (WORKFLOWS / 'release-staging.yml').read_text(encoding='utf-8')
        self.assertIn('subs+=",_CANARY_WINDOW_SECONDS=0"', staging)

    def test_sin_sustituciones_que_se_descartaron(self) -> None:
        # El processor de staging en 0 quedó como propuesta (informe §4.3).
        self.assertNotIn('_PROCESSOR_MIN_INSTANCES', self.texto)
        self.assertIn('--min-instances=1', _paso(self.texto, 'deploy-telemetry-processor', 'deploy-sms-fallback-gateway'))


if __name__ == '__main__':
    unittest.main()
