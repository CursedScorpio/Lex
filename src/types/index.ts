/**
 * Type definitions for the Smart Sentinel Discord Voice Bot
 */

import { VoiceConnection } from '@discordjs/voice';
import { Readable } from 'stream';

/**
 * Core message structure for conversation tracking
 */
export interface Message {
  userId: string;
  username: string;
  text: string;
  language: string;
  timestamp: number;
  guildId?: string;
}

/**
 * Audio stream metadata and configuration
 */
export interface AudioStreamConfig {
  userId: string;
  username: string;
  sampleRate: number;
  channels: number;
  bitDepth: number;
}

/**
 * User context including recent messages and extracted facts
 */
export interface UserContext {
  userId: string;
  username: string;
  recentMessages: Message[];
  facts: MemoryFact[];
  lastInteractionTime: number;
}

/**
 * Memory fact stored in vector database
 */
export interface MemoryFact {
  id?: string;
  userId: string;
  username: string;
  fact: string;
  embedding?: number[];
  confidence?: number;
  timestamp: number;
  source?: string; // Message ID or context where fact was extracted
}

/**
 * Deepgram transcription result
 */
export interface TranscriptionResult {
  userId: string;
  username: string;
  text: string;
  language: string;
  confidence: number;
  timestamp: number;
  isFinal: boolean;
}

/**
 * Logic gate decision result
 */
export interface LogicGateResult {
  shouldRespond: boolean;
  reason: string;
  confidence: number;
  triggeredBy: 'mention' | 'join' | 'question' | 'contextual' | 'none';
}

/**
 * LLM response with metadata
 */
export interface LLMResponse {
  text: string;
  language: string;
  tokensUsed: number;
  latencyMs: number;
  model: string;
}

/**
 * TTS audio output
 */
export interface TTSOutput {
  audioStream: Readable;
  format: string;
  latencyMs: number;
  durationMs: number;
}

/**
 * Bot configuration loaded from environment
 */
export interface BotConfig {
  discord: {
    token: string;
    clientId: string;
  };
  bot: {
    name: string;
    prefix: string;
    language: string;
  };
  apiKeys: {
    groq: string;
    cartesia: string;
  };
  tts: {
    modelId: string;
    voiceId: string;
    sampleRate: number;
    language: string;
  };
  whisper: {
    model: string;
    language: string;
  };
  llm: {
    model: string;
    systemPrompt: string;
  };
  audio: {
    silenceThresholdMs: number;
    minAudioLengthMs: number;
  };
  memory: {
    topK: number;
    minScore: number;
    factExtractionIntervalMs: number;
    maxConversationHistory: number;
  };
  database: {
    vectorDbPath: string;
    sqliteDbPath: string;
  };
  logging: {
    level: 'debug' | 'info' | 'warn' | 'error';
  };
}

/**
 * Metrics for performance monitoring
 */
export interface PerformanceMetrics {
  sttLatencyMs: number;
  llmLatencyMs: number;
  ttsLatencyMs: number;
  totalLatencyMs: number;
  vadProcessingMs: number;
  apiCalls: {
    deepgram: number;
    groq: number;
    cartesia: number;
  };
  estimatedCost: {
    deepgram: number;
    groq: number;
    cartesia: number;
    total: number;
  };
  tokensUsed: number;
  messagesProcessed: number;
  responsesGenerated: number;
}

/**
 * Voice connection state
 */
export interface VoiceState {
  guildId: string;
  channelId: string;
  connection: VoiceConnection;
  isActive: boolean;
  joinedAt: number;
  activeUsers: Set<string>;
}

/**
 * Audio pipeline for a single user
 */
export interface AudioPipeline {
  userId: string;
  username: string;
  audioStream: Readable;
  vadStream?: Readable;
  resampledStream?: Readable;
  deepgramConnection?: any;
  isActive: boolean;
  createdAt: number;
}

/**
 * Conversation session
 */
export interface ConversationSession {
  guildId: string;
  channelId: string;
  startedAt: number;
  lastActivityAt: number;
  participants: Set<string>;
  messageCount: number;
  totalLatencyMs: number;
  totalCost: number;
}

/**
 * Fact extraction job result
 */
export interface FactExtractionResult {
  userId: string;
  facts: Array<{
    fact: string;
    confidence: number;
  }>;
  sourceMessages: string[];
  extractedAt: number;
}
