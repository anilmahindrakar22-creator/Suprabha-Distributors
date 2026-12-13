import { afterEach, describe, expect, it } from 'vitest';
import { supabaseFunctionRegion } from '../../lib/supabase-region';

const originalRegion = process.env.STOCKFLOW_FUNCTION_REGION;

afterEach(() => {
  if (originalRegion === undefined) delete process.env.STOCKFLOW_FUNCTION_REGION;
  else process.env.STOCKFLOW_FUNCTION_REGION = originalRegion;
});

describe('Supabase function region', () => {
  it('defaults to Tokyo when unset', () => {
    delete process.env.STOCKFLOW_FUNCTION_REGION;
    expect(supabaseFunctionRegion()).toBe('ap-northeast-1');
  });

  it.each([
    ['ap-south-1', 'ap-south-1'],
    ['ap-northeast-1', 'ap-northeast-1'],
    ['junk', 'ap-northeast-1'],
    ['', 'ap-northeast-1'],
    [' ap-south-1 ', 'ap-northeast-1'],
  ])('maps %j to %s', (configured, expected) => {
    process.env.STOCKFLOW_FUNCTION_REGION = configured;
    expect(supabaseFunctionRegion()).toBe(expected);
  });

  it('reads the environment on every call', () => {
    process.env.STOCKFLOW_FUNCTION_REGION = 'ap-south-1';
    expect(supabaseFunctionRegion()).toBe('ap-south-1');
    process.env.STOCKFLOW_FUNCTION_REGION = 'ap-northeast-1';
    expect(supabaseFunctionRegion()).toBe('ap-northeast-1');
  });
});
