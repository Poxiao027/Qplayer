param(
    [string]$parentHwnd = "",
    [int]$x = 0,
    [int]$y = 0,
    [int]$w = 640,
    [int]$h = 360,
    [string]$action = "create"
)

$code = @'
using System;
using System.Runtime.InteropServices;

public class NWin {
    delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern IntPtr DefWindowProcW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern ushort RegisterClassExW(ref WNDCLASSEXW lpwcx);

    [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern IntPtr CreateWindowExW(
        uint dwExStyle,
        string lpClassName,
        string lpWindowName,
        uint dwStyle,
        int X, int Y,
        int nWidth, int nHeight,
        IntPtr hWndParent,
        IntPtr hMenu,
        IntPtr hInstance,
        IntPtr lpParam);

    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(
        IntPtr hWnd, IntPtr hWndInsertAfter,
        int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    public static extern bool DestroyWindow(IntPtr hWnd);

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr GetModuleHandleW(string lpModuleName);

    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct WNDCLASSEXW {
        public uint cbSize;
        public uint style;
        [MarshalAs(UnmanagedType.FunctionPtr)] public WndProcDelegate lpfnWndProc;
        public int cbClsExtra;
        public int cbWndExtra;
        public IntPtr hInstance;
        public IntPtr hIcon;
        public IntPtr hCursor;
        public IntPtr hbrBackground;
        public string lpszMenuName;
        public string lpszClassName;
        public IntPtr hIconSm;
    }

    static readonly WndProcDelegate _wndProc = WndProcStatic;
    static IntPtr WndProcStatic(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam) {
        return DefWindowProcW(hWnd, msg, wParam, lParam);
    }

    public static IntPtr CreateWin(IntPtr parentHwnd, string className, int x, int y, int w, int h) {
        var wc = new WNDCLASSEXW();
        wc.cbSize = (uint)Marshal.SizeOf(typeof(WNDCLASSEXW));
        wc.style = 3;
        wc.lpfnWndProc = _wndProc;
        wc.hInstance = GetModuleHandleW(null);
        wc.hbrBackground = new IntPtr(6);
        wc.lpszClassName = className;

        ushort atom = RegisterClassExW(ref wc);
        if (atom == 0) throw new Exception("RegisterClassExW failed, err=" + Marshal.GetLastWin32Error());

        uint style = 0x40000000 | 0x10000000;
        if (parentHwnd == IntPtr.Zero) {
            uint WS_OVERLAPPEDWINDOW = 0x00CF0000;
            style = WS_OVERLAPPEDWINDOW | 0x10000000;
        }
        IntPtr hwnd = CreateWindowExW(0, className, "QPlayer", style,
            x, y, w, h, parentHwnd, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        if (hwnd == IntPtr.Zero) throw new Exception("CreateWindowExW failed, err=" + Marshal.GetLastWin32Error());
        return hwnd;
    }
}
'@

Add-Type $code -EA Stop

if ($action -eq "create") {
    $parent = [IntPtr]::Zero
    if ($parentHwnd -ne "") {
      $ph = [Int64]::Parse($parentHwnd)
      if ($ph -ne 0) { $parent = [IntPtr]::new($ph) }
    }
    $className = "QPlayerMpv_" + (Get-Date -Format "HHmmss")
    $hwnd = [NWin]::CreateWin($parent, $className, $x, $y, $w, $h)
    $hwndVal = [Int64]$hwnd
    Write-Host "HWND=$hwndVal"
}
elseif ($action -eq "move") {
    $ph = [Int64]::Parse($parentHwnd)
    $hwnd = [IntPtr]::new($ph)
    [NWin]::SetWindowPos($hwnd, [IntPtr]::Zero, $x, $y, $w, $h, 0x0004)
    Write-Host "OK"
}
elseif ($action -eq "destroy") {
    $ph = [Int64]::Parse($parentHwnd)
    $hwnd = [IntPtr]::new($ph)
    [NWin]::DestroyWindow($hwnd)
    Write-Host "OK"
}
