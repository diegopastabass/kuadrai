<#
  Genera la KEK y los dos peppers de kuadrAI para Render (ADR-0009 y ADR-0010).

  - Cada valor son 32 bytes del generador criptográfico de .NET, en base64.
  - El valor NUNCA se imprime ni se escribe en disco: va al portapapeles, lo pegas
    en Render (Environment) y en el gestor de contraseñas del equipo, y al apretar
    Enter el script limpia el portapapeles y pasa al siguiente.
  - Córrelo UNA sola vez por entorno. Regenerar la KEK o los peppers después de
    cargar datos deja ilegibles los campos cifrados y rompe los blind index.

  Uso (desde la raíz del repo):
    powershell -ExecutionPolicy Bypass -File deploy/render/generar-secretos.ps1
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms

$nombres = @("KUADRAI_KEK_B64", "KUADRAI_PEPPER_BLIND_INDEX", "KUADRAI_PEPPER_TOKENS")

foreach ($nombre in $nombres) {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
    [System.Windows.Forms.Clipboard]::SetText([Convert]::ToBase64String($bytes))
  } finally {
    $rng.Dispose()
    [Array]::Clear($bytes, 0, $bytes.Length)
  }
  Write-Host ""
  Write-Host "$nombre copiado al portapapeles." -ForegroundColor Cyan
  Write-Host "  1. Pégalo en Render → kuadrai → Environment → $nombre"
  Write-Host "  2. Pégalo en el gestor de contraseñas del equipo (lo necesita el seed remoto)"
  try {
    [void](Read-Host "Enter cuando lo hayas pegado en los dos lugares")
  } finally {
    # También si se corta con Ctrl+C: el secreto no queda en el portapapeles.
    [System.Windows.Forms.Clipboard]::Clear()
  }
}

Write-Host ""
Write-Host "Listo. Portapapeles limpio. Revisa que el historial del portapapeles de Windows (Win+V) no guarde los valores." -ForegroundColor Green
