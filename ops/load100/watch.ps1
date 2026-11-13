$bad=0
$samples=@()
for($i=0;$i -lt 90;$i++) {
    $timer=[Diagnostics.Stopwatch]::StartNew(); $ok=$false
    try { $r=Invoke-WebRequest 'http://localhost:4173/api/v1/auth/session/' -TimeoutSec 3 -UseBasicParsing; $ok=$r.StatusCode -eq 200 } catch {}
    $timer.Stop()
    $free=[math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
    $ms=$timer.ElapsedMilliseconds
    $samples += [pscustomobject]@{at=(Get-Date).ToString('o');live_ok=$ok;live_ms=$ms;free_windows_mib=$free}
    $samples | ConvertTo-Json | Set-Content tmp/load100/live-monitor.json
    if(-not $ok -or $ms -gt 1500 -or $free -lt 350){$bad++}else{$bad=0}
    if($bad -ge 3){
        Set-Content tmp/load100/stop 'Live app safety threshold reached'
        docker stop mrerp-load100-driver-1 mrerp-load100-background-1
        Write-Output 'SAFETY STOP'; break
    }
    if($i%6 -eq 0){
        Write-Output "Live=${ms}ms; FreeWindows=${free}MiB"
        docker stats --no-stream --format '{{json .}}' mrerp-load100-crm-1 mrerp-load100-erp-1 mrerp-load100-db-1 mrerp-load100-background-1 | Add-Content tmp/load100/resources.ndjson
    }
    $state=docker inspect mrerp-load100-driver-1 --format '{{.State.Running}}'
    if($state -ne 'true'){break}
    Start-Sleep -Seconds 5
}
