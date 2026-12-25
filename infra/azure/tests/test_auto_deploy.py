import importlib.util
import io
import json
import tempfile
import tarfile
import unittest
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[3]


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, REPO / 'infra/azure' / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


package = load('package_backend', 'package_backend.py')
agent = load('deploy_agent', 'deploy_agent.py')


class ArchiveTests(unittest.TestCase):
    def test_digest_ignores_documentation_but_tracks_code_and_settings(self):
        def archive(java, markdown):
            result=io.BytesIO()
            with tarfile.open(fileobj=result,mode='w') as output:
                for name,data in [('services/app.java',java),('infra/readme.md',markdown)]:
                    entry=tarfile.TarInfo(name)
                    entry.size=len(data)
                    output.addfile(entry,io.BytesIO(data))
            return result.getvalue()
        original=package.backend_digest(archive(b'code',b'old docs'),{'revision':'a','env':'old'})
        self.assertEqual(original,package.backend_digest(archive(b'code',b'new docs'),{'revision':'b','env':'old'}))
        self.assertNotEqual(original,package.backend_digest(archive(b'changed',b'old docs'),{'env':'old'}))
        self.assertNotEqual(original,package.backend_digest(archive(b'code',b'old docs'),{'env':'changed'}))

    def test_rejects_path_traversal(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            archive = base / 'bad.tar'
            with tarfile.open(archive, 'w') as output:
                entry = tarfile.TarInfo('../outside')
                entry.size = 1
                output.addfile(entry, io.BytesIO(b'x'))
            with self.assertRaises(ValueError):
                agent.extract(archive, base / 'release')
            self.assertFalse((base / 'outside').exists())

    def test_rejects_symlink_to_outside(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            archive = base / 'bad.tar'
            with tarfile.open(archive, 'w') as output:
                entry = tarfile.TarInfo('escape')
                entry.type, entry.linkname = tarfile.SYMTYPE, '/etc'
                output.addfile(entry)
            with self.assertRaises(ValueError):
                agent.extract(archive, base / 'release')


class DiscoveryTests(unittest.TestCase):
    def cloud(self):
        keys = ['JAVA_OPTS','JWT_SECRET','REDIS_HOST','REDIS_PORT','REDIS_USERNAME','REDIS_PASSWORD','REDIS_SSL_ENABLED',
                'SUPABASE_JDBC_BASE','SUPABASE_DB_USER','SUPABASE_DB_PASSWORD','STORAGE_S3_ENDPOINT',
                'STORAGE_PUBLIC_ENDPOINT','STORAGE_ACCESS_KEY','STORAGE_SECRET_KEY','STORAGE_REGION','STORAGE_BUCKET']
        cloud = dict.fromkeys(keys, 'test-value')
        cloud['SUPABASE_JDBC_BASE'] = 'jdbc:postgresql://example.invalid:5432/postgres?sslmode=require'
        for name in ('CHAT','NOTIFICATION'):
            cloud['MONGODB_'+name+'_URI'] = 'mongodb://example.invalid/'+name.lower()+'_db'
        return cloud

    def test_password_reset_settings_are_forwarded_only_to_auth(self):
        cloud=self.cloud()
        settings={'SMTP_HOST':'smtp.example.test','SMTP_PASSWORD':'fixture-secret',
                  'PASSWORD_RESET_OTP_TTL':'10m','PASSWORD_RESET_MAX_ATTEMPTS':'5',
                  'PASSWORD_RESET_FROM':'reset@example.test'}
        cloud.update(settings)
        services=package.discover(REPO,cloud,'https://example.pages.dev')
        auth=next(s for s in services if s['name']=='auth-service')
        for key,value in settings.items():self.assertEqual(auth['env'].get(key),value)
        for service in services:
            if service['name']!='auth-service':self.assertNotIn('SMTP_PASSWORD',service['env'])

    def test_auth_service_omits_hikari_connection_timeout_env(self):
        services = package.discover(REPO, self.cloud(), 'https://example.pages.dev')
        auth = next(s for s in services if s['name'] == 'auth-service')
        post = next(s for s in services if s['name'] == 'post-service')
        self.assertNotIn('SPRING_DATASOURCE_HIKARI_CONNECTION_TIMEOUT', auth['env'])
        self.assertEqual(post['env'].get('SPRING_DATASOURCE_HIKARI_CONNECTION_TIMEOUT'), '15000')

    def test_current_repo_discovers_all_runnable_modules(self):
        services = package.discover(REPO, self.cloud(), 'https://example.pages.dev')
        pom=package.ET.parse(REPO/'pom.xml').getroot()
        expected=set()
        for module in pom.findall('m:modules/m:module',package.NS):
            child=package.ET.parse(REPO/module.text/'pom.xml').getroot()
            if any(node.text=='spring-boot-maven-plugin' for node in child.findall('m:build/m:plugins/m:plugin/m:artifactId',package.NS)):
                expected.add(module.text)
        self.assertEqual(expected,{service['module'] for service in services if service.get('runtime') != 'python'})
        # SE214 P0: 3 infra apps (Eureka, Config Server, Gateway) + 11 business services.
        self.assertEqual(16,len(services))
        self.assertEqual(len(services),len({service['port'] for service in services}))

    def test_new_module_is_discovered_and_duplicate_port_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            modules = [('infra/eureka-server',8761),('infra/config-server',8888),('infra/api-gateway',8080),('services/new-feature-service',8097)]
            body = ''.join('<module>'+name+'</module>' for name,_ in modules)
            (root/'pom.xml').write_text('<project xmlns="http://maven.apache.org/POM/4.0.0"><modules>'+body+'</modules></project>')
            for module,port in modules:
                path = root/module
                (path/'src/main/resources').mkdir(parents=True)
                (path/'pom.xml').write_text('<project xmlns="http://maven.apache.org/POM/4.0.0"><artifactId>'+path.name+'</artifactId><build><plugins><plugin><artifactId>spring-boot-maven-plugin</artifactId></plugin></plugins></build></project>')
                (path/'src/main/resources/application.yml').write_text('server:\n  port: '+str(port)+'\n')
            services = package.discover(root, self.cloud(), 'https://example.pages.dev')
            self.assertIn('new-feature-service', {s['name'] for s in services})
            (root/'services/new-feature-service/src/main/resources/application.yml').write_text('server:\n  port: 8888\n')
            with self.assertRaisesRegex(ValueError, 'Duplicate'):
                package.discover(root, self.cloud(), 'https://example.pages.dev')

    def test_missing_mongo_credential_blocks_package(self):
        cloud = self.cloud()
        cloud['MONGODB_CHAT_URI'] = '<db_password>'
        with self.assertRaisesRegex(ValueError, 'MONGODB_CHAT_URI'):
            package.discover(REPO, cloud, 'https://example.pages.dev')


class RollbackTests(unittest.TestCase):
    def test_health_failure_restores_previous_units_and_caddy(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)/'doan'
            units = Path(directory)/'systemd'
            caddy = Path(directory)/'Caddyfile'
            (root/'config').mkdir(parents=True)
            units.mkdir()
            (root/'config/services.tsv').write_text('old-service\t8081\n')
            (units/'doan-old-service.service').write_text('OLD UNIT')
            caddy.write_text('OLD CADDY')
            release = root/'releases'/'candidate'
            (release/'units').mkdir(parents=True)
            (release/'units/doan-api-gateway.service').write_text('NEW UNIT')
            topics = release/'source/infra/no-docker/config/kafka/topics.txt'
            topics.parent.mkdir(parents=True)
            topics.write_text('test-topic\n')
            (topics.parent/'server.properties').write_text('log.dirs={{KAFKA_DATA_DIR}}\n')
            (root/'config/kafka.properties').write_text('log.dirs=/opt/doan/data/kafka\n')
            manifest = {'backend_host':'api.example.invalid','services':[{'name':'api-gateway','port':18080}]}
            manifest['alloy_env']={'GRAFANA_ENABLED':'false'}
            calls=[]
            with patch.object(agent,'ROOT',root), patch.object(agent,'UNITS',units), patch.object(agent,'CADDY',caddy), \
                 patch.object(agent,'command',side_effect=lambda args,*a,**k: calls.append(args)), \
                 patch.object(agent,'health',side_effect=RuntimeError('unhealthy')):
                with self.assertRaises(RuntimeError):
                    agent.promote(release,manifest,None)
            self.assertEqual('OLD UNIT',(units/'doan-old-service.service').read_text())
            self.assertEqual('OLD CADDY',caddy.read_text())
            self.assertFalse((units/'doan-api-gateway.service').exists())
            self.assertIn(['systemctl','start','doan-old-service'],calls)


class NextProxyTests(unittest.TestCase):
    def test_caddy_defaults_to_404_and_opt_in_only_accepts_loopback_port(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root/'config').mkdir()
            flag = root/'config/nextjs-upstream'
            manifest = {'backend_host':'api.example.invalid','services':[{'name':'api-gateway','port':18080}]}
            with patch.object(agent, 'ROOT', root):
                default = agent.caddy_config(manifest)
                self.assertIn('reverse_proxy 127.0.0.1:18080', default)
                self.assertIn('respond 404', default)
                for value in ['127.0.0.1:3000', 'localhost:3333']:
                    flag.write_text(value + '\n')
                    enabled = agent.caddy_config(manifest)
                    self.assertIn('reverse_proxy ' + value, enabled)
                    self.assertNotIn('respond 404', enabled)
                    self.assertLess(enabled.index('handle @api'), enabled.index('reverse_proxy ' + value))
                for value in ['', '0.0.0.0:3000', 'example.com:3000', 'localhost:80', 'localhost:65536',
                              'http://127.0.0.1:3000', '127.0.0.1:3000\nrespond 200', 'localhost:3000/path']:
                    with self.subTest(value=value):
                        flag.write_text(value)
                        with self.assertRaisesRegex(ValueError, 'nextjs-upstream'):
                            agent.caddy_config(manifest)
                        with self.assertRaisesRegex(ValueError, 'nextjs-upstream'):
                            agent.promote(root/'not-created', manifest, None)

    def test_caddy_local_s3_root_emits_public_and_private_media_guards(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'config').mkdir()
            (root / 'config/nextjs-upstream').write_text('127.0.0.1:3000\n')
            s3_flag = root / 'config/local-s3-root'
            s3_flag.write_text('/opt/doan/data/s3\n')
            manifest = {'backend_host': 'se214-r11-social.centralindia.cloudapp.azure.com',
                        'services': [{'name': 'api-gateway', 'port': 18080}]}
            with patch.object(agent, 'ROOT', root):
                rendered = agent.caddy_config(manifest)
                self.assertIn('@public_media path /social-media/*', rendered)
                self.assertIn('root * /opt/doan/data/s3', rendered)
                self.assertIn('@private_media path /post-private/*', rendered)
                self.assertIn('respond 403', rendered)
                self.assertIn('reverse_proxy 127.0.0.1:3000 {', rendered)
                frontend_block = rendered.split('reverse_proxy 127.0.0.1:3000 {', 1)[1]
                self.assertIn('header_up X-Real-IP {http.request.remote.host}', frontend_block)
                self.assertIn('header_up -Forwarded', frontend_block)
                for bad in ['/etc/passwd', '/opt/doan/data/../etc', '/opt/doan/data/s3\nrespond 200']:
                    with self.subTest(bad=bad):
                        s3_flag.write_text(bad)
                        with self.assertRaisesRegex(ValueError, 'local-s3-root'):
                            agent.caddy_config(manifest)

    def test_apply_local_stores_overrides_all_in_one_endpoints_and_preserves_schemas(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'config').mkdir()
            stores_file = root / 'config/local-stores.json'
            stores_file.write_text(json.dumps({
                'backend_host': 'se214-r11-social.centralindia.cloudapp.azure.com',
                'cors_allowed_origins': 'https://se214-r11-social.centralindia.cloudapp.azure.com',
                'postgres': {
                    'jdbc_base': 'jdbc:postgresql://127.0.0.1:5432/postgres?sslmode=disable',
                    'username': 'postgres',
                    'password': 'local-fixture-password',
                },
                'mongo': {
                    'chat-service': 'mongodb://127.0.0.1:27017/chat_db',
                },
                'redis': {
                    'CLOUD_REDIS_HOST': '127.0.0.1',
                    'CLOUD_REDIS_PORT': '6379',
                    'CLOUD_REDIS_SSL_ENABLED': 'false',
                },
                'storage': {
                    'CLOUD_STORAGE_S3_ENDPOINT': 'http://127.0.0.1:9000',
                    'CLOUD_STORAGE_PUBLIC_ENDPOINT': 'https://se214-r11-social.centralindia.cloudapp.azure.com',
                },
            }))
            stores_file.chmod(0o600)
            manifest = {
                'backend_host': 'old.invalid',
                'database_admin': {'url': 'jdbc:postgresql://old/postgres', 'user': 'old', 'password': 'old'},
                'services': [
                    {'name': 'post-service', 'schema': 'sma_post', 'env': {
                        'CLOUD_POSTGRES_JDBC_URL': 'jdbc:postgresql://old/postgres?currentSchema=sma_post',
                        'CLOUD_POSTGRES_USERNAME': 'old', 'CLOUD_POSTGRES_PASSWORD': 'old',
                        'CLOUD_REDIS_HOST': 'old-redis', 'CORS_ALLOWED_ORIGINS': 'https://old.workers.dev',
                    }},
                    {'name': 'chat-service', 'schema': None, 'env': {
                        'CLOUD_MONGODB_URI': 'mongodb://old/chat_db',
                        'CORS_ALLOWED_ORIGINS': 'https://old.workers.dev',
                    }},
                    {'name': 'media-service', 'schema': 'sma_media', 'env': {
                        'CLOUD_STORAGE_S3_ENDPOINT': 'https://old-s3',
                        'CLOUD_STORAGE_PUBLIC_ENDPOINT': 'https://old-s3',
                    }},
                ],
            }
            with patch.object(agent, 'ROOT', root):
                agent.apply_local_stores(manifest)
            self.assertEqual(manifest['backend_host'], 'se214-r11-social.centralindia.cloudapp.azure.com')
            self.assertEqual(manifest['database_admin']['url'], 'jdbc:postgresql://127.0.0.1:5432/postgres?sslmode=disable')
            post_env = manifest['services'][0]['env']
            self.assertIn('127.0.0.1:5432/postgres', post_env['CLOUD_POSTGRES_JDBC_URL'])
            self.assertIn('currentSchema=sma_post', post_env['CLOUD_POSTGRES_JDBC_URL'])
            self.assertEqual(post_env['CLOUD_REDIS_HOST'], '127.0.0.1')
            self.assertEqual(post_env['CORS_ALLOWED_ORIGINS'], 'https://se214-r11-social.centralindia.cloudapp.azure.com')
            self.assertEqual(manifest['services'][1]['env']['CLOUD_MONGODB_URI'], 'mongodb://127.0.0.1:27017/chat_db')
            self.assertEqual(manifest['services'][2]['env']['CLOUD_STORAGE_S3_ENDPOINT'], 'http://127.0.0.1:9000')

    def test_frontend_archive_is_deterministic_and_excludes_next_cache(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fe = root / 'frontend-web'
            (fe / '.next/static').mkdir(parents=True)
            (fe / '.next/cache/webpack').mkdir(parents=True)
            (fe / 'public').mkdir(parents=True)
            (root / 'infra/no-docker/nextjs').mkdir(parents=True)
            (fe / '.next/BUILD_ID').write_text('build-123\n', encoding='utf-8')
            (fe / '.next/static/app.js').write_text('console.log(1)\n', encoding='utf-8')
            (fe / '.next/cache/webpack/huge.pack').write_bytes(b'cache-data')
            (fe / '.next/trace').write_text('trace-timestamp', encoding='utf-8')
            (fe / 'public/icon.svg').write_text('<svg/>', encoding='utf-8')
            (fe / 'package.json').write_text('{"name":"ui"}', encoding='utf-8')
            (fe / 'package-lock.json').write_text('{"lockfileVersion":3}', encoding='utf-8')
            (fe / 'next.config.ts').write_text('export default {};', encoding='utf-8')
            (root / 'infra/no-docker/nextjs/run.mjs').write_text('// runner', encoding='utf-8')
            first, meta1 = package.build_frontend_archive(root, 'frontend-web', source_digest='abc123')
            second, meta2 = package.build_frontend_archive(root, 'frontend-web', source_digest='abc123')
            self.assertEqual(first, second)
            self.assertEqual(meta1, meta2)
            self.assertEqual(meta1['source_digest'], 'abc123')
            self.assertNotIn('build_id', meta1)
            with tarfile.open(fileobj=io.BytesIO(first)) as archive:
                names = archive.getnames()
            self.assertIn('frontend-web/.next/BUILD_ID', names)
            self.assertIn('infra/no-docker/nextjs/run.mjs', names)
            self.assertFalse(any('.next/cache/' in name or name.endswith('.next/trace') for name in names))

    def test_frontend_source_digest_ignores_docs_and_tracks_source_and_public_env(self):
        def fe_archive(app_code, readme_text):
            buf = io.BytesIO()
            with tarfile.open(fileobj=buf, mode='w') as arc:
                for name, data in [('frontend-web/src/app/page.tsx', app_code), ('frontend-web/README.md', readme_text), ('infra/no-docker/nextjs/run.mjs', b'runner')]:
                    info = tarfile.TarInfo(name)
                    info.size = len(data)
                    arc.addfile(info, io.BytesIO(data))
            return buf.getvalue()

        base_env = {'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY': '', 'GATEWAY_UPSTREAM': 'http://127.0.0.1:18080', 'UNRELATED_CI_VAR': 'run-1'}
        d1 = package.frontend_source_digest(fe_archive(b'page-v1', b'old docs'), base_env)
        d2 = package.frontend_source_digest(fe_archive(b'page-v1', b'updated docs'), dict(base_env, UNRELATED_CI_VAR='run-2'))
        d3 = package.frontend_source_digest(fe_archive(b'page-v2', b'old docs'), base_env)
        d4 = package.frontend_source_digest(fe_archive(b'page-v1', b'old docs'), dict(base_env, NEXT_PUBLIC_GOOGLE_MAPS_API_KEY='key-1'))
        self.assertEqual(d1, d2)
        self.assertNotEqual(d1, d3)
        self.assertNotEqual(d1, d4)

    def test_local_stores_rejects_group_or_world_accessible_permissions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'config').mkdir()
            stores = root / 'config/local-stores.json'
            stores.write_text('{"backend_host":"se214-r11-social.centralindia.cloudapp.azure.com"}')
            fake_stat = type('FakeStat', (), {'st_mode': 0o100644})()
            with patch.object(agent, 'ROOT', root), patch.object(agent.os, 'name', 'posix'), \
                 patch.object(Path, 'stat', return_value=fake_stat):
                with self.assertRaisesRegex(ValueError, '0600'):
                    agent.apply_local_stores({'backend_host': 'old.invalid', 'services': []})

    def test_frontend_health_failure_rolls_back_nextjs_unit(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'doan'
            units = Path(directory) / 'systemd'
            caddy = Path(directory) / 'Caddyfile'
            (root / 'config').mkdir(parents=True)
            units.mkdir()
            (root / 'config/services.tsv').write_text('api-gateway\t18080\n')
            (root / 'config/nextjs-upstream').write_text('127.0.0.1:3000\n')
            (units / 'doan-api-gateway.service').write_text('OLD GW UNIT')
            (units / 'doan-nextjs.service').write_text('OLD NEXT UNIT')
            caddy.write_text('OLD CADDY')
            release = root / 'releases/candidate'
            (release / 'units').mkdir(parents=True)
            (release / 'units/doan-api-gateway.service').write_text('NEW GW UNIT')
            (release / 'units/doan-nextjs.service').write_text('NEW NEXT UNIT')
            topics = release / 'source/infra/no-docker/config/kafka/topics.txt'
            topics.parent.mkdir(parents=True)
            topics.write_text('post-created-events\n')
            (topics.parent / 'server.properties').write_text('log.dirs={{KAFKA_DATA_DIR}}\n')
            (root / 'config/kafka.properties').write_text('log.dirs=/opt/doan/data/kafka\n')
            manifest = {'backend_host': 'se214-r11-social.centralindia.cloudapp.azure.com',
                        'services': [{'name': 'api-gateway', 'port': 18080}],
                        'alloy_env': {'GRAFANA_ENABLED': 'false'}}
            calls = []
            with patch.object(agent, 'ROOT', root), patch.object(agent, 'UNITS', units), \
                 patch.object(agent, 'CADDY', caddy), patch.object(agent, 'health'), \
                 patch.object(agent, 'command', side_effect=lambda args, *a, **k: calls.append(args)), \
                 patch.object(agent, 'frontend_health', side_effect=RuntimeError('nextjs down')):
                with self.assertRaises(RuntimeError):
                    agent.promote(release, manifest, None)
            self.assertEqual((units / 'doan-nextjs.service').read_text(), 'OLD NEXT UNIT')
            self.assertEqual((units / 'doan-api-gateway.service').read_text(), 'OLD GW UNIT')
            self.assertEqual(caddy.read_text(), 'OLD CADDY')
            self.assertIn(['systemctl', 'enable', 'doan-nextjs.service'], calls)
            self.assertIn(['systemctl', 'stop', 'doan-nextjs.service'], calls)
            # Restart must run twice: once during promote and once during rollback to restore OLD NEXT UNIT.
            self.assertEqual(calls.count(['systemctl', 'restart', 'doan-nextjs.service']), 2)

    def test_first_time_frontend_deploy_failure_stops_disables_and_removes_unit(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'doan'
            units = Path(directory) / 'systemd'
            caddy = Path(directory) / 'Caddyfile'
            (root / 'config').mkdir(parents=True)
            units.mkdir()
            (root / 'config/services.tsv').write_text('api-gateway\t18080\n')
            (root / 'config/nextjs-upstream').write_text('127.0.0.1:3000\n')
            (units / 'doan-api-gateway.service').write_text('OLD GW UNIT')
            caddy.write_text('OLD CADDY')
            release = root / 'releases/candidate'
            (release / 'units').mkdir(parents=True)
            (release / 'units/doan-api-gateway.service').write_text('NEW GW UNIT')
            (release / 'units/doan-nextjs.service').write_text('NEW NEXT UNIT')
            topics = release / 'source/infra/no-docker/config/kafka/topics.txt'
            topics.parent.mkdir(parents=True)
            topics.write_text('post-created-events\n')
            (topics.parent / 'server.properties').write_text('log.dirs={{KAFKA_DATA_DIR}}\n')
            (root / 'config/kafka.properties').write_text('log.dirs=/opt/doan/data/kafka\n')
            manifest = {'backend_host': 'se214-r11-social.centralindia.cloudapp.azure.com',
                        'services': [{'name': 'api-gateway', 'port': 18080}],
                        'alloy_env': {'GRAFANA_ENABLED': 'false'}}
            calls = []
            with patch.object(agent, 'ROOT', root), patch.object(agent, 'UNITS', units), \
                 patch.object(agent, 'CADDY', caddy), patch.object(agent, 'health'), \
                 patch.object(agent, 'command', side_effect=lambda args, *a, **k: calls.append(args)), \
                 patch.object(agent, 'frontend_health', side_effect=RuntimeError('first boot failed')):
                with self.assertRaises(RuntimeError):
                    agent.promote(release, manifest, None)
            self.assertFalse((units / 'doan-nextjs.service').exists())
            self.assertIn(['systemctl', 'stop', 'doan-nextjs.service'], calls)
            self.assertIn(['systemctl', 'disable', 'doan-nextjs.service'], calls)
            self.assertEqual(calls.count(['systemctl', 'restart', 'doan-nextjs.service']), 1)


if __name__ == '__main__':
    unittest.main()
