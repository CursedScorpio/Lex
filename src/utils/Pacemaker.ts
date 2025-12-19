/**
 * Pacemaker Stream
 * Throttles PCM audio buffer to simulate real-time playback
 * Prevents instant buffer consumption by Discord.js AudioPlayer
 */

import { Readable } from 'stream';
import { logger } from './logger';

const log = logger.withContext('Pacemaker');

export interface PacemakerConfig {
  sampleRate: number;  // e.g., 48000
  channels: number;    // e.g., 2 (stereo)
  bitDepth: number;    // e.g., 16 (for pcm_s16le)
  chunkDuration: number; // Duration in ms (e.g., 20ms)
}

/**
 * Pacemaker - Throttles audio buffer to real-time playback speed
 * 
 * Purpose: Discord.js AudioPlayer consumes Readable.from(buffer) instantly,
 * causing the player to think playback is complete in milliseconds.
 * This class pushes audio data at the correct sample rate (e.g., 48kHz),
 * simulating a real microphone or WebSocket stream.
 */
export class Pacemaker extends Readable {
  private buffer: Buffer;
  private position: number = 0;
  private chunkSize: number;
  private interval: NodeJS.Timeout | null = null;
  private config: PacemakerConfig;

  constructor(buffer: Buffer, config: Partial<PacemakerConfig> = {}) {
    super();

    this.buffer = buffer;

    // Default: 48kHz stereo 16-bit PCM, 20ms chunks
    this.config = {
      sampleRate: config.sampleRate || 48000,
      channels: config.channels || 2,
      bitDepth: config.bitDepth || 16,
      chunkDuration: config.chunkDuration || 20, // 20ms frames (standard)
    };

    // Calculate chunk size in bytes
    // Formula: sampleRate * channels * (bitDepth/8) * (chunkDuration/1000)
    // Example: 48000 * 2 * 2 * 0.02 = 3840 bytes per 20ms chunk
    this.chunkSize = Math.floor(
      (this.config.sampleRate * this.config.channels * (this.config.bitDepth / 8) * this.config.chunkDuration) / 1000
    );

    log.info('Pacemaker initialized', {
      bufferSize: this.buffer.length,
      chunkSize: this.chunkSize,
      chunkDuration: this.config.chunkDuration,
      totalChunks: Math.ceil(this.buffer.length / this.chunkSize),
      estimatedDuration: Math.round((this.buffer.length / this.chunkSize) * this.config.chunkDuration),
    });
  }

  _read(): void {
    if (!this.interval) {
      this.startPacing();
    }
  }

  _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    callback(error);
  }

  private startPacing(): void {
    log.debug('Starting paced playback', {
      chunkDuration: this.config.chunkDuration,
      chunkSize: this.chunkSize,
    });

    // Push chunks at real-time intervals
    this.interval = setInterval(() => {
      if (this.position >= this.buffer.length) {
        // All data pushed - signal end of stream
        this.push(null);
        if (this.interval) {
          clearInterval(this.interval);
          this.interval = null;
        }
        log.debug('Pacemaker finished', {
          totalBytesPushed: this.position,
        });
        return;
      }

      // Extract next chunk
      const end = Math.min(this.position + this.chunkSize, this.buffer.length);
      const chunk = this.buffer.slice(this.position, end);
      this.position = end;

      // Push to stream
      const canContinue = this.push(chunk);
      if (!canContinue) {
        log.debug('Backpressure detected - pausing pacing');
        // Stream is applying backpressure, pause until _read is called again
        if (this.interval) {
          clearInterval(this.interval);
          this.interval = null;
        }
      }
    }, this.config.chunkDuration);
  }
}
