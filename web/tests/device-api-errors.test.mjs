import test from 'node:test';import assert from 'node:assert/strict';import{deviceRpcStatus}from'../../supabase/functions/device-api/errors.mjs';
test('only explicit permission errors revoke, transient backend failures retry',()=>{
 assert.equal(deviceRpcStatus('42501'),403);
 for(const code of ['PGRST202','57014','08006','XX000',undefined])assert.equal(deviceRpcStatus(code),503);
 assert.equal(deviceRpcStatus('P0002'),404);assert.equal(deviceRpcStatus('22023'),400);
 assert.equal(deviceRpcStatus('54000'),413);assert.equal(deviceRpcStatus('54000',429),429);
});
