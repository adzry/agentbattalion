@echo off
:: Agent Battalion MCP v3.0 - Launcher
:: Set secrets via environment or .env.local (never commit secrets)
:: Copy .env.example to .env.local and fill in your values

cd /d C:\Users\User\Projects\agentbatallion

:: Load from .env.local if it exists
if exist ".env.local" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env.local") do set "%%A=%%B"
)

set LLM_PROVIDER=anthropic
set LLM_MODEL=claude-sonnet-4-20250514
set USE_REAL_AI=true
set NODE_ENV=production

node packages\agent-battalion-mcp\dist\index.js
