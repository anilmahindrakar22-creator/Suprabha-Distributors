import { parseAddLabTestInput, parseLabMixInput, parseLabProfileInput, type AddLabTestInput, type LabMixInput, type LabProfileInput } from '@/lib/lab-mix';
import { isGrowthTier, type GrowthTier } from '@/lib/growth-tier-types';
import type { VisitReason } from '@/lib/my-actions-types';

// D-19 (owner, 14 Oct 2026); bounding box with margin; used only to warn
export const MARKET_AREA = { name: 'Kalaburagi, Bidar, Raichur, Yadgir, Bijapur', minLatitude: 15.4, maxLatitude: 18.6, minLongitude: 75.0, maxLongitude: 77.9 } as const;

export function isInsideMarketArea(latitude: number, longitude: number): boolean {
  return latitude >= MARKET_AREA.minLatitude && latitude <= MARKET_AREA.maxLatitude
    && longitude >= MARKET_AREA.minLongitude && longitude <= MARKET_AREA.maxLongitude;
}

export type VisitOutcome = 'met' | 'not_available' | 'order_taken' | 'issue_raised' | 'other';
export const socialStyles = ['analytical', 'driving', 'expressive', 'amiable'] as const;
export type SocialStyle = typeof socialStyles[number];
export const styleCues = ['cost_per_test', 'validation_data', 'uptime_tat', 'price_fast_decision', 'new_tech_demo', 'reference_labs', 'service_training', 'stay_current_supplier'] as const;
export type StyleCue = typeof styleCues[number];
export type StyleRatings = [number, number, number, number];
export type ContactStyle = {
  state: SocialStyle | 'not_enough' | 'not_clear'; computedStyle: SocialStyle | null;
  confidence: 'high' | 'medium' | 'low' | null; observations: number; distinctDates: number;
  assertiveness: number | null; responsiveness: number | null;
  override: { style: SocialStyle; reason: string; actor: string; recordedAt: string } | null;
  cues: Partial<Record<StyleCue, number>>;
};
export type StyleObservation = { observer: string; recordedAt: string; a: StyleRatings; r: StyleRatings; cues: StyleCue[] };
export type LogVisitResult = { ok: true; customerId: string; visitId: string };
export type VisitCheckin = { verified: boolean; distanceM: number | null; checkedInAt: string; latitude?: string; longitude?: string };
export type CheckinPayload = { customerId: string; latitude: number | string; longitude: number | string; accuracyM: number; requestId: string };
export type CheckinResult = { checkinId: string; checkedInAt: string; verified: boolean; distanceM: number | null; hasPin: boolean };
export const powerAlerts = ['no_decision_maker', 'decision_maker_not_met', 'influential_blocker', 'influential_unknown', 'no_influential_supporter'] as const;
export type PowerAlert = typeof powerAlerts[number];
export const decisionRoles = ['final_approver', 'technical_decider', 'daily_orderer', 'purchase_payments', 'user', 'gatekeeper', 'unknown'] as const;
/** Retired roles: old history rows may still carry them. Display only; never offered or accepted for writes. */
export const legacyDecisionRoles = ['decision_maker', 'influencer', 'champion', 'technical_evaluator', 'coach'] as const;
export const contactStances = ['champion', 'supporter', 'neutral', 'sceptical', 'blocker', 'unknown'] as const;
export const contactInfluences = ['high', 'medium', 'low', 'unknown'] as const;
export type ContactAssessment = { decisionRole: typeof decisionRoles[number] | typeof legacyDecisionRoles[number]; stance: typeof contactStances[number]; influence: typeof contactInfluences[number]; sharesInsideInfo?: boolean; reason: string | null; recordedAt: string; actor: string };
export type AppContact = { id: string; name: string; businessRole: string | null; phone: string | null; email: string | null; addedBy: string; version: number; canEdit: boolean; assessment?: ContactAssessment | null; lastMetOn?: string | null; style?: ContactStyle; styleObservations?: StyleObservation[] };
export const accountClassStates = ['A', 'B', 'below_b', 'not_available', 'not_linked'] as const;
export type AccountClassState = typeof accountClassStates[number];
export function parseAccountClass(value: string | null): AccountClassState | null {
  return accountClassStates.includes(value as AccountClassState) ? value as AccountClassState : null;
}
export type AccountTier = GrowthTier;
export const parseAccountTier = (value: unknown): AccountTier | null => isGrowthTier(value) ? value : null;
export type AccountRow = {
  tier?: AccountTier | null;
  id: string; name: string; city: string | null;
  tallyLedgerState?: 'no_ledger' | 'unlinked' | 'linked';
  appContacts: AppContact[];
  powerAlerts?: PowerAlert[];
  canSeeStyle?: boolean;
  class: { state: AccountClassState; monthlyPaise: string | null; window: { from: string; to: string }; policyId?: string };
  owner: { email: string; territoryId: string; territoryName: string; since: string; version: number } | null;
  location: { precision: 'pin' | 'town'; latitude: string | null; longitude: string | null; town: string | null; verifiedBy: string; verifiedAt: string; version: number } | null;
  lastVisit: { id: string; visitedOn: string; outcome: VisitOutcome; visitedBy: string; note: string | null; metContacts: { id: string; name: string }[]; checkin?: VisitCheckin | null } | null;
  nextVisitOn: string | null; lastOrderOn: string | null;
};
export type AccountsResponse = {
  tierMonth?: string | null;
  classPolicy: { aMinPaise: string; bMinPaise: string } | null;
  accounts: AccountRow[];
  page: { page: number; pageSize: number; total: number };
  owners: { email: string; name: string | null }[];
  territories: { id: string; name: string }[];
  canAssign: boolean; canSeeMyActions?: boolean; canSeeProspects?: boolean; canSeeInstruments?: boolean; canEraseContacts: boolean; canSeePowerMap: boolean; actorEmail: string; today: string;
};
export type AccountsGatewayResponse = Omit<AccountsResponse, 'canAssign' | 'canEraseContacts' | 'actorEmail'>;

export const accountMoneyRoles = ['administrator', 'management', 'sales'] as const;

export function maskAccountMoney<T>(body: T, roles: readonly string[]): T {
  if (roles.some(role => accountMoneyRoles.includes(role as typeof accountMoneyRoles[number]))) return body;
  const copy = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(copy);
    if (!value || typeof value !== 'object') return value;
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(source)) {
      if (key === 'classPolicy') result[key] = null;
      else if (key === 'class' && child && typeof child === 'object' && !Array.isArray(child) && Object.hasOwn(child, 'monthlyPaise')) {
        result[key] = { ...copy(child) as Record<string, unknown>, monthlyPaise: null };
      } else result[key] = copy(child);
    }
    return result;
  };
  return copy(body) as T;
}

export type GetAccountsPayload = { search: string; scope: 'all' | 'mine'; page: number; ownerEmail?: string; territoryId?: string; unassignedTerritory?: true; class?: string; tier?: AccountTier; alert?: PowerAlert };
export function validateGetAccountsPayload(input: unknown): GetAccountsPayload | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const p = input as Record<string, unknown>;
  const allowed = ['search', 'scope', 'page', 'ownerEmail', 'territoryId', 'unassignedTerritory', 'class', 'tier', 'alert'];
  if (Object.keys(p).some(key => !allowed.includes(key)) || typeof p.search !== 'string' || p.search.length > 120
    || (p.scope !== 'all' && p.scope !== 'mine') || !Number.isInteger(p.page) || (p.page as number) < 1 || (p.page as number) > 2_147_483_647
    || (p.ownerEmail !== undefined && (typeof p.ownerEmail !== 'string' || p.ownerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.ownerEmail)))
    || (p.class !== undefined && !accountClassStates.includes(p.class as AccountClassState))
    || (p.tier !== undefined && !isGrowthTier(p.tier))
    || (p.alert !== undefined && !powerAlerts.includes(p.alert as PowerAlert))
    || (p.unassignedTerritory !== undefined && p.unassignedTerritory !== true)
    || (p.unassignedTerritory === true && p.territoryId !== undefined)
    || (p.territoryId !== undefined && (typeof p.territoryId !== 'string' || !accountUuidPattern.test(p.territoryId)))) return null;
  return p as GetAccountsPayload;
}
export function withAccountContacts<T extends { accounts: (Omit<AccountRow, 'appContacts'> & { appContacts?: AccountRow['appContacts'] })[] }>(response: T): T & { accounts: AccountRow[] } {
  return { ...response, accounts: response.accounts.map(row => ({ ...row, appContacts: row.appContacts ?? [] })) };
}
type CommandBase = { idempotencyKey: string };
type ContactFields = { name: string; businessRole: string | null; phone: string | null; email: string | null };
export type AccountCommand =
  | { action: 'check_in'; payload: CheckinPayload }
  | { action: 'record_lab_mix'; payload: CommandBase & LabMixInput }
  | { action: 'record_lab_profile'; payload: CommandBase & LabProfileInput }
  | { action: 'add_lab_special_test'; payload: CommandBase & AddLabTestInput }
  | { action: 'confirm_lab_mix'; payload: CommandBase & { customerId: string; previousReportId: string } }
  | { action: 'set_lab_mix_policy'; payload: CommandBase & { expectedVersion: number; cliaCutoffPerDay: number; packWastePerDay: number; staleAfterDays: number } }
  | { action: 'record_lab_size'; payload: CommandBase & { customerId: string; testsPerDay: number; specialTestsPerMonth?: number | null; basis: 'lab_said' | 'observed'; statedMonthlySpendPaise: number | null; note: string | null } }
  | { action: 'create_customer'; payload: CommandBase & { name: string; city: string | null; phone: string | null } }
  | { action: 'record_style_observation'; payload: CommandBase & { contactId: string; visitId: string; a: StyleRatings; r: StyleRatings; cues?: StyleCue[] } }
  | { action: 'set_style_override'; payload: CommandBase & { contactId: string; style: SocialStyle | null; reason: string } }
  | { action: 'set_assessment'; payload: CommandBase & Pick<ContactAssessment, 'stance' | 'influence'> & { decisionRole: typeof decisionRoles[number]; sharesInsideInfo?: boolean; contactId: string; reason?: string | null } }
  | { action: 'erase_contact'; payload: CommandBase & { contactId: string; reason: string } }
  | { action: 'add_contact'; payload: CommandBase & ContactFields & { customerId: string } }
  | { action: 'update_contact'; payload: CommandBase & ContactFields & { contactId: string; expectedVersion: number } }
  | { action: 'remove_contact'; payload: CommandBase & { contactId: string; expectedVersion: number } }
  | { action: 'set_class_policy'; payload: CommandBase & { aMinPaise: string; bMinPaise: string; reason: string } }
  | { action: 'create_territory'; payload: CommandBase & { name: string } }
  | { action: 'assign_account'; payload: CommandBase & { customerId: string; ownerEmail: string; territoryId: string; expectedVersion: number | null } }
  | { action: 'set_location'; payload: CommandBase & { customerId: string; expectedVersion: number | null } & (
    { precision: 'pin'; latitude: string; longitude: string; source: 'manual_pin' | 'pasted_link' } |
    { precision: 'town'; town: string; source: 'town' }
  ) }
  | { action: 'log_visit'; payload: CommandBase & { customerId: string; visitedOn: string; outcome: VisitOutcome; note?: string | null; nextVisitOn?: string | null; metContactIds?: string[]; reason?: VisitReason } };

export const accountUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const coordinatePattern = /^-?[0-9]{1,3}(\.[0-9]{1,6})?$/;
const outcomes: VisitOutcome[] = ['met', 'not_available', 'order_taken', 'issue_raised', 'other'];
const visitReasonCategories = ['price', 'portfolio', 'instrument', 'service', 'relationship', 'credit', 'availability', 'contract_tender', 'unknown', 'none'] as const;
function validVisitReason(value: unknown): value is VisitReason {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const reason = value as Record<string, unknown>;
  return Object.keys(reason).length === 2 && Object.hasOwn(reason, 'category') && Object.hasOwn(reason, 'source')
    && visitReasonCategories.includes(reason.category as typeof visitReasonCategories[number])
    && (reason.category === 'none' ? reason.source === null : reason.source === 'lab_said' || reason.source === 'our_view');
}
function validCoordinates(latitude: unknown, longitude: unknown): latitude is string {
  return typeof latitude === 'string' && typeof longitude === 'string'
    && coordinatePattern.test(latitude) && coordinatePattern.test(longitude)
    && Math.abs(Number(latitude)) <= 90 && Math.abs(Number(longitude)) <= 180
    && !(Number(latitude) === 0 && Number(longitude) === 0);
}
function validVersion(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647);
}
function validDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

/** Validate the flat public POST body and extract the gateway payload. */
export function parseAccountCommand(body: unknown): AccountCommand | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const p = body as Record<string, unknown>;
  if (p.action === 'check_in') {
    const { action: _action, ...payload } = p;
    const parsed = parseCheckinPayload(payload);
    return parsed ? { action: 'check_in', payload: parsed } : null;
  }
  if (typeof p.idempotencyKey !== 'string' || p.idempotencyKey.trim().length < 16 || p.idempotencyKey.length > 200) return null;
  const idempotencyKey = p.idempotencyKey;
  if (p.action === 'record_lab_mix') {
    const { action: _action, idempotencyKey: _key, ...payload } = p;
    try { return { action: p.action, payload: { ...parseLabMixInput(payload), idempotencyKey } }; }
    catch { return null; }
  }
  if (p.action === 'record_lab_profile' || p.action === 'add_lab_special_test') {
    const { action: _action, idempotencyKey: _key, ...payload } = p;
    try { return p.action === 'record_lab_profile' ? { action: p.action, payload: { ...parseLabProfileInput(payload), idempotencyKey } } : { action: p.action, payload: { ...parseAddLabTestInput(payload), idempotencyKey } }; }
    catch { return null; }
  }
  if (p.action === 'confirm_lab_mix') {
    if (Object.keys(p).some(key => !['action', 'idempotencyKey', 'customerId', 'previousReportId'].includes(key))
      || typeof p.customerId !== 'string' || !accountUuidPattern.test(p.customerId)
      || typeof p.previousReportId !== 'string' || !accountUuidPattern.test(p.previousReportId)) return null;
    return { action: p.action, payload: { customerId: p.customerId, previousReportId: p.previousReportId, idempotencyKey } };
  }
  if (p.action === 'set_lab_mix_policy') {
    if (Object.keys(p).some(key => !['action', 'idempotencyKey', 'expectedVersion', 'cliaCutoffPerDay', 'packWastePerDay', 'staleAfterDays'].includes(key))) return null;
    for (const [key, min, max] of [['expectedVersion', 1, 2147483647], ['cliaCutoffPerDay', 1, 1000], ['packWastePerDay', 1, 1000], ['staleAfterDays', 7, 730]] as const) {
      if (typeof p[key] !== 'number' || !Number.isInteger(p[key]) || p[key] < min || p[key] > max) return null;
    }
    return { action: p.action, payload: { expectedVersion: p.expectedVersion as number, cliaCutoffPerDay: p.cliaCutoffPerDay as number,
      packWastePerDay: p.packWastePerDay as number, staleAfterDays: p.staleAfterDays as number, idempotencyKey } };
  }
  if (p.action === 'create_customer') {
    if (Object.keys(p).some(key => !['action', 'name', 'city', 'phone', 'idempotencyKey'].includes(key))
      || typeof p.name !== 'string' || p.name.trim().length < 2 || p.name.trim().length > 160) return null;
    for (const [key, limit] of [['city', 160], ['phone', 80]] as const) {
      if (p[key] != null && (typeof p[key] !== 'string' || p[key].trim().length > limit)) return null;
    }
    return { action: p.action, payload: { name: p.name.trim(), city: typeof p.city === 'string' ? p.city.trim() || null : null,
      phone: typeof p.phone === 'string' ? p.phone.trim() || null : null, idempotencyKey } };
  }
  if (p.action === 'record_style_observation' || p.action === 'set_style_override') {
    if (typeof p.contactId !== 'string' || !accountUuidPattern.test(p.contactId)) return null;
    if (p.action === 'set_style_override') {
      if ((p.style !== null && !socialStyles.includes(p.style as SocialStyle))
        || typeof p.reason !== 'string' || p.reason.trim().length < 3 || p.reason.trim().length > 300) return null;
      return { action: p.action, payload: { contactId: p.contactId, style: p.style as SocialStyle | null, reason: p.reason.trim(), idempotencyKey } };
    }
    if (typeof p.visitId !== 'string' || !accountUuidPattern.test(p.visitId)) return null;
    for (const ratings of [p.a, p.r]) {
      if (!Array.isArray(ratings) || ratings.length !== 4 || ratings.some(value => !Number.isInteger(value) || value < 1 || value > 4)) return null;
    }
    if (p.cues !== undefined && (!Array.isArray(p.cues) || p.cues.some(cue => !styleCues.includes(cue as StyleCue)))) return null;
    return { action: p.action, payload: { contactId: p.contactId, visitId: p.visitId, a: p.a as StyleRatings, r: p.r as StyleRatings,
      ...(p.cues === undefined ? {} : { cues: p.cues as StyleCue[] }), idempotencyKey } };
  }
  if (p.action === 'set_assessment' || p.action === 'erase_contact') {
    if (typeof p.contactId !== 'string' || !accountUuidPattern.test(p.contactId)) return null;
    if (p.action === 'erase_contact') {
      if (typeof p.reason !== 'string' || p.reason.trim().length < 3 || p.reason.trim().length > 300) return null;
      return { action: p.action, payload: { contactId: p.contactId, reason: p.reason.trim(), idempotencyKey } };
    }
    if (!decisionRoles.includes(p.decisionRole as typeof decisionRoles[number])
      || (p.sharesInsideInfo !== undefined && typeof p.sharesInsideInfo !== 'boolean')
      || !contactStances.includes(p.stance as ContactAssessment['stance'])
      || !contactInfluences.includes(p.influence as ContactAssessment['influence'])
      || (p.reason != null && (typeof p.reason !== 'string' || p.reason.length > 300))) return null;
    return { action: p.action, payload: { contactId: p.contactId, decisionRole: p.decisionRole as typeof decisionRoles[number],
      stance: p.stance as ContactAssessment['stance'], influence: p.influence as ContactAssessment['influence'], idempotencyKey,
      ...(p.sharesInsideInfo === undefined ? {} : { sharesInsideInfo: p.sharesInsideInfo as boolean }),
      ...(p.reason === undefined ? {} : { reason: p.reason as string | null }) } };
  }
  if (p.action === 'add_contact' || p.action === 'update_contact' || p.action === 'remove_contact') {
    const editing = p.action !== 'add_contact';
    const target = editing ? p.contactId : p.customerId;
    if (typeof target !== 'string' || !accountUuidPattern.test(target)) return null;
    if (editing && (p.expectedVersion === null || !validVersion(p.expectedVersion))) return null;
    if (p.action === 'remove_contact') return { action: p.action, payload: { contactId: target, expectedVersion: p.expectedVersion as number, idempotencyKey } };
    if (typeof p.name !== 'string' || p.name.trim().length < 2 || p.name.trim().length > 120) return null;
    for (const [field, limit] of [['businessRole', 80], ['phone', 40], ['email', 160]] as const) {
      if (p[field] != null && (typeof p[field] !== 'string' || p[field].trim().length > limit)) return null;
    }
    const email = typeof p.email === 'string' ? p.email.trim() || null : null;
    if (email && !email.includes('@')) return null;
    const fields = { name: p.name.trim(), businessRole: typeof p.businessRole === 'string' ? p.businessRole.trim() || null : null,
      phone: typeof p.phone === 'string' ? p.phone.trim() || null : null, email, idempotencyKey };
    return p.action === 'add_contact' ? { action: p.action, payload: { ...fields, customerId: target } }
      : { action: p.action, payload: { ...fields, contactId: target, expectedVersion: p.expectedVersion as number } };
  }
  if (p.action === 'set_class_policy') {
    if (typeof p.aMinPaise !== 'string' || typeof p.bMinPaise !== 'string'
      || !/^[0-9]{1,19}$/.test(p.aMinPaise) || !/^[0-9]{1,19}$/.test(p.bMinPaise)
      || BigInt(p.aMinPaise) > BigInt('9223372036854775807') || BigInt(p.bMinPaise) <= BigInt(0)
      || BigInt(p.aMinPaise) <= BigInt(p.bMinPaise)
      || typeof p.reason !== 'string' || p.reason.trim().length < 3 || p.reason.trim().length > 500) return null;
    return { action: p.action, payload: { aMinPaise: p.aMinPaise, bMinPaise: p.bMinPaise, reason: p.reason.trim(), idempotencyKey } };
  }
  if (p.action === 'create_territory') {
    if (typeof p.name !== 'string' || p.name.trim().length < 2 || p.name.trim().length > 80) return null;
    return { action: p.action, payload: { name: p.name.trim(), idempotencyKey } };
  }
  if (typeof p.customerId !== 'string' || !accountUuidPattern.test(p.customerId)) return null;
  const customerId = p.customerId;
  if (p.action === 'assign_account') {
    if (typeof p.ownerEmail !== 'string' || p.ownerEmail.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.ownerEmail.trim())
      || typeof p.territoryId !== 'string' || !accountUuidPattern.test(p.territoryId) || !validVersion(p.expectedVersion)) return null;
    return { action: p.action, payload: { customerId, ownerEmail: p.ownerEmail.trim().toLowerCase(), territoryId: p.territoryId, expectedVersion: p.expectedVersion, idempotencyKey } };
  }
  if (p.action === 'set_location') {
    if (!validVersion(p.expectedVersion)) return null;
    const base = { customerId, expectedVersion: p.expectedVersion, idempotencyKey };
    if (p.precision === 'pin' && validCoordinates(p.latitude, p.longitude) && (p.source === 'manual_pin' || p.source === 'pasted_link') && p.town == null) {
      return { action: p.action, payload: { ...base, precision: 'pin', latitude: p.latitude, longitude: p.longitude as string, source: p.source } };
    }
    if (p.precision === 'town' && typeof p.town === 'string' && p.town.trim().length >= 2 && p.town.trim().length <= 80 && p.latitude == null && p.longitude == null && p.source === 'town') {
      return { action: p.action, payload: { ...base, precision: 'town', town: p.town.trim(), source: 'town' } };
    }
    return null;
  }
  if (p.action === 'record_lab_size') {
    if (!Number.isInteger(p.testsPerDay) || (p.testsPerDay as number) < 1 || (p.testsPerDay as number) > 100000
      || !(p.specialTestsPerMonth === undefined || p.specialTestsPerMonth === null || (typeof p.specialTestsPerMonth === 'number'
        && Number.isInteger(p.specialTestsPerMonth) && p.specialTestsPerMonth >= 1 && p.specialTestsPerMonth <= 1000000))
      || (p.basis !== 'lab_said' && p.basis !== 'observed')
      || !(p.statedMonthlySpendPaise === undefined || p.statedMonthlySpendPaise === null || (typeof p.statedMonthlySpendPaise === 'number'
        && Number.isSafeInteger(p.statedMonthlySpendPaise) && p.statedMonthlySpendPaise >= 0 && p.statedMonthlySpendPaise <= 9e15))
      || !(p.note === undefined || p.note === null || (typeof p.note === 'string' && p.note.trim().length >= 3 && p.note.trim().length <= 500))) return null;
    return { action: p.action, payload: { customerId, testsPerDay: p.testsPerDay as number, basis: p.basis,
      ...(p.specialTestsPerMonth === undefined ? {} : { specialTestsPerMonth: p.specialTestsPerMonth as number | null }),
      statedMonthlySpendPaise: typeof p.statedMonthlySpendPaise === 'number' ? p.statedMonthlySpendPaise : null, note: typeof p.note === 'string' ? p.note.trim() : null, idempotencyKey } };
  }
  if (p.action === 'log_visit') {
    if (p.reason !== undefined && !validVisitReason(p.reason)) return null;
    if (p.metContactIds !== undefined && (!Array.isArray(p.metContactIds) || p.metContactIds.length > 10
      || p.metContactIds.some(id => typeof id !== 'string' || !accountUuidPattern.test(id)))) return null;
    if (!validDate(p.visitedOn) || typeof p.outcome !== 'string' || !outcomes.includes(p.outcome as VisitOutcome)
      || (p.note != null && (typeof p.note !== 'string' || p.note.length > 500))
      || (p.nextVisitOn != null && (!validDate(p.nextVisitOn) || p.nextVisitOn <= p.visitedOn))) return null;
    return { action: p.action, payload: { customerId, visitedOn: p.visitedOn, outcome: p.outcome as VisitOutcome, idempotencyKey,
      ...(p.note === undefined ? {} : { note: p.note as string | null }),
      ...(p.metContactIds === undefined ? {} : { metContactIds: p.metContactIds as string[] }),
      ...(p.nextVisitOn === undefined ? {} : { nextVisitOn: p.nextVisitOn as string | null }),
      ...(p.reason === undefined ? {} : { reason: p.reason as VisitReason }) } };
  }
  return null;
}

/** Exact GPS write contract; verification and distance belong to the server. */
export function parseCheckinPayload(body: unknown): CheckinPayload | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const p = body as Record<string, unknown>;
  const keys = ['customerId', 'latitude', 'longitude', 'accuracyM', 'requestId'];
  if (Object.keys(p).length !== keys.length || Object.keys(p).some(key => !keys.includes(key))
    || typeof p.customerId !== 'string' || !accountUuidPattern.test(p.customerId)
    || typeof p.requestId !== 'string' || p.requestId.trim() !== p.requestId || p.requestId.length < 1 || p.requestId.length > 200
    || typeof p.accuracyM !== 'number' || !Number.isInteger(p.accuracyM) || p.accuracyM < 1 || p.accuracyM > 5000) return null;
  const coordinate = (value: unknown) => (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && /^-?[0-9]{1,3}(\.[0-9]+)?$/.test(value));
  if (!coordinate(p.latitude) || !coordinate(p.longitude) || !isInsideMarketArea(Number(p.latitude), Number(p.longitude))) return null;
  return { customerId: p.customerId, latitude: p.latitude as number | string, longitude: p.longitude as number | string, accuracyM: p.accuracyM, requestId: p.requestId };
}

export function parseLocationInput(text: string): { ok: true; latitude: string; longitude: string; source: 'manual_pin' | 'pasted_link' } | { ok: false; error: string } {
  const error = 'Paste coordinates like 12.9716, 77.5946 or a full map link.';
  const pairPattern = /^(-?[0-9]{1,3}(?:\.[0-9]+)?)\s*,\s*(-?[0-9]{1,3}(?:\.[0-9]+)?)$/;
  const input = text.trim();
  let pair = input.match(pairPattern);
  let source: 'manual_pin' | 'pasted_link' = 'manual_pin';
  if (!pair) {
    let url: URL;
    try { url = new URL(input); } catch { return { ok: false, error }; }
    if (url.hostname === 'maps.app.goo.gl' || url.hostname === 'goo.gl') return { ok: false, error: 'Short links can’t be read. Open the link and copy the full address bar URL.' };
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, error };
    source = 'pasted_link';
    pair = url.href.match(/@(-?[0-9]{1,3}(?:\.[0-9]+)?),(-?[0-9]{1,3}(?:\.[0-9]+)?)(?=[,/?&#]|$)/);
    if (!pair) {
      for (const key of ['q', 'query', 'll']) {
        pair = (url.searchParams.get(key) || '').trim().match(pairPattern);
        if (pair) break;
      }
    }
  }
  if (!pair || Math.abs(Number(pair[1])) > 90 || Math.abs(Number(pair[2])) > 180) return { ok: false, error };
  const round = (value: string) => Number(value).toFixed(6).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1').replace(/^(-?\d+)$/, '$1.0');
  const latitude = round(pair[1]);
  const longitude = round(pair[2]);
  return validCoordinates(latitude, longitude) ? { ok: true, latitude, longitude, source } : { ok: false, error };
}
