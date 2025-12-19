/**
 * Performance metrics and cost tracking
 * Monitors API usage, latency, and estimated costs
 */

import { EventEmitter } from 'events';
import { logger } from './logger';
import { PerformanceMetrics } from '../types';

const log = logger.withContext('Metrics');

/**
 * API cost rates (as of December 2025)
 */
const COST_RATES = {
  deepgram: 0.0005, // $0.0005 per second
  groq: {
    input: 0.00000018, // $0.18 per 1M tokens
    output: 0.00000018,
  },
  cartesia: 0.005, // $0.005 per second (~$0.30 per minute)
};

/**
 * Metrics Tracker
 * Collects and aggregates performance data
 */
export class MetricsTracker extends EventEmitter {
  private metrics: PerformanceMetrics = this.getDefaultMetrics();
  private sessionStart: number = Date.now();
  
  // Latency tracking
  private latencySamples: {
    stt: number[];
    llm: number[];
    tts: number[];
    total: number[];
  } = {
    stt: [],
    llm: [],
    tts: [],
    total: [],
  };

  constructor() {
    super();
    log.info('Metrics tracker initialized');
  }

  /**
   * Get default metrics object
   */
  private getDefaultMetrics(): PerformanceMetrics {
    return {
      sttLatencyMs: 0,
      llmLatencyMs: 0,
      ttsLatencyMs: 0,
      totalLatencyMs: 0,
      vadProcessingMs: 0,
      apiCalls: {
        deepgram: 0,
        groq: 0,
        cartesia: 0,
      },
      estimatedCost: {
        deepgram: 0,
        groq: 0,
        cartesia: 0,
        total: 0,
      },
      tokensUsed: 0,
      messagesProcessed: 0,
      responsesGenerated: 0,
    };
  }

  /**
   * Record STT (Deepgram) metrics
   */
  recordSTT(latencyMs: number, audioDurationMs: number): void {
    this.latencySamples.stt.push(latencyMs);
    this.metrics.apiCalls.deepgram++;
    
    // Cost: audio duration in seconds * rate
    const cost = (audioDurationMs / 1000) * COST_RATES.deepgram;
    this.metrics.estimatedCost.deepgram += cost;
    this.updateTotalCost();

    log.debug('STT metrics recorded', { latencyMs, cost: cost.toFixed(6) });
  }

  /**
   * Record LLM (Groq) metrics
   */
  recordLLM(latencyMs: number, tokensUsed: number): void {
    this.latencySamples.llm.push(latencyMs);
    this.metrics.apiCalls.groq++;
    this.metrics.tokensUsed += tokensUsed;
    
    // Simplified cost: assuming roughly equal input/output
    const cost = tokensUsed * COST_RATES.groq.input;
    this.metrics.estimatedCost.groq += cost;
    this.updateTotalCost();

    log.debug('LLM metrics recorded', { latencyMs, tokensUsed, cost: cost.toFixed(6) });
  }

  /**
   * Record TTS (Cartesia) metrics
   */
  recordTTS(latencyMs: number, audioDurationMs: number): void {
    this.latencySamples.tts.push(latencyMs);
    this.metrics.apiCalls.cartesia++;
    
    // Cost: audio duration in seconds * rate
    const cost = (audioDurationMs / 1000) * COST_RATES.cartesia;
    this.metrics.estimatedCost.cartesia += cost;
    this.updateTotalCost();

    log.debug('TTS metrics recorded', { latencyMs, cost: cost.toFixed(6) });
  }

  /**
   * Record complete pipeline execution
   */
  recordPipeline(totalLatencyMs: number): void {
    this.latencySamples.total.push(totalLatencyMs);
    this.metrics.messagesProcessed++;
    this.metrics.responsesGenerated++;

    // Update average latencies
    this.updateAverageLatencies();

    this.emit('pipelineComplete', {
      latencyMs: totalLatencyMs,
      totalCost: this.metrics.estimatedCost.total,
    });

    log.info('Pipeline completed', {
      latencyMs: totalLatencyMs,
      totalCost: this.metrics.estimatedCost.total.toFixed(6),
    });
  }

  /**
   * Update average latencies
   */
  private updateAverageLatencies(): void {
    this.metrics.sttLatencyMs = this.calculateAverage(this.latencySamples.stt);
    this.metrics.llmLatencyMs = this.calculateAverage(this.latencySamples.llm);
    this.metrics.ttsLatencyMs = this.calculateAverage(this.latencySamples.tts);
    this.metrics.totalLatencyMs = this.calculateAverage(this.latencySamples.total);
  }

  /**
   * Calculate average from array of numbers
   */
  private calculateAverage(samples: number[]): number {
    if (samples.length === 0) return 0;
    const sum = samples.reduce((acc, val) => acc + val, 0);
    return Math.round(sum / samples.length);
  }

  /**
   * Update total cost
   */
  private updateTotalCost(): void {
    this.metrics.estimatedCost.total =
      this.metrics.estimatedCost.deepgram +
      this.metrics.estimatedCost.groq +
      this.metrics.estimatedCost.cartesia;
  }

  /**
   * Get current metrics snapshot
   */
  getMetrics(): PerformanceMetrics {
    return { ...this.metrics };
  }

  /**
   * Get formatted metrics summary
   */
  getSummary(): string {
    const uptime = Math.floor((Date.now() - this.sessionStart) / 1000);
    const hours = Math.floor(uptime / 3600);
    const minutes = Math.floor((uptime % 3600) / 60);
    const seconds = uptime % 60;

    return `
📊 Performance Metrics
━━━━━━━━━━━━━━━━━━━━━━━━
⏱️  Latency (avg):
   • STT: ${this.metrics.sttLatencyMs}ms
   • LLM: ${this.metrics.llmLatencyMs}ms
   • TTS: ${this.metrics.ttsLatencyMs}ms
   • Total: ${this.metrics.totalLatencyMs}ms

📞 API Calls:
   • Deepgram: ${this.metrics.apiCalls.deepgram}
   • Groq: ${this.metrics.apiCalls.groq}
   • Cartesia: ${this.metrics.apiCalls.cartesia}

💰 Estimated Cost:
   • Deepgram: $${this.metrics.estimatedCost.deepgram.toFixed(4)}
   • Groq: $${this.metrics.estimatedCost.groq.toFixed(4)}
   • Cartesia: $${this.metrics.estimatedCost.cartesia.toFixed(4)}
   • Total: $${this.metrics.estimatedCost.total.toFixed(4)}

📝 Usage:
   • Messages: ${this.metrics.messagesProcessed}
   • Responses: ${this.metrics.responsesGenerated}
   • Tokens: ${this.metrics.tokensUsed}

⏳ Uptime: ${hours}h ${minutes}m ${seconds}s
━━━━━━━━━━━━━━━━━━━━━━━━
`.trim();
  }

  /**
   * Get cost per message
   */
  getCostPerMessage(): number {
    if (this.metrics.messagesProcessed === 0) return 0;
    return this.metrics.estimatedCost.total / this.metrics.messagesProcessed;
  }

  /**
   * Get cost breakdown
   */
  getCostBreakdown(): {
    deepgram: number;
    groq: number;
    cartesia: number;
    total: number;
    perMessage: number;
  } {
    return {
      deepgram: this.metrics.estimatedCost.deepgram,
      groq: this.metrics.estimatedCost.groq,
      cartesia: this.metrics.estimatedCost.cartesia,
      total: this.metrics.estimatedCost.total,
      perMessage: this.getCostPerMessage(),
    };
  }

  /**
   * Reset metrics
   */
  reset(): void {
    this.metrics = this.getDefaultMetrics();
    this.latencySamples = {
      stt: [],
      llm: [],
      tts: [],
      total: [],
    };
    this.sessionStart = Date.now();
    log.info('Metrics reset');
  }

  /**
   * Export metrics for analysis
   */
  export(): {
    metrics: PerformanceMetrics;
    latencySamples: typeof this.latencySamples;
    sessionStart: number;
    sessionDuration: number;
  } {
    return {
      metrics: { ...this.metrics },
      latencySamples: { ...this.latencySamples },
      sessionStart: this.sessionStart,
      sessionDuration: Date.now() - this.sessionStart,
    };
  }

  /**
   * Log periodic summary
   */
  logSummary(): void {
    log.info('\n' + this.getSummary());
  }
}

/**
 * Export singleton instance
 */
export const metricsTracker = new MetricsTracker();

// Log summary every 5 minutes
setInterval(() => {
  if (metricsTracker.getMetrics().messagesProcessed > 0) {
    metricsTracker.logSummary();
  }
}, 300000);
