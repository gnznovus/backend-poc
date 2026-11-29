import test from 'node:test';
import assert from 'node:assert/strict';
import {parseConsumerCredentials,authorizeConsumer,requiredConsumerScope} from './consumer-auth.js';

const ADMIN='admin-operator-secret-1234567890';
const A='consumer-one-secret-1234567890';
const B='consumer-two-secret-1234567890';
const entries=[
 {id:'consumer_one',key:A,scopes:['ai:execute','catalog:read','browser:inspect'],monthlyUsdLimit:1},
 {id:'consumer_two',key:B,scopes:['catalog:read','usage:read']}
];

test('consumer keys cannot be operator keys and scopes restrict capabilities',()=>{
 const credentials=parseConsumerCredentials(JSON.stringify(entries),ADMIN);
 assert.deepEqual(authorizeConsumer(A,'/api/capabilities/ai/generate','POST',credentials),{
   id:'consumer_one',scope:'ai:execute',monthlyUsdLimit:1
 });
 assert.equal(authorizeConsumer(A,'/api/capabilities/ai/usage','GET',credentials),null);
 assert.equal(authorizeConsumer(B,'/api/capabilities/ai/generate','POST',credentials),null);
 assert.equal(authorizeConsumer(ADMIN,'/api/capabilities/ai/generate','POST',credentials),null);
 assert.equal(authorizeConsumer(A,'/api/provider/config','PUT',credentials),null);
 assert.throws(()=>parseConsumerCredentials(JSON.stringify([{id:'needs_quota',key:'consumer-quota-key-1234567890',scopes:['ai:execute']}]),ADMIN),/invalid_consumer_configuration/);
 assert.equal(requiredConsumerScope('/api/capabilities/browser/inspect','POST'),'browser:inspect');
});
test('invalid or duplicate consumer configuration fails closed',()=>{
 const bad=[
  [{id:'consumer_one',key:ADMIN,scopes:['ai:execute']}],
  [{id:'consumer_one',key:A,scopes:['admin:write']}],
  [entries[0],entries[0]],
  [{id:'consumer_one',key:'short',scopes:['ai:execute']}]
 ];
 for(const value of bad)assert.throws(()=>parseConsumerCredentials(JSON.stringify(value),ADMIN),
   /invalid_consumer_configuration/);
 assert.throws(()=>parseConsumerCredentials('not-json',ADMIN),/invalid_consumer_configuration/);
});
