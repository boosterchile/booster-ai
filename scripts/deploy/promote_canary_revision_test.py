"""Tests de promote_canary_revision.sh con un gcloud falso en el PATH.

`deploy-api` promueve el canary del api. Antes lo hacía con `--to-latest`,
que enruta a la última revisión lista según Cloud Run y no necesariamente a
la que `canary-verify` midió. El script recibe la revisión que
`deploy-canary` creó, exige que el tag del canary apunte a ella, la enruta
por nombre y comprueba que sirve el 100 %.

El gcloud falso responde el `describe` desde variables de entorno (antes y
después del `update-traffic`) y anota cada llamada en un archivo.
"""

import json
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("promote_canary_revision.sh")
SERVICE = "booster-ai-api"
REGION = "southamerica-west1"
TAG = "canary-signup-c6f113d8ae6e"
CANARY = "booster-ai-api-00500-abc"
ESTABLE = "booster-ai-api-00499-xyz"

FAKE_GCLOUD = """#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$*" in
  *"services describe"*)
    if [ -f "$FAKE_STATE/promovido" ]; then
      printf '%s' "$FAKE_DESCRIBE_DESPUES"
    else
      printf '%s' "$FAKE_DESCRIBE_ANTES"
    fi
    ;;
  *"update-traffic"*)
    if [ "${FAKE_TRAFFIC_EXIT:-0}" != "0" ]; then
      echo "ERROR: update-traffic falló" >&2
      exit "$FAKE_TRAFFIC_EXIT"
    fi
    : > "$FAKE_STATE/promovido"
    ;;
  *) echo "llamada inesperada: $*" >&2; exit 99 ;;
esac
"""


def servicio(trafico):
    return json.dumps({"status": {"traffic": trafico}})


ANTES = servicio(
    [
        {"revisionName": ESTABLE, "percent": 99},
        {"revisionName": CANARY, "percent": 1, "tag": TAG},
    ]
)
DESPUES = servicio(
    [
        {"revisionName": CANARY, "percent": 100},
        {"revisionName": CANARY, "tag": TAG},
    ]
)


class PromoteCanaryRevisionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        fake = Path(self.tmp.name) / "gcloud"
        fake.write_text(FAKE_GCLOUD)
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        self.log = Path(self.tmp.name) / "calls.log"
        self.log.write_text("")
        self.state = Path(self.tmp.name) / "state"
        self.state.mkdir()

    def run_script(self, *, args=None, antes=ANTES, despues=DESPUES, traffic_exit=0):
        env = dict(os.environ)
        env["PATH"] = f"{self.tmp.name}:{env['PATH']}"
        env["FAKE_LOG"] = str(self.log)
        env["FAKE_STATE"] = str(self.state)
        env["FAKE_DESCRIBE_ANTES"] = antes
        env["FAKE_DESCRIBE_DESPUES"] = despues
        env["FAKE_TRAFFIC_EXIT"] = str(traffic_exit)
        if args is None:
            args = [SERVICE, REGION, TAG, CANARY]
        return subprocess.run(
            ["bash", str(SCRIPT), *args],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )

    def calls(self):
        return self.log.read_text()

    def test_promueve_la_revision_verificada_por_nombre(self):
        res = self.run_script()
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn(f"--to-revisions={CANARY}=100", self.calls())
        self.assertNotIn("--to-latest", self.calls())
        self.assertIn(f"sirve 100% {CANARY}", res.stdout)

    def test_no_promueve_si_el_tag_apunta_a_otra_revision(self):
        otra = servicio(
            [
                {"revisionName": ESTABLE, "percent": 99},
                {"revisionName": "booster-ai-api-00501-zzz", "percent": 1, "tag": TAG},
            ]
        )
        res = self.run_script(antes=otra)
        self.assertNotEqual(res.returncode, 0)
        self.assertNotIn("update-traffic", self.calls())
        self.assertIn("NO se promueve", res.stderr)

    def test_no_promueve_si_el_tag_no_existe(self):
        sin_tag = servicio([{"revisionName": ESTABLE, "percent": 100}])
        res = self.run_script(antes=sin_tag)
        self.assertNotEqual(res.returncode, 0)
        self.assertNotIn("update-traffic", self.calls())

    def test_no_promueve_sin_revision_esperada(self):
        res = self.run_script(args=[SERVICE, REGION, TAG, ""])
        self.assertEqual(res.returncode, 64)
        self.assertNotIn("update-traffic", self.calls())

    def test_no_promueve_si_el_describe_no_es_json(self):
        res = self.run_script(antes="ERROR: 503")
        self.assertNotEqual(res.returncode, 0)
        self.assertNotIn("update-traffic", self.calls())

    def test_falla_si_update_traffic_falla(self):
        res = self.run_script(traffic_exit=1)
        self.assertNotEqual(res.returncode, 0)

    def test_falla_si_despues_no_sirve_el_100_a_la_revision(self):
        a_medias = servicio(
            [
                {"revisionName": ESTABLE, "percent": 50},
                {"revisionName": CANARY, "percent": 50, "tag": TAG},
            ]
        )
        res = self.run_script(despues=a_medias)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("debía servir 100%", res.stderr)


class CloudbuildPromoteTest(unittest.TestCase):
    def test_deploy_api_promueve_la_revision_de_deploy_canary(self):
        texto = (Path(__file__).resolve().parents[2] / "cloudbuild.production.yaml").read_text(
            encoding="utf-8"
        )
        canary = texto[texto.index("id: deploy-canary") : texto.index("id: route-canary")]
        self.assertIn("/workspace/canary-revision", canary)
        inicio = texto.index("  - id: deploy-api\n")
        fin = texto.index("waitFor: [canary-verify]", inicio)
        # Solo las líneas que se ejecutan, sin los comentarios del paso.
        paso = "\n".join(
            linea for linea in texto[inicio:fin].splitlines() if not linea.lstrip().startswith("#")
        )
        self.assertIn("scripts/deploy/promote_canary_revision.sh", paso)
        self.assertIn("/workspace/canary-revision", paso)
        self.assertNotIn("--to-latest", paso)


if __name__ == "__main__":
    unittest.main()
