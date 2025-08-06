#!/usr/bin/env node

import dotenv from 'dotenv';
import { stdout } from 'process';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import { Store } from './models/store';

dotenv.config();

yargs(hideBin(process.argv))
  .scriptName('amblique')
  .usage('$0 <command> [arguments]')
  .command({
    command: 'theme <command>',
    describe: 'Perform theme operations (backup, restore, pull, push, verify, deploy) on Shopify stores',
    builder: (yargs) => {
      return yargs
        .positional('command', {
          describe: 'Store handle/ID to copy backup FROM',
          type: 'string',
          choices: ['backup', 'restore', 'pull', 'push', 'verify', 'deploy'],
          demandOption: true,
        })
        .option('store', {
          alias: 's',
          describe: 'Store URL. It can be the store prefix (example) or the full myshopify.com URL (example.myshopify.com, https://example.myshopify.com).',
          type: 'string',
          array: true
        })
        .option('theme', {
          alias: 't',
          describe: 'Theme ID or name of the remote theme.',
          type: 'string'
        })
        .option('commit', {
          alias: 'c',
          describe: 'Commit changes from live theme to backup branch',
          type: 'boolean',
          default: false
        })
        .option('push', {
          alias: 'p',
          describe: 'Push changes from live theme to backup branch',
          type: 'boolean',
          default: false
        })
        .option('merge', {
          alias: 'm',
          describe: 'Merge backup branch into current branch',
          type: 'boolean',
          default: false
        })
        .option('verify', {
          alias: 'v',
          describe: '',
          type: 'boolean',
          default: false
        })
        .check((argv) => {
          const { command, store: stores = Store.AVAILABLE_STORES, theme } = argv;

          if (command === 'restore' && stores.length > 1) {
            throw new Error('Restoring more than one store at a same time is not supported.');
          }

          stores.filter(store => store !== 'None').forEach(store => new Store(store, { command, theme } as any).theme);

          return true;
        })
        ;
    },
    handler: (argv) => {
      const { command, store: storeIdentifiers = Store.AVAILABLE_STORES, theme = '' } = argv;
      const stores = storeIdentifiers.filter(store => store !== 'None').map(store => new Store(store, argv as any));

      switch (command) {
        case 'backup':
          stores.forEach(store => store.theme.backup()); break;
        // case 'restore':
        //   stores.forEach(store => store.theme.restore()); break;
        // case 'pull':
        //   stores.forEach(store => store.theme.pull()); break;
        // case 'push':
        //   stores.forEach(store => store.theme.push(theme)); break;
        case 'deploy':
          stores.forEach(store => store.theme.deploy()); break;
      }
    }
  })
  .option('verbose', {
    alias: 'V',
    describe: 'Enable verbose logging',
    type: 'boolean'
  })
  .demandCommand(1, 'You need to specify a command (e.g., theme pull)')
  .fail((message, error, yargs) => {
    console.error(`Error: ${message || 'An error occurred.'}`);

    process.exit(1)
  })
  .wrap(Math.min(128, stdout.columns || 100))
  .help()
  .strict()
  .parse()
  ;
