/**
 * `report` command — generates SonarQube-style HTML/JSON report
 */
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../../config/loader.js';
import { runSonarAnalysis, buildSonarReport } from '../../adapters/sonarqube.js';
import { writeHtmlReport } from '../../reporters/html.js';
import { writeJsonReport } from '../../reporters/json.js';
import { logger } from '../../utils/logger.js';
import { withSpinner } from '../../utils/spinner.js';
import chalk from 'chalk';

export async function reportCommand(options: { format?: string; output?: string }): Promise<void> {
  const config = await loadConfig();
  if (!config.sonarqube.enabled) {
    logger.warn('SonarQube analysis is disabled in your config — no report was written');
    return;
  }

  // CLI options take precedence over the config
  const format = options.format ?? config.sonarqube.report.format;
  const outputDir = options.output ?? config.sonarqube.report.outputDir;

  const result = await withSpinner('Running SonarQube analysis...', async () =>
    runSonarAnalysis(config),
  );
  const report = buildSonarReport(result);

  logger.blank();

  if (format === 'html' || format === 'both') {
    const htmlPath = await writeHtmlReport(report, outputDir);
    logger.info(`Open: ${chalk.underline(pathToFileURL(path.resolve(htmlPath)).href)}`);
  }

  if (format === 'json' || format === 'both') {
    await writeJsonReport(report, outputDir);
  }

  logger.blank();
  logger.header('SonarQube Analysis Summary');
  logger.blank();
  logger.table([
    ['🐛 Bugs', report.summary.bugs],
    ['🔒 Vulnerabilities', report.summary.vulnerabilities],
    ['🔧 Code Smells', report.summary.codeSmells],
    ['📋 Total Issues', report.summary.totalIssues],
  ]);
  logger.blank();
}
