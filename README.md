# Smart Sentinel Discord Voice Bot

A production-ready Discord voice bot built with the 2025 "Speed & Smarts" stack:
- **STT**: Deepgram Nova-3 (<300ms latency, multi-language, smart formatting)
- **LLM**: Llama 3.3 70B via Groq (~300 tokens/sec, 25x cheaper than GPT-4o)
- **TTS**: Cartesia Sonic (35ms latency, 70% cheaper than ElevenLabs)
- **VAD**: Silero VAD v5 via @ricky0123/vad-node (local filtering)

## Architecture

```
Discord Voice Stream (per user)
   │
   ▼
[Stage 1: Local VAD] → Drop silence/noise (CPU only, Free)
   │
   ▼
[Stage 2: Deepgram Nova-3] → Transcribe Audio (Cheap, <300ms)
   │
   ▼
[Stage 3: Logic Gate] → "Should I respond?" (Regex/History/Context)
   │    └→ NO:  Update Memory, Do Nothing
   │    └→ YES: Query Vector Memory (Top-3 facts)
   │             ↓
   │         [Groq LLM] → Generate Response
   │             ↓
   │         [Cartesia TTS] → Synthesize Audio (35ms)
   │             ↓
   │         Discord Voice Output
```

## Key Features

- ✅ **Multi-Speaker Support**: Separate audio streams per user with automatic speaker labeling
- ✅ **Multi-Language**: Auto-detects language and responds in the same language
- ✅ **Smart Memory**: Auto-extracts user facts every 5 minutes using LLM
- ✅ **Cost Efficient**: 3-stage filtering prevents unnecessary API calls (~20x cheaper than OpenAI Realtime)
- ✅ **Sub-500ms Latency**: Full pipeline from speech to response in <500ms
- ✅ **Customizable Bot Name**: Configure via environment variables

## Prerequisites

1. **Node.js** >= 18.0.0
2. **FFmpeg** (required for audio resampling)
   ```bash
   # Ubuntu/Debian
   sudo apt install ffmpeg
   
   # macOS
   brew install ffmpeg
   
   # Verify installation
   ffmpeg -version
   ```

3. **API Keys**:
   - [Discord Bot Token](https://discord.com/developers/applications)
   - [Deepgram API Key](https://console.deepgram.com/)
   - [Groq API Key](https://console.groq.com/)
   - [Cartesia API Key](https://play.cartesia.ai/)

## Installation

```bash
# Clone and install dependencies
cd /home/Lex
npm install

# Copy environment template
cp .env.example .env

# Edit .env with your API keys
nano .env
```

## Discord Bot Setup

1. Go to [Discord Developer Portal](https://discord.com/developers/applications)
2. Click "New Application" → Enter bot name
3. Navigate to "Bot" tab → Click "Reset Token" → Copy token to `.env`
4. Enable **Privileged Gateway Intents**:
   - ✅ Server Members Intent
   - ✅ Message Content Intent
   - ✅ Presence Intent
5. Navigate to "OAuth2" → "URL Generator"
   - Scopes: `bot`, `applications.commands`
   - Bot Permissions: `Connect`, `Speak`, `Use Voice Activity`
6. Copy generated URL and invite bot to your server

## Configuration

Edit `.env` file:

```env
# Required
DISCORD_TOKEN=your_token_here
DEEPGRAM_API_KEY=your_key_here
GROQ_API_KEY=your_key_here
CARTESIA_API_KEY=your_key_here

# Optional (defaults shown)
BOT_NAME=Echo
VAD_THRESHOLD=0.5
MEMORY_TOP_K=3
MAX_CONVERSATION_HISTORY=20
```

## Usage

```bash
# Development mode (auto-reload)
npm run dev

# Production build
npm run build
npm start
```

### Commands

- `/join` - Join your current voice channel
- `/leave` - Disconnect from voice channel
- `/forget` - Clear your memory from the bot
- `/stats` - Show response times and API usage

## Cost Analysis

Based on 1 hour of continuous voice conversation:

| Service | Usage | Cost |
|---------|-------|------|
| Deepgram Nova-3 | ~3600s audio | $0.18 |
| Groq (Llama 3.3) | ~50k tokens | $0.03 |
| Cartesia Sonic | ~10 min speech | $0.30 |
| **Total** | | **$0.51/hour** |

Compare to OpenAI Realtime API: **~$10/hour** (20x more expensive)

## Project Structure

```
/src
  /core
    voiceConnection.ts   # Discord voice adapter
    streamManager.ts     # Per-user audio pipeline manager
    logicGate.ts         # Response trigger logic
  /services
    deepgram.ts          # Speech-to-Text wrapper
    groq.ts              # LLM interface
    cartesia.ts          # Text-to-Speech wrapper
  /memory
    vectorStore.ts       # LanceDB vector memory
    shortTerm.ts         # Conversation history (in-memory)
    factExtractor.ts     # Auto-learning background job
  /utils
    vad.ts               # Silero VAD filter
    resampler.ts         # Audio format conversion
    logger.ts            # Structured logging
    metrics.ts           # Performance tracking
  /types
    index.ts             # TypeScript interfaces
  config.ts              # Environment config loader
  index.ts               # Main orchestration
```

## Troubleshooting

### "Cannot find FFmpeg"
- Ensure FFmpeg is installed and in PATH
- Test: `ffmpeg -version`

### "Invalid Discord Token"
- Verify token in Discord Developer Portal
- Ensure no extra spaces in `.env` file

### "Voice connection drops"
- Check network stability
- Increase `MAX_AUDIO_BUFFER_MS` in `.env`

### "Bot doesn't respond"
- Check Logic Gate triggers (direct mention: "@BotName" or "BotName")
- Verify API keys are valid
- Check logs for errors

## Development

```bash
# Watch mode with auto-reload
npm run dev

# Type checking
npx tsc --noEmit

# Clean build artifacts
npm run clean
```

## License

MIT
