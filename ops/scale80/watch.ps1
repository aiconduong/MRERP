Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class ScaleQaPower {
 [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
}
'@
[void][ScaleQaPower]::SetThreadExecutionState([uint32]2147483649)
try {
$bad=0
$samples=@()
for($i=0;$i -lt 600;$i++) {
 $watch=[Diagnostics.Stopwatch]::StartNew();$ok=$false
 try {$r=Invoke-WebRequest 'http://127.0.0.1:4173/api/v1/auth/session/' -TimeoutSec 3 -UseBasicParsing;$ok=$r.StatusCode -eq 200}catch{}
 $watch.Stop();$free=[math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
 $samples += [pscustomobject]@{at=(Get-Date).ToString('o');live_ok=$ok;live_ms=$watch.ElapsedMilliseconds;free_windows_mib=$free}
 $samples|ConvertTo-Json|Set-Content tmp/scale80/live-monitor.json
 if(-not(Test-Path tmp/scale80/load-done)) {
  $driverState = docker inspect mrerp-scale80-qa-driver-1 --format '{{.State.Status}}' 2>$null
  if($LASTEXITCODE -eq 0 -and $driverState -eq 'exited') {
   Set-Content tmp/scale80/stop 'QA load driver exited before completion'
   docker compose -f tmp/scale80/compose.json stop -t 10
   Write-Output 'LOAD DRIVER STOP';break
  }
 }
 if(-not $ok -or $watch.ElapsedMilliseconds -gt 1500 -or $free -lt 500){$bad++}else{$bad=0}
 if($bad -ge 1){
  Set-Content tmp/scale80/stop 'Safety threshold reached'
  docker compose -f tmp/scale80/compose.json stop -t 10
  Write-Output 'SAFETY STOP';break
 }
 if((Test-Path tmp/scale80/need-80-ads) -and -not(Test-Path tmp/scale80/80-ads-ready)){
  docker exec mrerp-scale80-qa-erp-1 python manage.py shell -c "exec(open('/load/enable80.py',encoding='utf-8-sig').read())"
 }
 if($i%12 -eq 0){
  Write-Output "Live=$($watch.ElapsedMilliseconds)ms FreeWindows=${free}MiB"
  docker stats --no-stream --format '{{json .}}' mrerp-scale80-qa-crm-1 mrerp-scale80-qa-erp-1 mrerp-scale80-qa-db-1 mrerp-scale80-qa-worker-1 mrerp-scale80-qa-webcake-1 | Add-Content tmp/scale80/resources.ndjson
  if(Test-Path tmp/scale80/sync-progress.json){Get-Content tmp/scale80/sync-progress.json}
 }
 if(Test-Path tmp/scale80/finish){break}
 Start-Sleep -Seconds 5
}
} finally {[void][ScaleQaPower]::SetThreadExecutionState([uint32]2147483648)}
