import { logger } from './logger.js';

/** Whether there are more warnings than `--max-warnings` allows. Logs the reason. */
export function exceedsMaxWarnings(warnings: number, maximum: number | undefined): boolean {
  if (maximum === undefined || warnings <= maximum) return false;
  logger.error(`Found ${warnings} warning(s), but at most ${maximum} are allowed`);
  return true;
}
