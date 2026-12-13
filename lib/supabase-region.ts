/**
 * The production database is in Tokyo; acceptance is in Mumbai. Pin Edge Functions
 * next to their database instead of running them in the region nearest the caller.
 */
export function supabaseFunctionRegion(): 'ap-south-1' | 'ap-northeast-1' {
  const region = process.env.STOCKFLOW_FUNCTION_REGION;
  return region === 'ap-south-1' || region === 'ap-northeast-1'
    ? region
    : 'ap-northeast-1';
}
