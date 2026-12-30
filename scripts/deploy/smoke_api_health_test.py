"""Smoke de salud del API tras el deploy a prod.

Antes el smoke hacía `curl -f` a `PRODUCTION_URL/health`, y esa variable es el
host de la web: la SPA devuelve su index.html con 200 en cualquier ruta, así
que el paso pasaba aunque el API estuviera caído. El script exige la respuesta
JSON del API y toma el host de `_PUBLIC_API_HOST` del pipeline de prod.
"""

from __future__ import annotations

import http.server
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SMOKE = Path(__file__).resolve().parent / 'smoke_api_health.sh'
WORKFLOWS = ROOT / '.github/workflows'
CLOUDBUILD = ROOT / 'cloudbuild.production.yaml'

SALUDABLE = (200, 'application/json', '{"status":"ok","service":"booster-ai-api","version":"0.0.0"}')
HTML_DE_LA_WEB = (200, 'text/html', '<!doctype html><html><head><title>Booster AI</title></head></html>')


def _servidor(respuestas: list[tuple[int, str, str]]) -> tuple[http.server.HTTPServer, list[str]]:
    """Sirve las respuestas en orden; la última se repite."""
    pedidos: list[str] = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            pedidos.append(self.path)
            codigo, tipo, cuerpo = respuestas[min(len(pedidos), len(respuestas)) - 1]
            self.send_response(codigo)
            self.send_header('Content-Type', tipo)
            self.end_headers()
            self.wfile.write(cuerpo.encode())

        def log_message(self, *_args: object) -> None:
            return

    servidor = http.server.HTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    return servidor, pedidos


def _smoke(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ['bash', str(SMOKE), *args],
        capture_output=True,
        text=True,
        env={'PATH': '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin', 'SMOKE_ESPERA_SEGUNDOS': '0'},
        timeout=60,
    )


class SmokeContraServidorTest(unittest.TestCase):
    def _correr(self, respuestas: list[tuple[int, str, str]]) -> tuple[subprocess.CompletedProcess[str], list[str]]:
        servidor, pedidos = _servidor(respuestas)
        self.addCleanup(servidor.server_close)
        self.addCleanup(servidor.shutdown)
        return _smoke('--url', f'http://127.0.0.1:{servidor.server_port}'), pedidos

    def test_api_saludable_pasa_al_primer_intento(self) -> None:
        resultado, pedidos = self._correr([SALUDABLE])
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertEqual(pedidos, ['/health'])

    def test_html_de_la_web_con_200_falla(self) -> None:
        # El caso que el smoke anterior dejaba pasar.
        resultado, pedidos = self._correr([HTML_DE_LA_WEB])
        self.assertEqual(resultado.returncode, 1)
        self.assertEqual(len(pedidos), 3)
        self.assertIn('<!doctype html>', resultado.stderr)

    def test_json_de_otro_servicio_falla(self) -> None:
        resultado, _ = self._correr([(200, 'application/json', '{"status":"ok","service":"otro"}')])
        self.assertEqual(resultado.returncode, 1)

    def test_status_distinto_de_ok_falla(self) -> None:
        resultado, _ = self._correr([(200, 'application/json', '{"status":"degraded","service":"booster-ai-api"}')])
        self.assertEqual(resultado.returncode, 1)

    def test_error_del_servidor_falla(self) -> None:
        resultado, _ = self._correr([(503, 'text/plain', 'no')])
        self.assertEqual(resultado.returncode, 1)

    def test_reintenta_hasta_que_responde_bien(self) -> None:
        resultado, pedidos = self._correr([(503, 'text/plain', 'no'), HTML_DE_LA_WEB, SALUDABLE])
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertEqual(len(pedidos), 3)

    def test_sin_servidor_falla(self) -> None:
        servidor, _ = _servidor([SALUDABLE])
        puerto = servidor.server_port
        servidor.shutdown()
        servidor.server_close()
        self.assertEqual(_smoke('--url', f'http://127.0.0.1:{puerto}').returncode, 1)


class HostDesdeElPipelineTest(unittest.TestCase):
    def _pipeline(self, contenido: str) -> str:
        archivo = tempfile.NamedTemporaryFile('w', suffix='.yaml', delete=False)
        self.addCleanup(Path(archivo.name).unlink)
        archivo.write(contenido)
        archivo.close()
        return archivo.name

    def test_sin_host_declarado_falla_sin_pedir_nada(self) -> None:
        resultado = _smoke('--cloudbuild', self._pipeline('substitutions:\n  _OTRA: x\n'))
        self.assertEqual(resultado.returncode, 2)
        self.assertIn('_PUBLIC_API_HOST', resultado.stderr)

    def test_host_declarado_dos_veces_falla(self) -> None:
        pipeline = self._pipeline('substitutions:\n  _PUBLIC_API_HOST: a.example\n  _PUBLIC_API_HOST: b.example\n')
        self.assertEqual(_smoke('--cloudbuild', pipeline).returncode, 2)

    def test_host_que_no_es_un_nombre_de_host_falla(self) -> None:
        pipeline = self._pipeline('substitutions:\n  _PUBLIC_API_HOST: a.example/ruta\n')
        self.assertEqual(_smoke('--cloudbuild', pipeline).returncode, 2)

    def test_muestra_el_host_del_pipeline_de_prod(self) -> None:
        resultado = _smoke('--cloudbuild', str(CLOUDBUILD), '--solo-url')
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertRegex(resultado.stdout.strip(), r'^https://api\.[a-z0-9.-]+$')

    def test_sin_argumentos_falla(self) -> None:
        self.assertEqual(_smoke().returncode, 2)

    def test_tercer_argumento_desconocido_falla_sin_pedir_nada(self) -> None:
        self.assertEqual(_smoke('--cloudbuild', str(CLOUDBUILD), '--solo-ur').returncode, 2)


class WorkflowsTest(unittest.TestCase):
    def test_los_dos_releases_usan_el_script_y_no_el_host_de_la_web(self) -> None:
        for nombre in ('release.yml', 'release-on-request.yml'):
            with self.subTest(workflow=nombre):
                texto = (WORKFLOWS / nombre).read_text()
                inicio = texto.index('name: Smoke test — API health')
                # Hasta el paso siguiente, o el final del archivo si es el último.
                fin = texto.find('\n      - ', inicio)
                paso = texto[inicio:fin if fin != -1 else len(texto)]
                self.assertIn('scripts/deploy/smoke_api_health.sh --cloudbuild cloudbuild.production.yaml', paso)
                # El comentario del paso nombra la variable; lo que no puede volver es su uso.
                self.assertNotIn('vars.PRODUCTION_URL', paso)
                self.assertNotIn('curl', paso)


if __name__ == '__main__':
    unittest.main()
