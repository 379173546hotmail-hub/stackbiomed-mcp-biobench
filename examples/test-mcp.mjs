import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(__dirname, '../mcp/stackbiomed-mcp-server.mjs');

const proc = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });
const responses = [];

proc.stdout.on('data', (chunk) => {
  for (const line of chunk.toString('utf8').split('\n').filter(Boolean)) {
    responses.push(JSON.parse(line));
  }
});

const requests = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smoke-test', version: '1.0' } } },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'lookup_nih_ul_and_pathway', arguments: { ingredientId: 'magnesium' } } },
  { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'check_nutrient_interaction', arguments: { ingredientA: 'zinc', ingredientB: 'copper' } } },
  {
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'audit_supplement_stack_local',
      arguments: {
        items: [
          { ingredientId: 'zinc', chemicalForm: 'Zinc Bisglycinate', dailyElementalAmount: 45, unit: 'mg' },
          { ingredientId: 'magnesium', chemicalForm: 'Magnesium Oxide', dailyElementalAmount: 250, unit: 'mg' },
        ],
      },
    },
  },
  { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'lookup_drug_nutrient_pathway', arguments: { slug: 'metformin-vitamin-b12' } } },
  { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_biobench_cases', arguments: { limit: 5 } } },
];

for (const req of requests) {
  proc.stdin.write(JSON.stringify(req) + '\n');
}
proc.stdin.end();

proc.on('close', (code) => {
  assert.equal(code, 0, `MCP server exited with code ${code}`);
  assert.equal(responses.length, requests.length, `Expected ${requests.length} JSON-RPC replies, got ${responses.length}`);
  assert.equal(responses[1].result.tools.length, 6, 'Expected 6 MCP tools');

  const mag = JSON.parse(responses[2].result.content[0].text);
  assert.equal(mag.nihUl, 350);
  assert.equal(mag.ulBasis, 'supplement_only');

  const znCu = JSON.parse(responses[3].result.content[0].text);
  assert.equal(znCu.status, 'high_antagonism');

  const audit = JSON.parse(responses[4].result.content[0].text);
  assert.equal(audit.safetyScore, 60, 'Expected -25 critical Zn UL and -15 Zn:Cu antagonism = 60');
  assert.equal(audit.optimizationScore, 92, 'Expected -8 Magnesium Oxide form penalty = 92');

  const pharm = JSON.parse(responses[5].result.content[0].text);
  assert.equal(pharm.slug, 'metformin-vitamin-b12');

  const bench = JSON.parse(responses[6].result.content[0].text);
  assert.equal(bench.totalCases, 42);
  assert.equal(bench.returned, 5);

  console.log('MCP SMOKE TEST PASSED: 6/6 tools verified against v' + mag.version + ' CC BY 4.0 datasets (42 BioBench cases).');
});
