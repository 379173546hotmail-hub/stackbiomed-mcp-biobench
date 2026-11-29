#!/usr/bin/env node
/**
 * StackBiomed Read-Only Biomedical MCP Server (stdio JSON-RPC 2.0)
 *
 * Zero-cloud, zero-PHI Model Context Protocol (MCP) server exposing:
 *  - lookup_nih_ul_and_pathway
 *  - check_nutrient_interaction
 *  - audit_supplement_stack_local
 *  - lookup_drug_nutrient_pathway
 *  - get_biobench_cases
 *  - search_nih_dsld_labels
 *
 * Data provenance: StackBiomed CC BY 4.0 datasets (https://stackbiomed.com/data/)
 * Informational reference tool only; not medical advice.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../datasets');
const API_ORIGIN = (process.env.STACKBIOMED_ORIGIN || 'https://stackbiomed.com').replace(/\/+$/, '');

function loadLocalJson(filename) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, filename), 'utf8'));
}

const openDataset = loadLocalJson('stackaudit-open-dataset-v3.json');
const pharmDataset = loadLocalJson('stackaudit-pharmacology-v1.json');
const bioBench = loadLocalJson('stackaudit-llm-grounding-benchmark-v1.json');

const ingredientById = new Map(openDataset.ingredients.map((i) => [i.id, i]));
const pharmBySlug = new Map(pharmDataset.guides.map((g) => [g.slug, g]));

const SERVER_INFO = {
  name: 'stackbiomed-biomedicine-readonly',
  version: openDataset.version || '2026.11.9',
};

const TOOLS = [
  {
    name: 'lookup_nih_ul_and_pathway',
    description:
      'Return adult NIH RDA, statutory NIH Tolerable Upper Intake Level (UL), intake scope (Supplement-only vs Total food+supplements), form-specific UL exemptions, chemical form bioavailability tiers, NIH DSLD v9.4.0 label quantiles, and verified PubMed PMID for a supplement ingredient.',
    inputSchema: {
      type: 'object',
      properties: {
        ingredientId: {
          type: 'string',
          description: 'Canonical slug (e.g. magnesium, zinc, copper, vitamin-d3, vitamin-b6, folate, iron, omega-3)',
        },
      },
      required: ['ingredientId'],
    },
  },
  {
    name: 'check_nutrient_interaction',
    description:
      'Check deterministic nutrient-nutrient antagonism, transport competition, or synergy between two ingredients, including evidence tier, chronic stoichiometry vs acute timing separation, and verified PubMed PMIDs.',
    inputSchema: {
      type: 'object',
      properties: {
        ingredientA: { type: 'string', description: 'First canonical ingredient slug (e.g. zinc)' },
        ingredientB: { type: 'string', description: 'Second canonical ingredient slug (e.g. copper)' },
      },
      required: ['ingredientA', 'ingredientB'],
    },
  },
  {
    name: 'audit_supplement_stack_local',
    description:
      'Run local deterministic cumulative elemental summation, intake-scope-aware adult NIH UL checks (Supplement-only vs Total food+supplements; optional Age 51+ Calcium 2,000 mg), chronic Zn:Cu balance screening, and chemical form grading with zero cloud upload.',
    inputSchema: {
      type: 'object',
      properties: {
        ageGroup: {
          type: 'string',
          enum: ['adult_19_50', 'adult_51_plus'],
          description: 'Optional adult age tier (switches Calcium NIH UL from 2,500 mg to 2,000 mg at age 51+)',
        },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ingredientId: { type: 'string' },
              chemicalForm: { type: 'string' },
              dailyElementalAmount: { type: 'number' },
              unit: { type: 'string', enum: ['mg', 'mcg', 'IU'] },
            },
            required: ['ingredientId', 'dailyElementalAmount', 'unit'],
          },
        },
      },
      required: ['items'],
    },
  },
  {
    name: 'lookup_drug_nutrient_pathway',
    description:
      'Retrieve PubMed-verified drug-nutrient depletion, CYP3A4/P-gp botanical interaction, or nutrigenomics (MTHFR C677T) mechanisms, monitoring biomarkers, applicability boundaries, and clinical safeguards.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: {
          type: 'string',
          enum: pharmDataset.guides.map((g) => g.slug),
        },
      },
      required: ['slug'],
    },
  },
  {
    name: 'get_biobench_cases',
    description:
      'Retrieve verifiable ground-truth clinical pharmacology evaluation cases from StackBiomed-BioBench v1.0 (42 CC BY 4.0 cases) for auditing biomedical LLM dosage and citation accuracy.',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Optional category filter (e.g. nih_ul_scope_and_exemptions, elemental_summation_and_forms, stoichiometry_vs_spacing_heuristics, drug_nutrient_and_nutrigenomics, score_semantics_and_safety_boundaries)',
        },
        limit: {
          type: 'number',
          description: 'Max cases to return (default 10, max 42)',
        },
      },
    },
  },
  {
    name: 'search_nih_dsld_labels',
    description:
      'Read-only lookup against the live NIH Dietary Supplement Label Database (DSLD v9) via StackBiomed /api/dsld-search returning active On-Market product labels.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Brand name, product keyword, or numeric NIH DSLD ID' },
      },
      required: ['q'],
    },
  },
];

function resolveIngredient(raw) {
  const key = String(raw || '').trim().toLowerCase().replace(/\s+/g, '-');
  if (ingredientById.has(key)) return ingredientById.get(key);
  for (const ing of openDataset.ingredients) {
    if (ing.displayName.toLowerCase().includes(key.replace(/-/g, ' '))) return ing;
  }
  return null;
}

function isFormExcludedFromUl(ingId, form) {
  const f = (form || '').toLowerCase();
  if (ingId === 'vitamin-a' && /carotene|carotenoid/.test(f) && !/retinol|retinyl|palmitate|acetate/.test(f)) {
    return 'Beta-carotene provitamin A is exempt from the 3,000 mcg RAE preformed retinol NIH UL.';
  }
  if (ingId === 'folate' && /methylfolate|5-mthf|5mthf|metafolin|quatrefolic|folinic/.test(f) && !/\bfolic acid\b/.test(f)) {
    return 'L-5-MTHF / methylfolate is exempt from the 1,000 mcg synthetic folic acid NIH UL.';
  }
  return null;
}

function runLocalStackAudit(args) {
  const ageGroup = args.ageGroup === 'adult_51_plus' ? 'adult_51_plus' : 'adult_19_50';
  const items = Array.isArray(args.items) ? args.items : [];
  const totals = {};
  const formAlerts = [];

  for (const item of items) {
    const ing = resolveIngredient(item.ingredientId);
    const amt = Number(item.dailyElementalAmount);
    if (!ing || !Number.isFinite(amt) || amt <= 0) continue;
    const form = String(item.chemicalForm || ing.displayName);
    const ulExemption = isFormExcludedFromUl(ing.id, form);

    if (!totals[ing.id]) {
      const effectiveUl =
        ing.id === 'calcium' && ageGroup === 'adult_51_plus' && ing.ulAge51Plus
          ? ing.ulAge51Plus
          : ing.nihUl;
      totals[ing.id] = {
        ingredientId: ing.id,
        displayName: ing.displayName,
        totalDailySupplemental: 0,
        ulEligibleSupplemental: 0,
        unit: ing.standardUnit,
        nihUl: effectiveUl,
        ulBasis: ing.ulBasis,
        ulExemptionNote: ulExemption,
        forms: [],
      };
    }
    totals[ing.id].totalDailySupplemental = Number((totals[ing.id].totalDailySupplemental + amt).toFixed(2));
    if (!ulExemption) {
      totals[ing.id].ulEligibleSupplemental = Number((totals[ing.id].ulEligibleSupplemental + amt).toFixed(2));
    }
    totals[ing.id].forms.push(form);

    const matchedForm = (ing.commonForms || []).find((cf) =>
      form.toLowerCase().includes(cf.name.toLowerCase().split('(')[0].trim())
    );
    if (matchedForm?.quality === 'inferior' || /\boxide\b|\bcarbonate\b|\bcyanocobalamin\b/i.test(form)) {
      formAlerts.push({
        ingredientId: ing.id,
        detectedForm: form,
        preferredForm: (ing.commonForms || []).find((cf) => cf.quality === 'preferred')?.name || ing.displayName,
        category: 'optimization_only',
      });
    }
  }

  let safetyScore = 100;
  let optimizationScore = 100;
  const ulFlags = [];

  for (const row of Object.values(totals)) {
    if (row.nihUl && row.ulEligibleSupplemental > 0) {
      row.knownSupplementContributionPctUl = Math.round((row.ulEligibleSupplemental / row.nihUl) * 100);
      row.dietaryIntakeIncluded = row.ulBasis === 'supplement_only' ? 'excluded_by_nih_definition' : false;
      if (row.knownSupplementContributionPctUl > 100) {
        safetyScore -= 25;
        ulFlags.push({ level: 'critical_ul', ...row });
      } else if (row.knownSupplementContributionPctUl >= 80) {
        safetyScore -= 10;
        ulFlags.push({ level: 'amber_ul', ...row });
      }
    }
  }

  const antagonismFlags = [];
  const zn = totals['zinc']?.totalDailySupplemental || 0;
  const cu = totals['copper']?.totalDailySupplemental || 0;
  if (zn > 30 && (cu === 0 || zn / cu > 15)) {
    safetyScore -= 15;
    antagonismFlags.push({
      pair: 'zinc+copper',
      severity: 'high_antagonism',
      ruleBasis: 'Chronic Cumulative Mineral Ratio (Enterocyte MT1A/MT2A)',
      guidance:
        'Audit total copper intake across whole foods, multivitamins, and other bottles alongside chronic zinc duration and serum copper/ceruloplasmin labs with a clinician; moderating chronic zinc is often the primary step.',
      pubmedId: '3365292',
    });
  }

  optimizationScore -= formAlerts.length * 8;

  return {
    version: openDataset.version,
    notice:
      'Deterministic regimen ruleset indices only (not a personal health score or medical advice). For Total UL nutrients, dietary intake is not included and unknown food intake is not zero.',
    ageGroup,
    safetyScore: Math.max(0, safetyScore),
    optimizationScore: Math.max(0, optimizationScore),
    totalsByIngredient: totals,
    ulFlags,
    antagonismFlags,
    formOptimizationNotes: formAlerts,
    sourceUrl: 'https://stackbiomed.com/about/methodology/',
  };
}

async function handleToolCall(name, args = {}) {
  if (name === 'lookup_nih_ul_and_pathway') {
    const ing = resolveIngredient(args.ingredientId);
    if (!ing) {
      return {
        error: `Ingredient '${args.ingredientId}' not found.`,
        availableIds: openDataset.ingredients.map((i) => i.id),
      };
    }
    return {
      version: openDataset.version,
      url: `https://stackbiomed.com/ingredients/${ing.id}/`,
      ...ing,
    };
  }

  if (name === 'check_nutrient_interaction') {
    const a = resolveIngredient(args.ingredientA);
    const b = resolveIngredient(args.ingredientB);
    if (!a || !b) {
      return {
        error: 'Both ingredientA and ingredientB must resolve to canonical StackBiomed ingredient IDs.',
        availableIds: openDataset.ingredients.map((i) => i.id),
      };
    }
    const antAB = (a.antagonists || []).find((r) => r.targetIngredientId === b.id);
    const antBA = (b.antagonists || []).find((r) => r.targetIngredientId === a.id);
    const synAB = (a.synergies || []).find((r) => r.partnerIngredientId === b.id);
    const synBA = (b.synergies || []).find((r) => r.partnerIngredientId === a.id);
    const [s1, s2] = [a.id, b.id].sort();
    return {
      version: openDataset.version,
      pair: `${a.displayName} + ${b.displayName}`,
      monographUrl: `https://stackbiomed.com/interactions/can-you-take-${s1}-and-${s2}-together/`,
      antagonismRule: antAB || antBA || null,
      synergyRule: synAB || synBA || null,
      status: antAB || antBA ? (antAB || antBA).severity : synAB || synBA ? 'synergy' : 'no_documented_interaction',
      notice: 'Informational pharmacokinetic summary from NIH ODS & PubMed; confirm clinical context with a licensed clinician.',
    };
  }

  if (name === 'audit_supplement_stack_local') {
    return runLocalStackAudit(args);
  }

  if (name === 'lookup_drug_nutrient_pathway') {
    const guide = pharmBySlug.get(String(args.slug || '').trim());
    if (!guide) {
      return {
        error: `Pharmacology guide '${args.slug}' not found.`,
        availableSlugs: pharmDataset.guides.map((g) => g.slug),
      };
    }
    return {
      version: pharmDataset.version,
      ...guide,
    };
  }

  if (name === 'get_biobench_cases') {
    let cases = bioBench.cases || [];
    if (args.category) {
      cases = cases.filter((c) => c.category === args.category);
    }
    const limit = Math.min(42, Math.max(1, Number(args.limit) || 10));
    return {
      benchmark: bioBench.title,
      totalCases: bioBench.totalCases,
      returned: Math.min(limit, cases.length),
      license: bioBench.license,
      cases: cases.slice(0, limit),
    };
  }

  if (name === 'search_nih_dsld_labels') {
    const q = String(args.q || '').trim();
    if (!q) return { error: 'Query string q is required.' };
    const url = `${API_ORIGIN}/api/dsld-search?q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return { error: `Upstream NIH DSLD proxy HTTP ${res.status}`, url };
    return await res.json();
  }

  throw new Error(`Unknown tool: ${name}`);
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }

  const { id, method, params } = req;
  if (method === 'notifications/initialized') return;

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }

    if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }

    if (method === 'tools/call') {
      const data = await handleToolCall(params?.name, params?.arguments);
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        },
      });
      return;
    }

    if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message || String(err) } });
    }
  }
});
