/**
 * Configuration loader with environment variable validation
 */

import dotenv from 'dotenv';
import { BotConfig } from './types';
import * as fs from 'fs';
import * as path from 'path';

// Load environment variables
dotenv.config();

/**
 * Validate required environment variable
 */
function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

/**
 * Get optional environment variable with default
 */
function getEnv(key: string, defaultValue: string): string {
  return process.env[key] || defaultValue;
}

/**
 * Get numeric environment variable with default
 */
function getNumericEnv(key: string, defaultValue: number): number {
  const value = process.env[key];
  if (!value) return defaultValue;
  const parsed = parseFloat(value);
  if (isNaN(parsed)) {
    throw new Error(`Invalid numeric value for ${key}: ${value}`);
  }
  return parsed;
}

/**
 * Ensure data directories exist
 */
function ensureDataDirectories(config: BotConfig): void {
  const dirs = [
    path.dirname(config.database.vectorDbPath),
    path.dirname(config.database.sqliteDbPath),
  ];

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

/**
 * Load and validate bot configuration
 */
export function loadConfig(): BotConfig {
  const config: BotConfig = {
    discord: {
      token: requireEnv('DISCORD_TOKEN'),
      clientId: requireEnv('DISCORD_CLIENT_ID'),
    },
    bot: {
      name: getEnv('BOT_NAME', 'Echo'),
      prefix: getEnv('BOT_PREFIX', '!'),
      language: getEnv('BOT_LANGUAGE', 'moroccan'),
      voiceId: getEnv('BOT_VOICE_ID', '248be419-c632-4f23-adf1-5ac0e3e03c69'),
    },
    apiKeys: {
      deepgram: requireEnv('DEEPGRAM_API_KEY'),
      groq: requireEnv('GROQ_API_KEY'),
      cartesia: requireEnv('CARTESIA_API_KEY'),
    },
    audio: {
      vadThreshold: getNumericEnv('VAD_THRESHOLD', 0.5),
      silenceDurationMs: getNumericEnv('SILENCE_DURATION_MS', 3000),
      maxBufferMs: getNumericEnv('MAX_AUDIO_BUFFER_MS', 500),
      deepgramEncoding: getEnv('DEEPGRAM_ENCODING', 'linear16'),
      deepgramSampleRate: getNumericEnv('DEEPGRAM_SAMPLE_RATE', 16000),
    },
    memory: {
      topK: getNumericEnv('MEMORY_TOP_K', 3),
      minScore: getNumericEnv('MEMORY_MIN_SCORE', 0.7),
      factExtractionIntervalMs: getNumericEnv('FACT_EXTRACTION_INTERVAL_MS', 300000),
      maxConversationHistory: getNumericEnv('MAX_CONVERSATION_HISTORY', 20),
    },
    database: {
      vectorDbPath: getEnv('VECTOR_DB_PATH', './data/vectors'),
      sqliteDbPath: getEnv('SQLITE_DB_PATH', './data/logs.db'),
    },
    logging: {
      level: (getEnv('LOG_LEVEL', 'info') as 'debug' | 'info' | 'warn' | 'error'),
    },
  };

  // Validate configuration
  validateConfig(config);

  // Ensure data directories exist
  ensureDataDirectories(config);

  return config;
}

/**
 * Validate configuration values
 */
function validateConfig(config: BotConfig): void {
  // Validate VAD threshold (0-1)
  if (config.audio.vadThreshold < 0 || config.audio.vadThreshold > 1) {
    throw new Error('VAD_THRESHOLD must be between 0 and 1');
  }

  // Validate memory score threshold (0-1)
  if (config.memory.minScore < 0 || config.memory.minScore > 1) {
    throw new Error('MEMORY_MIN_SCORE must be between 0 and 1');
  }

  // Validate positive numbers
  if (config.audio.silenceDurationMs <= 0) {
    throw new Error('SILENCE_DURATION_MS must be positive');
  }

  if (config.memory.topK <= 0) {
    throw new Error('MEMORY_TOP_K must be positive');
  }

  if (config.memory.maxConversationHistory <= 0) {
    throw new Error('MAX_CONVERSATION_HISTORY must be positive');
  }

  // Validate log level
  const validLogLevels = ['debug', 'info', 'warn', 'error'];
  if (!validLogLevels.includes(config.logging.level)) {
    throw new Error(`LOG_LEVEL must be one of: ${validLogLevels.join(', ')}`);
  }
}

/**
 * Export singleton config instance
 */
export const config = loadConfig();
