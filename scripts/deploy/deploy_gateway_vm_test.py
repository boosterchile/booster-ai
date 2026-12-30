"""Tests de deploy_gateway_vm.sh con un gcloud falso en el PATH.

El gcloud falso responde desde variables de entorno y anota cada llamada,
para comprobar qué se le pidió a Artifact Registry y a Compute Engine. Los
guest attributes los publica la VM (cloud-init de
infrastructure/telemetry-gateway-vm/); el deploy solo los lee.
"""

import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("deploy_gateway_vm.sh")
SHA = "c6f113d8ae6e0000000000000000000000000000"
REGISTRY = "southamerica-west1-docker.pkg.dev/proyecto/containers"
IMAGE = f"{REGISTRY}/telemetry-tcp-gateway"
DIGEST = "sha256:" + "1" * 64
PREV = "sha256:" + "2" * 64
INSTANCE = (
    "https://www.googleapis.com/compute/v1/projects/proyecto/zones/"
    "southamerica-west1-b/instances/telemetry-gateway-abcd"
)

FAKE_GCLOUD = r"""#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$*" in
  *"instance-groups managed describe"*)
    if [ -n "${FAKE_MIG_ERROR:-}" ]; then echo "$FAKE_MIG_ERROR" >&2; exit 1; fi
    echo telemetry-gateway ;;
  *"artifacts docker images describe"*":vm-prod"*)
    if [ -z "${FAKE_PREV:-}" ]; then echo "ERROR: NOT_FOUND" >&2; exit 1; fi
    echo "$FAKE_PREV" ;;
  *"artifacts docker images describe"*) echo "$FAKE_DIGEST" ;;
  *"artifacts docker tags add"*)
    # El último digest al que apunta vm-prod: lo lee el guest attribute falso.
    echo "$*" | sed -n 's/.*@\(sha256:[0-9a-f]*\) .*/\1/p' > "$FAKE_STATE/vm-prod" ;;
  *"rolling-action replace"*) exit "${FAKE_REPLACE_EXIT:-0}" ;;
  *"wait-until"*) exit 0 ;;
  *"list-instances"*) echo "$FAKE_INSTANCE" ;;
  *"get-guest-attributes"*)
    actual=$(cat "$FAKE_STATE/vm-prod")
    if [ "${FAKE_SANA_CON:-}" = "cualquiera" ] || [ "$actual" = "${FAKE_SANA_CON:-}" ]; then
      printf 'image-digest\t%s\nhealth\tok\n' "$actual"
    else
      printf 'image-digest\t%s\nhealth\tfallo\n' "$actual"
    fi ;;
  *"backend-services get-health"*) echo "${FAKE_BACKEND:-HEALTHY}" ;;
  *) echo "llamada inesperada: $*" >&2; exit 99 ;;
esac
"""


class DeployGatewayVmTest(unittest.TestCase):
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
        (self.state / "vm-prod").write_text(PREV)

    def run_script(self, **fake):
        env = {
            **os.environ,
            "PATH": f"{self.tmp.name}:{os.environ['PATH']}",
            "FAKE_LOG": str(self.log),
            "FAKE_STATE": str(self.state),
            "FAKE_DIGEST": DIGEST,
            "FAKE_PREV": PREV,
            "FAKE_INSTANCE": INSTANCE,
            "FAKE_SANA_CON": "cualquiera",
            "VM_DEPLOY_TIMEOUT": "2",
            "VM_DEPLOY_POLL": "0",
        }
        env.update({f"FAKE_{k.upper()}": v for k, v in fake.items()})
        return subprocess.run(
            ["bash", str(SCRIPT), REGISTRY, SHA, "southamerica-west1"],
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )

    def calls(self):
        return self.log.read_text().splitlines()

    def test_sin_mig_no_toca_nada(self):
        for error in (
            "ERROR: (gcloud...) NOT_FOUND: The resource 'telemetry-gateway' was not found",
            "ERROR: PERMISSION_DENIED: Required 'compute.instanceGroupManagers.get' permission",
        ):
            with self.subTest(error=error):
                self.log.write_text("")
                res = self.run_script(mig_error=error)
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertIn("se omite", res.stdout.lower())
                self.assertEqual(len(self.calls()), 1)

    def test_otro_error_del_mig_falla(self):
        res = self.run_script(mig_error="ERROR: 503 backendError")
        self.assertEqual(res.returncode, 1)
        self.assertFalse(any("tags add" in c for c in self.calls()))

    def test_deploy_sano(self):
        res = self.run_script()
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        calls = self.calls()
        tags = [c for c in calls if "tags add" in c]
        self.assertEqual(tags, [f"artifacts docker tags add {IMAGE}@{DIGEST} {IMAGE}:vm-prod --quiet"])
        replace = [c for c in calls if "rolling-action replace" in c]
        self.assertEqual(len(replace), 1)
        self.assertIn("--max-unavailable=0", replace[0])
        self.assertTrue(any("get-guest-attributes telemetry-gateway-abcd --zone=southamerica-west1-b" in c for c in calls))

    def test_vm_nueva_enferma_vuelve_al_digest_anterior(self):
        res = self.run_script(sana_con=PREV)
        self.assertEqual(res.returncode, 1)
        tags = [c for c in self.calls() if "tags add" in c]
        self.assertEqual(
            tags,
            [
                f"artifacts docker tags add {IMAGE}@{DIGEST} {IMAGE}:vm-prod --quiet",
                f"artifacts docker tags add {IMAGE}@{PREV} {IMAGE}:vm-prod --quiet",
            ],
        )
        self.assertEqual(len([c for c in self.calls() if "rolling-action replace" in c]), 2)
        self.assertEqual(len([c for c in self.calls() if "wait-until" in c]), 1)
        self.assertIn("rollback lanzado", res.stdout)

    def test_backend_no_healthy_no_da_por_bueno(self):
        res = self.run_script(backend="UNHEALTHY", prev="")
        self.assertEqual(res.returncode, 1)
        self.assertIn("sin versión anterior", res.stdout)

    def test_replace_fallido_corta(self):
        res = self.run_script(replace_exit="1", prev="")
        self.assertEqual(res.returncode, 1)
        self.assertFalse(any("get-guest-attributes" in c for c in self.calls()))


if __name__ == "__main__":
    unittest.main()
