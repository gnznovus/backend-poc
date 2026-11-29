import {anthropicText} from './real-ai.js';
import {getProviderConfig,estimateWorstCaseJobUsd,estimateUsageUsd} from './provider-settings.js';

const MAX_TEXT = 12000;
const MAX_OUTPUT_TOKENS = 2048;
const knownErrors = new Set([
  'paid_ai_disabled','provider_not_configured','model_pricing_unavailable','config_unavailable',
  'provider_invalid_request','provider_authentication_failed','provider_billing_required',
  'provider_permission_denied','provider_model_not_found','provider_timeout','provider_unavailable',
  'provider_transport_failed','provider_rate_limited','provider_request_failed',
  'provider_response_invalid','provider_output_truncated','provider_empty_output','job_budget_exceeded'
]);

export function validateInferenceRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      typeof input.system !== 'string' || typeof input.prompt !== 'string' ||
      input.system.length < 1 || input.system.length > 4000 ||
      input.prompt.length < 1 || input.prompt.length > MAX_TEXT) {
    throw Error('invalid_inference_request');
  }
  return {system:input.system,prompt:input.prompt};
}

// The backend never receives or interprets an agent role, Gutenberg plan, or job workflow.
export async function executeInference(input,{invoke=anthropicText,config}={}) {
  const request=validateInferenceRequest(input);
  const selected=config || getProviderConfig();
  const reserve=estimateWorstCaseJobUsd(selected,1,32768,MAX_OUTPUT_TOKENS);
  if (!Number.isFinite(reserve) || reserve > selected.maxJobBudgetUsd) throw Error('job_budget_exceeded');
  try {
    const result=await invoke({...request,config:selected,signal:AbortSignal.timeout(45000)});
    if (typeof result?.text !== 'string' || result.text.length > 48000) throw Error('provider_response_invalid');
    return {
      text:result.text,model:selected.model,provider:'anthropic',
      usage:{inputTokens:Number(result.usage?.inputTokens||0),outputTokens:Number(result.usage?.outputTokens||0)},
      estimatedCostUsd:estimateUsageUsd(selected,result.usage || {}),
      reservedEstimateUsd:reserve
    };
  } catch (error) {
    const code=String(error?.message||'');
    throw Error(knownErrors.has(code)?code:'provider_request_failed');
  }
}
