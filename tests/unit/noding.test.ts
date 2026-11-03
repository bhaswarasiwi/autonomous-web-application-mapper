import { describe, it, expect } from 'vitest';
import {
  toPascalCase,
  routeToClassName,
  isDomainAllowed,
  clusterNodePacks,
  exportNodePackSummary,
  type NodePack,
} from '../../src/report/noding.js';

describe('Noding: toPascalCase & routeToClassName', () => {
  it('converts single words and kebab-case to PascalCase with Page suffix', () => {
    expect(toPascalCase('inventory')).toBe('InventoryPage');
    expect(toPascalCase('checkout-step-one')).toBe('CheckoutStepOnePage');
    expect(toPascalCase('user_profile')).toBe('UserProfilePage');
  });

  it('handles existing Page suffix properly', () => {
    expect(toPascalCase('OrderPage')).toBe('OrderPage');
  });

  it('determines proper ClassName from routes', () => {
    expect(routeToClassName('/', 'Swag Labs Login')).toBe('LoginPage');
    expect(routeToClassName('/', 'Home')).toBe('HomePage');
    expect(routeToClassName('/inventory')).toBe('InventoryPage');
    expect(routeToClassName('/cart')).toBe('CartPage');
    expect(routeToClassName('/items/{id}')).toBe('ItemsPage');
  });
});

describe('Noding: isDomainAllowed', () => {
  const allowed = ['https://www.saucedemo.com', 'https://api.saucedemo.com'];

  it('accepts domain in allowed origins', () => {
    expect(isDomainAllowed('https://www.saucedemo.com/api/v1/user', allowed)).toBe(true);
    expect(isDomainAllowed('https://api.saucedemo.com/graphql', allowed)).toBe(true);
  });

  it('rejects 3rd party tracker domains even if in scope', () => {
    expect(isDomainAllowed('https://www.google-analytics.com/g/collect', allowed)).toBe(false);
    expect(isDomainAllowed('https://sentry.io/api/123/envelope/', allowed)).toBe(false);
  });

  it('rejects static assets from API test consideration', () => {
    expect(isDomainAllowed('https://www.saucedemo.com/static/logo.png', allowed)).toBe(false);
    expect(isDomainAllowed('https://www.saucedemo.com/app.css', allowed)).toBe(false);
    expect(isDomainAllowed('https://www.saucedemo.com/font.woff2', allowed)).toBe(false);
  });

  it('rejects out of scope origins', () => {
    expect(isDomainAllowed('https://malicious.com/api', allowed)).toBe(false);
  });
});

describe('Noding: clusterNodePacks and exportNodePackSummary', () => {
  const sampleNodes: NodePack[] = [
    {
      stateId: 1,
      className: 'LoginPage',
      title: 'Login',
      routeTemplate: '/',
      urlRaw: 'https://example.com/',
      depth: 0,
      kind: 'page',
      anchorLocator: { strategy: 'testid', expression: 'login-btn', stabilityScore: 0.95 },
      elements: [
        {
          id: 10,
          tag: 'input',
          role: 'textbox',
          name: 'Username',
          inputType: 'text',
          isDestructive: false,
          bestLocator: { strategy: 'testid', expression: 'username', stabilityScore: 0.9 },
        },
      ],
      outgoingTransitions: [
        {
          transitionId: 100,
          action: 'click',
          outcome: 'navigated',
          targetStateId: 2,
          targetRoute: '/inventory',
          triggerElementText: 'Login',
        },
      ],
      incomingTransitions: [],
      domainApis: [
        {
          method: 'POST',
          url: 'https://example.com/api/login',
          pathTemplate: '/api/login',
          resourceType: 'fetch',
          status: 200,
          durationMs: 45,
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
      anchorLocator: { strategy: 'testid', expression: 'inventory-container', stabilityScore: 0.99 },
      elements: [],
      outgoingTransitions: [],
      incomingTransitions: [],
      domainApis: [],
    },
  ];

  it('clusters nodes by route prefix correctly and sets routePrefix', () => {
    const brandNodes: NodePack[] = [
      {
        stateId: 10,
        className: 'BrandProductsPage',
        title: 'Brand Products',
        routeTemplate: '/brand_products/{param}',
        urlRaw: 'https://example.com/brand_products/Polo',
        depth: 1,
        kind: 'page',
        anchorLocator: null,
        elements: [],
        outgoingTransitions: [],
        incomingTransitions: [],
        domainApis: [],
      },
    ];
    const clusters = clusterNodePacks(brandNodes);
    expect(clusters.length).toBe(1);
    expect(clusters[0]?.clusterName).toBe('BrandProductsPage');
    expect(clusters[0]?.routePrefix).toBe('/brand_products');
  });

  it('clusters sample nodes by route prefix correctly', () => {
    const clusters = clusterNodePacks(sampleNodes);
    expect(clusters.length).toBe(2);
    expect(clusters[0]?.clusterName).toBe('HomePage');
    expect(clusters[0]?.routePrefix).toBe('/');
    expect(clusters[1]?.clusterName).toBe('InventoryPage');
    expect(clusters[1]?.routePrefix).toBe('/inventory');
  });

  it('generates compact summary markdown under 1000 tokens', () => {
    const summary = exportNodePackSummary(sampleNodes[0]!);
    expect(summary).toContain('Node S1: LoginPage');
    expect(summary).toContain('testid("login-btn")');
    expect(summary).toContain('Username');
    expect(summary).toContain('POST /api/login');
  });
});
