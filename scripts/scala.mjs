import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sbtHome = join(root, '.aw3', 'sbt');

export async function runScala(task, variables = {}) {
  const env = { ...process.env, ...variables };
  if (env.AW3_DATABASE && env.AW3_DATABASE !== ':memory:') env.AW3_DATABASE = resolve(env.AW3_DATABASE);
  if (env.AW3_DIST) env.AW3_DIST = resolve(env.AW3_DIST);
  const local = join(sbtHome, 'sbt-launch.jar');
  const launcher = env.AW3_SBT_LAUNCHER ? resolve(env.AW3_SBT_LAUNCHER) : (existsSync(local) ? local : null);
  const javaArgs = ['-Dsbt.supershell=false'];
  if (launcher) {
    javaArgs.push(`-Dsbt.global.base=${sbtHome}`, `-Dsbt.boot.directory=${join(sbtHome, 'boot')}`);
    env.COURSIER_CACHE ||= join(sbtHome, 'coursier');
    const repositories = join(sbtHome, 'repositories');
    if (existsSync(repositories)) javaArgs.push('-Dsbt.override.build.repos=true', `-Dsbt.repository.config=${repositories}`);
  }

  const processHandle = spawn(launcher ? 'java' : 'sbt', launcher ? [...javaArgs, '-jar', launcher, task] : [task], {
    cwd: join(root, 'backend'), env, stdio: 'inherit', shell: !launcher && process.platform === 'win32', windowsHide: true,
  });
  try {
    const [code] = await once(processHandle, 'exit');
    process.exitCode = code ?? 1;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.error('Java 17 and sbt are required to run the AW3 Scala backend.');
    process.exitCode = 1;
  }
}
