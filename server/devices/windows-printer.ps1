# Prints for the restaurant on a printer of this Windows computer.
# Right-click this file and choose "Run with PowerShell". Keep the window open.
# To start it with Windows, put a shortcut to it into the folder that opens with: Win+R, shell:startup

param([string]$ToFile = '', [int]$Jobs = 0)  # only for trying it out: write into a file, stop after so many

$Address = '{{address}}'
$Code = '{{code}}'
$Printer = '{{printer}}'

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

# Windows takes the bytes as they are only through its own spooler calls.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class RawPrinter
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    class Document { public string Name; public string File; public string Type; }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool OpenPrinter(string name, out IntPtr printer, IntPtr defaults);
    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern int StartDocPrinter(IntPtr printer, int level, [In] Document document);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool WritePrinter(IntPtr printer, byte[] data, int size, out int written);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool EndDocPrinter(IntPtr printer);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool ClosePrinter(IntPtr printer);

    public static bool Started;

    public static void Send(string name, string title, byte[] data)
    {
        IntPtr printer;
        Started = false;
        if (!OpenPrinter(name, out printer, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            if (StartDocPrinter(printer, 1, new Document { Name = title, Type = "RAW" }) == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
            Started = true;
            int written;
            bool ok = WritePrinter(printer, data, data.Length, out written) && written == data.Length;
            int problem = Marshal.GetLastWin32Error();
            EndDocPrinter(printer);
            if (!ok) throw new Win32Exception(problem);
        }
        finally { ClosePrinter(printer); }
    }
}
'@

function Ask($path, $body) {
    $json = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $body -Compress))
    Invoke-RestMethod -Method Post -Uri "$Address/api/print-helper/$path" -Headers @{ 'X-Printer' = $Code } -ContentType 'application/json' -Body $json -TimeoutSec 20
}

Write-Host "Printing on '$Printer'. Keep this window open."
$done = 0
$wait = 2
while ($true) {
    try {
        $job = (Ask 'next' @{}).job
        $wait = 2
    }
    catch {
        $job = $null
        Write-Host "$(Get-Date -Format T)  The server does not answer: $($_.Exception.Message)"
        $wait = [Math]::Min($wait * 2, 60)
    }
    if (-not $job) {
        Start-Sleep -Seconds $wait
        continue
    }
    $data = [Convert]::FromBase64String($job.data)
    $answer = @{ id = $job.id; outcome = 'printed'; error = '' }
    try {
        if ($ToFile) { [IO.File]::WriteAllBytes($ToFile, $data) } else { [RawPrinter]::Send($Printer, $job.title, $data) }
        Write-Host "$(Get-Date -Format T)  $($job.title)"
    }
    catch {
        $answer.outcome = if ([RawPrinter]::Started) { 'unsure' } else { 'not_sent' }
        $answer.error = "Windows says: $($_.Exception.GetBaseException().Message)"
        $answer.error = $answer.error.Substring(0, [Math]::Min(200, $answer.error.Length))
        Write-Host "$(Get-Date -Format T)  $($job.title): $($answer.error)"
    }
    # The answer matters: without it nobody knows whether the paper came out. So it is said again until it was heard.
    foreach ($try in 1..5) {
        try { $null = Ask 'done' $answer; break } catch { Start-Sleep -Seconds 3 }
    }
    $done++
    if ($Jobs -and $done -ge $Jobs) { break }
}
