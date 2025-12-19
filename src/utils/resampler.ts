/**
 * Audio resampler using prism-media and FFmpeg
 * Converts Discord's 48kHz stereo Opus to 16kHz mono PCM for Deepgram
 */

import prism from 'prism-media';
import { Transform, PassThrough, pipeline } from 'stream';
import { logger } from './logger';
import { config } from '../config';

const log = logger.withContext('Resampler');

export interface ResamplerConfig {
  inputSampleRate: number;
  inputChannels: number;
  outputSampleRate: number;
  outputChannels: number;
  bitDepth: number;
}

/**
 * Audio Resampler for real-time stream processing
 * Uses FFmpeg for efficient conversion
 */
export class AudioResampler {
  private config: ResamplerConfig;

  constructor(
    inputSampleRate: number = 48000,
    outputSampleRate: number = config.audio.deepgramSampleRate
  ) {
    this.config = {
      inputSampleRate,
      inputChannels: 2, // Discord outputs stereo
      outputSampleRate,
      outputChannels: 1, // Deepgram expects mono
      bitDepth: 16, // 16-bit PCM
    };

    log.info('Audio resampler initialized with 5x volume boost', this.config);
  }

  /**
   * Create a resampling transform stream
   * Converts 48kHz stereo to 16kHz mono PCM
   */
  createResampleStream(): Transform {
    try {
      // Create FFmpeg transcoder
      const transcoder = new prism.FFmpeg({
        args: [
          '-analyzeduration', '0',
          '-loglevel', '0',
          '-f', 's16le', // Input format: signed 16-bit little-endian PCM
          '-ar', this.config.inputSampleRate.toString(), // Input sample rate
          '-ac', this.config.inputChannels.toString(), // Input channels
          '-i', '-', // Input from stdin
          '-filter:a', 'volume=5.0', // Boost volume 5x for Deepgram recognition
          '-f', 's16le', // Output format
          '-ar', this.config.outputSampleRate.toString(), // Output sample rate
          '-ac', this.config.outputChannels.toString(), // Output channels: mono
          '-acodec', 'pcm_s16le', // Audio codec
          'pipe:1', // Output to stdout
        ],
      });

      transcoder.on('error', (error) => {
        log.error('FFmpeg transcoder error', error);
      });

      transcoder.on('close', (code) => {
        log.debug('FFmpeg transcoder closed', { code });
      });

      log.debug('Resampling stream created');
      return transcoder;
    } catch (error) {
      log.error('Failed to create resampling stream', error);
      throw error;
    }
  }

  /**
   * Create Opus decoder (Discord -> PCM)
   */
  createOpusDecoder(): Transform {
    try {
      const decoder = new prism.opus.Decoder({
        rate: this.config.inputSampleRate,
        channels: this.config.inputChannels,
        frameSize: 960,
      });

      decoder.on('error', (error) => {
        log.error('Opus decoder error', error);
      });

      log.debug('Opus decoder created');
      return decoder;
    } catch (error) {
      log.error('Failed to create Opus decoder', error);
      throw error;
    }
  }

  /**
   * Create a complete audio pipeline: Opus -> PCM -> Resampled PCM
   * This is the recommended way to process Discord audio for Deepgram
   */
  createFullPipeline(): PassThrough {
    const output = new PassThrough();

    try {
      const opusDecoder = this.createOpusDecoder();
      const resampler = this.createResampleStream();

      // Chain: Opus -> PCM -> Resampled PCM
      pipeline(
        opusDecoder,
        resampler,
        output,
        (error) => {
          if (error) {
            log.error('Audio pipeline error', error);
            output.destroy(error);
          }
        }
      );

      log.debug('Full audio pipeline created');
    } catch (error) {
      log.error('Failed to create audio pipeline', error);
      throw error;
    }

    return output;
  }

  /**
   * Simple resampling without Opus decoding (for already-decoded PCM)
   */
  createSimpleResample(): Transform {
    return this.createResampleStream();
  }

  /**
   * Convert sample rate (utility function for manual conversion)
   */
  static convertSampleRate(
    buffer: Buffer,
    fromRate: number,
    toRate: number,
    channels: number = 1
  ): Buffer {
    if (fromRate === toRate) return buffer;

    const ratio = toRate / fromRate;
    const sampleSize = 2; // 16-bit = 2 bytes
    const inputSamples = buffer.length / sampleSize / channels;
    const outputSamples = Math.floor(inputSamples * ratio);
    const outputBuffer = Buffer.alloc(outputSamples * sampleSize * channels);

    for (let i = 0; i < outputSamples; i++) {
      const inputIndex = Math.floor(i / ratio);
      for (let ch = 0; ch < channels; ch++) {
        const inputOffset = (inputIndex * channels + ch) * sampleSize;
        const outputOffset = (i * channels + ch) * sampleSize;
        const sample = buffer.readInt16LE(inputOffset);
        outputBuffer.writeInt16LE(sample, outputOffset);
      }
    }

    return outputBuffer;
  }

  /**
   * Convert stereo to mono (utility function)
   */
  static stereoToMono(stereoBuffer: Buffer): Buffer {
    const monoBuffer = Buffer.alloc(stereoBuffer.length / 2);
    for (let i = 0; i < monoBuffer.length; i += 2) {
      const left = stereoBuffer.readInt16LE(i * 2);
      const right = stereoBuffer.readInt16LE(i * 2 + 2);
      const mono = Math.floor((left + right) / 2);
      monoBuffer.writeInt16LE(mono, i);
    }
    return monoBuffer;
  }

  /**
   * Get current configuration
   */
  getConfig(): ResamplerConfig {
    return { ...this.config };
  }
}
