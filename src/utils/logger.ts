/**
 * Structured logging utility
 */

import { config } from '../config';

export enum LogLevel {
  DEBUG = 0,
  INFO = 1,
  WARN = 2,
  ERROR = 3,
}

const LOG_LEVEL_MAP: Record<string, LogLevel> = {
  debug: LogLevel.DEBUG,
  info: LogLevel.INFO,
  warn: LogLevel.WARN,
  error: LogLevel.ERROR,
};

class Logger {
  private currentLevel: LogLevel;
  private enableColors: boolean;

  constructor() {
    this.currentLevel = LOG_LEVEL_MAP[config.logging.level] || LogLevel.INFO;
    this.enableColors = process.stdout.isTTY;
  }

  /**
   * Color codes for terminal output
   */
  private colors = {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    dim: '\x1b[2m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    white: '\x1b[37m',
    gray: '\x1b[90m',
  };

  /**
   * Apply color to text if colors are enabled
   */
  private colorize(text: string, color: keyof typeof this.colors): string {
    if (!this.enableColors) return text;
    return `${this.colors[color]}${text}${this.colors.reset}`;
  }

  /**
   * Format timestamp
   */
  private getTimestamp(): string {
    const now = new Date();
    return now.toISOString();
  }

  /**
   * Format log entry
   */
  private format(level: string, message: string, data?: any): string {
    const timestamp = this.colorize(this.getTimestamp(), 'gray');
    const levelStr = this.colorize(`[${level.toUpperCase().padEnd(5)}]`, this.getLevelColor(level));
    const msg = message;
    
    let output = `${timestamp} ${levelStr} ${msg}`;
    
    if (data !== undefined) {
      const dataStr = typeof data === 'object' ? JSON.stringify(data, null, 2) : String(data);
      output += `\n${this.colorize(dataStr, 'dim')}`;
    }
    
    return output;
  }

  /**
   * Get color for log level
   */
  private getLevelColor(level: string): keyof typeof this.colors {
    switch (level) {
      case 'debug': return 'cyan';
      case 'info': return 'green';
      case 'warn': return 'yellow';
      case 'error': return 'red';
      default: return 'white';
    }
  }

  /**
   * Log debug message
   */
  debug(message: string, data?: any): void {
    if (this.currentLevel <= LogLevel.DEBUG) {
      console.log(this.format('debug', message, data));
    }
  }

  /**
   * Log info message
   */
  info(message: string, data?: any): void {
    if (this.currentLevel <= LogLevel.INFO) {
      console.log(this.format('info', message, data));
    }
  }

  /**
   * Log warning message
   */
  warn(message: string, data?: any): void {
    if (this.currentLevel <= LogLevel.WARN) {
      console.warn(this.format('warn', message, data));
    }
  }

  /**
   * Log error message
   */
  error(message: string, error?: Error | any): void {
    if (this.currentLevel <= LogLevel.ERROR) {
      console.error(this.format('error', message));
      
      if (error) {
        if (error instanceof Error) {
          console.error(this.colorize(error.stack || error.message, 'red'));
        } else {
          console.error(this.colorize(JSON.stringify(error, null, 2), 'red'));
        }
      }
    }
  }

  /**
   * Log with custom context
   */
  withContext(context: string) {
    return {
      debug: (message: string, data?: any) => this.debug(`[${context}] ${message}`, data),
      info: (message: string, data?: any) => this.info(`[${context}] ${message}`, data),
      warn: (message: string, data?: any) => this.warn(`[${context}] ${message}`, data),
      error: (message: string, error?: Error | any) => this.error(`[${context}] ${message}`, error),
    };
  }
}

/**
 * Export singleton logger instance
 */
export const logger = new Logger();
