import { describe, it, expect } from 'vitest';
import {
  generateFeatureFile,
  generateStepDefinitions,
  generateBddSuite,
} from '../../src/report/bdd-generator.js';
import type { NodePack, ClusterPack } from '../../src/report/noding.js';

describe('BDD Generator', () => {
  const sampleNodes: NodePack[] = [
    {
      stateId: 1,
      className: 'LoginPage',
      title: 'Login',
      routeTemplate: '/login',
      urlRaw: 'https://example.com/login',
      depth: 0,
      kind: 'page',
      anchorLocator: { strategy: 'testid', expression: 'login-button', stabilityScore: 0.95, fragile: false },
      elements: [],
      outgoingTransitions: [
        {
          transitionId: 101,
          action: 'click',
          outcome: 'navigated',
          targetStateId: 2,
          targetRoute: '/inventory',
          triggerElementText: 'Login Button',
          scenarioKey: 'page:login:click_login_button',
          reviewStatus: 'approved',
          contentHash: null,
        },
      ],
      incomingTransitions: [],
      domainApis: [],
    },
    {
      stateId: 2,
      className: 'InventoryPage',
      title: 'Inventory',
      routeTemplate: '/inventory',
      urlRaw: 'https://example.com/inventory',
      depth: 1,
      kind: 'page',
      anchorLocator: { strategy: 'testid', expression: 'inventory-list', stabilityScore: 0.99, fragile: false },
      elements: [],
      outgoingTransitions: [],
      incomingTransitions: [],
      domainApis: [],
    },
  ];

  const cluster: ClusterPack = {
    clusterName: 'Auth',
    routePrefix: '/login',
    nodeIds: [1],
    nodes: [sampleNodes[0]!],
  };

  it('generates selector-free Gherkin feature file with lifecycle tags and landmark steps', () => {
    const featureContent = generateFeatureFile(cluster, sampleNodes);
    expect(featureContent).toContain('Feature: Auth Module Flows');
    expect(featureContent).toContain('@observed(trans_id=101) @scenario_key(page:login:click_login_button)');
    expect(featureContent).toContain('Given the user is on the "Login" page');
    expect(featureContent).toContain('When the user clicks "Login Button"');
    expect(featureContent).toContain('Then the user should reach the "Inventory" page');
    expect(featureContent).toContain('And the URL should match "/inventory"');
    expect(featureContent).toContain('And the "Inventory" page landmark should be visible');
    // Ensure no raw css or xpath selectors leaked into steps
    expect(featureContent).not.toMatch(/locator\(|#|\.btn|css=|xpath=/i);
  });

  it('respects review gate: omits draft scenarios unless includeDraft is true', () => {
    const draftNodes: NodePack[] = [
      {
        ...sampleNodes[0]!,
        outgoingTransitions: [
          {
            ...sampleNodes[0]!.outgoingTransitions[0]!,
            reviewStatus: 'draft',
          },
        ],
      },
      sampleNodes[1]!,
    ];

    const draftCluster: ClusterPack = {
      ...cluster,
      nodes: [draftNodes[0]!],
    };

    // Default: draft omitted, falls back to baseline scenario
    const defaultOutput = generateFeatureFile(draftCluster, draftNodes);
    expect(defaultOutput).not.toContain('When the user clicks "Login Button"');
    expect(defaultOutput).toContain('@inferred @scenario_key(1:baseline)');

    // Opt-in: includeDraft = true
    const withDraftOutput = generateFeatureFile(draftCluster, draftNodes, { includeDraft: true });
    expect(withDraftOutput).toContain('When the user clicks "Login Button"');
  });

  it('generates functional step definitions with accessible selectors and form validity assertions', () => {
    const stepsCode = generateStepDefinitions();
    expect(stepsCode).toContain('export async function stepGivenOnPage(');
    expect(stepsCode).toContain('export async function stepWhenUserClicks(');
    expect(stepsCode).toContain('export async function stepWhenUserHovers(');
    expect(stepsCode).toContain('export async function stepThenOnPage(');
    expect(stepsCode).toContain('export async function stepThenPageLandmarkVisible(');
    expect(stepsCode).toContain('export async function stepThenFieldRequired(');
    expect(stepsCode).toContain('export async function stepThenFieldValid(');
    expect(stepsCode).toContain('export async function stepThenPageContentUpdated(');
    expect(stepsCode).toContain('export async function stepThenOverlayVisible(');
    expect(stepsCode).toContain('checkValidity()');
    expect(stepsCode).not.toContain('throw new Error');
  });

  it('generates outcome-aware assertions for inline changes and overlays', () => {
    const inlineNodes: NodePack[] = [
      {
        ...sampleNodes[0]!,
        outgoingTransitions: [
          {
            transitionId: 201,
            action: 'click',
            outcome: 'inline_change',
            targetStateId: 1,
            targetRoute: '/login',
            triggerElementText: 'Women Category Accordion',
            scenarioKey: 'page:login:click_women_category',
            reviewStatus: 'approved',
            contentHash: null,
          },
          {
            transitionId: 202,
            action: 'click',
            outcome: 'overlay_opened',
            targetStateId: 1,
            targetRoute: '/login',
            triggerElementText: 'View Cart Modal',
            scenarioKey: 'page:login:click_view_cart_modal',
            reviewStatus: 'approved',
            contentHash: null,
          },
        ],
      },
    ];

    const inlineCluster: ClusterPack = {
      ...cluster,
      nodes: [inlineNodes[0]!],
    };

    const out = generateFeatureFile(inlineCluster, inlineNodes);
    expect(out).toContain('Then the page content should update without navigating away');
    expect(out).toContain('And the interactive section for "Women Category Accordion" should be updated');
    expect(out).toContain('Then the "Login" overlay or modal should be visible');
  });

  it('generates full BDD suite bundle', () => {
    const suite = generateBddSuite([cluster], sampleNodes);
    expect(suite.length).toBe(2);
    expect(suite[0]?.path).toBe('features/auth.feature');
    expect(suite[1]?.path).toBe('steps/common.steps.ts');
  });

  it('groups repetitive transitions into a Scenario Outline with an Examples table', () => {
    const brandNodes: NodePack[] = [
      {
        ...sampleNodes[0]!,
        outgoingTransitions: [
          {
            transitionId: 601,
            action: 'click',
            outcome: 'navigated',
            targetStateId: 2,
            targetRoute: '/brand_products/{param}',
            triggerElementText: 'POLO',
            scenarioKey: 'page:home:click_polo',
            reviewStatus: 'approved',
            contentHash: null,
          },
          {
            transitionId: 602,
            action: 'click',
            outcome: 'navigated',
            targetStateId: 2,
            targetRoute: '/brand_products/{param}',
            triggerElementText: 'H&M',
            scenarioKey: 'page:home:click_hm',
            reviewStatus: 'approved',
            contentHash: null,
          },
          {
            transitionId: 603,
            action: 'click',
            outcome: 'navigated',
            targetStateId: 2,
            targetRoute: '/brand_products/{param}',
            triggerElementText: 'MADAME',
            scenarioKey: 'page:home:click_madame',
            reviewStatus: 'approved',
            contentHash: null,
          },
        ],
      },
      sampleNodes[1]!,
    ];

    const brandCluster: ClusterPack = {
      ...cluster,
      nodes: [brandNodes[0]!],
    };

    const out = generateFeatureFile(brandCluster, brandNodes);
    expect(out).toContain('Scenario Outline:');
    expect(out).toContain('When the user clicks <item_name>');
    expect(out).toContain('Examples:');
    expect(out).toContain('| "POLO" |');
    expect(out).toContain('| "H&M" |');
    expect(out).toContain('| "MADAME" |');
  });
});
