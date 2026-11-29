# Stops the CryptoAgent scheduled task AND its node process.
# Stop-ScheduledTask alone only ends the wrapper; the agent keeps running.
# Use:  powershell -ExecutionPolicy Bypass -File .\stop-agent.ps1
Stop-ScheduledTask -TaskName CryptoAgent -ErrorAction SilentlyContinue
$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*src/loop/run.ts*' -and $_.CommandLine -notlike '*--once*' }
foreach ($p in $procs) {
  Stop-Process -Id $p.ProcessId -Force -Confirm:$false
  "agente parado (pid $($p.ProcessId))"
}
if (-not $procs) { "nenhum agente rodando" }
Remove-Item (Join-Path $PSScriptRoot 'state\agent.lock') -ErrorAction SilentlyContinue
