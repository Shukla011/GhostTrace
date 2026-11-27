import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

if (existsSync('.env')) process.loadEnvFile('.env');

const state = resolve('.ghosttrace');
const data = join(state, 'pgdata');
const databasePort = process.env.GHOSTTRACE_DB_PORT ?? '5447';
const appPort = process.env.PORT ?? '4173';
const test = process.argv.includes('--test');
const withModel = process.argv.includes('--ai');
const psql = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' });
const postgres = process.env.GHOSTTRACE_PG_BIN ?? (psql.status === 0 ? psql.stdout.trim() : '');
const bin = name => postgres ? join(postgres, name) : name;
const prisma = resolve('node_modules/prisma/build/index.js');

function command(program, args, options = {}) {
  const result = spawnSync(program, args, { stdio: 'inherit', ...options });
  if (result.error) throw new Error(`Unable to run ${program}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${program} exited with code ${result.status}.`);
}

if (!existsSync(prisma)) throw new Error('Run npm ci before launching GhostTrace.');
if (!/^\d{1,5}$/.test(databasePort) || Number(databasePort) > 65535 || databasePort === '0') throw new Error('Invalid PostgreSQL port.');
if (!/^\d{1,5}$/.test(appPort) || Number(appPort) > 65535 || appPort === '0') throw new Error('Invalid application port.');
if (spawnSync(bin('pg_ctl'), ['--version']).status !== 0) {
  throw new Error('Install PostgreSQL or use Docker Compose. Both options are documented in README.md.');
}

mkdirSync(state, { recursive: true, mode: 0o700 });
const secrets = join(state, 'local.json');
if (!existsSync(secrets)) {
  writeFileSync(secrets, JSON.stringify({
    password: randomBytes(24).toString('hex'),
    jwt: randomBytes(32).toString('hex')
  }), { mode: 0o600, flag: 'wx' });
}
const { password, jwt } = JSON.parse(readFileSync(secrets, 'utf8'));
const connection = database => `postgresql://ghosttrace:${password}@127.0.0.1:${databasePort}/${database}`;
const pg = ['-D', data];
if (!existsSync(join(data, 'PG_VERSION'))) {
  const pwfile = join(state, 'init-password');
  writeFileSync(pwfile, password + '\n', { mode: 0o600 });
  try {
    command(bin('initdb'), [...pg, '-U', 'ghosttrace', '--encoding=UTF8', '--locale=C',
      '--auth-local=scram-sha-256', '--auth-host=scram-sha-256', '--pwfile', pwfile]);
  } finally {
    unlinkSync(pwfile);
  }
}

let owned = false;
let runner;
const cleanup = () => {
  runner?.kill();
  if (owned) {
    owned = false;
    spawnSync(bin('pg_ctl'), [...pg, '-m', 'fast', '-w', 'stop'], { stdio: 'inherit' });
  }
};
try {
  if (spawnSync(bin('pg_ctl'), [...pg, 'status']).status !== 0) {
    command(bin('pg_ctl'), [
      ...pg, '-l', join(state, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${databasePort} -k ""`, '-w', 'start'
    ]);
    owned = true;
  }
  const database = test ? 'ghosttrace_test' : 'ghosttrace';
  const exists = spawnSync(bin('psql'), [connection('postgres'), '-Atqc', `SELECT 1 FROM pg_database WHERE datname = '${database}'`], { encoding: 'utf8' });
  if (exists.status !== 0) throw new Error(exists.stderr || 'Could not reach the local PostgreSQL database.');
  if (exists.stdout.trim() !== '1') command(bin('psql'), [connection('postgres'), '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE "${database}"`]);
  const env = {
    ...process.env, DATABASE_URL: connection(database), JWT_SECRET: jwt,
    HOST: '127.0.0.1', PORT: appPort, APP_ORIGIN: `http://127.0.0.1:${appPort}`, SECURE_COOKIES: 'false'
  };
  command(process.execPath, [prisma, 'migrate', 'deploy'], { env });
  if (test) {
    command(process.execPath, ['node_modules/vitest/vitest.mjs', 'run'], { env: { ...env, GHOSTTRACE_TEST_DATABASE_URL: env.DATABASE_URL } });
  } else {
    command(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { env });
    if (withModel) {
      const bundled = join(state, 'ollama', 'ollama');
      const cli = existsSync(bundled) ? bundled : 'ollama';
      const model = process.env.OLLAMA_MODEL || 'qwen2.5:1.5b';
      const address = '127.0.0.1:11435';
      const modelUrl = 'http://' + address;
      const runnerEnv = {
        ...process.env, OLLAMA_HOST: address, OLLAMA_NO_CLOUD: '1',
        OLLAMA_MODELS: join(state, 'ollama', 'models')
      };
      const list = async () => {
        try {
          const response = await fetch(modelUrl + '/api/tags', { signal: AbortSignal.timeout(1000) });
          return response.ok ? await response.json() : null;
        } catch {
          return null;
        }
      };
      let models = await list();
      if (!models) {
        if (spawnSync(cli, ['--version']).error) throw new Error('Install Ollama before launching with --ai.');
        runner = spawn(cli, ['serve'], { env: runnerEnv, stdio: ['ignore', 'ignore', 'inherit'] });
        runner.on('error', error => console.error(error.message));
        for (let retry = 0; retry < 40 && !models; retry++) {
          await wait(250);
          models = await list();
        }
      }
      if (!models) throw new Error('The local Ollama runner did not start.');
      if (!models.models.some(record => record.name === model)) {
        command(cli, ['pull', model], { env: runnerEnv });
      }
      env.OLLAMA_URL = modelUrl;
      env.OLLAMA_MODEL = model;
    }
    const child = spawn(process.execPath, ['server/index.js'], { env, stdio: 'inherit' });
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => child.kill(signal));
    child.on('exit', code => {
      cleanup();
      process.exitCode = code ?? 0;
    });
    child.on('error', error => {
      cleanup();
      console.error(error.message);
      process.exitCode = 1;
    });
  }
} catch (error) {
  cleanup();
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (test) cleanup();
}
