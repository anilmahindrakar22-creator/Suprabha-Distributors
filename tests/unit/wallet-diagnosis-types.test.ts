import { describe, expect, it } from 'vitest';
import { constraintCategoryChoices, isOpportunityOutcomeResponse, normalizeVisitReasons, validateWalletDiagnosisCommand } from '@/lib/wallet-diagnosis-types';
import { walletConstraintLabels } from '@/lib/wallet-labels';
const customerId = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const opportunityId = '33333333-3333-4333-8333-333333333333';
const contactId = '44444444-4444-4444-8444-444444444444';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const base = { requestId, opportunityId, evidence: 'A sufficiently detailed note', source: 'document', sourcePerson: null, observedOn: today, expectedCurrentConstraintId: null };
const samples: Array<[string, Record<string, unknown>]> = [
  ['price', { competitor: 'Acme', product: 'Glucose kit', competitorPricePaise: 120000, ourPricePaise: 140000 }], ['portfolio', { product: 'CBC reagent', division: 'HAEM' }],
  ['instrument', { analyser: 'X100', owner: 'customer', closedSystem: 'no', division: 'BIOCHEM' }], ['service', { issue: 'Slow service', since: today }],
  ['availability', { product: 'Kit', issue: 'Repeated stock outs' }], ['credit', { issue: 'Billing dispute' }], ['relationship', { decisionMaker: 'Lab owner', issue: 'No access' }],
  ['clinical', { issue: 'Validation concern' }], ['contract_tender', { holder: 'District lab', endsOn: today }], ['unknown', { nextQuestion: 'Who supplies reagents?', askBy: today }],
];
describe('retired competitor lock-in', () => {
  it('is not offered to staff and is rejected in new records', () => {
    expect(constraintCategoryChoices).not.toContain('competitor_lock_in');
    const command = { action: 'record_constraint', payload: { ...base, category: 'competitor_lock_in', facts: { competitor: 'Acme', endsOn: today } } };
    expect(() => validateWalletDiagnosisCommand(command)).toThrow('Invalid wallet diagnosis request');
  });
  it('still reads and labels an existing server row', () => {
    const rows = [{ visitedOn: today, visitedBy: 'Asha', category: 'competitor_lock_in', source: 'lab_said' }];
    expect(normalizeVisitReasons(rows)[0]).toMatchObject({ category: 'competitor_lock_in' });
    expect(walletConstraintLabels.competitor_lock_in).toBe('Competitor lock-in');
  });
});
describe('validateWalletDiagnosisCommand', () => {
  it('normalizes optional visit hints, drops malformed rows, and caps at five', () => {
    const rows = [{ visitedOn: today, visitedBy: 'Asha', category: 'price', source: 'lab_said' }, { visitedOn: today, visitedBy: 'Ravi', category: 'none', source: null }, { visitedOn: 'bad', visitedBy: 'x', category: 'price', source: 'our_view' }, ...Array.from({ length: 5 }, (_, i) => ({ visitedOn: today, visitedBy: `Rep ${i}`, category: 'unknown', source: 'our_view' }))];
    expect(normalizeVisitReasons(rows)).toHaveLength(5);
    expect(normalizeVisitReasons(rows)[0]).toMatchObject({ category: 'price', source: 'lab_said' });
    expect(normalizeVisitReasons(undefined)).toEqual([]);
  });
  it('accepts the opportunity outcomes read and tolerant outcome response shapes', () => {
    expect(validateWalletDiagnosisCommand({ action: 'get_opportunity_outcomes', payload: { customerId } })).toEqual({ action: 'get_opportunity_outcomes', payload: { customerId } });
    expect(isOpportunityOutcomeResponse([{ opportunityId, kind: 'capture', outcome: 'won', extra: true }, {}])).toBe(true);
    expect(isOpportunityOutcomeResponse([{ opportunityId: 4 }])).toBe(false);
  });
  it('accepts whole-lab and valid division opportunity scopes, and rejects invalid division codes', () => {
    const wholeLab = { action: 'open_opportunity', payload: { requestId: '22222222-2222-4222-8222-222222222222', customerId, kind: 'capture', divisionCode: null, reason: 'New tender opportunity' } };
    expect(validateWalletDiagnosisCommand(wholeLab).action).toBe('open_opportunity');
    expect(validateWalletDiagnosisCommand({ ...wholeLab, payload: { ...wholeLab.payload, divisionCode: 'BIOCHEM' } }).action).toBe('open_opportunity');
    for (const divisionCode of ['', 'x'.repeat(101)]) expect(() => validateWalletDiagnosisCommand({ ...wholeLab, payload: { ...wholeLab.payload, divisionCode } })).toThrow('Invalid wallet diagnosis request');
  });
  it('accepts manual, wallet_gap and defend_signal origins and rejects other origins', () => {
    const command = { action: 'open_opportunity', payload: { requestId: '22222222-2222-4222-8222-222222222222', customerId, kind: 'capture', divisionCode: null, reason: 'New tender opportunity' } };
    expect(validateWalletDiagnosisCommand(command).action).toBe('open_opportunity');
    for (const origin of ['manual', 'wallet_gap'] as const) expect(validateWalletDiagnosisCommand({ ...command, payload: { ...command.payload, origin } }).action).toBe('open_opportunity');
    expect(validateWalletDiagnosisCommand({ ...command, payload: { ...command.payload, kind: 'recover', origin: 'defend_signal' } }).action).toBe('open_opportunity');
    expect(isOpportunityOutcomeResponse([{ kind: 'recover', origin: 'defend_signal' }])).toBe(true);
    expect(isOpportunityOutcomeResponse([{ kind: 'capture', origin: 'growth_rule' }])).toBe(true);
    expect(() => validateWalletDiagnosisCommand({ ...command, payload: { ...command.payload, origin: 'growth_rule' } })).toThrow('Invalid wallet diagnosis request');
    expect(isOpportunityOutcomeResponse([{ origin: 'suggested' }])).toBe(false);
    expect(isOpportunityOutcomeResponse([{ origin: 'unknown' }])).toBe(false);
    expect(() => validateWalletDiagnosisCommand({ ...command, payload: { ...command.payload, origin: 'suggested' } })).toThrow('Invalid wallet diagnosis request');
  });
  it.each(samples)('accepts valid %s facts and exact record payload', (category, facts) => {
    const result = validateWalletDiagnosisCommand({ action: 'record_constraint', payload: { ...base, category, facts } });
    expect(result.action).toBe('record_constraint');
  });
  it.each(samples)('rejects extra facts keys for %s', (category, facts) => {
    expect(() => validateWalletDiagnosisCommand({ action: 'record_constraint', payload: { ...base, category, facts: { ...facts, unexpected: 'extra' } } })).toThrow('Invalid wallet diagnosis request');
  });
  it('accepts customer stated source and the signals read', () => {
    expect(validateWalletDiagnosisCommand({ action: 'get_account_signals', payload: { customerId } }).action).toBe('get_account_signals');
    expect(validateWalletDiagnosisCommand({ action: 'record_constraint', payload: { ...base, source: 'customer_stated', sourcePerson: 'Lab manager', category: 'credit', facts: { issue: 'Billing dispute' } } }).action).toBe('record_constraint');
  });
  it('accepts an optional valid relationship contact id and rejects invalid ids', () => {
    const relationship = { ...base, category: 'relationship', facts: { decisionMaker: 'Lab owner', issue: 'No access' } };
    expect(validateWalletDiagnosisCommand({ action: 'record_constraint', payload: { ...relationship, facts: { ...relationship.facts, contactId } } }).action).toBe('record_constraint');
    expect(() => validateWalletDiagnosisCommand({ action: 'record_constraint', payload: { ...relationship, facts: { ...relationship.facts, contactId: 'bad-id' } } })).toThrow('Invalid wallet diagnosis request');
  });
  it('rejects missing and extra keys, wrong types, source mismatches and invalid dates', () => {
    const valid = { action: 'record_constraint', payload: { ...base, category: 'price', facts: samples[0][1] } };
    const bad = [
      { ...valid, payload: { ...valid.payload, facts: { competitor: 'Acme', product: 'Kit', ourPricePaise: 10 } } },
      { ...valid, payload: { ...valid.payload, facts: { ...samples[0][1], extra: true } } },
      { ...valid, payload: { ...valid.payload, facts: { ...samples[0][1], competitorPricePaise: '120000' } } },
      { ...valid, payload: { ...valid.payload, confidence: 'high' } },
      { ...valid, payload: { ...valid.payload, source: 'customer_stated', sourcePerson: null } },
      { ...valid, payload: { ...valid.payload, source: 'document', sourcePerson: 'Lab manager' } },
      { ...valid, payload: { ...valid.payload, observedOn: '2099-01-01' } },
      { action: 'record_constraint', payload: { ...base, category: 'unknown', facts: { nextQuestion: 'Who supplies?', askBy: '2000-01-01' } } },
      { action: 'record_constraint', payload: { ...base, category: 'contract_tender', facts: { holder: 'Tender', endsOn: '2026-02-30' } } },
    ];
    for (const input of bad) expect(() => validateWalletDiagnosisCommand(input)).toThrow('Invalid wallet diagnosis request');
  });
});
