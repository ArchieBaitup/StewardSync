# StewardSync PowerShell dispatcher.
# Reads {"job":{...},"auth":{...}} on stdin and writes one JSON line:
# {"ok":true,"result":...} or {"ok":false,"error":"..."}.
# Every job type maps to one fixed block below. Parameters are validated
# again here and passed to cmdlets as values, never built into a command string.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Out-Result([bool]$ok, $value) {
  if ($ok) { [Console]::Out.WriteLine((@{ ok = $true; result = $value } | ConvertTo-Json -Compress -Depth 6)) }
  else { [Console]::Out.WriteLine((@{ ok = $false; error = [string]$value } | ConvertTo-Json -Compress)) }
}

$Guid  = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
$Email = "^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$"
$Org   = '^[a-z0-9-]+\.onmicrosoft\.com$'
function Assert-Match([string]$value, [string]$pattern, [string]$what) {
  if (-not ($value -match $pattern)) { throw "Invalid $what" }
}
function Assert-Identity([string]$v, [string]$what) {
  if (-not (($v -match $Email) -or ($v -match $Guid))) { throw "Invalid $what" }
}

try {
  $payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $job = $payload.job
  $auth = $payload.auth
  Assert-Match $job.tenantId $Guid 'tenant id'
  Assert-Match $job.organization $Org 'organization domain'
  Assert-Match $auth.appId $Guid 'app id'

  $password = $null
  if ($auth.certificatePasswordFile) {
    $password = ConvertTo-SecureString -String ((Get-Content -Raw -Path $auth.certificatePasswordFile).Trim()) -AsPlainText -Force
  }
  # On Linux the certificate store isn't available, so load the PFX into memory.
  $cert = if ($password) {
    [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($auth.certificatePath, $password)
  } else {
    [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($auth.certificatePath)
  }

  switch ($job.type) {
    { $_ -like 'exo.*' } {
      Import-Module ExchangeOnlineManagement
      Connect-ExchangeOnline -AppId $auth.appId -Certificate $cert -Organization $job.organization -ShowBanner:$false -CommandName Get-EXOMailbox, Set-Mailbox, Add-DistributionGroupMember, Remove-DistributionGroupMember | Out-Null
    }
  }

  $result = $null
  switch ($job.type) {
    'exo.addAlias' {
      Assert-Identity $job.identity 'identity'; Assert-Match $job.address $Email 'alias'
      Set-Mailbox -Identity $job.identity -EmailAddresses @{ Add = "smtp:$($job.address)" }
    }
    'exo.removeAlias' {
      Assert-Identity $job.identity 'identity'; Assert-Match $job.address $Email 'alias'
      $mbx = Get-EXOMailbox -Identity $job.identity -Properties EmailAddresses
      if ($mbx.PrimarySmtpAddress -eq $job.address) { throw 'Refusing to remove the primary address' }
      Set-Mailbox -Identity $job.identity -EmailAddresses @{ Remove = "smtp:$($job.address)" }
    }
    'exo.getMailbox' {
      Assert-Identity $job.identity 'identity'
      $mbx = Get-EXOMailbox -Identity $job.identity -Properties EmailAddresses
      $result = @{ primary = [string]$mbx.PrimarySmtpAddress; addresses = @($mbx.EmailAddresses | ForEach-Object { [string]$_ }) }
    }
    'exo.dlAddMember' {
      Assert-Identity $job.group 'group'; Assert-Identity $job.member 'member'
      try { Add-DistributionGroupMember -Identity $job.group -Member $job.member -BypassSecurityGroupManagerCheck }
      catch { if ($_.Exception.Message -notmatch 'already a member') { throw } }
    }
    'exo.dlRemoveMember' {
      Assert-Identity $job.group 'group'; Assert-Identity $job.member 'member'
      try { Remove-DistributionGroupMember -Identity $job.group -Member $job.member -BypassSecurityGroupManagerCheck -Confirm:$false }
      catch { if ($_.Exception.Message -notmatch "isn't a member|is not a member") { throw } }
    }
    'spo.requestPersonalSite' {
      Assert-Match $job.sharepointAdminUrl '^https://[a-z0-9-]+-admin\.sharepoint\.com/?$' 'SharePoint admin URL'
      $upns = @($job.userPrincipalNames)
      if ($upns.Count -lt 1 -or $upns.Count -gt 199) { throw 'Invalid user list' }
      foreach ($u in $upns) { Assert-Match $u $Email 'user' }
      Import-Module PnP.PowerShell
      $pnp = @{ Url = $job.sharepointAdminUrl; ClientId = $auth.appId; Tenant = $job.organization; CertificatePath = $auth.certificatePath }
      if ($password) { $pnp.CertificatePassword = $password }
      Connect-PnPOnline @pnp | Out-Null
      Request-PnPPersonalSite -UserEmails $upns -NoWait
      $result = @{ requested = $upns.Count }
    }
    default { throw "Unknown job type" }
  }
  Out-Result $true $result
} catch {
  # Exchange errors can be long; keep the first line, which is the useful part.
  $msg = ($_.Exception.Message -split "`n")[0]
  Out-Result $false $msg
} finally {
  if (Get-Command Disconnect-ExchangeOnline -ErrorAction SilentlyContinue) { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null }
}
