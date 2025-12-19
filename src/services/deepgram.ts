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
      model: 'nova-2', // Nova-2 with auto-detect (handles all languages including Arabic)
      language: '', // Empty = auto-detect (nova-2 is smart enough for Darija)
      smartFormat: true,
      interimResults: true, // Critical for responsiveness
      encoding: 'opus' as 'linear16', // Native Opus from Discord
      sampleRate: 48000, // Discord's native rate
      channels: 2, // Stereo from Discord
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

      log.debug(`Creating transcription for ${username}`, {
        isReadable: audioStream.readable !== undefined,
        isPaused: audioStream.isPaused ? audioStream.isPaused() : 'unknown',
      });

      // Create live transcription connection with OPUS (native Discord format)
      // Using minimal config - nova-2 will transcribe phonetically (English transcription)
      // Llama 3 system prompt handles Darija/Arabizi interpretation
      const connection = this.client.listen.live({
        model: 'nova-2',
        smart_format: true,
        interim_results: true,
        encoding: 'opus', // Native Opus - no transcoding needed!
        sample_rate: 48000, // Discord native
        channels: 2, // Stereo
        punctuate: true,
        utterance_end_ms: 3000, // Wait 3s for utterance end (increased from 2s)
        vad_events: true,
        endpointing: 400, // Milliseconds of silence before finalizing
        no_delay: true, // Reduce latency
      });

      log.info(`Created Deepgram connection for ${username}`, {
        model: 'nova-2 (phonetic English)',
        strategy: 'Phonetic transcription → Llama interprets Darija',
        encoding: 'opus (native Discord format - ZERO TRANSCODING)',
        sampleRate: 48000,
        channels: 2,
        vadEnabled: true,
      });

      let chunkCount = 0;
      let totalBytes = 0;
      let firstChunkReceived = false;
      let keepaliveInterval: NodeJS.Timeout | null = null;

      // Keepalive to prevent connection closure during silence
      // Deepgram closes after ~10-15 seconds of no data
      keepaliveInterval = setInterval(() => {
        const readyState = connection.getReadyState();
        if (readyState === 1) {
          // Send empty keepalive by calling keepAlive if available
          try {
            connection.keepAlive();
            log.debug(`Sent keepalive for ${username}`);
          } catch (error) {
            // keepAlive might not be available, ignore
          }
        }
      }, 5000); // Every 5 seconds

      // Set up DIRECT audio forwarding (Opus packets go straight through)
      audioStream.on('data', (chunk: Buffer) => {
        if (!firstChunkReceived) {
          log.info(`First Opus packet for ${username}`, {
            bytes: chunk.length,
            format: 'Opus (native)',
          });
          firstChunkReceived = true;
        }
        
        const readyState = connection.getReadyState();
        if (readyState === 1) { // OPEN
          // Send Opus packet directly - convert Buffer to ArrayBuffer for Deepgram SDK
          const arrayBuffer = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
          connection.send(arrayBuffer);
          chunkCount++;
          totalBytes += chunk.length;
          
          if (chunkCount % 50 === 0) {
            log.info(`Sent ${chunkCount} Opus packets (${totalBytes} bytes) for ${username}`);
          }
        } else if (chunkCount === 0) {
          log.warn(`Received audio but Deepgram not ready (state: ${readyState}) for ${username}`);
        }
      });

      audioStream.on('end', () => {
        log.info(`Opus stream ended for ${username} - sent ${chunkCount} packets (${totalBytes} bytes total)`);
        if (keepaliveInterval) clearInterval(keepaliveInterval);
        connection.finish();
      });

      audioStream.on('error', (error) => {
        log.error(`Audio stream error for ${username}`, error);
        if (keepaliveInterval) clearInterval(keepaliveInterval);
        connection.finish();
      });

      // Handle transcription events
      connection.on(LiveTranscriptionEvents.Open, () => {
        log.info(`Transcription connection opened for ${username} (${userId})`);
        log.info(`Transcript handler registered, waiting for speech data...`);
      });

      connection.on(LiveTranscriptionEvents.Error, async (error: any) => {
        log.error(`Deepgram connection error for ${username}`, {
          error: error.message || error,
          code: error.code,
        });
        
        // If 400 error (likely invalid model/language combo), suggest fallback
        if (error.message?.includes('400') || error.message?.includes('Bad Request')) {
          log.warn('⚠️  Deepgram Error 400: Arabic may not be supported with this model/tier');
          log.warn('💡 Fallback suggestion: Use model="nova-2" with language="en" (auto-detect)');
          log.warn('💡 Or upgrade Deepgram plan to access Enhanced tier with Arabic');
        }
        
        if (keepaliveInterval) clearInterval(keepaliveInterval);
      });

      connection.on(LiveTranscriptionEvents.Transcript, (data) => {
        const transcript = data.channel?.alternatives?.[0];
        const transcriptText = transcript?.transcript || '';
        
        log.info(`${data.is_final ? '✅ FINAL' : '⏳ INTERIM'} TRANSCRIPT for ${username}`, {
          text: transcriptText || '(empty)',
          isFinal: data.is_final,
          confidence: transcript?.confidence || 0,
          duration: data.duration,
          hasWords: (transcript?.words?.length || 0) > 0,
        });
        
        log.debug(`Raw transcript data for ${username}`, {
          hasTranscript: !!transcript?.transcript,
          isFinal: data.is_final,
          text: transcript?.transcript?.substring(0, 50),
        });
        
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

          // Emit both interim and final transcripts
          if (result.text.length > 0) {
            log.info(`Transcription for ${username}`, {
              text: result.text,
              language: result.language,
              confidence: result.confidence.toFixed(2),
              isFinal: result.isFinal,
            });
            
            this.emit('transcription', result);
          }
        }
      });

      connection.on(LiveTranscriptionEvents.Error, (error) => {
        log.error(`Deepgram error for ${username}`, error);
        this.emit('error', { userId, username, error });
      });

      connection.on(LiveTranscriptionEvents.Metadata, (metadata) => {
        log.info(`Deepgram metadata for ${username}`, {
          hasMetadata: !!metadata,
          data: JSON.stringify(metadata).substring(0, 300),
        });
      });

      connection.on(LiveTranscriptionEvents.SpeechStarted, () => {
        log.info(`🎤 Deepgram detected SPEECH START for ${username}`);
      });

      connection.on(LiveTranscriptionEvents.UtteranceEnd, () => {
        log.info(`🔚 Deepgram detected UTTERANCE END for ${username}`);
      });

      connection.on(LiveTranscriptionEvents.Close, () => {
        log.info(`Deepgram connection closed for ${username}`);
        if (keepaliveInterval) clearInterval(keepaliveInterval);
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
