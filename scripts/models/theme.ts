import {spawnSync, SpawnSyncOptionsWithStringEncoding} from 'child_process';
import fs from 'fs';
import {GlobOptionsWithFileTypesFalse, globSync} from 'glob';
import path from 'path';
import {fileURLToPath} from 'url';

import {Git} from './git';
import {logger} from './logger';
import {Options, StoreDefinition} from './store';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const NPM_COMMAND = 'npm';
const SHOPIFY_SCRIPT_ARGS = ['run', '--silent', 'shopify', 'theme'];

interface ThemeInfo {
  id: number;
  name: string;
  role: 'live' | 'unpublished' | 'development' | 'demo';
  processing: boolean;
  createdAtRuntime: boolean;

  // Custom properties
  hash: string;
  build: number;
}

export class Theme {
  private readonly options: Options;
  private readonly store: StoreDefinition;
  private readonly themePath: string;
  private readonly backupPath: string;
  private readonly shopifyEnv: Record<string, string>;
  private readonly cache: Map<string, any> = new Map();
  private readonly git: Git;
  private readonly namePattern: RegExp = / \(([a-f0-9]{7})\.(\d+)\)$/;
  private readonly backupBranchPattern: RegExp = /^backup\/([a-f0-9]{7})$/;

  get liveTheme(): ThemeInfo {
    const liveTheme = this.list('live')[0];

    if (!liveTheme) {
      throw new Error('Can\'t get current active theme, please try again...');
    } else if (this.options.verify && (!liveTheme.hash || !liveTheme.build)) {
      throw new Error('The live theme format is not supported.');
    }

    return liveTheme;
  }

  get backupBranch(): string {
    return `${this.store.alias}/${this.liveTheme.hash}`;
  }

  constructor(store: StoreDefinition, options: Options) {
    const varNames = [store.id, store.handle, store.alias].map(identifier => {
      return `THEME_TOKEN_${identifier?.replace(/\W+/g, '_').replace(/_+/g, '_').toUpperCase()}`
    });

    const varName = varNames.find(varName => Object.hasOwn(process.env, varName) && process.env[varName]);
    const themeToken = varName ? process.env[varName] : undefined;

    if (!themeToken) {
      logger.info('');
      logger.error(`{red Error:} Missing theme token environment variable for store {green ${store.name}} (${store.handle})`);
      logger.info(`Checked: [${varNames.join(', ')}]`);

      process.exit(1);
    }

    this.options = options;
    this.store = store;
    this.themePath = path.join(__dirname, '..', '..', 'themes', store.theme);
    this.backupPath = path.join(__dirname, '..', '..', 'resources', 'data', 'themes', `${store.alias || store.handle}${this.options.local ? '.local' : ''}`);
    this.git = new Git(this.themePath, this.backupPath);

    // Prepare environment variables specifically for Shopify CLI commands
    this.shopifyEnv = {
      ...process.env,
      SHOPIFY_CLI_MAX_REQUEST_TIME_FOR_NETWORK_CALLS: '120000', // 120 seconds
      SHOPIFY_CLI_THEME_TOKEN: themeToken,
      SHOPIFY_FLAG_STORE: this.store.handle,
      SHOPIFY_FLAG_PATH: this.themePath
    };

    if (!fs.existsSync(this.themePath) || !fs.statSync(this.themePath).isDirectory()) {
      throw new Error(`Theme directory does not exist or is not accessible: ${this.themePath}`);
    }

    const currentBranch = this.git.getBranch();

    process.on('exit', () => {
      if (this.git.getBranch() !== currentBranch) {
        this.git.checkout(currentBranch);
      }
    });
  }

  /**
   * Backs up JSON configuration files from the theme directory.
   */
  backup(): this {
    if (!this.git.isClean()) {
      logger.info('');
      logger.info('{red Error:} Your local repository contains untracked changes.');
      logger.info('Please commit these changes or stash them and try again.')

      process.exit(1);
    }

    const liveTheme = this.liveTheme;
    const backupBranch = this.backupBranch;
    const currentBranch = this.git.getBranch();

    try {
      this.git.checkout(backupBranch);
    } catch (error: any) {
      this.git.createBranch(backupBranch, liveTheme.hash);
    }

    logger.info(`  Pulling latest changes from ${this.store.name}...`);
    this.pull().copyFiles(this.themePath, this.backupPath);

    if (!this.git.isClean() && (this.options.commit || this.options.push || this.options.merge)) {
      logger.info(`  Synchronizing new changes from ${this.store.name}...`);
      this.git.commit(`chore: synchronize '${this.store.name}' (${liveTheme.hash}.${liveTheme.build})`);

      if (this.options.push || this.options.merge) {
        this.git.push();
      }
    }

    if (this.options.verify || (this.options.command === 'backup' && this.options.merge)) {
      logger.info('  Checking for live theme changes...');

      if (!this.git.isClean(true)) {
        logger.info(`  Please synchronize latest changes from ${this.store.name} to the {cyan ${backupBranch}} branch before proceeding.`);

        logger.info('');
        logger.info(`    {green amblique} {cyan theme} {yellow backup} {gray--store} ${this.store.alias} {gray --merge}`);
        logger.info('');

        this.git.reset();
        this.git.checkout(currentBranch);
        process.exit(1);
      }

      if (this.options.command === 'deploy') {
        logger.info(`  Creating backup theme {green ${liveTheme.name}}...`);
        this.push(this.liveTheme.name, { unpublished: true });
      }

      const { left: ahead, right: behind } = this.git.compare(currentBranch, backupBranch);

      logger.info(`    - ahead: {green ${ahead}} (${currentBranch})`);
      logger.info(`    - behind: {${behind > 0 ? 'red' : 'green'} ${behind}} (${backupBranch})`, '\n');

      if (behind > 0) {
        this.git.reset();
        this.git.checkout(currentBranch);

        if (this.options.merge) {
          this.git.merge(backupBranch, currentBranch);
        } else {
          logger.info('')
          logger.error(`{red Error:} Branch {green ${currentBranch}} is currently behind {cyan ${backupBranch}} by {red ${behind}} commits.`);
          logger.info(7, `Please merge the latest changes from {cyan ${backupBranch}} to {green ${currentBranch}} before proceeding.`);

          process.exit(1);
        }
      } else if (ahead === 0) {
        // logger.info('{cyan Info:} Nothing new to deploy!');
      }
    }

    this.git.checkout(currentBranch);

    return this;
  }

  /**
   * Restores JSON configuration files to the theme directory from backup.
   */
  restore(): this {
    return this
      .removeFiles(this.themePath)
      .copyFiles(this.backupPath, this.themePath);
  }

  /**
   * Pulls the live theme from Shopify using the Shopify CLI.
   */
  pull(): this {
    this.runCommand(NPM_COMMAND, [...SHOPIFY_SCRIPT_ARGS, 'pull', '--', '--live', '--force'], 'Pull Theme');

    return this;
  }

  /**
   * Pushes the local theme to Shopify using the Shopify CLI.
   */
  push(themeName: string, flags: Record<string, any> = {}): this {
    const fullThemeName = this.getThemeName(themeName);
    const args = [...SHOPIFY_SCRIPT_ARGS, 'push', '--', '--theme', `"${fullThemeName}"`];

    for (const [flag, value] of Object.entries(flags)) {
      if (typeof value === 'boolean' && value) {
        args.push(`--${flag}`);
      } else if (typeof value === 'string') {
        args.push(`--${flag}`, value);
      }
    }

    this.runCommand(NPM_COMMAND, args, 'Push Theme');

    return this;
  }

  /**
   * Deletes a specific theme from Shopify using the Shopify CLI.
   *
   * @param themeIdentifier The name or ID of the theme to delete.
   */
  delete(themeIdentifier: string | number): this {
    this.runCommand(NPM_COMMAND, [...SHOPIFY_SCRIPT_ARGS, 'delete', '--', '--theme', `"${themeIdentifier}"`, '--force'], 'Delete Theme');

    return this;
  }

  /**
   * Deploys the theme: restores JSON, pulls latest live, verifies git, pushes new version, cleans old versions.
   */
  deploy(): this {
    logger.info(`Deploying new theme '{green ${this.getThemeName(this.options.theme)}}' using branch '{cyan ${this.git.getBranch()}}'...`);

    if (this.options.verify) {
      this.backup();
    } else {
      this.pull();
    }

    logger.info('  Pushing latest changes to live theme...');
    this.push(this.liveTheme.name, { live: true, 'allow-live': true });

    logger.info('  Renaming live theme to new version...');
    this.rename(this.liveTheme.id.toString(), this.getThemeName(this.options.theme));

    if (this.options.verify) {
      this.clean();
    }

    return this;
  }

  rename(themeIdentifier: string | number, themeName: string): this {
    const buildNumber = process.env.BITBUCKET_BUILD_NUMBER || '1';
    const fullThemeName = this.namePattern.test(themeName) ? themeName : `${themeName} (${this.git.getHash(7)}.${buildNumber})`;

    this.runCommand(NPM_COMMAND, [...SHOPIFY_SCRIPT_ARGS, 'rename', '--', '--theme', `"${themeIdentifier}"`, '--name', `"${fullThemeName}"`], 'Rename Theme');

    return this;
  }

  /**
   * Cleans up old unpublished themes on Shopify based on naming convention and revision limit.
   */
  clean(): this {
    const maxRevisions = parseInt(process.env.SHOPIFY_THEME_REVISION || '5', 10);

    if (isNaN(maxRevisions) || maxRevisions < 0) {
      console.warn(`Invalid 'env.SHOPIFY_THEME_REVISION' value. Using default of 5.`);
      process.env.SHOPIFY_THEME_REVISION = '5';
    }

    const effectiveMaxRevisions = Math.max(0, parseInt(process.env.SHOPIFY_THEME_REVISION || '5', 10));

    const backupBranches = this.git.listBranches(this.backupBranchPattern);
    const themes = this.list('system', true);
    const themesToDelete = themes
      .sort((a, b) => (b.build ?? 0) - (a.build ?? 0))
      .slice(effectiveMaxRevisions)
      .reverse()
      ;

    if (themesToDelete.length > 0) {
      logger.info(`  Cleaning up old themes... found {red ${themesToDelete.length}} theme${themesToDelete.length === 1 ? '' : 's'} to delete:`);
      themesToDelete.forEach(theme => logger.info(`    - {green ${theme.name}}`));
      logger.info('');

      // Delete oldest first (optional, reversing helps if deletion fails mid-way)
      themesToDelete.forEach((theme) => {
        try {
          const backupBranch = `${this.store.alias}/${theme.hash}`;

          logger.info(`  Deleting theme '{green ${theme.name}}'...`);
          this.delete(theme.id);

          if (backupBranches.includes(backupBranch)) {
            this.git.deleteBranch(backupBranch);
          }
        } catch (error: any) {
          // Log error but continue trying to delete others
          logger.error(`  {red Error:} Failed to delete theme {green ${theme.name}} {gray(ID: {white ${theme.id}})}. Cause: ${error.message} `);
        }
      });
    }

    return this;
  }

  list(role: 'all' | 'live' | 'unpublished' | 'development' | 'demo' | 'system' = 'system', force: boolean = false): ThemeInfo[] {
    if (force || !this.cache.has('themes')) {
      let themesJson: string;
      try {
        themesJson = this.runCommand(NPM_COMMAND, [...SHOPIFY_SCRIPT_ARGS, 'list', '--', '--json'], 'List Themes', { stdio: 'pipe' });
      } catch (error: any) {
        logger.info('');
        logger.info(`{red Error:} Failed to list themes on store {yellow ${this.store.name} }.`);
        logger.info(error.message);
        process.exit(1);
      }

      let themes: ThemeInfo[];
      try {
        // Attempt to remove potential CLI noise before parsing
        const cleanJson = themesJson.replace(/^> .*\n?/gm, '').trim();

        themes = JSON.parse(cleanJson);
      } catch (error: any) {
        logger.info('');
        logger.info(`{red Error:} Failed to parse theme list JSON.`);
        logger.info(`Cause: ${error.message} `);

        process.exit(1);
      }

      themes = Array.isArray(themes) ? themes : [];

      this.cache.set('themes', themes);
    }

    let themes = this.cache.get('themes') as ThemeInfo[];

    if (role === 'system') {
      themes = themes.filter(theme => theme.role === 'unpublished' && this.namePattern.test(theme.name));
    } else if (role !== 'all') {
      themes = themes.filter(theme => theme.role === role);
    }

    themes = themes
      .map(theme => {
        const [, hash = '', build = '1'] = theme.name.match(this.namePattern) || [];

        return {
          ...theme,
          hash,
          build: parseInt(build, 10) || 0
        }
      })
      ;

    return themes;
  }

  private getThemeName(themeName?: string): string {
    const buildNumber = process.env.BITBUCKET_BUILD_NUMBER || this.liveTheme.build + 1 || '1';

    if (!themeName) {
      themeName = this.git.getBranch();
    }

    if (themeName.includes('/')) {
      themeName = themeName.replace('/', ': ');
      themeName = themeName[0].toUpperCase() + themeName.slice(1);
    }

    return this.namePattern.test(themeName) ? themeName : `${themeName} (${this.git.getHash(7)}.${buildNumber})`;
  }

  /**
   * Executes a command synchronously and handles errors.
   */
  private runCommand(
    command: string,
    args: string[],
    operationDesc: string,
    options: Partial<SpawnSyncOptionsWithStringEncoding> = {}
  ): string {
    const defaultOptions: SpawnSyncOptionsWithStringEncoding = {
      shell: true,
      encoding: 'utf-8',
      stdio: 'inherit',
      env: command === NPM_COMMAND && args.includes('shopify') ? this.shopifyEnv : process.env,
      ...options,
    };

    const result = spawnSync(command, args, defaultOptions);

    if (result.status !== 0) {
      const errorDetails = result.stderr || result.stdout || 'No output captured.';
      logger.info(`Error during {cyan ${operationDesc} } for store { yellow ${this.store.name}}...`);
      logger.info(`Command {gray ${command} ${args.join(' ')} } failed with status {bold {red ${result.status} } }.`);
      logger.info(`{bold Details:} ${defaultOptions.stdio === 'inherit' ? '{gray (see output above)}' : ''} `);
      logger.info(errorDetails);

      process.exit(result.status);
    }

    // Handle errors related to spawning the process itself
    if (result.error) {
      logger.info(`Failed to start command {gray ${command} } during {cyan ${operationDesc} } for store { yellow ${this.store.name}.`);
      logger.info(`Cause: ${result.error.message} `);

      process.exit(1);
    }

    return result.stdout || '';
  }

  /**
   * Copies JSON files from source to destination directory.
   */
  private copyFiles(
    sourceDir: string,
    destinationDir: string,
    pattern: string | string[] = '**/*.json',
    options: GlobOptionsWithFileTypesFalse = {}
  ): this {
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
      logger.info(`{orange Warning:} Source directory for copy operation does not exist: {yellow ${sourceDir} } `);
      return this;
    }

    // Ensure destination directory exists
    fs.mkdirSync(destinationDir, { recursive: true });

    const files = globSync(pattern, { cwd: sourceDir, absolute: true, nodir: true, ...options });

    for (const sourcePath of files) {
      const relativePath = path.relative(sourceDir, sourcePath);
      const destinationPath = path.join(destinationDir, relativePath);
      const destinationFileDir = path.dirname(destinationPath);

      try {
        fs.mkdirSync(destinationFileDir, { recursive: true });

        if (fs.cpSync) {
          // Use fs.cpSync for better performance (Node >= 16.7.0)
          fs.cpSync(sourcePath, destinationPath);
        } else {
          // Fallback for older Node versions
          fs.copyFileSync(sourcePath, destinationPath);
        }
      } catch (error: any) {
        throw new Error(`Failed to copy file ${relativePath} to ${destinationPath}.Cause: ${error.message} `);
      }
    }

    return this;
  }

  /**
   * Removes files from the specified directory that match the given pattern.
   *
   * @param sourceDir - The directory from which files will be removed.
   * @param pattern - A glob pattern or an array of glob patterns to match files.
   * @param options - Additional options for the glob operation. Defaults to an empty object.
   *
   * @returns The current instance of the class for method chaining.
   *
   * @throws Will throw an error if a file cannot be deleted.
   */
  private removeFiles(
    sourceDir: string,
    pattern: string | string[] = '**/*.json',
    options: GlobOptionsWithFileTypesFalse = {}
  ): this {
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
      return this;
    }

    const files = globSync(pattern, { cwd: sourceDir, absolute: true, nodir: true, ...options });

    for (const sourcePath of files) {
      try {
        fs.unlinkSync(sourcePath);
      } catch (error: any) {
        throw new Error(`Failed to delete file ${sourcePath}.Cause: ${error.message} `);
      }
    }

    return this;
  }
}
