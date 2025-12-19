/**
 * Smart Sentinel Discord Voice Bot
 * Main orchestration and Discord client setup
 */

import { Client, GatewayIntentBits, VoiceChannel, REST, Routes, SlashCommandBuilder } from 'discord.js';
import { config } from './config';
import { logger } from './utils/logger';
import { voiceManager } from './core/voiceConnection';
import { deepgramService } from './services/deepgram';
import { groqService } from './services/groq';
import { cartesiaService } from './services/cartesia';
import { conversationHistory } from './memory/shortTerm';
import { vectorMemory } from './memory/vectorStore';
import { factExtractor } from './memory/factExtractor';
import { logicGate } from './core/logicGate';
import { metricsTracker } from './utils/metrics';
import { TranscriptionResult, Message } from './types';
import { buildGreetingMessage } from './prompts/system';

const log = logger.withContext('Main');

/**
 * Discord Bot Client
 */
class SmartSentinelBot {
  private client: Client;
  private isReady: boolean = false;

  constructor() {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
      ],
    });

    this.setupEventHandlers();
  }

  /**
   * Setup Discord event handlers
   */
  private setupEventHandlers(): void {
    this.client.once('ready', async () => {
      log.info(`Bot logged in as ${this.client.user?.tag}`);
      this.isReady = true;

      // FIX #1: Inject Discord client into voiceManager for username resolution
      voiceManager.setClient(this.client);

      // Register slash commands
      await this.registerCommands();

      // Start fact extractor
      factExtractor.start();

      log.info(`${config.bot.name} is ready to join voice channels!`);
    });

    this.client.on('interactionCreate', async (interaction) => {
      if (!interaction.isChatInputCommand()) return;

      try {
        await this.handleCommand(interaction as any);
      } catch (error) {
        log.error('Command error', error);
        await interaction.reply({ content: 'An error occurred!', ephemeral: true });
      }
    });

    // Setup transcription handler
    deepgramService.on('transcription', async (result: TranscriptionResult) => {
      await this.handleTranscription(result);
    });
  }

  /**
   * Register slash commands
   */
  private async registerCommands(): Promise<void> {
    const commands = [
      new SlashCommandBuilder()
        .setName('join')
        .setDescription('Join your voice channel'),
      
      new SlashCommandBuilder()
        .setName('leave')
        .setDescription('Leave the voice channel'),
      
      new SlashCommandBuilder()
        .setName('forget')
        .setDescription('Clear your memory from the bot'),
      
      new SlashCommandBuilder()
        .setName('stats')
        .setDescription('Show bot performance statistics'),
    ].map(command => command.toJSON());

    const rest = new REST({ version: '10' }).setToken(config.discord.token);

    try {
      log.info('Registering slash commands...');
      
      await rest.put(
        Routes.applicationCommands(config.discord.clientId),
        { body: commands }
      );

      log.info('Slash commands registered successfully');
    } catch (error) {
      log.error('Failed to register commands', error);
    }
  }

  /**
   * Handle slash commands
   */
  private async handleCommand(interaction: any): Promise<void> {
    const { commandName, guildId, member } = interaction;

    switch (commandName) {
      case 'join':
        await this.handleJoinCommand(interaction);
        break;
      
      case 'leave':
        await this.handleLeaveCommand(interaction);
        break;
      
      case 'forget':
        await this.handleForgetCommand(interaction);
        break;
      
      case 'stats':
        await this.handleStatsCommand(interaction);
        break;
    }
  }

  /**
   * Handle /join command
   */
  private async handleJoinCommand(interaction: any): Promise<void> {
    // Defer reply immediately to prevent timeout
    await interaction.deferReply();

    const member = interaction.member;
    const voiceChannel = member?.voice?.channel as VoiceChannel;

    if (!voiceChannel) {
      await interaction.editReply({ content: 'You need to be in a voice channel!' });
      return;
    }

    try {
      log.info('Joining voice channel', { 
        channel: voiceChannel.name, 
        guildId: voiceChannel.guild.id,
        channelId: voiceChannel.id 
      });
      
      await voiceManager.joinChannel(voiceChannel);
      
      await interaction.editReply({ content: `✅ Joined **${voiceChannel.name}**! Start speaking and I'll listen.` });
      
      // FIX #2: Delay greeting by 6 seconds to prevent Discord audio cutoff
      // Discord connection needs time to fully stabilize (especially for UDP)
      setTimeout(async () => {
        try {
          const greeting = config.bot.language === 'moroccan' 
            ? 'السلام عليكم! أنا ليكس. نتكلم معاك بالدارجة المغربية'
            : `Hello! I'm ${config.bot.name}. I'm ready to chat!`;
          
          log.info('Sending greeting (after 6s delay)', { language: config.bot.language });
          const ttsOutput = await cartesiaService.generateSpeech(greeting, config.bot.language);
          await voiceManager.playAudio(voiceChannel.guild.id, ttsOutput.audioStream);
        } catch (error) {
          log.error('Failed to send greeting', error);
        }
      }, 6000);
      
      log.info('Join command completed successfully');
    } catch (error) {
      log.error('Failed to join channel', error);
      await interaction.editReply({ content: '❌ Failed to join voice channel. Check logs for details.' });
    }
  }

  /**
   * Handle /leave command
   */
  private async handleLeaveCommand(interaction: any): Promise<void> {
    await interaction.deferReply();
    
    const guildId = interaction.guildId;

    if (!voiceManager.isConnected(guildId)) {
      await interaction.editReply({ content: '❌ Not in a voice channel!' });
      return;
    }

    try {
      await voiceManager.leaveChannel(guildId);
      await interaction.editReply({ content: '👋 Left voice channel!' });
    } catch (error) {
      log.error('Failed to leave channel', error);
      await interaction.editReply({ content: '❌ Failed to leave voice channel!' });
    }
  }

  /**
   * Handle /forget command
   */
  private async handleForgetCommand(interaction: any): Promise<void> {
    const userId = interaction.user.id;

    try {
      const count = await vectorMemory.deleteUserFacts(userId);
      await interaction.reply({ content: `Cleared ${count} facts from memory!`, ephemeral: true });
    } catch (error) {
      log.error('Failed to clear memory', error);
      await interaction.reply({ content: 'Failed to clear memory!', ephemeral: true });
    }
  }

  /**
   * Handle /stats command
   */
  private async handleStatsCommand(interaction: any): Promise<void> {
    const summary = metricsTracker.getSummary();
    await interaction.reply({ content: `\`\`\`\n${summary}\n\`\`\``, ephemeral: true });
  }

  /**
   * Handle transcription from Deepgram
   */
  private async handleTranscription(result: TranscriptionResult): Promise<void> {
    try {
      const { userId, username, text, language, isFinal } = result;
      
      log.info('Transcription received', { username, text, language });

      // CRITICAL FILTER: Only respond to FINAL transcripts (ignore interim)
      if (!isFinal) {
        log.debug('Skipping interim transcript', { text });
        return;
      }

      // CRITICAL FILTER: Skip empty transcripts (breathing, silence)
      if (!text || text.trim().length === 0) {
        log.debug('Skipping empty transcript');
        return;
      }

      // Find guild ID (simplified - in production, track this properly)
      const guildId = voiceManager.getActiveGuildIds()[0];
      if (!guildId) return;

      // Create message object
      const message: Message = {
        userId,
        username,
        text,
        language,
        timestamp: Date.now(),
        guildId,
      };

      // Add to conversation history
      conversationHistory.addMessage(guildId, message);

      // Check if bot should respond
      const decision = logicGate.shouldRespond(message, guildId, 'message');

      if (!decision.shouldRespond) {
        log.info('Not responding', { reason: decision.reason, text: message.text });
        return;
      }

      log.info('Responding to message', { triggeredBy: decision.triggeredBy });

      // Process response
      await this.generateAndPlayResponse(guildId, message);
    } catch (error) {
      log.error('Error handling transcription', error);
    }
  }

  /**
   * Generate and play bot response
   */
  private async generateAndPlayResponse(guildId: string, userMessage: Message): Promise<void> {
    const startTime = Date.now();

    try {
      // Get conversation history
      const history = conversationHistory.getRecent(guildId, 10);

      // Search for relevant memory facts
      const memoryFacts = await vectorMemory.searchRelevant(userMessage.text);

      log.debug('Retrieved memory', { factsCount: memoryFacts.length });

      // Generate response with LLM
      const llmResponse = await groqService.generateResponse(
        userMessage.text,
        history,
        memoryFacts,
        userMessage.language
      );

      metricsTracker.recordLLM(llmResponse.latencyMs, llmResponse.tokensUsed);

      log.info('LLM response generated', { text: llmResponse.text });

      // Generate speech with TTS
      const ttsOutput = await cartesiaService.generateSpeech(
        llmResponse.text,
        llmResponse.language
      );

      metricsTracker.recordTTS(ttsOutput.latencyMs, llmResponse.text.length * 100); // Estimated

      // Play audio in voice channel
      await voiceManager.playAudio(guildId, ttsOutput.audioStream);

      const totalLatency = Date.now() - startTime;
      metricsTracker.recordPipeline(totalLatency);

      log.info('Response complete', { totalLatencyMs: totalLatency });
    } catch (error) {
      log.error('Failed to generate response', error);
    }
  }

  /**
   * Start the bot
   */
  async start(): Promise<void> {
    try {
      log.info('Starting Smart Sentinel Bot...');
      log.info(`Bot Name: ${config.bot.name}`);
      
      // Test encryption libraries
      try {
        const sodium = await import('libsodium-wrappers');
        await sodium.ready;
        log.info('✓ Libsodium encryption library loaded');
      } catch (error) {
        log.error('✗ Failed to load libsodium - voice connections may fail!', error);
      }
      
      // Test opus
      try {
        require('opusscript');
        log.info('✓ OpusScript codec loaded');
      } catch (error) {
        log.warn('✗ OpusScript not found - using fallback');
      }

      await this.client.login(config.discord.token);
    } catch (error) {
      log.error('Failed to start bot', error);
      throw error;
    }
  }

  /**
   * Graceful shutdown
   */
  async shutdown(): Promise<void> {
    log.info('Shutting down bot...');

    try {
      // Stop fact extractor
      factExtractor.stop();

      // Leave all voice channels
      await voiceManager.leaveAll();

      // Close Deepgram connections
      await deepgramService.closeAll();

      // Destroy Discord client
      this.client.destroy();

      log.info('Bot shut down successfully');
    } catch (error) {
      log.error('Error during shutdown', error);
    }
  }
}

/**
 * Main entry point
 */
async function main() {
  log.info('='.repeat(50));
  log.info('🤖 Smart Sentinel Discord Voice Bot');
  log.info('='.repeat(50));

  const bot = new SmartSentinelBot();

  // Handle graceful shutdown
  process.on('SIGINT', async () => {
    log.info('\nReceived SIGINT, shutting down gracefully...');
    await bot.shutdown();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    log.info('\nReceived SIGTERM, shutting down gracefully...');
    await bot.shutdown();
    process.exit(0);
  });

  process.on('unhandledRejection', (error) => {
    log.error('Unhandled rejection', error);
  });

  process.on('uncaughtException', (error) => {
    log.error('Uncaught exception', error);
    process.exit(1);
  });

  // Start the bot
  await bot.start();
}

// Run
main().catch((error) => {
  log.error('Fatal error', error);
  process.exit(1);
});
