/**
 * SonarQube adapter — runs eslint-plugin-sonarjs and generates SonarQube-style reports.
 *
 * Uses the official `eslint-plugin-sonarjs` (200+ rules by SonarSource) to perform
 * local code quality analysis without requiring a SonarQube server.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { runEslint } from './eslint.js';
import type {
  QuickLintConfig,
  LintMessage,
  LintResult,
  FileResult,
  SonarReport,
  SonarIssue,
} from '../types/index.js';

// ─── Severity & Category Mapping ────────────────────────────

const SONAR_PREFIX = 'sonarjs/';

/** Rules that eslint-plugin-sonarjs 3 has, but 4 has not. */
const LEGACY_VULNERABILITY_RULES: ReadonlySet<string> = new Set([
  'certificate-transparency',
  'cookies',
  'dns-prefetching',
  'encryption',
  'no-vue-bypass-sanitization',
  'process-argv',
  'sockets',
  'standard-input',
  'xpath',
]);

/** SonarJS rules that indicate bugs. */
export const BUG_RULES: ReadonlySet<string> = new Set([
  'argument-type',
  'array-callback-without-return',
  'different-types-comparison',
  'for-loop-increment-sign',
  'in-operator-type-error',
  'jsx-no-leaked-render',
  'new-operator-misuse',
  'no-all-duplicated-branches',
  'no-collection-size-mischeck',
  'no-element-overwrite',
  'no-empty-collection',
  'no-gratuitous-expressions',
  'no-hook-setter-in-body',
  'no-identical-conditions',
  'no-identical-expressions',
  'no-ignored-return',
  'no-misleading-array-reverse',
  'no-redundant-jump',
  'no-reference-error',
  'no-same-line-conditional',
  'no-unthrown-error',
  'no-use-of-empty-return-value',
  'non-existent-operator',
  'null-dereference',
  'operation-returning-nan',
]);

/**
 * SonarJS rules that SonarQube classifies as vulnerabilities or security hotspots.
 * All `aws-*` rules are in this category too.
 */
export const VULNERABILITY_RULES: ReadonlySet<string> = new Set([
  'code-eval',
  'confidential-information-logging',
  'content-length',
  'content-security-policy',
  'cookie-no-httponly',
  'cors',
  'csrf',
  'disabled-auto-escaping',
  'disabled-resource-integrity',
  'dynamically-constructed-templates',
  'encryption-secure-mode',
  'file-permissions',
  'file-uploads',
  'frame-ancestors',
  'hardcoded-secret-signatures',
  'hashing',
  'hidden-files',
  'insecure-cookie',
  'insecure-jwt-token',
  'link-with-target-blank',
  'no-angular-bypass-sanitization',
  'no-clear-text-protocols',
  'no-hardcoded-ip',
  'no-hardcoded-passwords',
  'no-hardcoded-secrets',
  'no-intrusive-permissions',
  'no-ip-forward',
  'no-mime-sniff',
  'no-mixed-content',
  'no-os-command-from-path',
  'no-referrer-policy',
  'no-unsafe-unzip',
  'no-weak-cipher',
  'no-weak-keys',
  'os-command',
  'post-message',
  'production-debug',
  'pseudo-random',
  'publicly-writable-directories',
  'review-blockchain-mnemonic',
  'session-regeneration',
  'slow-regex',
  'sql-queries',
  'strict-transport-security',
  'unverified-certificate',
  'unverified-hostname',
  'weak-ssl',
  'web-sql-database',
  'x-powered-by',
  'xml-parser-xxe',
]);

const EFFORT: Record<SonarIssue['type'], string> = {
  bug: '30min',
  vulnerability: '1h',
  code_smell: '10min',
};

const CATEGORY: Record<SonarIssue['type'], NonNullable<LintMessage['category']>> = {
  bug: 'bug',
  vulnerability: 'vulnerability',
  code_smell: 'code-smell',
};

export function isSonarRule(ruleId: string | null): boolean {
  return ruleId?.startsWith(SONAR_PREFIX) ?? false;
}

/**
 * Categorize a SonarJS rule into bug / vulnerability / code_smell.
 */
export function categorizeRule(ruleId: string | null): SonarIssue['type'] {
  const name = (ruleId ?? '').replace(SONAR_PREFIX, '');
  if (BUG_RULES.has(name)) return 'bug';
  const isVulnerability =
    VULNERABILITY_RULES.has(name) ||
    LEGACY_VULNERABILITY_RULES.has(name) ||
    name.startsWith('aws-');
  return isVulnerability ? 'vulnerability' : 'code_smell';
}

/**
 * Map ESLint severity to SonarQube severity tiers. Security issues rank one tier higher.
 */
function mapSeverity(
  severity: LintMessage['severity'],
  type: SonarIssue['type'],
): SonarIssue['severity'] {
  if (type === 'vulnerability') return severity === 'error' ? 'critical' : 'major';
  return severity === 'error' ? 'major' : 'minor';
}

// ─── Analysis ───────────────────────────────────────────────

/**
 * Reduce an ESLint result to the issues found by SonarJS rules.
 */
export function extractSonarResult(result: LintResult): LintResult {
  let errorCount = 0;
  let warningCount = 0;
  const files: FileResult[] = [];

  for (const { filePath, messages } of result.files) {
    const sonarMessages = messages
      .filter(({ ruleId }) => isSonarRule(ruleId))
      .map((msg) => ({ ...msg, category: CATEGORY[categorizeRule(msg.ruleId)] }));
    if (sonarMessages.length === 0) continue;

    files.push({ filePath, messages: sonarMessages });
    const errors = sonarMessages.filter(({ severity }) => severity === 'error').length;
    errorCount += errors;
    warningCount += sonarMessages.length - errors;
  }

  return {
    tool: 'sonarqube',
    success: errorCount === 0,
    errorCount,
    warningCount,
    fixableCount: 0, // SonarJS issues aren't typically auto-fixable
    files,
    duration: result.duration,
  };
}

/**
 * Run SonarQube analysis using eslint-plugin-sonarjs.
 */
export async function runSonarAnalysis(config: QuickLintConfig): Promise<LintResult> {
  if (!config.sonarqube.enabled) {
    return {
      tool: 'sonarqube',
      success: true,
      errorCount: 0,
      warningCount: 0,
      fixableCount: 0,
      files: [],
      duration: 0,
    };
  }
  // The full ESLint config provides the parser setup for TypeScript and React
  return extractSonarResult(await runEslint(config));
}

// ─── Report Builder ─────────────────────────────────────────

/**
 * Convert lint results into a structured SonarQube report
 * suitable for HTML/JSON rendering.
 */
export function buildSonarReport(result: LintResult): SonarReport {
  const files = result.files.map(({ filePath, messages }) => ({
    // Relative, so that the report means the same on every computer
    filePath: path.relative(process.cwd(), path.resolve(filePath)).replaceAll('\\', '/'),
    issues: messages.map((msg): SonarIssue => {
      const type = categorizeRule(msg.ruleId);
      return {
        ruleId: msg.ruleId ?? 'unknown',
        severity: mapSeverity(msg.severity, type),
        type,
        message: msg.message,
        line: msg.line,
        column: msg.column,
        effort: EFFORT[type],
      };
    }),
  }));

  const issues = files.flatMap((file) => file.issues);
  const count = (type: SonarIssue['type']): number =>
    issues.filter((issue) => issue.type === type).length;

  return {
    projectName: getProjectName(),
    timestamp: new Date().toISOString(),
    summary: {
      bugs: count('bug'),
      vulnerabilities: count('vulnerability'),
      codeSmells: count('code_smell'),
      totalIssues: issues.length,
    },
    files,
  };
}

/**
 * Read the project name from the package.json in the current directory.
 */
function getProjectName(): string {
  try {
    const raw = readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const pkg = JSON.parse(raw) as { name?: string };
    return pkg.name ?? 'unknown-project';
  } catch {
    return 'unknown-project';
  }
}
