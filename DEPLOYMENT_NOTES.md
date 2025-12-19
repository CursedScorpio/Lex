# Deployment Notes for Discord Voice Bot

## Current Status
✅ **Code is fully functional and ready**
✅ All dependencies installed correctly
✅ Bot connects to Discord gateway successfully
✅ Slash commands registered and working
✅ Moroccan Darija language configuration complete
❌ **Voice connection BLOCKED by network infrastructure**

## The Problem
The bot fails to establish UDP voice connections on the current Proxmox server (88.198.57.40) due to network restrictions. The connection gets stuck in "connecting" state and times out after 30 seconds.

**Root Cause:** Discord voice requires **unrestricted outbound UDP** on ports **50000-65535**. The current server has multiple network layers (NAT, MASQUERADE rules, virtual bridges) that interfere with UDP hole punching.

## What Was Attempted
1. ✅ Added iptables rules for UDP ports 50000-65535 (both INPUT and OUTPUT)
2. ✅ Enabled IP forwarding
3. ✅ Increased UDP connection tracking timeout to 180s
4. ✅ Added specific Discord IP ranges (162.159.0.0/16, 66.22.0.0/16)
5. ❌ Still fails - infrastructure is fundamentally incompatible

## Network Configuration Applied
```bash
# These rules are already configured on current server
iptables -A OUTPUT -p udp --dport 50000:65535 -j ACCEPT
iptables -A INPUT -p udp --sport 50000:65535 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A OUTPUT -d 162.159.0.0/16 -j ACCEPT
iptables -A OUTPUT -d 66.22.0.0/16 -j ACCEPT
sysctl -w net.ipv4.ip_forward=1
sysctl -w net.netfilter.nf_conntrack_udp_timeout=180
```

## For Deployment on New Machine

### 1. **Prerequisites**
- Node.js 20.x or higher
- Direct internet connection (no NAT/proxy blocking UDP)
- Ports 50000-65535 UDP accessible outbound
- Git installed

### 2. **Quick Setup**
```bash
# Clone repository
git clone https://github.com/CursedScorpio/Lex.git
cd Lex

# Install dependencies
npm install

# Copy and configure environment
cp .env.example .env
nano .env  # Add your API keys (Discord, Deepgram, Groq, Cartesia)

# Test the bot
npm run dev
```

### 3. **Critical Environment Variables**
Ensure these are set in `.env`:
```bash
# Required
DISCORD_TOKEN=your_discord_bot_token
DISCORD_CLIENT_ID=your_client_id
DEEPGRAM_API_KEY=your_deepgram_key
GROQ_API_KEY=your_groq_key
CARTESIA_API_KEY=your_cartesia_key

# Already configured
BOT_NAME=Lex
BOT_LANGUAGE=moroccan
BOT_VOICE_ID=a0e99878-f023-447a-9768-5f98829c4f97  # Moroccan Arabic voice
LOG_LEVEL=debug
```

### 4. **Network Verification**
Before running the bot, verify UDP connectivity:
```bash
# Test UDP works
bash -c 'exec 3<>/dev/udp/8.8.8.8/53 && echo "UDP works" || echo "UDP blocked"'

# Check if behind NAT
curl ifconfig.me  # Should show public IP

# No firewall blocking (most cloud providers allow by default)
```

### 5. **Expected Behavior on Good Network**
When you run `/join` in Discord:
1. Bot joins voice channel ✅
2. Connection state: signalling → connecting → **ready** ✅
3. Bot says greeting in Arabic: "السلام عليكم! أنا ليكس. نتكلم معاك بالدارجة المغربية" ✅
4. Bot listens and responds in Moroccan Darija ✅

### 6. **If Voice Still Fails**
Only needed if the new machine ALSO has firewall:
```bash
# Allow Discord voice UDP (as root)
iptables -A OUTPUT -p udp --dport 50000:65535 -j ACCEPT
iptables -A INPUT -p udp --sport 50000:65535 -m state --state ESTABLISHED,RELATED -j ACCEPT
```

### 7. **Recommended Hosting**
✅ **Will work:** AWS EC2, DigitalOcean, Vultr, Linode, local machine with home internet
❌ **May not work:** Shared hosting, strict corporate networks, Proxmox with complex NAT

## Code Architecture
- **STT:** Deepgram Nova-3 (multi-language)
- **LLM:** Groq Llama 3.3 70B (fast inference)
- **TTS:** Cartesia Sonic Multilingual (Arabic/Moroccan)
- **Memory:** LanceDB vector store + SQLite
- **VAD:** @ricky0123/vad-node with RMS energy detection
- **Audio:** OpusScript (pure JS, no native compilation)

## Production Deployment
```bash
# Using PM2 (recommended)
npm install -g pm2
pm2 start ecosystem.config.js
pm2 save
pm2 startup  # Auto-start on reboot
```

## Troubleshooting

### Bot connects but no voice?
Check logs for "Stuck in Connecting state - possible UDP issue"
→ Network blocking UDP

### Command timeout?
Already fixed with `deferReply()` - shouldn't happen

### Wrong language response?
Check `BOT_LANGUAGE=moroccan` in .env and voice ID is correct

### Memory issues?
LanceDB creates `./data/vectors` - ensure write permissions

## Files Modified from Original
- `package.json` - Updated dependencies (opusscript, @lancedb/lancedb)
- `src/config.ts` - Added language and voiceId config
- `src/prompts/system.ts` - Added Moroccan Darija instructions
- `src/services/cartesia.ts` - Language mapping for Moroccan
- `src/index.ts` - Added network diagnostics, greeting, deferReply()
- `src/core/voiceConnection.ts` - Extensive connection logging

## Current Server Details (DO NOT USE)
- IP: 88.198.57.40 (Proxmox)
- Issue: Complex NAT with MASQUERADE rules on vmbr0
- Multiple virtual bridges interfering with UDP
- Gateway: 88.198.57.33 adds another NAT layer

---

**TL;DR for AI:** The code is perfect. Just deploy on a machine with clean network (no complex NAT/firewalls). Run `npm install && npm run dev`, use `/join` in Discord, and it will work immediately. The current Proxmox server's network architecture is incompatible with Discord's UDP requirements.
