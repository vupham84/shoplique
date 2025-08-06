import { spawnSync, SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { logger } from './logger';

const GIT_COMMAND = 'git';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const __root = path.join(__dirname, '..', '..');

export class Git {
  private readonly themePath: string;
  private readonly backupPath: string;

  constructor(themePath: string, backupPath: string) {
    this.themePath = themePath;
    this.backupPath = backupPath;
  }

  getBranch(): string {
    return this.runCommand(GIT_COMMAND, ['rev-parse', '--abbrev-ref', 'HEAD'], 'Get Branch Name', { stdio: 'pipe' }).trim();
  }

  getTag(): string {
    return this.runCommand(GIT_COMMAND, ['describe', '--tags', '--abbrev=0'], 'Get Tag Name', { stdio: 'pipe' }).trim();
  }

  getHash(length: number = 40): string {
    return this.runCommand(GIT_COMMAND, ['rev-parse', 'HEAD'], 'Get Commit Hash', { stdio: 'pipe' }).trim().substring(0, length);
  }

  branchExists(name: string): boolean {
    try {
      return this.runCommand(GIT_COMMAND, ['show-ref', `refs/heads/${name}`, `refs/remotes/origin/${name}`], 'Check Branch Existence', { stdio: 'pipe' }).trim() !== '';
    } catch (error: any) {
      return false;
    }
  }

  listBranches(pattern: string | RegExp): string[] {
    const result = this.runCommand(GIT_COMMAND, ['branch', '--list', '--remote'], 'List Branches', { stdio: 'pipe' }).trim();
    const branches = result.split('\n').map(line => line.trim().replace('origin/', ''));

    return pattern ? branches.filter(branch => typeof pattern === 'string' ? branch.includes(pattern) : pattern.test(branch)) : branches;
  }

  createBranch(name: string, from: string = 'HEAD'): void {
    logger.info(`  {gray Creating new branch {cyan ${name}}...}`);
    this.runCommand(GIT_COMMAND, ['checkout', '-b', name, from], 'Create Branch');
    logger.info(`  {gray Switched to branch {cyan ${name}}...}`);
  }

  renameBranch(from: string, to: string): void {
    logger.info(`  {gray Renaming branch {cyan ${from}} to {cyan ${to}}...}`);

    this.runCommand(GIT_COMMAND, ['branch', '-m', from, to], 'Rename Branch');
  }

  deleteBranch(name: string, remote: boolean = false): void {
    logger.info(`  {gray Deleting branch {cyan ${name}}...}`);

    try {
      // Try to delete local branch if exists
      this.runCommand(GIT_COMMAND, ['branch', '-D', name], 'Delete Branch');
    } catch (error) { }

    if (remote) {
      this.runCommand(GIT_COMMAND, ['push', '--delete', 'origin', name], 'Delete Remote Branch');
    }
  }

  checkout(name: string): void {
    this.runCommand(GIT_COMMAND, ['checkout', name], 'Checkout Branch');
    logger.info(`  {gray Switched to branch {cyan ${name}}...}`);
  }

  commit(message: string): void {
    this.runCommand(GIT_COMMAND, ['add', '--all'], 'Add Changes');
    this.runCommand(GIT_COMMAND, ['commit', '-m', `"${message}"`], 'Commit Changes');
  }

  push() {
    this.runCommand(GIT_COMMAND, ['push', '--set-upstream', 'origin', `"${this.getBranch()}"`], 'Push Changes');
  }

  merge(from: string, to: string) {
    logger.info(`  {gray Merging backup branch {cyan ${from}} into {green ${to}}...}`);

    this.runCommand(GIT_COMMAND, ['merge', from, '--no-ff'], 'Merge Changes');
    this.push();
  }

  reset(name: string = 'HEAD') {
    this.runCommand(GIT_COMMAND, ['reset', '--hard', name], 'Reset Changes');
  }

  compare(from: string, to: string = 'HEAD'): { left: number, right: number } {
    const result = this.runCommand(GIT_COMMAND, ['rev-list', '--left-right --count', `${from}...${to}`], 'Compare Branches', { stdio: 'pipe' }).trim();
    const [left, right] = result.split('\t');

    return { left: parseInt(left), right: parseInt(right) };
  }

  isClean(log: boolean = false): boolean {
    const result = this.runCommand(GIT_COMMAND, ['status', '--porcelain'], 'Verify Git Status', { stdio: 'pipe' });

    if (result.trim() !== '') {
      if (log) {
        logger.info('');
        logger.info('    {yellow {bold Changes Detected!}}');
        logger.info(`      ${result.replaceAll('\n', '\n      ')}`);
      }

      return result.trim().split(/\n\s*/).every(line => {
        if (line.startsWith(' M ')) {
          const file = path.join(__root, line.replace(' M ', ''));
          const change = this.runCommand(GIT_COMMAND, ['diff', '--', file], 'diff', { stdio: 'pipe' }).trim();

          return change === '';
        }

        return false;
      });
    }

    return true;
  }

  /**
   * Executes a command synchronously and handles errors.
   */
  runCommand(
    command: string,
    args: string[],
    operationDesc: string,
    options: Partial<SpawnSyncOptionsWithStringEncoding> = {}
  ): string {
    const defaultOptions: SpawnSyncOptionsWithStringEncoding = {
      shell: true,
      encoding: 'utf-8',
      stdio: 'pipe',
      ...options,
    };

    const result = spawnSync(command, args, defaultOptions);

    if (result.status !== 0) {
      const errorDetails = result.stderr || result.stdout || 'No output captured.';
      const message = [
        `  Command '${command} ${args.join(' ')}' failed with status ${result.status}.`,
        `  Details:${defaultOptions.stdio === 'inherit' ? ' (See output above)' : '\n    ' + errorDetails}`
      ].join('\n');

      throw new Error(message);
    }

    // Handle errors related to spawning the process itself
    if (result.error) {
      throw new Error(`Failed to execute command '${command}' during '${operationDesc}'. Cause: ${result.error.message}`);
    }

    return result.stdout || '';
  }
}