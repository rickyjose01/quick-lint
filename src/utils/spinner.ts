/**
 * Spinner utility wrapping `ora` for progress indicators
 */
import ora, { type Ora } from 'ora';
import chalk from 'chalk';

export function createSpinner(text: string): Ora {
  return ora({
    text,
    color: 'magenta',
    prefixText: chalk.bold.hex('#7c3aed')('⚡'),
  });
}

/**
 * Show a spinner while `fn` runs. It ends as failed when `fn` throws, or when `isSuccess` says so.
 */
export async function withSpinner<T>(
  text: string,
  fn: () => Promise<T>,
  isSuccess: (result: T) => boolean = () => true,
): Promise<T> {
  const spinner = createSpinner(text);
  spinner.start();
  try {
    const result = await fn();
    if (isSuccess(result)) spinner.succeed();
    else spinner.fail();
    return result;
  } catch (error) {
    spinner.fail();
    throw error;
  }
}
