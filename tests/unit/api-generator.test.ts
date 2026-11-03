import { describe, it, expect } from 'vitest';
import {
  generateApiClient,
  generateSectionApiTest,
  generateJourneyApiTest,
  generateApiSeedFixture,
  generateApiSuite,
} from '../../src/report/api-generator.js';
import type { NodePack, ClusterPack } from '../../src/report/noding.js';

describe('API Generator', () => {
  const sampleNodes: NodePack[] = [
    {
      stateId: 1,
      className: 'LoginPage',
      title: 'Login',
      routeTemplate: '/login',
      urlRaw: 'https://example.com/login',
      depth: 0,
      kind: 'page',
      anchorLocator: null,
      elements: [],
      outgoingTransitions: [],
      incomingTransitions: [],
      domainApis: [
        {
          method: 'POST',
          url: 'https://example.com/api/auth/login',
          pathTemplate: '/api/auth/login',
          resourceType: 'fetch',
          status: 200,
          durationMs: 35,
          hasAuthHeader: false,
        },
      ],
    },
    {
      stateId: 2,
      className: 'InventoryPage',
      title: 'Inventory',
      routeTemplate: '/inventory',
      urlRaw: 'https://example.com/inventory',
      depth: 1,
      kind: 'page',
      anchorLocator: null,
      elements: [],
      outgoingTransitions: [],
      incomingTransitions: [],
      domainApis: [
        {
          method: 'GET',
          url: 'https://example.com/api/items',
          pathTemplate: '/api/items',
          resourceType: 'fetch',
          status: 200,
          durationMs: 40,
          hasAuthHeader: true,
        },
        {
          method: 'DELETE',
          url: 'https://example.com/api/cart/1',
          pathTemplate: '/api/cart/{id}',
          resourceType: 'fetch',
          status: 204,
          durationMs: 20,
          hasAuthHeader: true,
        },
      ],
    },
  ];

  const clusterAuth: ClusterPack = {
    clusterName: 'Auth',
    routePrefix: '/login',
    nodeIds: [1],
    nodes: [sampleNodes[0]!],
  };

  const clusterInventory: ClusterPack = {
    clusterName: 'Inventory',
    routePrefix: '/inventory',
    nodeIds: [2],
    nodes: [sampleNodes[1]!],
  };

  it('generates Playwright ApiClient class wrapper', () => {
    const clientCode = generateApiClient();
    expect(clientCode).toContain('export class ApiClient');
    expect(clientCode).toContain('async get(endpoint: string');
    expect(clientCode).toContain('async post(endpoint: string');
    expect(clientCode).toContain('async put(endpoint: string');
    expect(clientCode).toContain('async patch(endpoint: string');
    expect(clientCode).toContain('async delete(endpoint: string');
  });

  it('generates section-level API tests covering methods', () => {
    const testCode = generateSectionApiTest(clusterInventory);
    expect(testCode).toContain("test.describe('Inventory Domain API Suite'");
    expect(testCode).toContain("test('GET /api/items responds correctly'");
    expect(testCode).toContain("test('DELETE /api/cart/{id} responds correctly'");
  });

  it('generates cross-section E2E headless API journey', () => {
    const journeyCode = generateJourneyApiTest(sampleNodes);
    expect(journeyCode).toContain("test.describe('Cross-Section Headless API E2E Journey'");
    expect(journeyCode).toContain("Step 1: POST /api/auth/login");
    expect(journeyCode).toContain("Step 2: GET /api/items");
    expect(journeyCode).toContain("Step 3: DELETE /api/cart/{id}");
  });

  it('generates API seed fixtures for deterministic bounded test sessions', () => {
    const fixtureCode = generateApiSeedFixture();
    expect(fixtureCode).toContain('export class ApiHelper');
    expect(fixtureCode).toContain('async createAccount(');
    expect(fixtureCode).toContain('async deleteAccount(');
    expect(fixtureCode).toContain('async verifyLogin(');
    expect(fixtureCode).toContain('export const test = base.extend<{ apiHelper: ApiHelper; seededUser: TestUser }>');
  });

  it('generates full API suite files bundle including api-fixtures', () => {
    const suite = generateApiSuite([clusterAuth, clusterInventory], sampleNodes);
    expect(suite.length).toBe(5); // client.ts, section_auth, section_inventory, journey_flow, api-fixtures
    expect(suite[0]?.path).toBe('api/client.ts');
    expect(suite[1]?.path).toBe('tests/api/section_auth.spec.ts');
    expect(suite[2]?.path).toBe('tests/api/section_inventory.spec.ts');
    expect(suite[3]?.path).toBe('tests/api/journey_flow.spec.ts');
    expect(suite[4]?.path).toBe('fixtures/api-fixtures.ts');
  });
});
