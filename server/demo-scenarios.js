export const roster = [
  ['Frontend', 'FRONTEND'], ['API Gateway', 'BACKEND'], ['Auth Service', 'AUTH'],
  ['Order Service', 'BACKEND'], ['Database', 'DATABASE']
];
export const links = [[0, 1], [1, 2], [1, 3], [3, 4]];
export const scenarios = ['normal', 'database', 'latency', 'auth', 'external', 'recovery'];
export const healthy = roster.map(([name], index) => [index, 'INFO', 'HEALTH_CHECK_PASSED', `${name} health check passed`, 23 + index * 13, 200]);

export const streams = {
  normal: [
    [0, 'INFO', 'PAGE_VIEW', 'Order history requested', 32, 200],
    [1, 'INFO', 'REQUEST_FORWARDED', 'Forwarded GET /orders to Order Service', 67, 200],
    [2, 'INFO', 'AUTH_VERIFIED', 'Session verified', 24, 200],
    [4, 'INFO', 'QUERY_COMPLETE', 'Order history query completed', 28, 200],
    [3, 'INFO', 'ORDERS_LOADED', 'Order history response assembled', 91, 200]
  ],
  database: [
    [0, 'INFO', 'PAGE_VIEW', 'User requested order history', 21, 200],
    [1, 'INFO', 'REQUEST_FORWARDED', 'Request forwarded to Order Service', 44, 200],
    [2, 'INFO', 'AUTH_VERIFIED', 'Session verified', 26, 200],
    [3, 'INFO', 'QUERY_STARTED', 'Order history query initiated', 73, 200],
    [4, 'WARN', 'QUERY_LATENCY', 'Query latency exceeded the normal baseline', 1700],
    [4, 'ERROR', 'DATABASE_TIMEOUT', 'Database connection timed out', 5000],
    [4, 'ERROR', 'DATABASE_TIMEOUT', 'Database connection timed out on first retry', 5000],
    [4, 'ERROR', 'DATABASE_TIMEOUT', 'Database connection timed out on second retry', 5000],
    [3, 'ERROR', 'UPSTREAM_DATABASE', 'Order history failed while waiting for the database', 5200, 503],
    [1, 'ERROR', 'UPSTREAM_UNAVAILABLE', 'Gateway returned HTTP 503 from Order Service', 5300, 503],
    [0, 'ERROR', 'REQUEST_FAILED', 'Order history could not be loaded', 5480, 503]
  ],
  latency: [0, 1, 2].map(index => [1, 'WARN', 'HIGH_LATENCY', 'Gateway latency exceeded the expected baseline', 1800 + index * 400, 200]),
  auth: [
    [0, 'INFO', 'SIGN_IN', 'Sign-in request submitted', 25],
    [2, 'FATAL', 'AUTH_UNAVAILABLE', 'Authentication service could not initialize its session store', 1200, 503],
    [1, 'ERROR', 'AUTH_UPSTREAM', 'Gateway returned HTTP 503 from Auth Service', 1300, 503]
  ],
  external: [
    [3, 'INFO', 'PROVIDER_CALL', 'Requesting delivery estimate from external provider', 60],
    [5, 'FATAL', 'EXTERNAL_UNAVAILABLE', 'Delivery estimate provider returned HTTP 503', 1900, 503],
    [3, 'ERROR', 'EXTERNAL_UPSTREAM', 'Delivery estimate temporarily unavailable', 2100, 503]
  ]
};
