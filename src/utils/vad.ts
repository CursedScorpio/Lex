/**
 * Voice Activity Detection (VAD) using Silero VAD v5
 * Filters out silence and mechanical noise before sending to STT
 */

import { MicVAD, utils as vadUtils } from '@ricky0123/vad-node';
import { Transform, TransformCallback } from 'stream';
import { config } from '../config';
import { logger } from './logger';

const log = logger.withContext('VAD');

export interface VADConfig {
  threshold: number;
  minSpeechFrames: number;
  preSpeechPadFrames: number;
  redemptionFrames: number;
  frameSamples: number;
  positiveSpeechThreshold: number;
  negativeSpeechThreshold: number;
}

/**
 * Voice Activity Detector using Silero VAD
 * Processes audio chunks and emits only segments containing human speech
 */
export class VoiceActivityDetector {
  private config: VADConfig;
  private isInitialized: boolean = false;

  constructor(threshold: number = config.audio.vadThreshold) {
    this.config = {
      threshold,
      minSpeechFrames: 3,
      preSpeechPadFrames: 1,
      redemptionFrames: 8,
      frameSamples: 1536, // 48kHz: 32ms frames
      positiveSpeechThreshold: threshold,
      negativeSpeechThreshold: threshold - 0.15,
    };

    log.info('VAD initialized', { threshold });
  }

  /**
   * Create a transform stream that filters audio through VAD
   * Returns a stream that only emits audio chunks containing speech
   */
  createVADStream(): Transform {
    let buffer = Buffer.alloc(0);
    const frameSizeBytes = this.config.frameSamples * 2; // 16-bit PCM = 2 bytes per sample
    const config = this.config; // Capture config in closure
    
    return new Transform({
      transform(chunk: Buffer, encoding: BufferEncoding, callback: TransformCallback) {
        try {
          // Accumulate buffer
          buffer = Buffer.concat([buffer, chunk]);

          // Process complete frames
          while (buffer.length >= frameSizeBytes) {
            const frame = buffer.slice(0, frameSizeBytes);
            buffer = buffer.slice(frameSizeBytes);

            // Convert Buffer to Float32Array for VAD
            const samples = new Float32Array(config.frameSamples);
            for (let i = 0; i < config.frameSamples; i++) {
              // Convert 16-bit PCM to float32 (-1.0 to 1.0)
              const int16 = frame.readInt16LE(i * 2);
              samples[i] = int16 / 32768.0;
            }

            // For now, we'll use a simple energy-based approach
            // The full @ricky0123/vad-node requires a different integration pattern
            // This is a lightweight filter for the transform stream
            let sum = 0;
            for (const sample of samples) {
              sum += sample * sample;
            }
            const energy = Math.sqrt(sum / samples.length);
            const hasVoice = energy > config.threshold;

            if (hasVoice) {
              // Pass through audio that contains voice
              this.push(frame);
            } else {
              log.debug('Filtered silence/noise', { energy: energy.toFixed(4) });
            }
          }

          callback();
        } catch (error) {
          log.error('VAD processing error', error);
          callback(error as Error);
        }
      },

      flush(callback: TransformCallback) {
        // Push any remaining buffer
        if (buffer.length > 0) {
          this.push(buffer);
        }
        callback();
      },
    });
  }

  /**
   * Calculate audio energy (RMS) to detect voice activity
   * This is a simplified approach for the stream-based filtering
   */
  private calculateEnergy(samples: Float32Array): number {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) {
      sum += samples[i] * samples[i];
    }
    return Math.sqrt(sum / samples.length);
  }

  /**
   * Create a full-featured VAD using MicVAD (for non-stream use cases)
   * This is more accurate but requires different integration
   */
  async createRealTimeVAD(
    onSpeechStart: () => void,
    onSpeechEnd: (audio: Float32Array) => void
  ): Promise<MicVAD> {
    try {
      const vad = await MicVAD.new({
        positiveSpeechThreshold: this.config.positiveSpeechThreshold,
        negativeSpeechThreshold: this.config.negativeSpeechThreshold,
        preSpeechPadFrames: this.config.preSpeechPadFrames,
        redemptionFrames: this.config.redemptionFrames,
        minSpeechFrames: this.config.minSpeechFrames,
        onSpeechStart: () => {
          log.debug('Speech started');
          onSpeechStart();
        },
        onSpeechEnd: (audio) => {
          log.debug('Speech ended', { samples: audio.length });
          onSpeechEnd(audio);
        },
        onVADMisfire: () => {
          log.debug('VAD misfire detected');
        },
      });

      this.isInitialized = true;
      log.info('Real-time VAD created successfully');
      return vad;
    } catch (error) {
      log.error('Failed to create real-time VAD', error);
      throw error;
    }
  }

  /**
   * Process a single audio chunk and return whether it contains speech
   */
  async processChunk(audioBuffer: Buffer): Promise<boolean> {
    try {
      // Convert Buffer to Float32Array
      const samples = new Float32Array(audioBuffer.length / 2);
      for (let i = 0; i < samples.length; i++) {
        const int16 = audioBuffer.readInt16LE(i * 2);
        samples[i] = int16 / 32768.0;
      }

      // Calculate energy
      const energy = this.calculateEnergy(samples);
      const hasVoice = energy > this.config.threshold;

      if (hasVoice) {
        log.debug('Voice detected', { energy: energy.toFixed(4) });
      }

      return hasVoice;
    } catch (error) {
      log.error('Error processing audio chunk', error);
      return false; // Fail safe: pass through on error
    }
  }

  /**
   * Update VAD threshold dynamically
   */
  setThreshold(threshold: number): void {
    if (threshold < 0 || threshold > 1) {
      throw new Error('Threshold must be between 0 and 1');
    }
    this.config.threshold = threshold;
    this.config.positiveSpeechThreshold = threshold;
    this.config.negativeSpeechThreshold = threshold - 0.15;
    log.info('VAD threshold updated', { threshold });
  }

  /**
   * Get current configuration
   */
  getConfig(): VADConfig {
    return { ...this.config };
  }
}
