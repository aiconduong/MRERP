$bad=0
$samples=@()
for($i=0;$i -lt 420;$i++) {
    $timer=[Diagnostics.Stopwatch]::StartNew(); $ok=$false
    try { $r=Invoke-WebRequest 'http://localhost:4173/api/v1/auth/session/' -TimeoutSec 3 -UseBasicParsing; $ok=$r.StatusCode -eq 200 } catch {}
    $timer.Stop()
    $free=[math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
    $ms=$timer.ElapsedMilliseconds
    $samples += [pscustomobject]@{at=(Get-Date).ToString('o');live_ok=$ok;live_ms=$ms;free_windows_mib=$free}
    $samples | ConvertTo-Json | Set-Content tmp/vps-qa/live-monitor.json
    if(-not $ok -or $ms -gt 1500 -or $free -lt 350){$bad++}else{$bad=0}
    if($bad -ge 3){
        Set-Content tmp/vps-qa/stop 'Live app safety threshold reached'
        docker stop mrerp-vps-qa-driver-1 mrerp-vps-qa-background-1
        Write-Output 'SAFETY STOP'; break
    }
    if($i%12 -eq 0){
        Write-Output "Live=${ms}ms; FreeWindows=${free}MiB"
        docker stats --no-stream --format '{{json .}}' mrerp-vps-qa-crm-1 mrerp-vps-qa-erp-1 mrerp-vps-qa-db-1 mrerp-vps-qa-background-1 | Add-Content tmp/vps-qa/resources.ndjson
    }
    $state=docker inspect mrerp-vps-qa-driver-1 --format '{{.State.Running}}'
    if($state -ne 'true'){break}
    Start-Sleep -Seconds 5
}
