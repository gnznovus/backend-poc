import test from 'node:test';
import assert from 'node:assert/strict';
import {compileHtml} from './html-compiler.js';
import {JobStore} from './core.js';

test('real HTML converts into native Gutenberg headings and paragraphs', () => {
  const result=compileHtml({title:'Rooms',sourceHtml:'<h1>Our Rooms</h1><p>Quiet &amp; comfortable.</p><h2>Details</h2>'});
  assert.equal(result.engine,'html-core-v1');
  assert.equal(result.blockCount,3);
  assert.match(result.blockMarkup,/<!-- wp:heading {"level":1} -->/);
  assert.match(result.blockMarkup,/Quiet &amp; comfortable/);
  assert.match(result.blockMarkup,/<!-- \/wp:paragraph -->/);
});

test('HTML source rejects scripts and unsupported or nested content', () => {
  for(const sourceHtml of ['<script>alert(1)</script>', '<div><p>Nested</p></div>', '<p onclick="oops()">Bad</p>', '<p>Okay</p><iframe>no</iframe>']) {
    assert.throws(() => compileHtml({title:'Bad',sourceHtml}));
  }
});

test('HTML job retains production team phase contract', async () => {
  const store=new JobStore({stepDelayMs:1});
  const job=store.create({mode:'html',title:'Sample',sourceHtml:'<h1>Sample</h1><p>Real source.</p>'});
  await new Promise(resolve=>setTimeout(resolve,60));
  assert.equal(job.status,'completed');
  assert.equal(job.result.engine,'html-core-v1');
  assert.equal(job.history.length,4);
});
