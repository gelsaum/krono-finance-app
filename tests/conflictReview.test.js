import assert from 'node:assert/strict';
import test from 'node:test';
import { compareCopies,combineSelected } from '../js/utils/conflictReview.js';
const tx={id:'1',tx_date:'2026-12-21',tx_type:'EXPENSE',asset_from:'PYG',amount_from:1000,account_from_id:'cash'};
const remote={accounts:[{name:'Cash',type:'CASH',id:'cash',default_currency:'PYG',balances:{PYG:200200}}],
  transactions:[{...tx,id:'server'}]};
const local={...remote,transactions:[tx,{...tx,id:'bill',payable_id:'p'},{...tx,id:'server',note:'edited'}]};
test('review adds selected independent entries once and rejects linked or existing entries',()=>{
  const result=compareCopies(local,remote);
  assert.equal(result.changed.length,1);
  assert.deepEqual(result.additions.map(a=>a.eligible),[true,false]);
  for (const id of ['bill','server','missing']) assert.throws(()=>combineSelected(local,remote,new Set([id])));
  const next=combineSelected(local,remote,new Set(['1']));
  assert.equal(next.accounts[0].balances.PYG,199200);
  assert.equal(remote.accounts[0].balances.PYG,200200);
  assert.equal(next.transactions.length,2);
  assert.throws(()=>combineSelected(local,next,new Set(['1'])));
});
