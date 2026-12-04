import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

// This runner owns only its uniquely named disposable test database. No operator database is accepted.
const name = `xkova-token-issuer-holder-test-${randomUUID()}`;
const password = randomBytes(24).toString('hex');
const image =
  'postgres:17-alpine@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73';
function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.status !== 0)
    throw new Error('Holder test Docker operation failed');
  return result.stdout.trim();
}
let started = false;
try {
  docker([
    'run',
    '--detach',
    '--rm',
    '--name',
    name,
    '--label',
    'xkova.starter=token-issuer-holder-test',
    '--publish',
    '127.0.0.1::5432',
    '--tmpfs',
    '/var/lib/postgresql/data:rw,nosuid,noexec,size=256m',
    '--env',
    `POSTGRES_PASSWORD=${password}`,
    '--env',
    'POSTGRES_DB=holder_test',
    image,
  ]);
  started = true;
  const ports = JSON.parse(
    docker(['inspect', '--format', '{{json .NetworkSettings.Ports}}', name]),
  );
  const port = ports['5432/tcp'][0].HostPort;
  const mounts = JSON.parse(
    docker(['inspect', '--format', '{{json .HostConfig.Tmpfs}}', name]),
  );
  if (mounts['/var/lib/postgresql/data'] !== 'rw,nosuid,noexec,size=256m')
    throw new Error(
      'The holder database must use the exact bounded private tmpfs',
    );
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (
      spawnSync('docker', ['exec', name, 'pg_isready', '-U', 'postgres'], {
        stdio: 'ignore',
      }).status === 0
    ) {
      ready = true;
      break;
    }
    await delay(500);
  }
  if (!ready)
    throw new Error(
      'Isolated holder PostgreSQL did not become ready within 30 seconds',
    );
  process.stdout.write(
    'Running holder-only tests on a fresh owned PostgreSQL 17 container.\n',
  );
  process.exitCode = await new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        'node_modules/vitest/vitest.mjs',
        'run',
        '--config',
        'tests/support/holder-db.config.ts',
        ...process.argv.slice(2),
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/holder_test`,
        },
      },
    );
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
} finally {
  if (started) docker(['stop', '--time', '3', name]);
}
