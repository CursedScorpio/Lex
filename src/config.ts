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
      name: getEnv('BOT_NAME', 'Lex'),
      prefix: getEnv('BOT_PREFIX', '!'),
      language: getEnv('BOT_LANGUAGE', 'english'),
    },
    apiKeys: {
      groq: requireEnv('GROQ_API_KEY'),
      cartesia: requireEnv('CARTESIA_API_KEY'),
    },
    tts: {
      modelId: getEnv('CARTESIA_MODEL_ID', 'sonic-english'),
      voiceId: getEnv('CARTESIA_VOICE_ID', 'a0e99841-438c-4a64-b679-ae501e7d6091'),
      sampleRate: getNumericEnv('CARTESIA_SAMPLE_RATE', 24000),
      language: getEnv('CARTESIA_LANGUAGE', 'en'),
    },
    whisper: {
      model: getEnv('WHISPER_MODEL', 'whisper-large-v3'),
      language: getEnv('WHISPER_LANGUAGE', 'en'),
    },
    llm: {
      model: getEnv('LLM_MODEL', 'llama-3.3-70b-versatile'),
      systemPrompt: getEnv('LLM_SYSTEM_PROMPT', 'You are a helpful and friendly voice assistant. Be concise and conversational.'),
    },
    audio: {
      silenceThresholdMs: getNumericEnv('VAD_SILENCE_THRESHOLD_MS', 2500),
      minAudioLengthMs: getNumericEnv('VAD_MIN_AUDIO_LENGTH_MS', 800),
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
  // Validate memory score threshold (0-1)
  if (config.memory.minScore < 0 || config.memory.minScore > 1) {
    throw new Error('MEMORY_MIN_SCORE must be between 0 and 1');
  }

  // Validate positive numbers
  if (config.audio.silenceThresholdMs <= 0) {
    throw new Error('VAD_SILENCE_THRESHOLD_MS must be positive');
  }

  if (config.audio.minAudioLengthMs <= 0) {
    throw new Error('VAD_MIN_AUDIO_LENGTH_MS must be positive');
  }

  if (config.memory.topK <= 0) {
    throw new Error('MEMORY_TOP_K must be positive');
  }

  if (config.memory.maxConversationHistory <= 0) {
    throw new Error('MAX_CONVERSATION_HISTORY must be positive');
  }

  // Validate sample rate
  const validSampleRates = [8000, 16000, 22050, 24000, 44100, 48000];
  if (!validSampleRates.includes(config.tts.sampleRate)) {
    throw new Error(`CARTESIA_SAMPLE_RATE must be one of: ${validSampleRates.join(', ')}`);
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
