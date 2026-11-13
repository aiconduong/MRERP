# Temporary idle-sleep prevention only for the short measurement. Restored in finally.
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class QaPowerRequest {
 [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
}
'@
[void][QaPowerRequest]::SetThreadExecutionState([uint32]2147483649)
$timer=[Diagnostics.Stopwatch]::StartNew()
try {
 while($timer.Elapsed.TotalSeconds -lt 360 -and -not(Test-Path tmp/scale80/light-done)) {Start-Sleep -Seconds 1}
 if(-not(Test-Path tmp/scale80/light-done)){Set-Content tmp/scale80/stop 'Short QA run exceeded safety deadline'}
 Set-Content tmp/scale80/load-done done
 Write-Output 'Short measurement finished; feeder stop requested.'
} finally {[void][QaPowerRequest]::SetThreadExecutionState([uint32]2147483648)}
