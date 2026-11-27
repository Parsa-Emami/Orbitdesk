/* global __ENV, __ITER */
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';
const ALLOWED_ORIGIN = __ENV.ALLOWED_ORIGIN || 'http://localhost:3000';
const WORKSPACE_ID = __ENV.WORKSPACE_ID || '20000000-0000-4000-8000-000000000001';
const WORK_ITEM_ID = __ENV.WORK_ITEM_ID || '30000000-0000-4000-8000-000000000001';
const TEST_EMAIL = __ENV.TEST_EMAIL || 'alice@acme-ops.example.com';
const TEST_PASSWORD = __ENV.TEST_PASSWORD || 'Orbitdesk-Seed-Password-2026!';
const COOKIE_NAME = __ENV.COOKIE_NAME || 'orbitdesk_session';
const ENABLE_WRITES = (__ENV.ENABLE_WRITES || 'true') === 'true';

export const options = {
  vus: Number(__ENV.VUS || 10),
  duration: __ENV.DURATION || '30s',
  thresholds: {
    http_req_failed: ['rate<0.005'],
    http_req_duration: ['p(95)<250'],
  },
};

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    {
      headers: {
        'Content-Type': 'application/json',
        Origin: ALLOWED_ORIGIN,
      },
    },
  );

  if (loginRes.status !== 200) {
    throw new Error(`k6 setup login failed with status ${loginRes.status}: ${loginRes.body}`);
  }

  const sessionCookieValue = loginRes.cookies[COOKIE_NAME]?.[0]?.value;
  if (!sessionCookieValue) {
    throw new Error(`k6 setup login succeeded but cookie "${COOKIE_NAME}" was not set`);
  }

  return { sessionCookieValue };
}

export default function (data) {
  const authHeaders = {
    Cookie: `${COOKIE_NAME}=${data.sessionCookieValue}`,
  };

  const listRes = http.get(`${BASE_URL}/api/workspaces/${WORKSPACE_ID}/work-items`, {
    headers: authHeaders,
  });
  check(listRes, {
    'list work items status 200': (r) => r.status === 200,
  });

  const searchRes = http.get(`${BASE_URL}/api/workspaces/${WORKSPACE_ID}/work-items?q=replica`, {
    headers: authHeaders,
  });
  check(searchRes, {
    'search work items status 200': (r) => r.status === 200,
  });

  const detailRes = http.get(
    `${BASE_URL}/api/workspaces/${WORKSPACE_ID}/work-items/${WORK_ITEM_ID}`,
    { headers: authHeaders },
  );
  check(detailRes, {
    'detail work item status 200': (r) => r.status === 200,
  });

  const notifRes = http.get(`${BASE_URL}/api/workspaces/${WORKSPACE_ID}/notifications`, {
    headers: authHeaders,
  });
  check(notifRes, {
    'list notifications status 200': (r) => r.status === 200,
  });

  if (ENABLE_WRITES && __ITER % 5 === 0) {
    const createRes = http.post(
      `${BASE_URL}/api/workspaces/${WORKSPACE_ID}/work-items`,
      JSON.stringify({
        kind: 'task',
        title: 'k6 load baseline task',
        priority: 'low',
      }),
      {
        headers: {
          'Content-Type': 'application/json',
          Origin: ALLOWED_ORIGIN,
          Cookie: `${COOKIE_NAME}=${data.sessionCookieValue}`,
        },
      },
    );
    check(createRes, {
      'create work item status 201': (r) => r.status === 201,
    });
  }

  sleep(0.2);
}
