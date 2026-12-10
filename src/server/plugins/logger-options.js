import { pino } from 'pino'
import { ecsFormat } from '@elastic/ecs-pino-format'
import { setAuditDestination } from '@defra/cdp-auditing'
import { getTraceId } from '@defra/hapi-tracing'

import { config } from '#/config/config.js'

const logConfig = config.get('log')
const serviceName = config.get('serviceName')
const serviceVersion = config.get('serviceVersion')

const formatters = {
  ecs: {
    ...ecsFormat({
      serviceVersion,
      serviceName
    })
  },
  'pino-pretty': { transport: { target: 'pino-pretty' } }
}

export const loggerOptions = {
  enabled: logConfig.enabled,
  ignorePaths: ['/health'],
  redact: {
    // These protections also apply locally, and cannot be disabled by LOG_REDACT.
    paths: [
      ...new Set([
        ...logConfig.redact,
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-defra-id-token"]',
        'res.headers'
      ])
    ],
    remove: true
  },
  level: logConfig.level,
  ...formatters[logConfig.format],
  serializers: {
    ...formatters[logConfig.format].serializers,
    req(request) {
      // Query strings can contain OAuth codes, error descriptions and emails.
      return {
        id: request.id,
        method: request.method,
        url: String(request.url ?? '').split('?')[0],
        remoteAddress: request.remoteAddress,
        remotePort: request.remotePort
      }
    }
  },
  nesting: true,
  mixin() {
    const mixinValues = {}
    const traceId = getTraceId()
    if (traceId) {
      mixinValues.trace = { id: traceId }
    }
    return mixinValues
  }
}

export const logDestination =
  logConfig.format === 'ecs'
    ? pino.destination({ fd: 1, sync: false })
    : undefined

if (logDestination) {
  setAuditDestination(logDestination)
}
