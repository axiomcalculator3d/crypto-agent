@echo off
rem Starts the crypto agent and writes its output to state\agent.log.
rem Use with Windows Task Scheduler (trigger: At log on) for auto-start.
cd /d "%~dp0"
if not exist state mkdir state
call npm run agent >> state\agent.log 2>&1
