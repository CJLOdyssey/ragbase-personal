#!/usr/bin/env node
/**
 * 波次级 QA：可选构建一次，启动一次 Next 服务，顺序执行多条截图/验收命令，最后统一关闭服务。
 *
 * 用法：
 *   node scripts/run_wave_qa.mjs [--build] [--port 3121] [--keep-going] -- "<命令1>" ["<命令2>" ...]
 *
 * 每条命令在仓库根目录通过 bash -c 执行，并继承：
 *   WAVE_QA_URL / BASE_URL / ORIGIN / PUBLIC_BASE_URL = http://127.0.0.1:<port>
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';

const ROOT = process.cwd();
const args = process.argv.slice(2);
let doBuild = false;
let port = 3121;
let keepGoing = false;
const commands = [];

for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--') {
    commands.push(...args.slice(index + 1));
    break;
  }
  if (arg === '--build') doBuild = true;
  else if (arg === '--keep-going') keepGoing = true;
  else if (arg === '--port') {
    const value = args[index + 1];
    if (!value || !/^\d+$/.test(value)) {
      console.error('--port 需要数字端口');
      process.exit(2);
    }
    port = Number(value);
    index += 1;
  } else if (arg === '--help' || arg === '-h') {
    console.log(
      '用法: node scripts/run_wave_qa.mjs [--build] [--port 3121] [--keep-going] -- "<命令1>" ["<命令2>" ...]',
    );
    process.exit(0);
  } else {
    commands.push(arg);
  }
}

if (commands.length === 0) {
  console.error('缺少 QA 命令。示例：');
  console.error(
    'node scripts/run_wave_qa.mjs --build --port 3121 -- "node tmp/b14_shoot.mjs" "node tmp/b29a/shoot_compare.mjs"',
  );
  process.exit(2);
}

const envFile = process.env.CONFIG_ENV_FILE || path.join(ROOT, 'config/.env.local');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const origin = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  PORT: String(port),
  // next start always serves the production build; keep the server in production mode unless explicitly overridden.
  NODE_ENV: process.env.WAVE_QA_NODE_ENV || 'production',
  NEXT_TELEMETRY_DISABLED: '1',
  PUBLIC_BASE_URL: origin,
  BASE_URL: origin,
  ORIGIN: origin,
  WAVE_QA_URL: origin,
};

function log(message) {
  console.log(`[wave-qa] ${message}`);
}

function portInUse(targetPort) {
  return new Promise((resolve) => {
    const socket = createServer();
    socket.once('error', () => resolve(true));
    socket.once('listening', () => socket.close(() => resolve(false)));
    socket.listen(targetPort, '127.0.0.1');
  });
}

async function waitForHealth(timeoutMs, child) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'not ready';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Next 服务提前退出（code=${child.exitCode}）`);
    try {
      const response = await fetch(`${origin}/api/v1/health`, { redirect: 'manual' });
      if (response.status < 500) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Next 服务 ${timeoutMs}ms 内未就绪：${lastError}`);
}

function tailLog(logPath, lines = 30) {
  try {
    return readFileSync(logPath, 'utf8').split('\n').slice(-lines).join('\n');
  } catch {
    return '';
  }
}

if (doBuild) {
  log('先执行一次串行构建（scripts/build_prod.sh）');
  const started = Date.now();
  const result = spawnSync('bash', ['scripts/build_prod.sh'], {
    cwd: ROOT,
    env: { ...env, NODE_ENV: 'production' },
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    console.error(`[wave-qa] 构建失败或构建锁被占用（退出码 ${result.status ?? 1}）`);
    process.exit(result.status ?? 1);
  }
  log(`构建完成（${((Date.now() - started) / 1000).toFixed(1)}s）`);
}

if (!existsSync(path.join(ROOT, '.next/BUILD_ID'))) {
  console.error('[wave-qa] 缺少 .next/BUILD_ID，请先执行 bash scripts/build_prod.sh 或加 --build');
  process.exit(1);
}

if (await portInUse(port)) {
  console.error(`[wave-qa] 端口 ${port} 已被占用；请先关闭旧服务或改用 --port`);
  process.exit(1);
}

mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
const serverLog = path.join(ROOT, `tmp/wave_qa_server_${port}.log`);
const logFd = openSync(serverLog, 'w');
writeFileSync(serverLog, `[wave-qa] ${new Date().toISOString()} start next on ${origin}\n`);

// 直接调用 Next 的 JS 入口，避免 shell 包装导致进程组清理遗漏。
const server = spawn(
  process.execPath,
  [path.join(ROOT, 'node_modules/next/dist/bin/next'), 'start', '-p', String(port)],
  {
    cwd: ROOT,
    env,
    stdio: ['ignore', logFd, logFd],
    detached: true,
  },
);

let cleanedUp = false;
async function stopServer() {
  if (cleanedUp) return;
  cleanedUp = true;
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    try {
      server.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }
  await new Promise((resolve) => {
    if (server.exitCode !== null || server.signalCode !== null) return resolve();
    const timer = setTimeout(() => {
      try {
        process.kill(-server.pid, 'SIGKILL');
      } catch {
        try {
          server.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }
      resolve();
    }, 1200);
    server.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  closeSync(logFd);
}

process.on('SIGINT', () => {
  stopServer().finally(() => process.exit(130));
});
process.on('SIGTERM', () => {
  stopServer().finally(() => process.exit(143));
});

let failed = 0;
try {
  log(`等待服务就绪：${origin}`);
  await waitForHealth(60_000, server);
  log('服务已就绪，开始顺序执行 QA 命令');

  for (let index = 0; index < commands.length; index += 1) {
    const command = commands[index];
    log(`[${index + 1}/${commands.length}] ${command}`);
    const started = Date.now();
    const result = spawnSync('bash', ['-c', command], { cwd: ROOT, env, stdio: 'inherit' });
    const elapsed = ((Date.now() - started) / 1000).toFixed(1);
    if (result.status === 0) {
      log(`[ok] 用时 ${elapsed}s`);
    } else {
      failed += 1;
      console.error(`[fail] 退出码 ${result.status ?? 1}，用时 ${elapsed}s`);
      if (!keepGoing) break;
    }
  }
} catch (error) {
  failed += 1;
  console.error(`[wave-qa] ${error instanceof Error ? error.message : String(error)}`);
  console.error(tailLog(serverLog));
} finally {
  await stopServer();
  log(`服务已关闭；服务日志：${path.relative(ROOT, serverLog)}`);
}

if (failed > 0) {
  console.error(`[wave-qa] 失败 ${failed} 项`);
  process.exit(1);
}
log('全部 QA 命令通过');
