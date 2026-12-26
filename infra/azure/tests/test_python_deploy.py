import hashlib
import io
from pathlib import Path
import tempfile
import tarfile
import unittest
from unittest.mock import patch

import test_auto_deploy as existing

package, agent = existing.package, existing.agent


class PythonDeploymentTests(unittest.TestCase):
    def services(self):
        cloud = existing.DiscoveryTests().cloud()
        cloud['GEMINI_API_KEY'] = 'fixture-ai-key'
        return package.discover(existing.REPO, cloud, 'https://example.pages.dev')

    def test_discovers_both_python_services_with_only_their_own_credentials(self):
        services = self.services()
        self.assertEqual(len(services), 16)
        recommendation = next(s for s in services if s['name'] == 'recommendation-service')
        chatbot = next(s for s in services if s['name'] == 'chatbot-service')
        self.assertEqual((recommendation['runtime'], recommendation['port']), ('python', 8096))
        self.assertEqual((chatbot['runtime'], chatbot['port']), ('python', 8097))
        self.assertIn('currentSchema=sma_recommendation', recommendation['env']['CLOUD_POSTGRES_JDBC_URL'])
        self.assertEqual(chatbot['env']['REDIS_HOST'], '127.0.0.1')
        for service in [recommendation, chatbot]:
            self.assertEqual(service['env']['GEMINI_API_KEY'], 'fixture-ai-key')
            self.assertEqual(service['env']['EUREKA_INSTANCE_HOST'], '127.0.0.1')
            self.assertNotIn('JWT_SECRET', service['env'])
            self.assertNotIn('CLOUD_STORAGE_SECRET_KEY', service['env'])
            requirements = existing.REPO / service['module'] / 'requirements.txt'
            self.assertEqual(service['requirements_sha256'], hashlib.sha256(requirements.read_bytes()).hexdigest())
        self.assertNotIn('CLOUD_POSTGRES_PASSWORD', chatbot['env'])
        self.assertTrue(all('GEMINI_API_KEY' not in s['env'] for s in services if s.get('runtime') != 'python'))
        for service in services:
            if service.get('runtime') != 'python':
                self.assertEqual(service['env']['EUREKA_INSTANCE_HOSTNAME'], '127.0.0.1')
                self.assertEqual(service['env']['EUREKA_INSTANCE_IP_ADDRESS'], '127.0.0.1')

    def test_python_packages_do_not_need_a_java_jar(self):
        python = [s for s in self.services() if s.get('runtime') == 'python']
        self.assertEqual(len(python), 2)
        result = io.BytesIO()
        with tarfile.open(fileobj=result, mode='w') as archive:
            package.add_prebuilt(archive, existing.REPO, python)
        result.seek(0)
        with tarfile.open(fileobj=result) as archive:
            self.assertEqual(archive.getnames(), [])

    def test_python_unit_uses_release_code_loopback_and_existing_redis_override(self):
        service = next(s for s in self.services() if s['name'] == 'chatbot-service')
        content = agent.unit(service, Path('/opt/doan/releases/fixture'))
        self.assertIn('WorkingDirectory=/opt/doan/releases/fixture/source/services/chatbot-service', content)
        self.assertIn('-m uvicorn app.asgi:app --host 127.0.0.1 --port 8097 --timeout-keep-alive 75', content)
        self.assertIn('EnvironmentFile=/opt/doan/env/native-redis.env', content)
        self.assertIn('After=network-online.target doan-kafka.service', content)
        self.assertIn('Restart=on-failure', content)
        self.assertNotIn('java ', content)

    def test_venv_is_installed_once_and_bad_requirements_never_run_pip(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            release = root / 'release'
            source = release / 'source/services/chatbot-service'
            source.mkdir(parents=True)
            requirements = source / 'requirements.txt'
            requirements.write_bytes(b'fastapi==0.165.2\n')
            digest = hashlib.sha256(requirements.read_bytes()).hexdigest()
            service = {'name': 'chatbot-service', 'module': 'services/chatbot-service',
                       'runtime': 'python', 'requirements_sha256': digest}
            calls = []
            with patch.object(agent, 'ROOT', root), patch.object(agent, 'command', side_effect=lambda args,*a,**k: calls.append(args)):
                agent.prepare_python(release, service, None)
                first = list(calls)
                agent.prepare_python(release, service, None)
                self.assertEqual(first, calls)
                self.assertEqual(len([args for args in calls if 'pip' in args]), 1)
                requirements.write_bytes(b'changed\n')
                with self.assertRaisesRegex(ValueError, 'requirements'):
                    agent.prepare_python(release, service, None)
                self.assertEqual(first, calls)

    def test_python_health_failure_rolls_back_both_new_units(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'doan'
            units = Path(directory) / 'systemd'
            caddy = Path(directory) / 'Caddyfile'
            (root / 'config').mkdir(parents=True)
            units.mkdir()
            (root / 'config/services.tsv').write_text('old-service\t8081\n')
            (units / 'doan-old-service.service').write_text('OLD UNIT')
            caddy.write_text('OLD CADDY')
            release = root / 'releases/candidate'
            (release / 'units').mkdir(parents=True)
            for name in ['recommendation-service', 'chatbot-service']:
                (release / 'units' / ('doan-' + name + '.service')).write_text('NEW PYTHON UNIT')
            topics = release / 'source/infra/no-docker/config/kafka/topics.txt'
            topics.parent.mkdir(parents=True)
            topics.write_text('post-created-events\n')
            (topics.parent / 'server.properties').write_text('log.dirs={{KAFKA_DATA_DIR}}\n')
            (root / 'config/kafka.properties').write_text('log.dirs=/opt/doan/data/kafka\n')
            services = [{'name': 'api-gateway', 'port': 18080},
                        {'name': 'recommendation-service', 'port': 8096},
                        {'name': 'chatbot-service', 'port': 8097}]
            manifest = {'backend_host': 'api.example.invalid', 'services': services,
                        'alloy_env': {'GRAFANA_ENABLED': 'false'}}
            with patch.object(agent, 'ROOT', root), patch.object(agent, 'UNITS', units), \
                 patch.object(agent, 'CADDY', caddy), patch.object(agent, 'command'), \
                 patch.object(agent, 'health', side_effect=RuntimeError('chatbot unhealthy')):
                with self.assertRaises(RuntimeError):
                    agent.promote(release, manifest, None)
            self.assertEqual((units / 'doan-old-service.service').read_text(), 'OLD UNIT')
            self.assertEqual(caddy.read_text(), 'OLD CADDY')
            self.assertFalse((units / 'doan-chatbot-service.service').exists())
            self.assertFalse((units / 'doan-recommendation-service.service').exists())


if __name__ == '__main__':
    unittest.main()
