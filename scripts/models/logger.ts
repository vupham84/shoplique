import chalk from 'chalk';
// @ts-ignore
import template from 'chalk/source/templates';

const ERROR = 'error';
const WARNING = 'warning';
const INFO = 'info';
const DEBUG = 'debug';

/**
 * Log helper with color parsing ability
 */
export class Logger {
  private console: Console;

  constructor() {
    this.console = console;
  }

  /**
   * Runtime errors that do not require immediate action but should typically
   * be logged and monitored.
   *
   * @param {Array<number | string>} messages
   */
  error(...messages: Array<number | string>) {
    this.log(...[ERROR as 'error', ...messages]);
  }

  /**
   * Exceptional occurrences that are not errors.
   *
   * Example: Use of deprecated APIs, poor use of an API, undesirable things
   * that are not necessarily wrong.
   *
   * @param {Array<number | string>} messages
   */
  warning(...messages: Array<number | string>) {
    this.log(...[WARNING as 'warn', ...messages]);
  }

  /**
   * Interesting events.
   *
   * Example: User logs in, SQL logs.
   *
   * @param {Array<number | string>} messages
   */
  info(...messages: Array<number | string>) {
    this.log(...[INFO as 'info', ...messages]);
  }

  /**
   * Detailed debug information.
   *
   * @param {Array<number | string>} messages
   */
  debug(...messages: Array<number | string>) {
    this.log(...[DEBUG as 'debug', ...messages]);
  }

  /**
   * Logs with an arbitrary level.
   *
   * @param {string} level
   * @param {Array<number | string>} messages
   */
  log(level: keyof Console, ...messages: Array<number | string>) {
    if (typeof this.console[level] !== 'function') {
      level = 'log';
    }

    let indent = 0;
    if (typeof messages[0] === 'number') {
      indent = parseInt(messages.shift() as string, 10);

      if (indent > 0 && messages.length) {
        messages[0] = ' '.repeat(indent) + messages[0];
      }
    }

    messages = this.parse(messages as string[]) as string[];

    this.console[level as 'log'](...messages);
  }

  /**
   * Parse the given message using chalk template
   *
   * @param {string|string[]} message
   *
   * @returns {string|string[]} The parsed message.
   */
  parse(message: string | string[]): string | string[] {
    if (typeof message === 'string') {
      try {
        message = typeof message === 'string' ? template(chalk, message) : message;
      } catch (error) { }

      return message;
    } else if (Array.isArray(message)) {
      return message.map(message => this.parse(message) as string);
    }

    return message;
  }
}

export const logger = new Logger();