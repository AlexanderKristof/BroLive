@echo off
rem Builds BroLiveAudio.exe with the C# compiler that ships with Windows (.NET Framework 4)
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize /platform:x64 /target:exe /out:"%~dp0..\BroLiveAudio.exe" "%~dp0BroLiveAudio.cs"
