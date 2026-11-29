import {getProviderConfig,estimateWorstCaseJobUsd} from './provider-settings.js';
import {validateGenerationRequest,reserveWorstCase} from './capability-generate.js';
import {validateInferenceRequest} from './capability-ai.js';
import {reserveConsumerQuota} from './consumer-quota.js';

/** Validate and reserve a pessimistic monthly allowance before a paid call. */
export function admitConsumerInference({consumer,requestId,operation,input},
  {configProvider=getProviderConfig,reserve=reserveConsumerQuota}={}) {
  const config=configProvider();
  let predicted;
  if(operation==='ai.text'){
    validateInferenceRequest(input);
    predicted=estimateWorstCaseJobUsd(config,1,32768,2048);
  }else if(operation==='ai.generate'||operation==='ai.generate-stream'){
    const request=validateGenerationRequest(input);
    if(request.model&&request.model!==config.model)throw Error('model_not_enabled');
    predicted=reserveWorstCase(config,request);
  }else throw Error('invalid_quota_reservation');
  if(!Number.isFinite(predicted)||predicted<=0||predicted>config.maxJobBudgetUsd){
    throw Error('job_budget_exceeded');
  }
  return reserve({consumerId:consumer.id,requestId,
    monthlyLimitUsd:consumer.monthlyUsdLimit,reserveUsd:predicted});
}
