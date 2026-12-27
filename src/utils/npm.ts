/**
 * Run npm in the host project.
 */
import { execSync, type StdioOptions } from 'node:child_process';

/** Package names, version ranges and flags. Rules out anything a shell would expand. */
const SAFE_ARGUMENT = /^[\w@./^~<>=|* -]+$/;

/** Throws when npm fails. */
export function runNpm(cwd: string, args: string[], stdio: StdioOptions): void {
  const unsafe = args.find((arg) => !SAFE_ARGUMENT.test(arg));
  if (unsafe) throw new Error(`Refusing to pass this argument to npm: ${unsafe}`);

  // A shell is needed to run npm.cmd on Windows. The quotes protect "^" and "||" in ranges
  // eslint-disable-next-line sonarjs/os-command -- arguments are checked above
  execSync(['npm', ...args.map((arg) => `"${arg}"`)].join(' '), { cwd, stdio });
}
