@echo off
rem fsf-askpass.cmd: the Windows SSH_ASKPASS for FSF Desktop (Phase 5). UNVERIFIED: Win32-OpenSSH's askpass
rem support is not confirmed, so FSF Desktop shows "Password sign-in is not verified on Windows" for password
rem prompts and does not depend on this helper for them. Same contract as fsf-askpass: the prompt is %1, the
rem channel is a named pipe in FSF_ASKPASS_CHANNEL, the one-run nonce is FSF_ASKPASS_NONCE, the answer goes to stdout.
if "%FSF_ASKPASS_CHANNEL%"=="" (
  echo fsf-askpass: FSF Desktop's sign-in channel is not set 1>&2
  exit /b 1
)
set "FSF_ASKPASS_PROMPT=%~1"
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $pipe=New-Object System.IO.Pipes.NamedPipeClientStream('.', $env:FSF_ASKPASS_CHANNEL, 'InOut'); $pipe.Connect(10000); $text=($env:FSF_ASKPASS_PROMPT -replace '\r','') -replace '\n',[string][char]30; $w=New-Object System.IO.StreamWriter($pipe); $w.AutoFlush=$true; $w.Write('ASK' + [char]9 + $env:FSF_ASKPASS_NONCE + [char]9 + $env:SSH_ASKPASS_PROMPT + [char]9 + $text + [char]10); $r=New-Object System.IO.StreamReader($pipe); $line=$r.ReadLine(); if ($line -like 'OK *') { [Console]::Out.Write($line.Substring(3) + [char]10); exit 0 }; exit 1"
exit /b %ERRORLEVEL%
