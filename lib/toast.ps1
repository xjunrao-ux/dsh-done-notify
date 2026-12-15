param(
  [Parameter(Mandatory = $true)][string]$PayloadBase64
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

try {
  $json = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($PayloadBase64))
  $payload = $json | ConvertFrom-Json

  # The Start Menu shortcut for DeepSeek Harness registers this AppUserModelID.
  # If a toast cannot be shown under the app identity, fall back to PowerShell's
  # own registered AUMID so the notification still appears.
  $fallbackAppId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
  $appId = [string]$payload.appId
  if (-not $appId) { $appId = $fallbackAppId }

  $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  $null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

  function Show-DshToast([string]$TargetAppId) {
    $xmlDoc = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xmlDoc.LoadXml([string]$payload.xml)
    $toast = New-Object Windows.UI.Notifications.ToastNotification $xmlDoc
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($TargetAppId).Show($toast)
  }

  try {
    Show-DshToast $appId
  } catch {
    if ($appId -eq $fallbackAppId) { throw }
    Show-DshToast $fallbackAppId
  }

  Write-Output 'ok'
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
