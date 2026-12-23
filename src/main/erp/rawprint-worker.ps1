# عامل الطباعة الخام لنظام ERP في ProQuote — يقرأ من المعبأ سطر JSON لكل أمر:
#   {"id":1,"printer":"Name","bytes":[27,112,0,25,250]}
# ويرد بسطر: {"id":1,"ok":true} أو {"id":1,"ok":false,"error":"..."}
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class PqRawPrinter {
  [DllImport("winspool.Drv", EntryPoint="OpenPrinterW", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true)] public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterW", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In] DOCINFOW di);
  [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true)] public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public class DOCINFOW { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName; [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPWStr)] public string pDataType; }
  public static string SendBytes(string printer, byte[] bytes) {
    IntPtr h; int written; IntPtr p = IntPtr.Zero;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "OpenPrinter failed: " + Marshal.GetLastWin32Error();
    try {
      DOCINFOW di = new DOCINFOW(); di.pDocName = "ProQuote ERP"; di.pDataType = "RAW";
      if (!StartDocPrinter(h, 1, di)) return "StartDocPrinter failed: " + Marshal.GetLastWin32Error();
      try {
        if (!StartPagePrinter(h)) return "StartPagePrinter failed: " + Marshal.GetLastWin32Error();
        p = Marshal.AllocCoTaskMem(bytes.Length);
        Marshal.Copy(bytes, 0, p, bytes.Length);
        bool ok = WritePrinter(h, p, bytes.Length, out written);
        EndPagePrinter(h);
        return ok ? null : ("WritePrinter failed: " + Marshal.GetLastWin32Error());
      } finally { if (p != IntPtr.Zero) Marshal.FreeCoTaskMem(p); EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
"@

while (($line = [Console]::In.ReadLine()) -ne $null) {
  $id = $null
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    $bytes = [byte[]]@($req.bytes)
    $err = [PqRawPrinter]::SendBytes([string]$req.printer, $bytes)
    $res = @{ id = $id; ok = ($null -eq $err) }
    if ($err) { $res.error = $err }
    [Console]::Out.WriteLine(($res | ConvertTo-Json -Compress))
  } catch {
    $res = @{ id = $id; ok = $false; error = $_.Exception.Message }
    [Console]::Out.WriteLine(($res | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
