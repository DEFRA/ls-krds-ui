import convict from 'convict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import convictFormatWithValidator from 'convict-format-with-validator'
import { validateOidcConfig } from './validate-oidc-config.js'
import { validateSessionConfig } from './validate-session-config.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const fourHoursMs = 14400000
const oneWeekMs = 604800000

const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test'
const isDevelopment = process.env.NODE_ENV === 'development'

convict.addFormats(convictFormatWithValidator)

export const config = convict({
  features: {
    invitationLinks: {
      doc: 'Show invitation test links in non-production environments',
      format: Boolean,
      default: false,
      env: 'INVITATION_LINKS_ENABLED'
    }
  },
  environment: {
    doc: 'CDP environment name; distinct from NODE_ENV, which is production in deployed containers',
    format: String,
    default: 'local',
    env: 'ENVIRONMENT'
  },
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind.',
    format: 'port',
    default: 3000,
    env: 'PORT'
  },
  staticCacheTimeout: {
    doc: 'Static cache timeout in milliseconds',
    format: Number,
    default: oneWeekMs,
    env: 'STATIC_CACHE_TIMEOUT'
  },
  serviceName: {
    doc: 'Applications Service Name',
    format: String,
    default: 'ls-krds-ui'
  },
  serviceDisplayName: {
    doc: 'The service name users see in the header and page titles',
    format: String,
    default: 'Manage access to your livestock business'
  },
  root: {
    doc: 'Project root',
    format: String,
    default: path.resolve(dirname, '../..')
  },
  assetPath: {
    doc: 'Asset path',
    format: String,
    default: '/public',
    env: 'ASSET_PATH'
  },
  isProduction: {
    doc: 'If this application running in the production environment',
    format: Boolean,
    default: isProduction
  },
  isDevelopment: {
    doc: 'If this application running in the development environment',
    format: Boolean,
    default: isDevelopment
  },
  isTest: {
    doc: 'If this application running in the test environment',
    format: Boolean,
    default: isTest
  },
  log: {
    enabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: process.env.NODE_ENV !== 'test',
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in.',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: isProduction
        ? ['req.headers.authorization', 'req.headers.cookie', 'res.headers']
        : [],
      env: 'LOG_REDACT'
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  isSecureContextEnabled: {
    doc: 'Enable Secure Context',
    format: Boolean,
    default: isProduction,
    env: 'ENABLE_SECURE_CONTEXT'
  },
  session: {
    cache: {
      engine: {
        doc: 'backend cache is written to',
        format: ['redis', 'memory'],
        default: isProduction ? 'redis' : 'memory',
        env: 'SESSION_CACHE_ENGINE'
      },
      name: {
        doc: 'server side session cache name',
        format: String,
        default: 'session',
        env: 'SESSION_CACHE_NAME'
      },
      ttl: {
        doc: 'server side session cache ttl',
        format: Number,
        default: fourHoursMs,
        env: 'SESSION_CACHE_TTL'
      }
    },
    cookie: {
      name: {
        doc: 'Session cookie name. Distinct from the default "session" so it does not clash with other services on localhost, such as cdp-defra-id-stub',
        format: String,
        default: 'krdsSession',
        env: 'SESSION_COOKIE_NAME'
      },
      ttl: {
        doc: 'Session cookie ttl',
        format: Number,
        default: fourHoursMs,
        env: 'SESSION_COOKIE_TTL'
      },
      password: {
        doc: 'session cookie password',
        format: String,
        default: 'the-password-must-be-at-least-32-characters-long',
        env: 'SESSION_COOKIE_PASSWORD',
        sensitive: true
      },
      secure: {
        doc: 'set secure flag on cookie',
        format: Boolean,
        default: isProduction,
        env: 'SESSION_COOKIE_SECURE'
      }
    }
  },
  redis: {
    host: {
      doc: 'Redis cache host',
      format: String,
      default: '127.0.0.1',
      env: 'REDIS_HOST'
    },
    username: {
      doc: 'Redis cache username',
      format: String,
      default: '',
      env: 'REDIS_USERNAME'
    },
    password: {
      doc: 'Redis cache password',
      format: '*',
      default: '',
      sensitive: true,
      env: 'REDIS_PASSWORD'
    },
    keyPrefix: {
      doc: 'Redis cache key prefix name used to isolate the cached results across multiple clients',
      format: String,
      default: 'ls-krds-ui:',
      env: 'REDIS_KEY_PREFIX'
    },
    useSingleInstanceCache: {
      doc: 'Connect to a single instance of redis instead of a cluster.',
      format: Boolean,
      default: !isProduction,
      env: 'USE_SINGLE_INSTANCE_CACHE'
    },
    useTLS: {
      doc: 'Connect to redis using TLS',
      format: Boolean,
      default: isProduction,
      env: 'REDIS_TLS'
    }
  },
  nunjucks: {
    watch: {
      doc: 'Reload templates when they are changed.',
      format: Boolean,
      default: isDevelopment
    },
    noCache: {
      doc: 'Use a cache and recompile templates each time',
      format: Boolean,
      default: isDevelopment
    }
  },
  tracing: {
    header: {
      doc: 'Which header to track',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  },
  cookieConsent: {
    name: {
      doc: 'Name of cookie that stores the user consent preference',
      format: String,
      default: `${encodeURIComponent('ls-krds-ui')}_policy`
    },
    policy: {
      clearInvalid: {
        doc: 'Clear the cookie if it fails validation (e.g. bad JSON)',
        format: Boolean,
        default: true
      },
      encoding: {
        doc: 'Hapi cookie encoding — base64json automatically serialises objects',
        format: String,
        default: 'base64json'
      },
      isSameSite: {
        doc: 'SameSite attribute — Lax allows the cookie on top-level navigations',
        format: String,
        default: 'Lax'
      },
      isSecure: {
        doc: 'Secure flag — only send cookie over HTTPS in production',
        format: Boolean,
        default: isProduction
      }
    },
    config: {
      ttl: {
        doc: 'Cookie time-to-live in milliseconds (1 year)',
        format: 'nat',
        default: 1000 * 60 * 60 * 24 * 365
      }
    }
  },
  appBaseUrl: {
    doc: 'Public origin of this service, used to build the sign-in callback and post sign-out URLs',
    format: String,
    default: 'http://localhost:3000',
    env: 'APP_BASE_URL'
  },
  auth: {
    oidc: {
      provider: {
        doc: 'Use the stub locally and in dev; use defra-ci with the approved LIS registration in test, perf-test and prod',
        format: ['stub', 'defra-ci'],
        default: 'stub',
        env: 'OIDC_PROVIDER'
      },
      discoveryUrl: {
        doc: 'OIDC discovery document URL for Defra ID, or the Defra ID stub in local and dev',
        format: String,
        default:
          'http://localhost:3200/cdp-defra-id-stub/.well-known/openid-configuration',
        env: 'OIDC_DISCOVERY_URL'
      },
      clientId: {
        doc: 'OIDC client id issued by Defra ID (the stub accepts its own fixed id)',
        format: String,
        default: '63983fc2-cfff-45bb-8ec2-959e21062b9a',
        env: 'OIDC_CLIENT_ID'
      },
      clientSecret: {
        doc: 'OIDC client secret issued by Defra ID (the stub uses test_value)',
        format: String,
        nullable: true,
        default: null,
        env: 'OIDC_CLIENT_SECRET',
        sensitive: true
      },
      serviceId: {
        doc: 'Defra ID service id, sent on sign-in and checked against the token when both are present',
        format: String,
        nullable: true,
        default: null,
        env: 'OIDC_SERVICE_ID'
      },
      scope: {
        doc: 'Space-separated scopes to request; openid is always included',
        format: String,
        default: 'openid',
        env: 'OIDC_SCOPE'
      },
      redirectPath: {
        doc: 'Sign-in callback path; must be registered with Defra ID',
        format: String,
        default: '/sso',
        env: 'OIDC_REDIRECT_PATH'
      },
      signOutFormActionOrigins: {
        doc: 'Extra origins the sign-out form may redirect through (Defra ID uses its own domain then b2clogin.com); the discovery URL origin is always allowed',
        format: Array,
        default: [],
        env: 'OIDC_SIGN_OUT_FORM_ACTION_ORIGINS'
      },
      requireNonce: {
        doc: 'Reject ID tokens that carry no nonce. Set false only for the CDP Defra ID stub, which omits it; a wrong nonce is always rejected',
        format: Boolean,
        default: true,
        env: 'OIDC_REQUIRE_NONCE'
      },
      timeoutMs: {
        doc: 'Timeout for calls to the identity provider in milliseconds',
        format: 'nat',
        default: 10000,
        env: 'OIDC_TIMEOUT_MS'
      }
    }
  },
  krds: {
    baseUrl: {
      doc: 'Base URL of the Keeper Reference Data Service (ls-keeper-data-api), e.g. https://ls-keeper-data-api.dev.cdp-int.defra.cloud. Leave unset to skip the CPH holder check at sign-in',
      format: String,
      nullable: true,
      default: null,
      env: 'KRDS_BASE_URL'
    },
    clientId: {
      doc: 'Client id of this service in the KRDS access control list, sent with Basic auth',
      format: String,
      nullable: true,
      default: null,
      env: 'KRDS_CLIENT_ID'
    },
    clientSecret: {
      doc: 'Secret for the KRDS client id, sent with Basic auth',
      format: String,
      nullable: true,
      default: null,
      env: 'KRDS_CLIENT_SECRET',
      sensitive: true
    },
    timeoutMs: {
      doc: 'Timeout for calls to KRDS in milliseconds',
      format: 'nat',
      default: 5000,
      env: 'KRDS_TIMEOUT_MS'
    }
  },
  googleAnalytics: {
    googleTagManagerKey: {
      doc: 'Google Tag Manager container ID (e.g. GTM-XXXXXXXX)',
      format: String,
      default: '',
      env: 'GOOGLE_TAG_MANAGER_KEY'
    }
  }
})

config.validate({ allowed: 'strict' })
validateOidcConfig({
  environment: config.get('environment'),
  appBaseUrl: config.get('appBaseUrl'),
  oidc: config.get('auth.oidc')
})
validateSessionConfig({
  environment: config.get('environment'),
  session: config.get('session')
})
