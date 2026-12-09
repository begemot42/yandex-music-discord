Option Explicit

Dim shell, executable, arguments, result
Set shell = CreateObject("WScript.Shell")
executable = WScript.Arguments(0)
arguments = " --background"
If WScript.Arguments.Count > 1 Then arguments = " """ & WScript.Arguments(1) & """" & arguments
result = shell.Run("""" & executable & """" & arguments, 0, True)
WScript.Quit result
