param(
  [ValidateSet('ui', 'api')][string]$Service = 'ui',
  [string]$ApiPath = (Join-Path $PSScriptRoot '../../ls-keeper-data-api')
)

# These credentials are public development fixtures, never deployed secrets.
$ErrorActionPreference = 'Stop'
$env:AWS_EMF_ENVIRONMENT = 'Local'
if ($Service -eq 'api') {
  $env:ASPNETCORE_ENVIRONMENT = 'Development'
  $env:ASPNETCORE_URLS = 'http://localhost:5555'
  $env:Mongo__DatabaseUri = 'mongodb://localhost:27019/?directConnection=true'
  $env:Mongo__DatabaseName = 'ls-keeper-data-invitations-local'
  $env:ReadModelSqliteCache__CachePath = 'data/invitations-local-cache'
  $env:ApiClients__DataBridgeApi__UseFakeClient = 'true'
  $env:ApiClients__DataBridgeApi__BaseUrl = 'http://localhost:5560/'
  $env:InvitationIdentity__DiscoveryUrl = 'http://localhost:3200/cdp-defra-id-stub/.well-known/openid-configuration'
  $env:InvitationIdentity__ClientId = '63983fc2-cfff-45bb-8ec2-959e21062b9a'
  Push-Location $ApiPath
  try {
    dotnet run --no-launch-profile --project src/KeeperData.Api/KeeperData.Api.csproj
  } finally {
    Pop-Location
  }
} else {
  Push-Location (Join-Path $PSScriptRoot '..')
  try {
    docker compose up -d cdp-defra-id-stub
    if ($LASTEXITCODE -ne 0) { throw 'Could not start the identity stub' }
    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      try {
        Invoke-WebRequest 'http://localhost:3200/health' -UseBasicParsing | Out-Null
        $ready = $true
        break
      } catch { Start-Sleep -Seconds 1 }
    }
    if (-not $ready) { throw 'The identity stub did not become ready' }
    $env:STUB_BASE_URL = 'http://localhost:3200/cdp-defra-id-stub'
    node scripts/seed-stub-users.js
    if ($LASTEXITCODE -ne 0) { throw 'Could not seed the identity stub' }
    $env:NODE_ENV = 'development'
    $env:ENVIRONMENT = 'local'
    $env:LOG_FORMAT = 'pino-pretty'
    $env:APP_BASE_URL = 'http://localhost:3000'
    $env:OIDC_PROVIDER = 'stub'
    $env:OIDC_DISCOVERY_URL = "$env:STUB_BASE_URL/.well-known/openid-configuration"
    $env:OIDC_CLIENT_ID = '63983fc2-cfff-45bb-8ec2-959e21062b9a'
    $env:OIDC_CLIENT_SECRET = 'test_value'
    $env:OIDC_SERVICE_ID = 'e84a398b-8104-47a2-86ae-de1168e4132f'
    $env:OIDC_SCOPE = 'openid'
    $env:OIDC_REDIRECT_PATH = '/sso'
    $env:OIDC_REQUIRE_NONCE = 'false'
    $env:SESSION_CACHE_ENGINE = 'memory'
    $env:SESSION_CACHE_NAME = 'krds-local'
    $env:SESSION_COOKIE_SECURE = 'false'
    $env:KRDS_BASE_URL = 'http://localhost:5555'
    $env:KRDS_CLIENT_ID = 'ApiKey'
    $env:KRDS_CLIENT_SECRET = 'integration-test-secret'
    $env:INVITATION_LINKS_ENABLED = 'true'
    npm run build:frontend
    if ($LASTEXITCODE -ne 0) { throw 'Could not build the frontend' }
    node --env-file-if-exists=.env src/index.js
  } finally {
    Pop-Location
  }
}
