"""Native VM release updater. Uses VM identity; never starts/deallocates the VM."""
try:
    import fcntl
except ImportError:  # Allows filesystem/rollback tests on Windows.
    fcntl = None
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path('/opt/doan')
AGENT = ROOT / 'deploy-agent'
STATE = Path('/var/lib/doan-deploy/state.json')
CONFIG = AGENT / 'config.json'
UNITS = Path('/etc/systemd/system')
CADDY = Path('/etc/caddy/Caddyfile')


def command(args, log=None, env=None):
    with open(log, 'ab') if log else open(os.devnull, 'wb') as output:
        subprocess.run(args, check=True, stdout=output, stderr=output, env=env)


def atomic(path, data, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.new')
    temporary.write_bytes(data)
    temporary.chmod(mode)
    os.replace(temporary, path)


def read_state():
    return json.loads(STATE.read_text()) if STATE.exists() else {}


def storage_get(config, blob):
    resource = urllib.parse.quote('https://storage.azure.com/', safe='')
    request = urllib.request.Request(
        'http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=' + resource,
        headers={'Metadata': 'true'})
    with urllib.request.urlopen(request, timeout=15) as response:
        token = json.load(response)['access_token']
    url = 'https://' + config['account'] + '.blob.core.windows.net/' + config['container'] + '/' + blob
    request = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + token, 'x-ms-version': '2023-11-03'})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def extract(archive, destination):
    destination.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive) as source:
        for member in source.getmembers():
            target = (destination / member.name).resolve()
            if not target.is_relative_to(destination.resolve()) or member.issym() or member.islnk() or member.isdev():
                raise ValueError('Unsafe archive entry')
        source.extractall(destination, filter='data')


def environment_file(path, values):
    lines = []
    for key, value in sorted(values.items()):
        if not re.fullmatch(r'[A-Z][A-Z0-9_]*', key) or '\n' in str(value) or '\r' in str(value):
            raise ValueError('Invalid environment entry')
        escaped = str(value).replace('\\', '\\\\').replace('"', '\\"')
        lines.append(f'{key}="{escaped}"')
    atomic(path, ('\n'.join(lines) + '\n').encode())


# Uvicorn drops idle connections after 5 s by default. The gateway reuses pooled connections and does not retry POST,
# so a request sent at that moment failed with 500 (#242). Keep idle connections well past that.
PYTHON_KEEP_ALIVE_SECONDS = 75


def unit(service, release):
    name, port = service['name'], service['port']
    python = service.get('runtime') == 'python'
    directory = (release / 'source' / service['module'] if python else ROOT).as_posix()
    executable = ((python_environment(service) / 'bin/python').as_posix()
                  + f' -m uvicorn app.asgi:app --host 127.0.0.1 --port {port}'
                  + f' --timeout-keep-alive {PYTHON_KEEP_ALIVE_SECONDS}') if python else (
                      f'/usr/bin/java $JAVA_OPTS -jar {release}/apps/{name}.jar')
    redis = 'EnvironmentFile=/opt/doan/env/native-redis.env' if python else (
        'EnvironmentFile=-/opt/doan/env/native-redis.env')
    return f'''[Unit]
Description=DoAn {name}
After=network-online.target doan-kafka.service
Wants=network-online.target
StartLimitIntervalSec=900
StartLimitBurst=3
[Service]
User=doan
Group=doan
WorkingDirectory={directory}
EnvironmentFile={release}/env/{name}.env
{redis}
ExecStart={executable}
ExecStartPost=/opt/doan/deploy-agent/wait-health.sh {port} 300
Restart=on-failure
RestartSec=60
TimeoutStartSec=360
StandardOutput=append:/opt/doan/logs/{name}.out.log
StandardError=append:/opt/doan/logs/{name}.err.log
NoNewPrivileges=true
PrivateTmp=true
'''


def python_environment(service):
    name, digest = service['name'], service['requirements_sha256']
    if not re.fullmatch(r'[a-z][a-z0-9-]{1,63}', name) or not re.fullmatch(r'[0-9a-f]{64}', digest):
        raise ValueError('Invalid Python environment name or requirements hash')
    return ROOT / 'python-venvs' / name / digest


def prepare_python(release, service, log):
    requirements = release / 'source' / service['module'] / 'requirements.txt'
    if hashlib.sha256(requirements.read_bytes()).hexdigest() != service['requirements_sha256']:
        raise ValueError('Python requirements checksum mismatch')
    environment = python_environment(service)
    ready = environment / '.ready'
    if ready.is_file():
        return
    # An interrupted install is never reused. This path is confined to our managed venv cache.
    if not environment.resolve().is_relative_to((ROOT / 'python-venvs').resolve()):
        raise ValueError('Python environment outside managed cache')
    if environment.exists():
        shutil.rmtree(environment)
    environment.parent.mkdir(parents=True, exist_ok=True)
    command(['/usr/bin/python3.12', '-m', 'venv', str(environment)], log)
    command([str(environment / 'bin/python'), '-m', 'pip', 'install', '--disable-pip-version-check',
             '--no-cache-dir', '--only-binary=:all:', '-r', str(requirements)], log)
    atomic(ready, service['requirements_sha256'].encode())


def active_names():
    current = ROOT / 'config/services.tsv'
    return [line.split('\t')[0] for line in current.read_text().splitlines() if line.strip()] if current.exists() else []


def health(services):
    for service in services:
        request = urllib.request.Request(f"http://127.0.0.1:{service['port']}/actuator/health")
        with urllib.request.urlopen(request, timeout=10) as response:
            if json.load(response).get('status') != 'UP':
                raise RuntimeError('Service health failed: ' + service['name'])


def validate_manifest(manifest):
    names, ports = set(), set()
    for service in manifest['services']:
        name, port = service['name'], service['port']
        if not re.fullmatch(r'[a-z][a-z0-9-]{1,63}', name) or name in {'start','auto-update','kafka','alloy','cloud-check','deploy-agent'}:
            raise ValueError('Invalid service name')
        if type(port) is not int or not 1024 <= port <= 65535 or name in names or port in ports:
            raise ValueError('Duplicate or invalid service port/name')
        names.add(name)
        ports.add(port)
        if not re.fullmatch(r'(services|infra)/[a-z0-9-]+', service['module']):
            raise ValueError('Invalid service module')
        if service.get('runtime', 'java') not in {'java', 'python'}:
            raise ValueError('Unsupported service runtime')
        if service.get('runtime') == 'python':
            python_environment(service)
    if not {'eureka-server','config-server','api-gateway'}.issubset(names):
        raise ValueError('Missing infrastructure')
    if not re.fullmatch(r'[a-z0-9.-]+', manifest['backend_host']):
        raise ValueError('Invalid backend hostname')


def jdbc_with_schema(base, schema):
    parts = urllib.parse.urlsplit(base.removeprefix('jdbc:'))
    query = dict(urllib.parse.parse_qsl(parts.query))
    if schema:
        query['currentSchema'] = schema
    return 'jdbc:' + urllib.parse.urlunsplit(parts._replace(query=urllib.parse.urlencode(query)))


def apply_local_stores(manifest):
    """Apply private VM-local store overrides (/opt/doan/config/local-stores.json) for all-in-one Azure VM."""
    override_path = ROOT / 'config/local-stores.json'
    if not override_path.is_file():
        return manifest
    if os.name != 'nt' and (override_path.stat().st_mode & 0o077) != 0:
        raise ValueError('local-stores.json must have 0600 permissions (no group or world access)')
    cfg = json.loads(override_path.read_text(encoding='utf-8'))
    if cfg.get('backend_host'):
        host = str(cfg['backend_host']).strip()
        if not re.fullmatch(r'[a-z0-9.-]+', host):
            raise ValueError('Invalid local-stores backend_host')
        manifest['backend_host'] = host
    pg = cfg.get('postgres') or {}
    if pg.get('jdbc_base'):
        jdbc_base = str(pg['jdbc_base']).strip()
        pg_user = str(pg.get('username', 'postgres')).strip()
        pg_pass = str(pg.get('password', ''))
        manifest['database_admin'] = {'url': jdbc_base, 'user': pg_user, 'password': pg_pass}
    mongo = cfg.get('mongo') or {}
    redis = cfg.get('redis') or {}
    storage = cfg.get('storage') or {}
    cors = cfg.get('cors_allowed_origins')
    for service in manifest.get('services', []):
        env = service.get('env')
        if not isinstance(env, dict):
            continue
        if pg.get('jdbc_base') and 'CLOUD_POSTGRES_JDBC_URL' in env:
            env['CLOUD_POSTGRES_JDBC_URL'] = jdbc_with_schema(str(pg['jdbc_base']).strip(), service.get('schema'))
            env['CLOUD_POSTGRES_USERNAME'] = str(pg.get('username', 'postgres')).strip()
            env['CLOUD_POSTGRES_PASSWORD'] = str(pg.get('password', ''))
        if service.get('name') in mongo and mongo[service['name']]:
            env['CLOUD_MONGODB_URI'] = str(mongo[service['name']]).strip()
        if redis and 'CLOUD_REDIS_HOST' in env:
            for k, v in redis.items():
                if re.fullmatch(r'CLOUD_REDIS_[A-Z0-9_]+', str(k)):
                    env[str(k)] = str(v)
        if storage and service.get('name') == 'media-service':
            for k, v in storage.items():
                if re.fullmatch(r'CLOUD_STORAGE_[A-Z0-9_]+', str(k)):
                    env[str(k)] = str(v)
        if cors and 'CORS_ALLOWED_ORIGINS' in env:
            env['CORS_ALLOWED_ORIGINS'] = str(cors).strip()
    return manifest


def parse_nextjs_upstream():
    flag = ROOT / 'config/nextjs-upstream'
    if not flag.exists():
        return None
    upstream = flag.read_text().strip()
    match = re.fullmatch(r'(127\.0\.0\.1|localhost):([0-9]{1,5})', upstream)
    if not match or not 1024 <= int(match[2]) <= 65535:
        raise ValueError('Invalid nextjs-upstream: expected 127.0.0.1:PORT or localhost:PORT (1024-65535)')
    return upstream, int(match[2])


def frontend_unit(release, port, gateway_port):
    ui_root = (release / 'ui').as_posix()
    return f'''[Unit]
Description=DoAn Next.js Frontend
After=network-online.target doan-api-gateway.service
Wants=network-online.target

[Service]
Type=simple
User=doan
Group=doan
WorkingDirectory={ui_root}/frontend-web
Environment=NODE_ENV=production
Environment=PORT={port}
Environment=GATEWAY_UPSTREAM=http://127.0.0.1:{gateway_port}
Environment=NEXT_PUBLIC_API_BASE_URL=
Environment=NEXT_PUBLIC_WS_BASE_URL=
ExecStart=/usr/bin/node {ui_root}/infra/no-docker/nextjs/run.mjs start
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
'''


def prepare_frontend(release, manifest, log):
    meta = manifest.get('frontend')
    upstream = parse_nextjs_upstream()
    if not meta or not upstream:
        return
    archive_name = meta.get('archive', 'frontend.tar')
    lock_digest = meta.get('lock_sha256', '')
    if archive_name != 'frontend.tar' or not re.fullmatch(r'[0-9a-f]{64}', lock_digest):
        raise ValueError('Invalid frontend release metadata')
    ui_dir = release / 'ui'
    extract(release / archive_name, ui_dir)
    fe_dir = ui_dir / 'frontend-web'
    lock_file = fe_dir / 'package-lock.json'
    if not lock_file.is_file() or hashlib.sha256(lock_file.read_bytes()).hexdigest() != lock_digest:
        raise ValueError('Frontend package-lock checksum mismatch')
    node_cache = ROOT / 'node-envs' / lock_digest
    if not node_cache.resolve().is_relative_to((ROOT / 'node-envs').resolve()):
        raise ValueError('Node environment outside managed cache')
    ready = node_cache / '.ready'
    if not ready.is_file():
        if node_cache.exists():
            shutil.rmtree(node_cache)
        node_cache.mkdir(parents=True, exist_ok=True)
        shutil.copy2(fe_dir / 'package.json', node_cache / 'package.json')
        shutil.copy2(lock_file, node_cache / 'package-lock.json')
        command(['chown', '-R', 'doan:doan', str(node_cache)], log)
        npm_env = dict(os.environ, HOME=str(ROOT), npm_config_cache=str(ROOT / '.npm'))
        command(['runuser', '-u', 'doan', '--', 'npm', 'ci', '--omit=dev', '--no-audit', '--no-fund', '--prefix', str(node_cache)], log, npm_env)
        atomic(ready, lock_digest.encode())
    nm_link = fe_dir / 'node_modules'
    if nm_link.exists() or nm_link.is_symlink():
        if nm_link.is_dir() and not nm_link.is_symlink():
            shutil.rmtree(nm_link)
        else:
            nm_link.unlink()
    os.symlink(node_cache / 'node_modules', nm_link)
    command(['chown', '-R', 'doan:doan', str(ui_dir)], log)
    gateway_port = next(s['port'] for s in manifest['services'] if s['name'] == 'api-gateway')
    _, fe_port = upstream
    atomic(release / 'units/doan-nextjs.service', frontend_unit(release, fe_port, gateway_port).encode(), 0o644)


def frontend_health(port, timeout_seconds=30):
    deadline = time.time() + timeout_seconds
    last_error = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=5) as response:
                if response.status == 200:
                    return
        except Exception as err:
            last_error = err
            time.sleep(1)
    raise RuntimeError(f'Frontend health failed on 127.0.0.1:{port}: {last_error}')


def prepare(release, manifest, log):
    if manifest.get('format') not in {'prebuilt-jars-v1', 'prebuilt-services-v2'}:
        raise ValueError('CI-built prebuilt JAR release required; upgrade the publisher')
    apply_local_stores(manifest)
    source = release / 'source'
    extract(release / 'source.tar', source)
    validate_manifest(manifest)
    command(['chown', '-R', 'doan:doan', str(source)])
    ports = {s['name']: s['port'] for s in manifest['services']}
    for service in manifest['services']:
        name = service['name']
        if service.get('runtime') == 'python':
            prepare_python(release, service, log)
        elif not (release / 'apps' / (name + '.jar')).is_file():
            raise RuntimeError('Missing executable JAR: ' + name)
        values = dict(service['env'])
        values['EUREKA_URI'] = f"http://127.0.0.1:{ports['eureka-server']}/eureka/"
        values['CONFIG_SERVER_URI'] = f"http://127.0.0.1:{ports['config-server']}"
        values['CONFIG_REPO_PATH'] = str(source / 'config-repo')
        environment_file(release / 'env' / (name + '.env'), values)
        command(['chown', 'root:doan', str(release / 'env' / (name + '.env'))])
        (release / 'env' / (name + '.env')).chmod(0o640)
        atomic(release / 'units' / ('doan-' + name + '.service'), unit(service, release).encode(), 0o644)
    command(['chown', 'root:doan', str(release / 'env')])
    (release / 'env').chmod(0o750)
    # Create missing schemas and apply explicitly committed SQL migrations.
    admin = manifest['database_admin']
    pg_env = dict(os.environ, PGUSER=admin['user'], PGPASSWORD=admin['password'], PGCONNECT_TIMEOUT='15')
    url = admin['url'].removeprefix('jdbc:')
    schemas = sorted({s['schema'] for s in manifest['services'] if s.get('schema')})
    history = STATE.parent / 'migrations'
    history.mkdir(parents=True, exist_ok=True)
    initializer = source / 'infra/no-docker/config/supabase/init-schemas.sql'
    initializer_hash = hashlib.sha256(initializer.read_bytes()).hexdigest()
    initializer_marker = history / 'schema-initializer.sha256'
    if not initializer_marker.exists() or initializer_marker.read_text().strip() != initializer_hash:
        command(['runuser', '-u', 'doan', '--', 'psql', '-X', '--dbname', url, '-v', 'ON_ERROR_STOP=1', '-f', str(initializer)], log, pg_env)
        atomic(initializer_marker, initializer_hash.encode())
    for schema in schemas:
        if not re.fullmatch(r'[a-z][a-z0-9_]{1,62}', schema):
            raise ValueError('Invalid schema')
        command(['runuser', '-u', 'doan', '--', 'psql', '-X', '--dbname', url, '-v', 'ON_ERROR_STOP=1', '-c', f'CREATE SCHEMA IF NOT EXISTS "{schema}"'], log, pg_env)
        for service in manifest['services']:
            if service.get('schema') == schema:
                role = service['env']['CLOUD_POSTGRES_USERNAME'].split('.', 1)[0]
                if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_-]{0,62}', role):
                    raise ValueError('Invalid database role name')
                command(['runuser', '-u', 'doan', '--', 'psql', '-X', '--dbname', url, '-v', 'ON_ERROR_STOP=1', '-c', f'GRANT USAGE, CREATE ON SCHEMA "{schema}" TO "{role}"'], log, pg_env)
    migrations = source / 'infra/azure/migrations'
    for migration in sorted(migrations.glob('*.sql')):
        checksum = hashlib.sha256(migration.read_bytes()).hexdigest()
        marker = history / migration.name
        if marker.exists():
            if marker.read_text().strip() != checksum:
                raise ValueError('Applied migration changed: ' + migration.name)
            continue
        command(['runuser', '-u', 'doan', '--', 'psql', '-X', '--dbname', url, '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', str(migration)], log, pg_env)
        atomic(marker, checksum.encode())
    prepare_frontend(release, manifest, log)


def caddy_config(manifest):
    gateway = next(s['port'] for s in manifest['services'] if s['name'] == 'api-gateway')
    upstream = parse_nextjs_upstream()
    frontend = (
        f'''reverse_proxy {upstream[0]} {{
      header_up X-Forwarded-For {{http.request.remote.host}}
      header_up X-Real-IP {{http.request.remote.host}}
      header_up -Forwarded
    }}'''
        if upstream
        else 'respond 404'
    )
    media_blocks = ''
    s3_flag = ROOT / 'config/local-s3-root'
    if s3_flag.exists():
        s3_root = s3_flag.read_text().strip()
        if not re.fullmatch(r'/opt/doan/data/[A-Za-z0-9._-]+', s3_root) or '..' in s3_root:
            raise ValueError('Invalid local-s3-root: expected /opt/doan/data/<name>')
        media_blocks = f'''  @public_media path /social-media/*
  handle @public_media {{
    root * {s3_root}
    file_server
  }}
  @private_media path /post-private/*
  handle @private_media {{
    respond 403
  }}
'''
    return f'''{manifest['backend_host']} {{
  @api path /api/* /ws /ws/* /ws-notifications /ws-notifications/*
  handle @api {{
    reverse_proxy 127.0.0.1:{gateway} {{
      header_up X-Forwarded-For {{http.request.remote.host}}
      header_up X-Real-IP {{http.request.remote.host}}
      header_up -Forwarded
    }}
  }}
{media_blocks}  handle {{
    {frontend}
  }}
}}
'''


def promote(release, manifest, log):
    caddy = caddy_config(manifest)  # Validate opt-in before stopping any service.
    services = manifest['services']
    names = [s['name'] for s in services]
    previous = active_names()
    backup = release / 'rollback'
    backup.mkdir(exist_ok=True)
    for name in previous:
        existing = UNITS / ('doan-' + name + '.service')
        if existing.exists():
            shutil.copy2(existing, backup / existing.name)
    has_frontend_unit = (release / 'units/doan-nextjs.service').is_file()
    existing_frontend = UNITS / 'doan-nextjs.service'
    if has_frontend_unit and existing_frontend.exists():
        shutil.copy2(existing_frontend, backup / existing_frontend.name)
    for target in (ROOT / 'config/services.tsv', CADDY):
        shutil.copy2(target, backup / target.name)
    config_files = [ROOT/'env/alloy.env', ROOT/'config/config.alloy', ROOT/'config/kafka.properties']
    for index, target in enumerate(config_files):
        if target.exists():
            shutil.copy2(target, backup / ('config-' + str(index)))
    stopped = False
    try:
        command(['systemctl', 'stop'] + ['doan-' + n for n in previous], log)
        stopped = True
        for file in (release / 'units').glob('*.service'):
            shutil.copy2(file, UNITS / file.name)
        gateway = next(s['port'] for s in services if s['name'] == 'api-gateway')
        atomic(CADDY, caddy.encode(), 0o644)
        command(['caddy', 'validate', '--config', str(CADDY), '--adapter', 'caddyfile'], log)
        command(['systemctl', 'daemon-reload'], log)
        native_config = release / 'source/infra/no-docker/config'
        kafka = (native_config/'kafka/server.properties').read_text().replace('{{KAFKA_DATA_DIR}}','/opt/doan/data/kafka')
        changed_kafka = (ROOT/'config/kafka.properties').read_text() != kafka
        atomic(ROOT/'config/kafka.properties', kafka.encode(), 0o644)
        command(['systemctl', 'restart' if changed_kafka else 'start', 'doan-kafka'], log)
        alloy = manifest.get('alloy_env', {})
        if str(alloy.get('GRAFANA_ENABLED','true')).lower() == 'true':
            values = {key:value for key,value in alloy.items() if key != 'GRAFANA_ENABLED'}
            values.update(SMA_GATEWAY_ADDRESS=f'127.0.0.1:{gateway}',SMA_LOG_DIR='/opt/doan/logs')
            environment_file(ROOT/'env/alloy.env', values)
            command(['chown','root:doan',str(ROOT/'env/alloy.env')])
            (ROOT/'env/alloy.env').chmod(0o640)
            shutil.copy2(native_config/'alloy/config.alloy', ROOT/'config/config.alloy')
            command(['systemctl','restart','doan-alloy'], log)
        else:
            command(['systemctl','stop','doan-alloy'], log)
        for topic in (release / 'source/infra/no-docker/config/kafka/topics.txt').read_text().splitlines():
            if topic.strip():
                command(['/opt/doan/kafka/bin/kafka-topics.sh', '--bootstrap-server', '127.0.0.1:9092', '--create', '--if-not-exists', '--topic', topic.strip(), '--partitions', '1', '--replication-factor', '1'], log)
        for name in names:
            command(['systemctl', 'start', 'doan-' + name], log)
        health(services)
        if has_frontend_unit:
            command(['systemctl', 'enable', 'doan-nextjs.service'], log)
            command(['systemctl', 'restart', 'doan-nextjs.service'], log)
            upstream = parse_nextjs_upstream()
            if upstream:
                frontend_health(upstream[1])
        command(['systemctl', 'reload-or-restart', 'caddy'], log)
        atomic(ROOT / 'config/services.tsv', ''.join(f"{s['name']}\t{s['port']}\n" for s in services).encode(), 0o644)
        for name in set(previous) - set(names):
            (UNITS / ('doan-' + name + '.service')).unlink(missing_ok=True)
        command(['systemctl', 'daemon-reload'], log)
    except Exception:
        if stopped:
            try:
                command(['systemctl', 'stop'] + ['doan-' + n for n in names], log)
            except subprocess.CalledProcessError:
                pass  # Restore previous units even when a new unit failed to load.
            if has_frontend_unit:
                try:
                    command(['systemctl', 'stop', 'doan-nextjs.service'], log)
                except subprocess.CalledProcessError:
                    pass
            for name in set(names) - set(previous):
                (UNITS / ('doan-' + name + '.service')).unlink(missing_ok=True)
            if has_frontend_unit and not (backup / 'doan-nextjs.service').exists():
                try:
                    command(['systemctl', 'disable', 'doan-nextjs.service'], log)
                except subprocess.CalledProcessError:
                    pass
                (UNITS / 'doan-nextjs.service').unlink(missing_ok=True)
            for file in backup.glob('*.service'):
                shutil.copy2(file, UNITS / file.name)
            shutil.copy2(backup / 'services.tsv', ROOT / 'config/services.tsv')
            shutil.copy2(backup / 'Caddyfile', CADDY)
            for index, target in enumerate(config_files):
                saved = backup / ('config-' + str(index))
                if saved.exists():
                    shutil.copy2(saved, target)
            command(['systemctl', 'daemon-reload'], log)
            command(['systemctl','restart','doan-kafka','doan-alloy'], log)
            for name in previous:
                command(['systemctl', 'start', 'doan-' + name], log)
            if has_frontend_unit and (backup / 'doan-nextjs.service').exists():
                command(['systemctl', 'restart', 'doan-nextjs.service'], log)
            command(['systemctl', 'reload-or-restart', 'caddy'], log)
        raise


def main():
    if os.geteuid() != 0:
        raise RuntimeError('Run updater as root')
    with open('/run/doan-deploy.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        config = json.loads(CONFIG.read_text())
        desired = json.loads(storage_get(config, 'latest.json'))
        revision = desired['revision']
        if not re.fullmatch(r'[0-9a-f]{40}', revision) or not re.fullmatch(r'[0-9a-f]{64}', desired['sha256']):
            raise ValueError('Invalid release pointer')
        state = read_state()
        if state.get('failed_revision') == revision:
            print('DEPLOY_PREVIOUSLY_FAILED ' + revision)
            raise SystemExit(1)
        if state.get('revision') == revision:
            print('DEPLOY_UNCHANGED ' + revision)
            return
        if desired.get('backend_digest') and desired['backend_digest'] == state.get('backend_digest'):
            state['revision'] = revision
            atomic(STATE, json.dumps(state).encode())
            print('DEPLOY_CONTENT_UNCHANGED ' + revision)
            return
        release = ROOT / 'releases' / revision
        log = Path('/var/log/doan-deploy') / (revision + '.log')
        log.parent.mkdir(parents=True, exist_ok=True)
        release.mkdir(parents=True, exist_ok=True)
        try:
            data = storage_get(config, 'packages/' + revision + '.tar.gz')
            if hashlib.sha256(data).hexdigest() != desired['sha256']:
                raise ValueError('Release checksum mismatch')
            atomic(release / 'release.tar.gz', data)
            extract(release / 'release.tar.gz', release)
            manifest = json.loads((release / 'deployment.json').read_text())
            if manifest['revision'] != revision:
                raise ValueError('Manifest revision mismatch')
            prepare(release, manifest, log)
            promote(release, manifest, log)
            previous = state.get('active_revision') or state.get('revision')
            atomic(STATE, json.dumps({'revision': revision, 'active_revision': revision, 'previous_revision': previous, 'backend_digest': desired.get('backend_digest'), 'status': 'healthy', 'deployed_at': int(time.time())}).encode())
            for candidate in (ROOT / 'releases').iterdir():
                if candidate.name not in {revision, previous} and re.fullmatch(r'[0-9a-f]{40}', candidate.name) and not candidate.is_symlink():
                    shutil.rmtree(candidate)
            print('DEPLOY_SUCCESS ' + revision)
        except Exception as error:
            state.update({'failed_revision': revision, 'status': 'failed', 'error_type': type(error).__name__})
            atomic(STATE, json.dumps(state).encode())
            print('DEPLOY_FAILED ' + revision + ' ' + type(error).__name__)
            raise SystemExit(1)


if __name__ == '__main__':
    main()
