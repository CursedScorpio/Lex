/**
 * Audio Stream Manager
 * Buffers audio chunks based on VAD, then transcribes with Groq Whisper
 */

import { EventEmitter } from 'events';
import { AudioPipeline, TranscriptionResult } from '../types';
import { groqService } from '../services/groq';
import { logger } from '../utils/logger';
import { Transform } from 'stream';
import prism from 'prism-media';

const log = logger.withContext('StreamManager');

/**
 * Stream Manager
 * Buffers Opus → PCM audio during speech, sends to Groq Whisper on silence
 */
export class StreamManager extends EventEmitter {
  private activePipelines: Map<string, AudioPipeline> = new Map();
  private audioBuffers: Map<string, Buffer[]> = new Map();
  private preBuffers: Map<string, Buffer[]> = new Map(); // Pre-buffer for capturing word starts
  private isSpeaking: Map<string, boolean> = new Map();
  private silenceTimers: Map<string, NodeJS.Timeout> = new Map();
  private readonly SILENCE_THRESHOLD_MS = 2500; // 2.5s silence (Darija has natural pauses - NUCLEAR OPTION)
  private readonly MIN_AUDIO_LENGTH_MS = 800; // Minimum 0.8s audio to transcribe
  private readonly PRE_BUFFER_MS = 300; // Keep 300ms of "silence" before speech starts

  constructor() {
    super();
    log.info('Stream manager initialized (Groq Whisper mode)');
  }

  /**
   * Create audio pipeline for a user
   * Decodes Opus → PCM, buffers during speech, transcribes with Whisper
   */
  async createUserPipeline(
    userId: string,
    username: string,
    opusStream: NodeJS.ReadableStream
  ): Promise<AudioPipeline> {
    try {
      // Close existing pipeline if any
      if (this.activePipelines.has(userId)) {
        await this.closePipeline(userId);
      }

      log.info(`Creating Whisper pipeline for ${username} (${userId})`);

      // Initialize buffer for this user
      this.audioBuffers.set(userId, []);
      this.preBuffers.set(userId, []);
      this.isSpeaking.set(userId, false);

      // Decode Opus → PCM (16kHz mono for Whisper)
      const decoder = new prism.opus.Decoder({
        rate: 16000, // Whisper works best with 16kHz
        channels: 1, // Mono
        frameSize: 960,
      });

      // Track audio energy for simple VAD
      let energyBuffer: number[] = [];
      const ENERGY_THRESHOLD = 0.005; // Lower threshold for Darija (softer speech)
      const ENERGY_WINDOW = 5; // Check last 5 chunks
      const PRE_BUFFER_CHUNKS = 15; // ~300ms at 20ms/chunk (NUCLEAR: catch speech starts)

      decoder.on('data', (pcmChunk: Buffer) => {
        // Calculate energy (simple VAD)
        let sum = 0;
        for (let i = 0; i < pcmChunk.length; i += 2) {
          const sample = pcmChunk.readInt16LE(i) / 32768.0;
          sum += sample * sample;
        }
        const energy = Math.sqrt(sum / (pcmChunk.length / 2));
        
        energyBuffer.push(energy);
        if (energyBuffer.length > ENERGY_WINDOW) {
          energyBuffer.shift();
        }

        const avgEnergy = energyBuffer.reduce((a, b) => a + b, 0) / energyBuffer.length;
        const hasSpeech = avgEnergy > ENERGY_THRESHOLD;

        if (hasSpeech) {
          // Speech detected - buffer audio
          if (!this.isSpeaking.get(userId)) {
            this.isSpeaking.set(userId, true);
            log.info(`🎤 SPEECH START: ${username}`);
            this.emit('speechStart', { userId, username });

            // Prepend pre-buffer to catch the start of the word
            const buffer = this.audioBuffers.get(userId)!;
            const preBuffer = this.preBuffers.get(userId)!;
            buffer.push(...preBuffer);
            preBuffer.length = 0; // Clear pre-buffer
          }

          // Add chunk to buffer
          const buffer = this.audioBuffers.get(userId)!;
          buffer.push(pcmChunk);

          // Clear silence timer
          const timer = this.silenceTimers.get(userId);
          if (timer) {
            clearTimeout(timer);
          }

          // Set new silence timer
          const silenceTimer = setTimeout(() => {
            this.processSpeech(userId, username);
          }, this.SILENCE_THRESHOLD_MS);

          this.silenceTimers.set(userId, silenceTimer);
        } else {
          // Silence - but keep buffering if we're in the middle of speech
          if (this.isSpeaking.get(userId)) {
            const buffer = this.audioBuffers.get(userId)!;
            buffer.push(pcmChunk);
          } else {
            // Not speaking - add to pre-buffer (rolling window)
            const preBuffer = this.preBuffers.get(userId)!;
            preBuffer.push(pcmChunk);
            if (preBuffer.length > PRE_BUFFER_CHUNKS) {
              preBuffer.shift(); // Keep only last ~300ms
            }
          }
        }
      });

      decoder.on('error', (error) => {
        log.error(`Decoder error for ${username}`, error);
      });

      // Pipe Opus stream to decoder
      (opusStream as any).pipe(decoder);

      const pipeline: AudioPipeline = {
        userId,
        username,
        audioStream: opusStream as any,
        vadStream: decoder as any,
        resampledStream: null as any,
        deepgramConnection: null as any,
        isActive: true,
        createdAt: Date.now(),
      };

      this.activePipelines.set(userId, pipeline);

      log.info(`Whisper pipeline created for ${username}`, {
        userId,
        format: 'Opus → PCM 16kHz mono → Whisper',
        pipelineCount: this.activePipelines.size,
      });

      this.emit('pipelineCreated', { userId, username });

      return pipeline;
    } catch (error) {
      log.error(`Failed to create pipeline for ${username}`, error);
      throw error;
    }
  }

  /**
   * Process buffered speech and send to Whisper
   */
  private async processSpeech(userId: string, username: string): Promise<void> {
    try {
      this.isSpeaking.set(userId, false);
      log.info(`🔇 SPEECH END: ${username}`);
      this.emit('speechEnd', { userId, username });

      const buffer = this.audioBuffers.get(userId);
      if (!buffer || buffer.length === 0) {
        log.debug(`No audio buffered for ${username}`);
        return;
      }

      // Concatenate all PCM chunks
      const audioData = Buffer.concat(buffer);
      const durationMs = (audioData.length / 2 / 16000) * 1000; // 16-bit samples, 16kHz

      log.info(`Processing ${durationMs.toFixed(0)}ms of audio for ${username}`);

      // Clear buffer
      this.audioBuffers.set(userId, []);

      // Skip if too short
      if (durationMs < this.MIN_AUDIO_LENGTH_MS) {
        log.debug(`Audio too short (${durationMs.toFixed(0)}ms), skipping`);
        return;
      }

      // Create WAV file (Whisper requires proper audio format)
      const wavBuffer = this.createWavBuffer(audioData, 16000, 1);

      // Transcribe with Groq Whisper
      const result = await groqService.transcribe(wavBuffer);

      if (result.text && result.text.trim().length > 0) {
        // Emit transcription result
        const transcriptionResult: TranscriptionResult = {
          userId,
          username,
          text: result.text,
          language: result.language,
          confidence: 1.0, // Whisper doesn't provide confidence
          timestamp: Date.now(),
          isFinal: true, // Whisper always returns final results
        };

        log.info(`✅ TRANSCRIPTION: ${username}`, {
          text: result.text,
          language: result.language,
        });

        this.emit('transcription', transcriptionResult);
      }
    } catch (error) {
      log.error(`Failed to process speech for ${username}`, error);
    }
  }

  /**
   * Create WAV buffer from PCM data
   */
  private createWavBuffer(pcmData: Buffer, sampleRate: number, channels: number): Buffer {
    const header = Buffer.alloc(44);
    
    // RIFF header
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcmData.length, 4);
    header.write('WAVE', 8);
    
    // fmt chunk
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16); // Chunk size
    header.writeUInt16LE(1, 20); // Audio format (PCM)
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * channels * 2, 28); // Byte rate
    header.writeUInt16LE(channels * 2, 32); // Block align
    header.writeUInt16LE(16, 34); // Bits per sample
    
    // data chunk
    header.write('data', 36);
    header.writeUInt32LE(pcmData.length, 40);
    
    return Buffer.concat([header, pcmData]);
  }

  /**
   * Close pipeline for a user
   */
  async closePipeline(userId: string): Promise<void> {
    const pipeline = this.activePipelines.get(userId);
    
    if (!pipeline) {
      return;
    }

    try {
      log.info(`Closing pipeline for ${pipeline.username}`, { userId });

      // Clear timers
      const timer = this.silenceTimers.get(userId);
      if (timer) {
        clearTimeout(timer);
        this.silenceTimers.delete(userId);
      }

      // Clear buffers
      this.audioBuffers.delete(userId);
      this.preBuffers.delete(userId);
      this.isSpeaking.delete(userId);

      // Destroy streams
      if (pipeline.vadStream) {
        pipeline.vadStream.destroy();
      }

      if (pipeline.audioStream) {
        pipeline.audioStream.destroy();
      }

      pipeline.isActive = false;
      this.activePipelines.delete(userId);

      log.info(`Pipeline closed for ${pipeline.username}`, {
        userId,
        remainingPipelines: this.activePipelines.size,
      });

      this.emit('pipelineClosed', { userId, username: pipeline.username });
    } catch (error) {
      log.error(`Error closing pipeline for user ${userId}`, error);
    }
  }

  /**
   * Close all pipelines
   */
  async closeAll(): Promise<void> {
    const userIds = Array.from(this.activePipelines.keys());
    log.info(`Closing ${userIds.length} active pipelines`);

    await Promise.all(userIds.map(userId => this.closePipeline(userId)));
  }

  /**
   * Get pipeline for a user
   */
  getPipeline(userId: string): AudioPipeline | undefined {
    return this.activePipelines.get(userId);
  }

  /**
   * Check if user has active pipeline
   */
  hasPipeline(userId: string): boolean {
    return this.activePipelines.has(userId);
  }

  /**
   * Get all active user IDs
   */
  getActiveUserIds(): string[] {
    return Array.from(this.activePipelines.keys());
  }

  /**
   * Get active pipeline count
   */
  getActiveCount(): number {
    return this.activePipelines.size;
  }

  /**
   * Get statistics
   */
  getStats(): {
    activePipelines: number;
    users: Array<{ userId: string; username: string; activeTime: number }>;
  } {
    const users = Array.from(this.activePipelines.values()).map(p => ({
      userId: p.userId,
      username: p.username,
      activeTime: Date.now() - p.createdAt,
    }));

    return {
      activePipelines: this.activePipelines.size,
      users,
    };
  }
}

/**
 * Export singleton instance
 */
export const streamManager = new StreamManager();
