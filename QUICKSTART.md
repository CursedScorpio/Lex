# 🚀 Quick Start Guide

Get your Smart Sentinel Discord Voice Bot running in 5 minutes!

## Prerequisites

- **Node.js** 18+ ([Download](https://nodejs.org/))
- **FFmpeg** (Required for audio processing)
- **API Keys** (Free tiers available for all services)

## Step 1: Install FFmpeg

### Ubuntu/Debian
```bash
sudo apt update && sudo apt install -y ffmpeg
```

### macOS
```bash
brew install ffmpeg
```

### Verify Installation
```bash
ffmpeg -version
```

## Step 2: Get API Keys

### Discord Bot Token
1. Go to [Discord Developer Portal](https://discord.com/developers/applications)
2. Click "New Application" → Name it
3. Go to "Bot" tab → Click "Reset Token" → Copy token
4. Enable these **Privileged Gateway Intents**:
   - ✅ Server Members Intent
   - ✅ Message Content Intent
5. Go to "OAuth2" → "URL Generator"
   - Scopes: `bot`, `applications.commands`
   - Bot Permissions: `Connect`, `Speak`, `Use Voice Activity`
6. Copy the generated URL and invite bot to your server

### Deepgram API Key (STT)
1. Sign up at [Deepgram Console](https://console.deepgram.com/)
2. Free tier: $200 credit
3. Create API key → Copy it

### Groq API Key (LLM)
1. Sign up at [Groq Console](https://console.groq.com/)
2. Free tier: Generous rate limits
3. Create API key → Copy it

### Cartesia API Key (TTS)
1. Sign up at [Cartesia](https://play.cartesia.ai/)
2. Free tier available
3. Get API key from dashboard

## Step 3: Configure Environment

```bash
cd /home/Lex
cp .env.example .env
nano .env  # or use your favorite editor
```

**Fill in your keys:**
```env
DISCORD_TOKEN=your_discord_bot_token_here
DISCORD_CLIENT_ID=your_discord_client_id_here

DEEPGRAM_API_KEY=your_deepgram_key_here
GROQ_API_KEY=your_groq_key_here
CARTESIA_API_KEY=your_cartesia_key_here

# Optional: Customize bot name
BOT_NAME=Echo
```

## Step 4: Install & Run

### Development Mode (with auto-reload)
```bash
npm install
npm run dev
```

### Production Mode
```bash
npm install
npm run build
npm start
```

### Production with PM2 (Recommended)
```bash
./deploy.sh
```

## Step 5: Test in Discord

1. In your Discord server, type: `/join`
2. Bot will join your voice channel
3. Say "Hey Echo!" (or your bot name)
4. Bot will respond! 🎉

## 🎮 Commands

- `/join` - Join your voice channel
- `/leave` - Leave voice channel
- `/forget` - Clear your memory
- `/stats` - Show performance metrics

## 💡 Tips

**Trigger the bot:**
- Direct mention: "Hey Echo, what's up?"
- Questions: "Why is Docker failing?" (after 3s silence)
- Contextual: Tech questions will trigger responses

**Ignored utterances:**
- Short words: "ok", "cool", "yeah", "lol"
- < 3 characters

## 🐛 Troubleshooting

### "Cannot find FFmpeg"
```bash
# Verify FFmpeg is installed
ffmpeg -version

# Check PATH
which ffmpeg
```

### "Invalid Discord Token"
- Verify token in Discord Developer Portal
- Check for extra spaces in `.env`
- Token should start with `MTI...` or `ODc...`

### "Bot doesn't respond"
- Check the bot mentions: Say "Hey [BotName]"
- Verify API keys are correct
- Check logs: `pm2 logs smart-sentinel-bot`

### Voice connection drops
- Increase `MAX_AUDIO_BUFFER_MS` in `.env`
- Check network stability

## 📊 Monitor Performance

```bash
# View logs
pm2 logs smart-sentinel-bot

# Real-time monitoring
pm2 monit

# Show metrics
pm2 show smart-sentinel-bot
```

## 🔧 Configuration Options

Edit [.env](.env) to customize:

```env
# Bot identity
BOT_NAME=Echo
BOT_PREFIX=!

# Voice Activity Detection
VAD_THRESHOLD=0.5

# Logic gate (response triggers)
SILENCE_DURATION_MS=3000

# Memory system
MEMORY_TOP_K=3
MEMORY_MIN_SCORE=0.7
FACT_EXTRACTION_INTERVAL_MS=300000
MAX_CONVERSATION_HISTORY=20

# Logging
LOG_LEVEL=info
```

## 📈 Expected Costs

Based on 1 hour of continuous conversation:

| Service | Cost |
|---------|------|
| Deepgram | $0.18 |
| Groq | $0.03 |
| Cartesia | $0.30 |
| **Total** | **$0.51/hour** |

Compare to OpenAI Realtime: **~$10/hour** (20x more expensive!)

## 🚀 Next Steps

1. **Customize voice**: Edit Cartesia voice ID in `src/services/cartesia.ts`
2. **Tune logic gate**: Adjust triggers in `src/core/logicGate.ts`
3. **Add features**: Extend commands in `src/index.ts`
4. **Scale**: Deploy to cloud (AWS, GCP, Azure)

## 📚 Architecture Overview

```
User speaks → VAD Filter → Deepgram (STT) → Logic Gate
                                                  ↓
                                            "Should respond?"
                                                  ↓
                                            Vector Memory (Top-3 facts)
                                                  ↓
                                            Groq LLM (Llama 3.3)
                                                  ↓
                                            Cartesia TTS (Sonic)
                                                  ↓
                                            Discord Voice Output
```

## 🆘 Need Help?

- Check [README.md](README.md) for detailed documentation
- Review code comments for implementation details
- Check logs for error messages

## 🎉 You're Ready!

Your Smart Sentinel bot is now running with:
- ✅ Sub-500ms latency
- ✅ Multi-language support
- ✅ Automatic memory learning
- ✅ Cost-efficient operation
- ✅ Production-ready deployment
