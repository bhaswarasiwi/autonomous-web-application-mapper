import type { NodePack, ClusterPack } from './noding.js';
import type { GeneratedFile } from './pom-generator.js';

export function generateApiClient(): string {
  return `import { type APIRequestContext, request } from '@playwright/test';

export interface ApiClientOptions {
  baseUrl?: string;
  authToken?: string;
}

export class ApiClient {
  constructor(
    private readonly requestContext: APIRequestContext,
    private readonly options: ApiClientOptions = {}
  ) {}

  static async create(options: ApiClientOptions = {}): Promise<ApiClient> {
    const ctx = await request.newContext({
      baseURL: options.baseUrl || process.env.BASE_URL || 'https://example.com',
      extraHTTPHeaders: {
        'Accept': 'application/json',
        ...(options.authToken ? { 'Authorization': \`Bearer \${options.authToken}\` } : {}),
      },
    });
    return new ApiClient(ctx, options);
  }

  async get(endpoint: string, headers: Record<string, string> = {}) {
    return this.requestContext.get(endpoint, { headers });
  }

  async post(endpoint: string, data?: unknown, headers: Record<string, string> = {}) {
    return this.requestContext.post(endpoint, { data, headers });
  }

  async put(endpoint: string, data?: unknown, headers: Record<string, string> = {}) {
    return this.requestContext.put(endpoint, { data, headers });
  }

  async patch(endpoint: string, data?: unknown, headers: Record<string, string> = {}) {
    return this.requestContext.patch(endpoint, { data, headers });
  }

  async delete(endpoint: string, headers: Record<string, string> = {}) {
    return this.requestContext.delete(endpoint, { headers });
  }
}
`;
}

export function generateSectionApiTest(cluster: ClusterPack): string {
  const clusterApis = cluster.nodes.flatMap((n) => n.domainApis);
  // Deduplicate endpoints by method + pathTemplate
  const seen = new Set<string>();
  const uniqueApis = clusterApis.filter((api) => {
    const key = `${api.method}:${api.pathTemplate}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const testCases: string[] = [];

  for (const api of uniqueApis) {
    const methodLower = api.method.toLowerCase();
    const endpointPath = api.pathTemplate;
    const expectedStatus = api.status || (api.method === 'POST' ? 201 : 200);

    let testBody = '';
    if (methodLower === 'get') {
      testBody = `    const res = await request.get(${JSON.stringify(endpointPath)});\n    expect([${expectedStatus}, 200, 304]).toContain(res.status());`;
    } else if (methodLower === 'post') {
      testBody = `    const res = await request.post(${JSON.stringify(endpointPath)}, { data: {} });\n    expect([${expectedStatus}, 200, 201, 204]).toContain(res.status());`;
    } else if (methodLower === 'put') {
      testBody = `    const res = await request.put(${JSON.stringify(endpointPath)}, { data: {} });\n    expect([${expectedStatus}, 200, 204]).toContain(res.status());`;
    } else if (methodLower === 'patch') {
      testBody = `    const res = await request.patch(${JSON.stringify(endpointPath)}, { data: {} });\n    expect([${expectedStatus}, 200, 204]).toContain(res.status());`;
    } else if (methodLower === 'delete') {
      testBody = `    const res = await request.delete(${JSON.stringify(endpointPath)});\n    expect([${expectedStatus}, 200, 204, 404]).toContain(res.status());`;
    } else {
      testBody = `    const res = await request.fetch(${JSON.stringify(endpointPath)}, { method: ${JSON.stringify(api.method)} });\n    expect(res.status()).toBeLessThan(500);`;
    }

    testCases.push(`  test('${api.method} ${endpointPath} responds correctly', async ({ request }) => {\n${testBody}\n  });`);
  }

  if (testCases.length === 0) {
    testCases.push(`  test('Baseline endpoint connectivity for ${cluster.clusterName}', async ({ request }) => {\n    const res = await request.get(${JSON.stringify(cluster.routePrefix)});\n    expect(res.status()).toBeLessThan(500);\n  });`);
  }

  return `import { test, expect } from '@playwright/test';

test.describe('${cluster.clusterName} Domain API Suite', () => {
${testCases.join('\n\n')}
});
`;
}

export function generateJourneyApiTest(allNodes: NodePack[]): string {
  // Find all domain APIs across all nodes in flow order
  const journeyApis: Array<{ method: string; path: string; status: number }> = [];
  const seen = new Set<string>();

  for (const node of allNodes) {
    for (const api of node.domainApis) {
      const key = `${api.method}:${api.pathTemplate}`;
      if (!seen.has(key)) {
        seen.add(key);
        journeyApis.push({
          method: api.method,
          path: api.pathTemplate,
          status: api.status || 200,
        });
      }
    }
  }

  const steps = journeyApis.map((api, idx) => {
    return `    // Step ${idx + 1}: ${api.method} ${api.path}\n    const res${idx + 1} = await request.${api.method.toLowerCase()}(${JSON.stringify(api.path)});\n    expect([${api.status}, 200, 201, 204, 304]).toContain(res${idx + 1}.status());`;
  });

  return `import { test, expect } from '@playwright/test';

test.describe('Cross-Section Headless API E2E Journey', () => {
  test('Executes end-to-end data flow without browser overhead', async ({ request }) => {
${steps.length > 0 ? steps.join('\n\n') : '    // No multi-step domain APIs recorded for this run\n    expect(true).toBe(true);'}
  });
});
`;
}

export function generateApiSeedFixture(): string {
  return `import { test as base, expect, type APIRequestContext } from '@playwright/test';

export interface TestUser {
  name: string;
  email: string;
  password: string;
}

export class ApiHelper {
  private createdUsers: TestUser[] = [];

  constructor(private readonly request: APIRequestContext) {}

  /**
   * Create a deterministic test user via target application API.
   * Eliminates the need for manual UI registration before test execution.
   */
  async createAccount(userOverrides: Partial<TestUser> = {}): Promise<TestUser> {
    const timestamp = Date.now();
    const user: TestUser = {
      name: userOverrides.name || \`TestUser_\${timestamp}\`,
      email: userOverrides.email || \`testuser_\${timestamp}@automation.local\`,
      password: userOverrides.password || 'TestPass123!',
    };

    const formParams = {
      name: user.name,
      email: user.email,
      password: user.password,
      title: 'Mr',
      birth_date: '10',
      birth_month: '5',
      birth_year: '1995',
      firstname: 'Test',
      lastname: 'User',
      company: 'AppMap QA',
      address1: '123 Automation St',
      address2: 'Suite 400',
      country: 'United States',
      zipcode: '90210',
      state: 'California',
      city: 'Los Angeles',
      mobile_number: '1234567890',
    };

    const res = await this.request.post('/api/createAccount', {
      form: formParams,
    });

    // Handle both direct HTTP 201 and body responseCode: 201
    const body = await res.json().catch(() => ({}));
    if (res.status() === 200 || res.status() === 201) {
      if (body.responseCode && body.responseCode !== 201 && body.responseCode !== 200) {
        throw new Error(\`Failed to create test user via API: \${body.message || JSON.stringify(body)}\`);
      }
    }

    this.createdUsers.push(user);
    return user;
  }

  /**
   * Delete test user via API during teardown.
   */
  async deleteAccount(credentials: { email: string; password: string }): Promise<void> {
    const res = await this.request.delete('/api/deleteAccount', {
      form: credentials,
    });
    const body = await res.json().catch(() => ({}));
    if (body.responseCode && body.responseCode !== 200) {
      console.warn(\`deleteAccount API returned code \${body.responseCode}: \${body.message}\`);
    }
  }

  /**
   * Clean up all users created during this test session.
   */
  async cleanup(): Promise<void> {
    for (const user of this.createdUsers) {
      try {
        await this.deleteAccount({ email: user.email, password: user.password });
      } catch {
        /* ignore cleanup errors */
      }
    }
    this.createdUsers = [];
  }

  /**
   * Verify login credentials via API.
   */
  async verifyLogin(credentials: { email: string; password: string }): Promise<boolean> {
    const res = await this.request.post('/api/verifyLogin', {
      form: credentials,
    });
    const body = await res.json().catch(() => ({}));
    return body.responseCode === 200;
  }
}

/**
 * Extended Playwright test runner with automated API seed fixture and cleanup.
 */
export const test = base.extend<{ apiHelper: ApiHelper; seededUser: TestUser }>({
  apiHelper: async ({ request }, use) => {
    const helper = new ApiHelper(request);
    await use(helper);
    await helper.cleanup();
  },
  seededUser: async ({ apiHelper }, use) => {
    const user = await apiHelper.createAccount();
    await use(user);
  },
});

export { expect };
`;
}

export function generateApiSuite(clusters: ClusterPack[], allNodes: NodePack[]): GeneratedFile[] {
  const files: GeneratedFile[] = [];

  // 1. ApiClient wrapper
  files.push({
    path: 'api/client.ts',
    content: generateApiClient(),
  });

  // 2. Section API specs
  for (const cluster of clusters) {
    const filename = `section_${cluster.clusterName.toLowerCase()}.spec.ts`;
    files.push({
      path: `tests/api/${filename}`,
      content: generateSectionApiTest(cluster),
    });
  }

  // 3. Cross-section Journey API spec
  files.push({
    path: 'tests/api/journey_flow.spec.ts',
    content: generateJourneyApiTest(allNodes),
  });

  // 4. API Seed Fixtures for Bounded Sessions
  files.push({
    path: 'fixtures/api-fixtures.ts',
    content: generateApiSeedFixture(),
  });

  return files;
}
