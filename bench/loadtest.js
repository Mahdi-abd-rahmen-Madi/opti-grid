import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 25,
  duration: '20s',
  thresholds: {
    http_req_duration: ['p(95)<25'],
    http_req_failed: ['rate<0.01'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';

export default function () {
  const planRes = http.post(
    `${BASE_URL}/api/plan`,
    JSON.stringify({
      gponClass: 'B+',
      splitterRatio: '1:32',
      spareFiberPct: 20,
      trenchCostPerM: 85,
      aerialCostPerM: 28,
      aerialSharePct: 15,
    }),
    { headers: { 'Content-Type': 'application/json' } }
  );
  check(planRes, {
    'plan status 200': (r) => r.status === 200,
    'plan has buildings': (r) => r.json('summary.totalBuildings') === 112,
  });

  const otdrRes = http.post(
    `${BASE_URL}/api/otdr/trace`,
    JSON.stringify({
      cableId: 'CAB-F-03',
      distanceM: 420,
      config: { gponClass: 'B+', splitterRatio: '1:32' },
    }),
    { headers: { 'Content-Type': 'application/json' } }
  );
  check(otdrRes, {
    'otdr status 200': (r) => r.status === 200,
    'otdr flags critical sites': (r) => r.json('affectedCriticalSites').length > 0,
  });

  sleep(0.05);
}
