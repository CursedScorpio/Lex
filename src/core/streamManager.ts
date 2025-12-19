/**
 * Audio Stream Manager
 * Manages per-user audio pipelines (VAD → Resampler → Deepgram)
 */

import { EventEmitter } from 'events';
import { AudioPipeline } from '../types';
import { VoiceActivityDetector } from '../utils/vad';
import { AudioResampler } from '../utils/resampler';
import { deepgramService } from '../services/deepgram';
import { logger } from '../utils/logger';
import { PassThrough } from 'stream';

const log = logger.withContext('StreamManager');

/**
 * Stream Manager
 * Orchestrates audio processing pipelines for multiple users
 */
export class StreamManager extends EventEmitter {
  private activePipelines: Map<string, AudioPipeline> = new Map();
  private vad: VoiceActivityDetector;

  constructor() {
    super();
    this.vad = new VoiceActivityDetector();
    log.info('Stream manager initialized');
  }

  /**
   * Create audio pipeline for a user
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

      log.info(`Creating audio pipeline for ${username} (${userId})`);

      // OPUS BYPASS MODE - Send raw Discord Opus directly to Deepgram
      // No decoding, no resampling, no VAD - zero processing!
      log.info('🚀 OPUS BYPASS MODE - Raw Discord Opus → Deepgram (zero transcoding)');

      // Create Deepgram connection with raw Opus stream
      const deepgramConnection = await deepgramService.createUserTranscription(
        userId,
        username,
        opusStream  // Send RAW Opus packets directly!
      );

      const pipeline: AudioPipeline = {
        userId,
        username,
        audioStream: opusStream as any,
        vadStream: null as any, // Not used in Opus bypass mode
        resampledStream: null as any, // Not used in Opus bypass mode
        deepgramConnection,
        isActive: true,
        createdAt: Date.now(),
      };

      this.activePipelines.set(userId, pipeline);

      log.info(`Audio pipeline created for ${username} (Opus bypass)`, {
        userId,
        format: 'Raw Opus 48kHz stereo',
        pipelineCount: this.activePipelines.size,
      });

      // Handle pipeline errors (minimal - Opus bypass has no processing streams)
      opusStream.on('error', (error) => {
        log.error(`Opus stream error for ${username}`, error);
        this.closePipeline(userId);
      });

      this.emit('pipelineCreated', { userId, username });

      return pipeline;
    } catch (error) {
      log.error(`Failed to create pipeline for ${username}`, error);
      throw error;
    }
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

      // Close Deepgram connection
      if (pipeline.deepgramConnection) {
        await deepgramService.closeUserTranscription(userId);
      }

      // Destroy streams
      if (pipeline.vadStream) {
        pipeline.vadStream.destroy();
      }

      if (pipeline.resampledStream) {
        pipeline.resampledStream.destroy();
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
