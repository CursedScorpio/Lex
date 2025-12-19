/**
 * Deepgram Speech-to-Text service
 * Uses Nova-3 model with smart formatting and multi-language detection
 */

import { createClient, LiveTranscriptionEvents, LiveClient } from '@deepgram/sdk';
import { EventEmitter } from 'events';
import { config } from '../config';
import { logger } from '../utils/logger';
import { TranscriptionResult } from '../types';
import { Readable } from 'stream';

const log = logger.withContext('Deepgram');

export interface DeepgramConfig {
  apiKey: string;
  model: string;
  language: string;
  smartFormat: boolean;
  interimResults: boolean;
  encoding: string;
  sampleRate: number;
  channels: number;
}

/**
 * Deepgram STT Service
 * Manages live transcription connections for multiple users
 */
export class DeepgramService extends EventEmitter {
  private client: ReturnType<typeof createClient>;
  private activeConnections: Map<string, LiveClient> = new Map();
  private config: DeepgramConfig;

  constructor() {
    super();
    
    this.config = {
      apiKey: config.apiKeys.deepgram,
      model: 'nova-3',
      language: 'multi', // Auto-detect language
      smartFormat: true,
      interimResults: false, // Only get final results to reduce noise
      encoding: config.audio.deepgramEncoding as 'linear16',
      sampleRate: config.audio.deepgramSampleRate,
      channels: 1, // Mono
    };

    this.client = createClient(this.config.apiKey);
    log.info('Deepgram service initialized');
  }

  /**
   * Create a live transcription connection for a user
   */
  async createUserTranscription(
    userId: string,
    username: string,
    audioStream: Readable
  ): Promise<LiveClient> {
    try {
      // Close existing connection if any
      if (this.activeConnections.has(userId)) {
        await this.closeUserTranscription(userId);
      }

      // Create live transcription connection
      const connection = this.client.listen.live({
        model: this.config.model,
        language: this.config.language,
        smart_format: this.config.smartFormat,
        interim_results: this.config.interimResults,
        encoding: this.config.encoding,
        sample_rate: this.config.sampleRate,
        channels: this.config.channels,
        punctuate: true,
        utterance_end_ms: 1000, // End utterance after 1s of silence
      });

      // Handle transcription events
      connection.on(LiveTranscriptionEvents.Open, () => {
        log.info(`Transcription connection opened for ${username} (${userId})`);
        
        // Pipe audio stream to Deepgram
        audioStream.on('data', (chunk: Buffer) => {
          if (connection.getReadyState() === 1) { // OPEN
            connection.send(chunk);
          }
        });

        audioStream.on('end', () => {
          log.debug(`Audio stream ended for ${username}`);
          connection.finish();
        });

        audioStream.on('error', (error) => {
          log.error(`Audio stream error for ${username}`, error);
          connection.finish();
        });
      });

      connection.on(LiveTranscriptionEvents.Transcript, (data) => {
        const transcript = data.channel?.alternatives?.[0];
        
        if (transcript && transcript.transcript) {
          const result: TranscriptionResult = {
            userId,
            username,
            text: transcript.transcript.trim(),
            language: data.metadata?.model_info?.language || 'unknown',
            confidence: transcript.confidence || 0,
            timestamp: Date.now(),
            isFinal: data.is_final || false,
          };

          // Only emit final transcripts
          if (result.isFinal && result.text.length > 0) {
            log.debug(`Transcription for ${username}`, {
              text: result.text,
              language: result.language,
              confidence: result.confidence.toFixed(2),
            });
            
            this.emit('transcription', result);
          }
        }
      });

      connection.on(LiveTranscriptionEvents.Error, (error) => {
        log.error(`Deepgram error for ${username}`, error);
        this.emit('error', { userId, username, error });
      });

      connection.on(LiveTranscriptionEvents.Warning, (warning) => {
        log.warn(`Deepgram warning for ${username}`, warning);
      });

      connection.on(LiveTranscriptionEvents.Close, () => {
        log.info(`Transcription connection closed for ${username}`);
        this.activeConnections.delete(userId);
        this.emit('connectionClosed', { userId, username });
      });

      // Store connection
      this.activeConnections.set(userId, connection);
      
      return connection;
    } catch (error) {
      log.error(`Failed to create transcription for ${username}`, error);
      throw error;
    }
  }

  /**
   * Close transcription connection for a user
   */
  async closeUserTranscription(userId: string): Promise<void> {
    const connection = this.activeConnections.get(userId);
    if (connection) {
      try {
        connection.finish();
        this.activeConnections.delete(userId);
        log.info(`Closed transcription for user ${userId}`);
      } catch (error) {
        log.error(`Error closing transcription for user ${userId}`, error);
      }
    }
  }

  /**
   * Close all active transcription connections
   */
  async closeAll(): Promise<void> {
    const userIds = Array.from(this.activeConnections.keys());
    log.info(`Closing ${userIds.length} active transcription connections`);
    
    await Promise.all(
      userIds.map(userId => this.closeUserTranscription(userId))
    );
  }

  /**
   * Get active connection count
   */
  getActiveConnectionCount(): number {
    return this.activeConnections.size;
  }

  /**
   * Check if user has active connection
   */
  hasActiveConnection(userId: string): boolean {
    return this.activeConnections.has(userId);
  }

  /**
   * Get connection for user
   */
  getConnection(userId: string): LiveClient | undefined {
    return this.activeConnections.get(userId);
  }

  /**
   * Update configuration
   */
  updateConfig(updates: Partial<DeepgramConfig>): void {
    this.config = { ...this.config, ...updates };
    log.info('Deepgram configuration updated', updates);
  }

  /**
   * Get current configuration
   */
  getConfig(): DeepgramConfig {
    return { ...this.config };
  }
}

/**
 * Export singleton instance
 */
export const deepgramService = new DeepgramService();
