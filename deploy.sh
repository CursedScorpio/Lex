#!/bin/bash

# Smart Sentinel Bot Deployment Script

set -e

echo "🚀 Smart Sentinel Bot Deployment"
echo "================================"

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Check Node.js
echo -e "\n${YELLOW}Checking Node.js...${NC}"
if ! command -v node &> /dev/null; then
    echo -e "${RED}Error: Node.js is not installed${NC}"
    exit 1
fi
echo -e "${GREEN}✓ Node.js $(node --version)${NC}"

# Check npm
if ! command -v npm &> /dev/null; then
    echo -e "${RED}Error: npm is not installed${NC}"
    exit 1
fi
echo -e "${GREEN}✓ npm $(npm --version)${NC}"

# Check FFmpeg
echo -e "\n${YELLOW}Checking FFmpeg...${NC}"
if ! command -v ffmpeg &> /dev/null; then
    echo -e "${RED}Error: FFmpeg is not installed${NC}"
    echo "Install with: sudo apt install ffmpeg (Ubuntu/Debian) or brew install ffmpeg (macOS)"
    exit 1
fi
echo -e "${GREEN}✓ FFmpeg $(ffmpeg -version | head -n1 | cut -d' ' -f3)${NC}"

# Check .env file
echo -e "\n${YELLOW}Checking environment configuration...${NC}"
if [ ! -f .env ]; then
    echo -e "${YELLOW}Warning: .env file not found. Creating from .env.example...${NC}"
    if [ -f .env.example ]; then
        cp .env.example .env
        echo -e "${YELLOW}Please edit .env with your API keys before continuing${NC}"
        exit 1
    else
        echo -e "${RED}Error: .env.example not found${NC}"
        exit 1
    fi
fi
echo -e "${GREEN}✓ .env file exists${NC}"

# Install dependencies
echo -e "\n${YELLOW}Installing dependencies...${NC}"
npm install
echo -e "${GREEN}✓ Dependencies installed${NC}"

# Build TypeScript
echo -e "\n${YELLOW}Building TypeScript...${NC}"
npm run build
echo -e "${GREEN}✓ Build complete${NC}"

# Create logs directory
echo -e "\n${YELLOW}Creating logs directory...${NC}"
mkdir -p logs
echo -e "${GREEN}✓ Logs directory ready${NC}"

# Check PM2
echo -e "\n${YELLOW}Checking PM2...${NC}"
if ! command -v pm2 &> /dev/null; then
    echo -e "${YELLOW}PM2 not found. Installing globally...${NC}"
    npm install -g pm2
fi
echo -e "${GREEN}✓ PM2 installed${NC}"

# Deploy with PM2
echo -e "\n${YELLOW}Deploying with PM2...${NC}"
pm2 start ecosystem.config.js

echo -e "\n${GREEN}================================${NC}"
echo -e "${GREEN}🎉 Deployment complete!${NC}"
echo -e "${GREEN}================================${NC}"
echo ""
echo "Useful commands:"
echo "  pm2 status                 - Check bot status"
echo "  pm2 logs smart-sentinel-bot - View logs"
echo "  pm2 restart smart-sentinel-bot - Restart bot"
echo "  pm2 stop smart-sentinel-bot - Stop bot"
echo "  pm2 monit                  - Monitor bot"
echo ""
echo "To start on system boot:"
echo "  pm2 startup"
echo "  pm2 save"
