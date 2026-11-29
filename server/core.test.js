import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, validateInput, JobStore} from './core.js';

test('reject empty inputs', () => assert.throws(() => validateInput({title:'x',brief:'bad'})));
test('escape user-controlled markup', () => {
 const content=compile({title:'<img src=x>',brief:'Hello <script>alert(1)</script>'}).blockMarkup;
 assert.ok(!content.includes('<script>'));assert.ok(content.includes('&lt;script&gt;'));
});
test('simulate full pipeline',async()=>{
 const store=new JobStore({stepDelayMs:1}); const job=store.create({title:'Hotel demo',brief:'Welcome to our hotel'});
 await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal(job.status,'completed'); assert.equal(job.history.length,4);assert.match(job.result.blockMarkup,/<!-- wp:heading/);
});
